import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { upgradeHttpToWebSocket } from './ws-core.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEVICE_ID_RE = /^[a-z0-9]{6,20}$/i;
const KEEP_ALIVE_MS = 25000;
const MAX_RELAY_FRAME_BACKLOG_BYTES = 512 * 1024;
const PWA_MANIFEST_JSON = JSON.stringify({
  id: '/',
  name: 'NavEasy Remote',
  short_name: 'NavEasy',
  description: 'Acesso remoto pessoal criptografado — by Teltech',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  display_override: ['standalone', 'minimal-ui'],
  background_color: '#050505',
  theme_color: '#050505',
  orientation: 'any',
  categories: ['utilities', 'productivity'],
  icons: [
    {
      src: '/icons/icon-192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/icons/icon-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/icons/icon-maskable-192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'maskable',
    },
    {
      src: '/icons/icon-maskable-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
});

const PWA_ICON_FILES = {
  '/icons/icon-192.png': 'icon-192.png',
  '/icons/icon-512.png': 'icon-512.png',
  '/icons/icon-maskable-192.png': 'icon-maskable-192.png',
  '/icons/icon-maskable-512.png': 'icon-maskable-512.png',
  '/icons/apple-touch-icon.png': 'apple-touch-icon.png',
  '/apple-touch-icon.png': 'apple-touch-icon.png',
  '/icons/favicon-32.png': 'favicon-32.png',
  '/favicon.ico': 'favicon-32.png',
};

function normalizeDeviceId(raw) {
  return String(raw || '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
}

function buildIceServersFromEnv(customServers) {
  if (Array.isArray(customServers) && customServers.length > 0) {
    return customServers;
  }
  const servers = [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
        'stun:stun.cloudflare.com:3478',
      ],
    },
  ];
  const turnUrl = (process.env.TURN_URL || process.env.TURN_URLS || '').trim();
  const turnUser = process.env.TURN_USERNAME?.trim();
  const turnPass = process.env.TURN_CREDENTIAL?.trim();
  if (turnUrl && turnUser && turnPass) {
    servers.push({
      urls: turnUrl.split(',').map((u) => u.trim()).filter(Boolean),
      username: turnUser,
      credential: turnPass,
    });
  }
  return servers;
}

/**
 * Creates a zero-dependency HTTP + WebSocket signaling relay & web viewer server
 * for NavEasy Remote (works both on Railway and embedded locally on LAN/tests).
 */
export function createRelayServer(options = {}) {
  const htmlPath = options.webClientPath || path.join(__dirname, 'web-client.html');
  const webClientHtml = fs.existsSync(htmlPath)
    ? fs.readFileSync(htmlPath, 'utf8')
    : '<!doctype html><html><body><h1>NavEasy Remote Relay</h1></body></html>';
  const swPath = options.swPath || path.join(__dirname, 'sw.js');
  const serviceWorkerJs = fs.existsSync(swPath)
    ? fs.readFileSync(swPath, 'utf8')
    : '';
  const iconsDir = options.iconsDir || path.join(__dirname, 'icons');
  const iconBuffers = new Map();
  for (const [routePath, fileName] of Object.entries(PWA_ICON_FILES)) {
    const filePath = path.join(iconsDir, fileName);
    if (fs.existsSync(filePath)) {
      iconBuffers.set(routePath, fs.readFileSync(filePath));
    }
  }
  const iceServers = buildIceServersFromEnv(options.iceServers);

  // Registered Host PCs: deviceId -> { ws, deviceId, hostName, registeredAt }
  const hosts = new Map();
  // Active Signaling Sessions: sessionId -> { sessionId, deviceId, hostWs, controllerWs, createdAt }
  const sessions = new Map();
  const allSockets = new Set();

  const startedAt = Date.now();

  function cleanupSession(sessionId, notifyPeerWs, reason = 'Sessão encerrada.') {
    const sess = sessions.get(sessionId);
    if (!sess) return;
    sessions.delete(sessionId);
    if (notifyPeerWs && !notifyPeerWs.closed) {
      notifyPeerWs.sendJson({ type: 'session-end', sessionId, reason });
    }
  }

  function handleMessage(ws, rawText) {
    let msg;
    try {
      msg = JSON.parse(rawText);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'ping': {
        ws.isAlive = true;
        ws.sendJson({
          type: 'pong',
          ts: typeof msg.ts === 'number' ? msg.ts : Date.now(),
        });
        return;
      }

      case 'host-register': {
        const deviceId = normalizeDeviceId(msg.deviceId);
        if (!DEVICE_ID_RE.test(deviceId)) {
          ws.sendJson({ type: 'error', message: 'ID de dispositivo inválido.' });
          return;
        }
        const hostName = String(msg.hostName || 'NavEasy PC').slice(0, 64);

        const prev = hosts.get(deviceId);
        if (prev && prev.ws !== ws) {
          prev.ws.close(4001, 'Replaced by new host connection');
        }
        ws._role = 'host';
        ws._deviceId = deviceId;
        hosts.set(deviceId, { ws, deviceId, hostName, registeredAt: Date.now() });
        ws.sendJson({ type: 'host-registered', deviceId, hostName });
        return;
      }

      case 'controller-connect': {
        const deviceId = normalizeDeviceId(msg.deviceId);
        if (!DEVICE_ID_RE.test(deviceId)) {
          ws.sendJson({ type: 'error', message: 'ID de computador inválido.' });
          return;
        }
        const host = hosts.get(deviceId);
        if (!host || host.ws.closed) {
          ws.sendJson({
            type: 'error',
            message: 'Este computador está offline ou com o Acesso Remoto desligado.',
          });
          return;
        }

        const sessionId = `rs-${crypto.randomBytes(6).toString('hex')}`;
        ws._role = 'controller';
        ws._sessionId = sessionId;

        sessions.set(sessionId, {
          sessionId,
          deviceId,
          hostWs: host.ws,
          controllerWs: ws,
          authenticated: false,
          createdAt: Date.now(),
        });

        host.ws.sendJson({
          type: 'auth-request',
          sessionId,
          controllerLabel: String(msg.controllerLabel || 'Cliente Remoto').slice(0, 48),
          clientProfile: msg.clientProfile === 'mobile' ? 'mobile' : 'desktop',
        });
        return;
      }

      case 'auth-challenge':
      case 'auth-result':
      case 'rtc-offer': {
        // Strictly Host -> Controller
        const sess = sessions.get(msg.sessionId);
        if (!sess || sess.hostWs !== ws) return;
        if (msg.type === 'auth-result') {
          if (msg.ok === true) {
            sess.authenticated = true;
          } else {
            sess.controllerWs.sendJson(msg);
            sessions.delete(sess.sessionId);
            return;
          }
        }
        sess.controllerWs.sendJson(msg);
        return;
      }

      case 'relay-fallback-start':
      case 'relay-frame':
      case 'relay-meta': {
        // Strictly authenticated Host -> Controller (automatic WSS fallback when P2P ICE is blocked)
        const sess = sessions.get(msg.sessionId);
        if (!sess || !sess.authenticated || sess.hostWs !== ws) return;
        if (
          msg.type === 'relay-frame' &&
          sess.controllerWs.socket &&
          sess.controllerWs.socket.writableLength > MAX_RELAY_FRAME_BACKLOG_BYTES
        ) {
          // Drop stale video frame under severe mobile backpressure to avoid multi-second lag queues
          return;
        }
        sess.controllerWs.sendJson(msg);
        return;
      }

      case 'auth-response':
      case 'rtc-answer': {
        // Strictly Controller -> Host
        const sess = sessions.get(msg.sessionId);
        if (!sess || sess.controllerWs !== ws) return;
        sess.hostWs.sendJson(msg);
        return;
      }

      case 'relay-fallback-request':
      case 'relay-frame-ack':
      case 'relay-control': {
        // Strictly authenticated Controller -> Host
        const sess = sessions.get(msg.sessionId);
        if (!sess || !sess.authenticated || sess.controllerWs !== ws) return;
        sess.hostWs.sendJson(msg);
        return;
      }

      case 'rtc-ice': {
        // Bidirectional strictly within paired session
        const sess = sessions.get(msg.sessionId);
        if (!sess) return;
        if (sess.hostWs === ws) {
          sess.controllerWs.sendJson(msg);
        } else if (sess.controllerWs === ws) {
          sess.hostWs.sendJson(msg);
        }
        return;
      }

      case 'session-end': {
        const sess = sessions.get(msg.sessionId);
        if (!sess) return;
        if (sess.hostWs === ws) {
          cleanupSession(sess.sessionId, sess.controllerWs, msg.reason || 'Sessão encerrada pelo PC remoto.');
        } else if (sess.controllerWs === ws) {
          cleanupSession(sess.sessionId, sess.hostWs, msg.reason || 'Controlador desconectou.');
        }
        return;
      }

      default:
        break;
    }
  }

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'naveasy-remote-relay',
          hostsOnline: hosts.size,
          activeSessions: sessions.size,
          uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        }),
      );
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/ice-config') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify({ iceServers }));
      return;
    }

    const isGetOrHead = req.method === 'GET' || req.method === 'HEAD';

    if (isGetOrHead && reqUrl.pathname === '/manifest.webmanifest') {
      const body = Buffer.from(PWA_MANIFEST_JSON, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/manifest+json; charset=utf-8',
        'Content-Length': String(body.length),
        'Cache-Control': 'public, max-age=300',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    if (isGetOrHead && reqUrl.pathname === '/sw.js' && serviceWorkerJs) {
      const body = Buffer.from(serviceWorkerJs, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-cache',
        'Service-Worker-Allowed': '/',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    if (isGetOrHead && iconBuffers.has(reqUrl.pathname)) {
      const iconBuf = iconBuffers.get(reqUrl.pathname);
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': String(iconBuf.length),
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(req.method === 'HEAD' ? undefined : iconBuf);
      return;
    }

    if (isGetOrHead && (reqUrl.pathname === '/' || reqUrl.pathname === '/index.html')) {
      const body = Buffer.from(webClientHtml, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  server.on('upgrade', (req, socket) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (reqUrl.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const ws = upgradeHttpToWebSocket(req, socket);
    if (!ws) return;
    allSockets.add(ws);

    ws.on('message', (text) => handleMessage(ws, text));
    ws.on('close', () => {
      allSockets.delete(ws);
      if (ws._role === 'host' && ws._deviceId) {
        const current = hosts.get(ws._deviceId);
        if (current && current.ws === ws) {
          hosts.delete(ws._deviceId);
        }
        for (const [sid, sess] of sessions.entries()) {
          if (sess.hostWs === ws) {
            cleanupSession(sid, sess.controllerWs, 'PC remoto ficou offline.');
          }
        }
      } else if (ws._role === 'controller' && ws._sessionId) {
        const sess = sessions.get(ws._sessionId);
        if (sess && sess.controllerWs === ws) {
          cleanupSession(sess.sessionId, sess.hostWs, 'Controlador desconectou.');
        }
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of allSockets) {
      if (!ws.isAlive) {
        ws.close(1001, 'Heartbeat timeout');
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, KEEP_ALIVE_MS);
  heartbeat.unref();

  return {
    server,
    start(port = Number(process.env.PORT || 8787), host = process.env.HOST || '0.0.0.0') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          const addr = server.address();
          resolve({
            port: typeof addr === 'object' && addr ? addr.port : port,
            host,
          });
        });
      });
    },
    stop() {
      clearInterval(heartbeat);
      for (const ws of allSockets) {
        ws.close(1001, 'Server shutting down');
      }
      allSockets.clear();
      hosts.clear();
      sessions.clear();
      return new Promise((resolve) => {
        server.close(() => resolve());
      });
    },
    getStats() {
      return {
        hostsOnline: hosts.size,
        activeSessions: sessions.size,
      };
    },
  };
}

// Direct CLI execution (Railway / Node standalone)
const isDirectMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectMain) {
  const relay = createRelayServer();
  relay
    .start()
    .then(({ port, host }) => {
      console.log(`[NavEasy Remote Relay] Listening on http://${host}:${port} (WS /ws)`);
    })
    .catch((err) => {
      console.error('[NavEasy Remote Relay] Failed to start:', err);
      process.exit(1);
    });
}
