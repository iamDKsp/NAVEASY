import crypto from 'node:crypto';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import webClientHtml from '../../remote-relay/web-client.html?raw';
import serviceWorkerJs from '../../remote-relay/sw.js?raw';
import icon192DataUri from '../../remote-relay/icons/icon-192.png?inline';
import icon512DataUri from '../../remote-relay/icons/icon-512.png?inline';
import iconMaskable192DataUri from '../../remote-relay/icons/icon-maskable-192.png?inline';
import iconMaskable512DataUri from '../../remote-relay/icons/icon-maskable-512.png?inline';
import appleTouchIconDataUri from '../../remote-relay/icons/apple-touch-icon.png?inline';
import favicon32DataUri from '../../remote-relay/icons/favicon-32.png?inline';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD_BYTES = 1024 * 1024;
const MAX_RELAY_FRAME_BACKLOG_BYTES = 512 * 1024;
const DEVICE_ID_RE = /^[a-z0-9]{6,20}$/i;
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

function decodeDataUriPng(dataUri: string): Buffer {
  const commaIdx = dataUri.indexOf(',');
  const b64 = commaIdx >= 0 ? dataUri.slice(commaIdx + 1) : dataUri;
  return Buffer.from(b64, 'base64');
}

const LOCAL_PWA_ICONS: ReadonlyMap<string, Buffer> = new Map([
  ['/icons/icon-192.png', decodeDataUriPng(icon192DataUri)],
  ['/icons/icon-512.png', decodeDataUriPng(icon512DataUri)],
  ['/icons/icon-maskable-192.png', decodeDataUriPng(iconMaskable192DataUri)],
  ['/icons/icon-maskable-512.png', decodeDataUriPng(iconMaskable512DataUri)],
  ['/icons/apple-touch-icon.png', decodeDataUriPng(appleTouchIconDataUri)],
  ['/apple-touch-icon.png', decodeDataUriPng(appleTouchIconDataUri)],
  ['/icons/favicon-32.png', decodeDataUriPng(favicon32DataUri)],
  ['/favicon.ico', decodeDataUriPng(favicon32DataUri)],
]);

function encodeFrame(opcode: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

class LocalWsPeer {
  readonly socket: net.Socket;
  closed = false;
  role: 'host' | 'controller' | null = null;
  deviceId: string | null = null;
  sessionId: string | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private fragments: Buffer[] = [];
  private onMessageCb: (text: string) => void;
  private onCloseCb: () => void;

  constructor(
    socket: net.Socket,
    onMessage: (text: string) => void,
    onClose: () => void,
  ) {
    this.socket = socket;
    this.onMessageCb = onMessage;
    this.onCloseCb = onClose;
    socket.setNoDelay(true);
    socket.on('data', (chunk) => this.handleData(chunk));
    socket.on('close', () => this.markClosed());
    socket.on('end', () => this.markClosed());
    socket.on('error', () => this.markClosed());
  }

  sendJson(obj: unknown): void {
    if (this.closed || this.socket.destroyed) return;
    try {
      this.socket.write(
        encodeFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')),
      );
    } catch {
      // ignore
    }
  }

  close(code = 1000, reason = ''): void {
    if (this.closed) return;
    this.closed = true;
    try {
      const reasonBuf = Buffer.from(String(reason).slice(0, 100), 'utf8');
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      if (!this.socket.destroyed) {
        this.socket.end(encodeFrame(0x8, payload));
      }
    } catch {
      try {
        this.socket.destroy();
      } catch {}
    }
    this.onCloseCb();
  }

  private markClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.onCloseCb();
  }

  private handleData(chunk: Buffer): void {
    if (this.closed) return;
    this.buffer =
      this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > MAX_PAYLOAD_BYTES * 2) {
      this.close();
      return;
    }

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;
        const big = this.buffer.readBigUInt64BE(2);
        if (big > BigInt(MAX_PAYLOAD_BYTES)) {
          this.close();
          return;
        }
        len = Number(big);
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      const frameLen = offset + maskLen + len;
      if (this.buffer.length < frameLen) return;

      let payload: Buffer;
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const raw = this.buffer.subarray(offset + 4, frameLen);
        payload = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i += 1) {
          payload[i] = raw[i] ^ mask[i & 3];
        }
      } else {
        payload = Buffer.from(this.buffer.subarray(offset, frameLen));
      }
      this.buffer = this.buffer.subarray(frameLen);

      if (opcode === 0x8) {
        this.close();
        return;
      }
      if (opcode === 0x9) {
        if (!this.socket.destroyed) this.socket.write(encodeFrame(0xa, payload));
        continue;
      }
      if (opcode === 0xa) continue;

      if (opcode === 0x1) {
        if (fin) {
          this.onMessageCb(payload.toString('utf8'));
        } else {
          this.fragments = [payload];
        }
      } else if (opcode === 0x0 && this.fragments.length > 0) {
        this.fragments.push(payload);
        if (fin) {
          const joined = Buffer.concat(this.fragments);
          this.fragments = [];
          this.onMessageCb(joined.toString('utf8'));
        }
      }
    }
  }
}

function getLanIpv4Address(): string {
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        return info.address;
      }
    }
  }
  return '127.0.0.1';
}

export class LocalLanRelayServer {
  private server: http.Server | null = null;
  private readonly hosts = new Map<string, LocalWsPeer>();
  private readonly sessions = new Map<
    string,
    { host: LocalWsPeer; controller: LocalWsPeer; authenticated: boolean }
  >();
  private readonly peers = new Set<LocalWsPeer>();
  private activeUrl: string | null = null;

  getUrl(): string | null {
    return this.activeUrl;
  }

  async start(preferredPort = 8787): Promise<string> {
    if (this.server && this.activeUrl) return this.activeUrl;

    const server = http.createServer((req, res) => {
      const reqUrl = new URL(
        req.url || '/',
        `http://${req.headers.host || 'localhost'}`,
      );
      if (reqUrl.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            mode: 'lan',
            hostsOnline: this.hosts.size,
            activeSessions: this.sessions.size,
          }),
        );
        return;
      }
      if (reqUrl.pathname === '/ice-config') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(
          JSON.stringify({
            iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
          }),
        );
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
      if (isGetOrHead && reqUrl.pathname === '/sw.js') {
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
      if (isGetOrHead && LOCAL_PWA_ICONS.has(reqUrl.pathname)) {
        const iconBuf = LOCAL_PWA_ICONS.get(reqUrl.pathname)!;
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
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    });

    server.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      if (typeof key !== 'string') {
        socket.destroy();
        return;
      }
      const accept = crypto
        .createHash('sha1')
        .update(key.trim() + WS_GUID, 'latin1')
        .digest('base64');
      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${accept}`,
          '\r\n',
        ].join('\r\n'),
      );

      const peer = new LocalWsPeer(
        socket as net.Socket,
        (text) => this.handleMessage(peer, text),
        () => this.handleClose(peer),
      );
      this.peers.add(peer);
    });

    const listenOnPort = (port: number): Promise<number> =>
      new Promise<number>((resolve, reject) => {
        const onError = (err: Error) => {
          server.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.off('error', onError);
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, '0.0.0.0');
      });

    let listenPort: number;
    try {
      listenPort = await listenOnPort(preferredPort);
    } catch {
      listenPort = await listenOnPort(0);
    }

    this.server = server;
    this.activeUrl = `http://${getLanIpv4Address()}:${listenPort}`;
    return this.activeUrl;
  }

  private handleMessage(peer: LocalWsPeer, rawText: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = String(msg.type || '');
    if (type === 'ping') {
      peer.sendJson({
        type: 'pong',
        ts: typeof msg.ts === 'number' ? msg.ts : Date.now(),
      });
      return;
    }
    if (type === 'host-register') {
      const id = String(msg.deviceId || '')
        .replace(/[^a-z0-9]/gi, '')
        .toLowerCase();
      if (!DEVICE_ID_RE.test(id)) return;
      const prev = this.hosts.get(id);
      if (prev && prev !== peer) {
        prev.close(4001, 'Replaced by new host connection');
      }
      peer.role = 'host';
      peer.deviceId = id;
      this.hosts.set(id, peer);
      peer.sendJson({ type: 'host-registered', deviceId: id });
      return;
    }

    if (type === 'controller-connect') {
      const id = String(msg.deviceId || '')
        .replace(/[^a-z0-9]/gi, '')
        .toLowerCase();
      const host = this.hosts.get(id);
      if (!host || host.closed) {
        peer.sendJson({
          type: 'error',
          message: 'Computador offline no servidor LAN.',
        });
        return;
      }
      const sessionId = `rs-${crypto.randomBytes(6).toString('hex')}`;
      peer.role = 'controller';
      peer.sessionId = sessionId;
      this.sessions.set(sessionId, { host, controller: peer, authenticated: false });
      host.sendJson({
        type: 'auth-request',
        sessionId,
        controllerLabel: String(msg.controllerLabel || 'Cliente Remoto').slice(0, 48),
        clientProfile: msg.clientProfile === 'mobile' ? 'mobile' : 'desktop',
      });
      return;
    }

    const sid = String(msg.sessionId || '');
    const sess = this.sessions.get(sid);
    if (!sess) return;

    if (
      (type === 'auth-challenge' || type === 'auth-result' || type === 'rtc-offer') &&
      sess.host === peer
    ) {
      if (type === 'auth-result') {
        if (msg.ok === true) {
          sess.authenticated = true;
        } else {
          sess.controller.sendJson(msg);
          this.sessions.delete(sid);
          return;
        }
      }
      sess.controller.sendJson(msg);
      return;
    }
    if (
      (type === 'relay-fallback-start' || type === 'relay-frame' || type === 'relay-meta') &&
      sess.authenticated &&
      sess.host === peer
    ) {
      if (
        type === 'relay-frame' &&
        sess.controller.socket.writableLength > MAX_RELAY_FRAME_BACKLOG_BYTES
      ) {
        return;
      }
      sess.controller.sendJson(msg);
      return;
    }
    if ((type === 'auth-response' || type === 'rtc-answer') && sess.controller === peer) {
      sess.host.sendJson(msg);
      return;
    }
    if (
      (type === 'relay-fallback-request' || type === 'relay-frame-ack' || type === 'relay-control') &&
      sess.authenticated &&
      sess.controller === peer
    ) {
      sess.host.sendJson(msg);
      return;
    }
    if (type === 'rtc-ice') {
      if (sess.host === peer) sess.controller.sendJson(msg);
      else if (sess.controller === peer) sess.host.sendJson(msg);
      return;
    }
    if (type === 'session-end') {
      this.sessions.delete(sid);
      if (sess.host === peer) sess.controller.sendJson(msg);
      else if (sess.controller === peer) sess.host.sendJson(msg);
    }
  }

  private handleClose(peer: LocalWsPeer): void {
    this.peers.delete(peer);
    if (peer.role === 'host' && peer.deviceId) {
      if (this.hosts.get(peer.deviceId) === peer) {
        this.hosts.delete(peer.deviceId);
      }
      for (const [sid, sess] of this.sessions.entries()) {
        if (sess.host === peer) {
          this.sessions.delete(sid);
          sess.controller.sendJson({
            type: 'session-end',
            sessionId: sid,
            reason: 'PC remoto desconectou.',
          });
        }
      }
    } else if (peer.role === 'controller' && peer.sessionId) {
      const sess = this.sessions.get(peer.sessionId);
      if (sess && sess.controller === peer) {
        this.sessions.delete(peer.sessionId);
        sess.host.sendJson({
          type: 'session-end',
          sessionId: peer.sessionId,
          reason: 'Controlador desconectou.',
        });
      }
    }
  }

  async stop(): Promise<void> {
    for (const p of this.peers) {
      p.close();
    }
    this.peers.clear();
    this.hosts.clear();
    this.sessions.clear();
    this.activeUrl = null;
    if (this.server) {
      const s = this.server;
      this.server = null;
      (s as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  }
}
