import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeChallengeHmacHex,
  DEFAULT_REMOTE_RELAY_URL,
  derivePasswordKeyHex,
  formatDeviceId,
  LEGACY_REMOTE_RELAY_URLS,
  normalizeRelayHttpUrl,
  RemoteManager,
} from '../src/main/remoteManager';
import {
  buildControllerRelayCandidates,
  computeFrameSignatureDiff,
  parseRemoteWebLink,
  relayHttpToWsBase,
  resolveRemoteStreamProfile,
  sortVideoCodecsForLowLatency,
  tuneVideoSdpForProfile,
} from '../src/shared/remoteConfig';
import { LocalLanRelayServer } from '../src/main/localRelay';
import { generateQrMatrix, qrMatrixToSvgPath } from '../src/renderer/utils/qrCode';
import {
  codeToVirtualKey,
  planDesktopPointerCommands,
  Win32InputController,
  type DesktopPointerState,
} from '../src/main/win32Input';
import {
  validateRemoteConfigUpdate,
  validateRemoteInputPayload,
  validateRemoteSystemAction,
  validateRemoteWhiteboardStroke,
} from '../src/shared/ipc';
import {
  RemoteFileTransferManager,
  sanitizeRemoteFileName,
} from '../src/main/remoteFileTransfer';
import { collectRemoteSystemInfo } from '../src/main/remoteSystemInfo';
// @ts-expect-error ESM zero-dep relay server
import { createRelayServer } from '../remote-relay/server.mjs';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'naveasy-remote-test-'));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {}
    }
  }
});

describe('NavEasy Remote — Auth, Input Mapping & Signaling Relay', () => {
  it('enforces unattended personal password PBKDF2+HMAC auth, single-use nonce, and brute-force lockout', () => {
    const dir = makeTempDir();
    const mgr = new RemoteManager({
      storagePath: path.join(dir, 'naveasy-remote.json'),
      defaultDeviceName: 'Workstation-01',
    });

    // Cannot enable host without password
    expect(() => mgr.updateConfig({ hostEnabled: true })).toThrow(/senha/i);

    const state = mgr.updateConfig({
      password: 'MyStrongPassword!2026',
      hostEnabled: true,
      relayUrl: 'https://relay.example.com/',
    });
    expect(state.hostEnabled).toBe(true);
    expect(state.hasPassword).toBe(true);
    expect(state.deviceId).toMatch(/^\d{9}$/);
    expect(formatDeviceId(state.deviceId)).toMatch(/^\d{3} \d{3} \d{3}$/);
    expect(state.relayUrl).toBe('https://relay.example.com');

    // Valid challenge-response proof
    const ch1 = mgr.createChallenge('rs-valid-1');
    const derivedKey = derivePasswordKeyHex(
      'MyStrongPassword!2026',
      ch1.salt,
      ch1.iterations,
    );
    const validProof = computeChallengeHmacHex(derivedKey, ch1.nonce);
    const res1 = mgr.verifyChallenge('rs-valid-1', validProof);
    expect(res1.ok).toBe(true);
    expect(mgr.isSessionAuthorized('rs-valid-1')).toBe(true);

    // Replay of same session/nonce must fail (single-use nonce!)
    const replay = mgr.verifyChallenge('rs-valid-1', validProof);
    expect(replay.ok).toBe(false);

    // Wrong password fails and triggers lockout after 5 failures
    for (let i = 0; i < 5; i += 1) {
      const ch = mgr.createChallenge(`rs-bad-${i}`);
      const badKey = derivePasswordKeyHex('wrong-pass', ch.salt, ch.iterations);
      const badProof = computeChallengeHmacHex(badKey, ch.nonce);
      const r = mgr.verifyChallenge(`rs-bad-${i}`, badProof);
      expect(r.ok).toBe(false);
    }
    expect(() => mgr.createChallenge('rs-locked')).toThrow(/tentativas/i);

    // Ending session revokes authorization immediately
    mgr.endSession('rs-valid-1');
    expect(mgr.isSessionAuthorized('rs-valid-1')).toBe(false);
  });

  it('maps DOM keyboard codes to Win32 virtual keys and validates IPC payloads', () => {
    expect(codeToVirtualKey('KeyA')).toEqual({ vk: 65 });
    expect(codeToVirtualKey('Enter')).toEqual({ vk: 0x0d });
    expect(codeToVirtualKey('ArrowUp')).toEqual({ vk: 0x26, extended: true });
    expect(codeToVirtualKey('MetaLeft')).toEqual({ vk: 0x5b, extended: true });
    expect(codeToVirtualKey('F12')).toEqual({ vk: 0x7b });
    expect(codeToVirtualKey('UnknownKey')).toBeNull();

    expect(normalizeRelayHttpUrl('wss://foo.up.railway.app/ws')).toBe(
      'https://foo.up.railway.app',
    );

    const cfgOk = validateRemoteConfigUpdate({
      relayUrl: 'wss://foo.up.railway.app/ws',
      hostEnabled: true,
    });
    expect(cfgOk.ok).toBe(true);

    const cfgBad = validateRemoteConfigUpdate({
      relayUrl: 'javascript:alert(1)',
    });
    expect(cfgBad.ok).toBe(false);

    const inpOk = validateRemoteInputPayload({
      sessionId: 'rs-1234abcd',
      sourceId: 'screen:0:0',
      event: { t: 'mm', x: 0.42, y: 0.77 },
    });
    expect(inpOk.ok).toBe(true);

    const inpBad = validateRemoteInputPayload({
      sessionId: 'rs-1234abcd',
      sourceId: 'screen:0:0',
      event: { t: 'combo', combo: 'rm-rf' },
    });
    expect(inpBad.ok).toBe(false);
  });

  it('relays Host + Controller WebSocket signaling end-to-end over zero-dependency RFC 6455 server', async () => {
    const relay = createRelayServer();
    const { port } = await relay.start(0, '127.0.0.1');

    const openWs = (url: string) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.addEventListener('open', () => resolve(ws));
        ws.addEventListener('error', (e) => reject(e));
      });

    const nextJson = (ws: WebSocket) =>
      new Promise<Record<string, unknown>>((resolve) => {
        ws.addEventListener(
          'message',
          (ev) => resolve(JSON.parse(String(ev.data))),
          { once: true },
        );
      });

    try {
      // Check /health HTTP endpoint
      const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
      expect(healthRes.ok).toBe(true);
      const health = (await healthRes.json()) as { ok: boolean };
      expect(health.ok).toBe(true);

      // Check web client HTML served at /
      const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
      expect(htmlRes.ok).toBe(true);
      expect(await htmlRes.text()).toContain('NavEasy Remote');

      // Connect Host & register
      const hostWs = await openWs(`ws://127.0.0.1:${port}/ws`);
      const regPromise = nextJson(hostWs);
      hostWs.send(
        JSON.stringify({
          type: 'host-register',
          deviceId: '842917305',
          hostName: 'Meu-PC',
        }),
      );
      const regMsg = await regPromise;
      expect(regMsg.type).toBe('host-registered');

      // Connect Controller & pair with Host
      const ctrlWs = await openWs(`ws://127.0.0.1:${port}/ws`);
      const authReqPromise = nextJson(hostWs);
      ctrlWs.send(
        JSON.stringify({ type: 'controller-connect', deviceId: '842917305' }),
      );
      const authReq = await authReqPromise;
      expect(authReq.type).toBe('auth-request');
      const sessionId = String(authReq.sessionId);

      // Relay auth-challenge Host -> Controller
      const challengePromise = nextJson(ctrlWs);
      hostWs.send(
        JSON.stringify({
          type: 'auth-challenge',
          sessionId,
          salt: 'abc',
          iterations: 120000,
          nonce: 'xyz',
          hostName: 'Meu-PC',
        }),
      );
      const challengeMsg = await challengePromise;
      expect(challengeMsg.type).toBe('auth-challenge');
      expect(challengeMsg.nonce).toBe('xyz');

      // Relay large SDP offer (>126 bytes to test 16-bit extended WS frame length!)
      const offerPromise = nextJson(ctrlWs);
      const longSdp = 'v=0\r\n' + 'a=candidate:'.repeat(30);
      hostWs.send(
        JSON.stringify({
          type: 'rtc-offer',
          sessionId,
          sdp: { type: 'offer', sdp: longSdp },
        }),
      );
      const offerMsg = await offerPromise;
      expect(offerMsg.type).toBe('rtc-offer');
      expect((offerMsg.sdp as { sdp: string }).sdp).toBe(longSdp);

      // WSS fallback messages must ONLY relay after host emits auth-result ok:true
      const authOkPromise = nextJson(ctrlWs);
      hostWs.send(
        JSON.stringify({
          type: 'auth-result',
          sessionId,
          ok: true,
        }),
      );
      const authOkMsg = await authOkPromise;
      expect(authOkMsg.type).toBe('auth-result');
      expect(authOkMsg.ok).toBe(true);

      // Controller -> Host fallback request + control
      const fallbackReqPromise = nextJson(hostWs);
      ctrlWs.send(
        JSON.stringify({ type: 'relay-fallback-request', sessionId }),
      );
      expect((await fallbackReqPromise).type).toBe('relay-fallback-request');

      // Host -> Controller fallback start + frame
      const fallbackStartPromise = nextJson(ctrlWs);
      hostWs.send(
        JSON.stringify({ type: 'relay-fallback-start', sessionId }),
      );
      expect((await fallbackStartPromise).type).toBe('relay-fallback-start');

      const framePromise = nextJson(ctrlWs);
      hostWs.send(
        JSON.stringify({
          type: 'relay-frame',
          sessionId,
          seq: 1,
          jpeg: 'AAAA',
          w: 1280,
          h: 720,
        }),
      );
      const frameMsg = await framePromise;
      expect(frameMsg.type).toBe('relay-frame');
      expect(frameMsg.seq).toBe(1);

      // Duplicate host registering same deviceId closes previous host with 4001
      const closeCodePromise = new Promise<{ code: number; reason: string }>(
        (resolve) => {
          hostWs.addEventListener(
            'close',
            (ev) => resolve({ code: ev.code, reason: ev.reason }),
            { once: true },
          );
        },
      );
      const dupHostWs = await openWs(`ws://127.0.0.1:${port}/ws`);
      const dupRegPromise = nextJson(dupHostWs);
      dupHostWs.send(
        JSON.stringify({
          type: 'host-register',
          deviceId: '842917305',
          hostName: 'Meu-PC-2',
        }),
      );
      expect((await dupRegPromise).type).toBe('host-registered');
      const closedInfo = await closeCodePromise;
      expect(closedInfo.code).toBe(4001);
      expect(closedInfo.reason).toContain('Replaced');

      ctrlWs.close();
      dupHostWs.close();
    } finally {
      await relay.stop();
    }
  });

  it('plans zero-fight Independent Cursor commands (hover ghost-only, atomic ID/IU click, IW PostMessage wheel) vs Direct mode', () => {
    const display = {
      sourceId: 'screen:0:0',
      displayId: '1',
      name: 'Monitor 1',
      primary: true,
      physX: 0,
      physY: 0,
      physWidth: 1920,
      physHeight: 1080,
      scaleFactor: 1,
    };

    const st: DesktopPointerState = {
      lastPhysX: 0,
      lastPhysY: 0,
      heldButtons: new Set(),
    };

    // 1. Hover in Independent mode must NOT emit Win32 MoveAbs (zero host cursor fight!)
    const hover = planDesktopPointerCommands(
      { t: 'mm', x: 0.5, y: 0.5 },
      display,
      st,
      true,
    );
    expect(hover.commands).toEqual([]);
    expect(hover.ghostMove).toEqual({ x: 960, y: 540 });

    // 2. Wheel in Independent mode emits IW (WindowFromPoint + PostMessage) at remote ghost pos
    const wheel = planDesktopPointerCommands(
      { t: 'wh', dx: 0, dy: 120 },
      display,
      st,
      true,
    );
    expect(wheel.commands).toEqual(['IW|960|540|0|120']);

    // 3. Mouse down emits atomic ID + triggers click ripple; drag move emits M; mouse up emits IU
    const down = planDesktopPointerCommands(
      { t: 'md', b: 0, x: 0.25, y: 0.25 },
      display,
      st,
      true,
    );
    expect(down.commands).toEqual(['ID|480|270|0']);
    expect(down.ghostClick).toBe(true);
    expect(st.heldButtons.has(0)).toBe(true);

    const drag = planDesktopPointerCommands(
      { t: 'mm', x: 0.3, y: 0.3 },
      display,
      st,
      true,
    );
    expect(drag.commands).toEqual(['M|576|324']);
    expect(drag.ghostMove).toEqual({ x: 576, y: 324 });

    const up = planDesktopPointerCommands(
      { t: 'mu', b: 0, x: 0.3, y: 0.3 },
      display,
      st,
      true,
    );
    expect(up.commands).toEqual(['IU|576|324|0']);
    expect(st.heldButtons.size).toBe(0);

    // 4. Direct mode emits direct Win32 M / D / U / W
    const directMove = planDesktopPointerCommands(
      { t: 'mm', x: 0.5, y: 0.5 },
      display,
      st,
      false,
    );
    expect(directMove.commands).toEqual(['M|960|540']);
    expect(directMove.ghostMove).toBeUndefined();
  });

  it('persists independentCursor toggle (default true) and compiles Win32 helper cleanly', async () => {
    const dir = makeTempDir();
    const storagePath = path.join(dir, 'naveasy-remote.json');
    const mgr1 = new RemoteManager({ storagePath });
    expect(mgr1.getPublicState().independentCursor).toBe(true);
    expect(mgr1.isIndependentCursorEnabled()).toBe(true);

    const validated = validateRemoteConfigUpdate({ independentCursor: false });
    expect(validated.ok).toBe(true);

    mgr1.updateConfig({ independentCursor: false });
    expect(mgr1.getPublicState().independentCursor).toBe(false);

    // Reload from disk to verify persistence
    const mgr2 = new RemoteManager({ storagePath });
    expect(mgr2.getPublicState().independentCursor).toBe(false);

    if (process.platform === 'win32') {
      const ctrl = new Win32InputController();
      expect(ctrl.ensureStarted()).toBe(true);
      // Wait briefly for C# Add-Type compilation to emit READY without throwing
      const ready = await new Promise<boolean>((resolve) => {
        const proc = (ctrl as unknown as { proc?: { stdout?: NodeJS.ReadableStream } }).proc;
        if (!proc?.stdout) {
          resolve(false);
          return;
        }
        let buf = '';
        const timer = setTimeout(() => resolve(false), 12000);
        proc.stdout.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          if (buf.includes('READY')) {
            clearTimeout(timer);
            resolve(true);
          }
        });
      });
      ctrl.dispose();
      expect(ready).toBe(true);
    }
  }, 15000);

  it('auto-migrates deprecated legacy Railway relay URL in persisted config and savedPeers while preserving custom relays', () => {
    const dir = makeTempDir();
    const storagePath = path.join(dir, 'naveasy-remote.json');
    const legacyRelay = LEGACY_REMOTE_RELAY_URLS[0];
    expect(legacyRelay).toBe('https://relay-production-bb2f58fd.up.railway.app');

    fs.writeFileSync(
      storagePath,
      JSON.stringify(
        {
          deviceId: '123456789',
          deviceName: 'Legacy-PC',
          relayUrl: `${legacyRelay}/`,
          hostEnabled: true,
          independentCursor: true,
          passwordSalt: '0123456789abcdef',
          passwordKeyHex: 'a'.repeat(64),
          savedPeers: [
            {
              id: 'peer-legacy',
              deviceId: '987654321',
              label: 'Escritorio',
              relayUrl: legacyRelay,
              createdAt: 1700000000000,
            },
            {
              id: 'peer-custom',
              deviceId: '555666777',
              label: 'Servidor Privado',
              relayUrl: 'https://relay.empresa.local:8443',
              createdAt: 1700000000001,
            },
          ],
        },
        null,
        2,
      ),
      'utf8',
    );

    const mgr = new RemoteManager({
      storagePath,
      defaultRelayUrl: DEFAULT_REMOTE_RELAY_URL,
      deprecatedRelayUrls: LEGACY_REMOTE_RELAY_URLS,
    });

    const snap = mgr.getPublicState();
    expect(snap.relayUrl).toBe(DEFAULT_REMOTE_RELAY_URL);
    expect(snap.savedPeers).toHaveLength(2);
    expect(snap.savedPeers[0].relayUrl).toBe(DEFAULT_REMOTE_RELAY_URL);
    expect(snap.savedPeers[1].relayUrl).toBe('https://relay.empresa.local:8443');

    // Verify migration was persisted back to disk
    const persisted = JSON.parse(fs.readFileSync(storagePath, 'utf8')) as {
      relayUrl: string;
      savedPeers: Array<{ relayUrl?: string }>;
    };
    expect(persisted.relayUrl).toBe(DEFAULT_REMOTE_RELAY_URL);
    expect(persisted.savedPeers[0].relayUrl).toBe(DEFAULT_REMOTE_RELAY_URL);
    expect(persisted.savedPeers[1].relayUrl).toBe(
      'https://relay.empresa.local:8443',
    );

    // Custom host relay URLs must never be overwritten
    const customPath = path.join(dir, 'custom-remote.json');
    fs.writeFileSync(
      customPath,
      JSON.stringify({
        deviceId: '222333444',
        deviceName: 'Custom-PC',
        relayUrl: 'http://192.168.1.50:8787',
        hostEnabled: false,
        savedPeers: [],
      }),
      'utf8',
    );
    const customMgr = new RemoteManager({
      storagePath: customPath,
      defaultRelayUrl: DEFAULT_REMOTE_RELAY_URL,
      deprecatedRelayUrls: LEGACY_REMOTE_RELAY_URLS,
    });
    expect(customMgr.getPublicState().relayUrl).toBe('http://192.168.1.50:8787');
  });

  it('normalizes relay URLs, parses pasted web links, and builds legacy fallback candidates only for default relay', () => {
    expect(
      normalizeRelayHttpUrl(
        'https://relay-production-03c9d334.up.railway.app/?id=897408236',
      ),
    ).toBe('https://relay-production-03c9d334.up.railway.app');
    expect(normalizeRelayHttpUrl('192.168.0.15:8787/ws')).toBe(
      'http://192.168.0.15:8787',
    );
    expect(normalizeRelayHttpUrl('javascript:alert(1)')).toBe('');
    expect(
      relayHttpToWsBase(
        'https://relay-production-03c9d334.up.railway.app/?id=897408236',
      ),
    ).toBe('wss://relay-production-03c9d334.up.railway.app');
    expect(relayHttpToWsBase('http://192.168.0.15:8787/')).toBe(
      'ws://192.168.0.15:8787',
    );

    expect(
      parseRemoteWebLink(
        'https://relay-production-bb2f58fd.up.railway.app/?id=897408236',
      ),
    ).toEqual({
      relayUrl: 'https://relay-production-bb2f58fd.up.railway.app',
      deviceId: '897408236',
    });
    expect(parseRemoteWebLink('897 408 236')).toBeNull();

    // Default relay gets legacy relay as transparent fallback
    expect(buildControllerRelayCandidates(DEFAULT_REMOTE_RELAY_URL)).toEqual([
      DEFAULT_REMOTE_RELAY_URL,
      ...LEGACY_REMOTE_RELAY_URLS,
    ]);
    // Explicit legacy or custom/LAN relay never falls back to another server
    expect(
      buildControllerRelayCandidates(LEGACY_REMOTE_RELAY_URLS[0]),
    ).toEqual([LEGACY_REMOTE_RELAY_URLS[0]]);
    expect(
      buildControllerRelayCandidates('http://192.168.1.10:8787'),
    ).toEqual(['http://192.168.1.10:8787']);
  });

  it('tracks session security flags (privacy, blockHostInput, lockOnDisconnect), address book favorites & recent history', () => {
    const dir = makeTempDir();
    const storagePath = path.join(dir, 'naveasy-remote.json');
    const mgr = new RemoteManager({
      storagePath,
      defaultDeviceName: 'Host-AnyDesk',
    });

    // Requires password to enable host (unattended-only)
    expect(() => mgr.updateConfig({ hostEnabled: true })).toThrow(/senha/i);

    mgr.updateConfig({
      password: 'DirectPassword123',
      hostEnabled: true,
    });

    const ch = mgr.createChallenge('rs-direct-1', 'Suporte TI');
    const key = derivePasswordKeyHex('DirectPassword123', ch.salt, ch.iterations);
    const proof = computeChallengeHmacHex(key, ch.nonce);
    const verified = mgr.verifyChallenge('rs-direct-1', proof, 'Suporte TI');
    expect(verified.ok).toBe(true);
    expect(mgr.isSessionAuthorized('rs-direct-1')).toBe(true);

    // Session security flags
    mgr.setSessionFlags('rs-direct-1', {
      privacyActive: true,
      hostInputBlocked: true,
      lockOnDisconnect: true,
    });
    expect(mgr.hasAnyPrivacyActive()).toBe(true);
    expect(mgr.hasAnyHostInputBlocked()).toBe(true);

    mgr.clearAllPrivacyFlags();
    expect(mgr.hasAnyPrivacyActive()).toBe(false);

    // Address book favorites + groups + recent sessions
    let snap = mgr.savePeer({
      deviceId: '555 444 333',
      label: 'Servidor Financeiro',
      group: 'Servidores',
      favorite: true,
    });
    expect(snap.savedPeers[0].favorite).toBe(true);
    expect(snap.savedPeers[0].group).toBe('Servidores');

    snap = mgr.toggleFavoritePeer(snap.savedPeers[0].id);
    expect(snap.savedPeers[0].favorite).toBe(false);

    // Ending session records incoming history & returns lockOnDisconnect flag
    const ended = mgr.endSession('rs-direct-1');
    expect(ended?.lockOnDisconnect).toBe(true);
    expect(mgr.getPublicState().recentSessions.length).toBeGreaterThanOrEqual(1);
    expect(mgr.getPublicState().recentSessions[0].direction).toBe('incoming');

    // Reload from disk to verify persistence of savedPeers & recentSessions
    const mgr2 = new RemoteManager({ storagePath });
    const reloaded = mgr2.getPublicState();
    expect(reloaded.savedPeers[0].group).toBe('Servidores');
    expect(reloaded.recentSessions.length).toBeGreaterThanOrEqual(1);
  });

  it('safely lists directories, creates folders, transfers chunks (upload/download), and rejects path traversal in RemoteFileTransferManager', () => {
    const dir = makeTempDir();
    const ft = new RemoteFileTransferManager();

    // Sanitization checks
    expect(sanitizeRemoteFileName('report.pdf')).toBe('report.pdf');
    expect(sanitizeRemoteFileName('../evil.exe')).toBe('evil.exe');
    expect(sanitizeRemoteFileName('..')).toBeNull();
    expect(sanitizeRemoteFileName('bad:name?.txt')).toBeNull();

    // Create subfolder
    const mk = ft.createDirectory(dir, 'Documentos_Teste');
    expect(mk.ok).toBe(true);
    expect(mk.createdPath).toBeTruthy();

    // Reject invalid folder name
    expect(ft.createDirectory(dir, 'bad|name').ok).toBe(false);

    // Upload file in 2 chunks
    const payload = Buffer.from('Hello AnyDesk-style NavEasy Remote File Transfer! '.repeat(50), 'utf8');
    const half = Math.floor(payload.length / 2);
    const w1 = ft.writeUploadChunk({
      sessionId: 'rs-ft-1',
      transferId: 'ul-1',
      targetDir: mk.createdPath!,
      fileName: 'notes.txt',
      offset: 0,
      dataBase64: payload.subarray(0, half).toString('base64'),
      totalSize: payload.length,
      done: false,
    });
    expect(w1.ok).toBe(true);

    const w2 = ft.writeUploadChunk({
      sessionId: 'rs-ft-1',
      transferId: 'ul-1',
      targetDir: mk.createdPath!,
      fileName: 'notes.txt',
      offset: half,
      dataBase64: payload.subarray(half).toString('base64'),
      totalSize: payload.length,
      done: true,
    });
    expect(w2.ok).toBe(true);
    expect(w2.savedPath).toBeTruthy();

    // List directory sees folder and uploaded file
    const listing = ft.listDirectory(mk.createdPath!);
    expect(listing.ok).toBe(true);
    expect(listing.entries).toHaveLength(1);
    expect(listing.entries[0].name).toBe('notes.txt');
    expect(listing.entries[0].size).toBe(payload.length);

    // Download file back in chunks and verify exact byte match
    const chunks: Buffer[] = [];
    let offset = 0;
    while (true) {
      const r = ft.readFileChunk(w2.savedPath!, offset, 256);
      expect(r.ok).toBe(true);
      if (r.dataBase64) {
        const b = Buffer.from(r.dataBase64, 'base64');
        chunks.push(b);
        offset += b.length;
      }
      if (r.eof) break;
    }
    expect(Buffer.concat(chunks).equals(payload)).toBe(true);

    // Uploading same filename auto-suffixes (1) without clobbering existing file
    const wDup = ft.writeUploadChunk({
      sessionId: 'rs-ft-1',
      transferId: 'ul-2',
      targetDir: mk.createdPath!,
      fileName: 'notes.txt',
      offset: 0,
      dataBase64: Buffer.from('v2').toString('base64'),
      totalSize: 2,
      done: true,
    });
    expect(wDup.ok).toBe(true);
    expect(wDup.savedPath).toContain('notes (1).txt');

    // Cancel partial upload removes temp .part file cleanly
    ft.writeUploadChunk({
      sessionId: 'rs-ft-1',
      transferId: 'ul-cancel',
      targetDir: mk.createdPath!,
      fileName: 'partial.bin',
      offset: 0,
      dataBase64: Buffer.from('abc').toString('base64'),
      totalSize: 100,
      done: false,
    });
    expect(ft.cancelUpload('rs-ft-1', 'ul-cancel')).toBe(true);
    const remainingFiles = fs.readdirSync(mk.createdPath!);
    expect(remainingFiles.some((f) => f.endsWith('.part'))).toBe(false);
    ft.dispose();
  });

  it('validates new AnyDesk IPC payloads (system actions, whiteboard strokes, combos) and collects system info', () => {
    expect(validateRemoteSystemAction('lock-workstation').ok).toBe(true);
    expect(validateRemoteSystemAction('open-task-manager').ok).toBe(true);
    expect(validateRemoteSystemAction('restart-pc').ok).toBe(true);
    expect(validateRemoteSystemAction('format-disk').ok).toBe(false);

    expect(
      validateRemoteInputPayload({
        sessionId: 'rs-1234',
        sourceId: 'screen:0:0',
        event: { t: 'combo', combo: 'ctrl+shift+esc' },
      }).ok,
    ).toBe(true);
    expect(
      validateRemoteInputPayload({
        sessionId: 'rs-1234',
        sourceId: 'screen:0:0',
        event: { t: 'combo', combo: 'win+l' },
      }).ok,
    ).toBe(true);

    expect(
      validateRemoteWhiteboardStroke({
        id: 'wb-1',
        tool: 'arrow',
        color: '#ef4444',
        width: 4,
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.8, y: 0.7 },
        ],
      }).ok,
    ).toBe(true);
    expect(
      validateRemoteWhiteboardStroke({
        id: 'wb-bad',
        tool: 'arrow',
        color: 'javascript:alert(1)',
        width: 4,
        points: [{ x: 0.1, y: 0.2 }],
      }).ok,
    ).toBe(false);

    const sysInfo = collectRemoteSystemInfo(2);
    expect(sysInfo.hostname.length).toBeGreaterThan(0);
    expect(sysInfo.cpuCores).toBeGreaterThanOrEqual(1);
    expect(sysInfo.totalMemBytes).toBeGreaterThan(0);
    expect(sysInfo.displaysCount).toBe(2);
  });

  it('tunes SDP safely ONLY on real video codecs (never RTX/RED) with mobile vs desktop profiles and frame diff', () => {
    const mobileAuto = resolveRemoteStreamProfile('auto', 'mobile');
    const desktopAuto = resolveRemoteStreamProfile('auto', 'desktop');
    const mobileSpeed = resolveRemoteStreamProfile('speed', 'mobile');
    expect(mobileAuto.startBitrateKbps).toBeLessThan(desktopAuto.startBitrateKbps);
    expect(mobileAuto.maxBitrateKbps).toBeLessThan(desktopAuto.maxBitrateKbps);
    expect(mobileSpeed.scaleResolutionDownBy).toBeGreaterThan(1);
    expect(mobileAuto.relayMaxWidth).toBeLessThan(desktopAuto.relayMaxWidth);

    const sampleSdp = [
      'v=0',
      'o=- 1 2 IN IP4 127.0.0.1',
      's=-',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'c=IN IP4 0.0.0.0',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10;useinbandfec=1',
      'm=video 9 UDP/TLS/RTP/SAVPF 96 97 98 99 100',
      'c=IN IP4 0.0.0.0',
      'a=rtpmap:96 VP8/90000',
      'a=rtpmap:97 rtx/90000',
      'a=fmtp:97 apt=96',
      'a=rtpmap:98 VP9/90000',
      'a=fmtp:98 profile-id=0',
      'a=rtpmap:99 rtx/90000',
      'a=fmtp:99 apt=98',
      'a=rtpmap:100 H264/90000',
      'a=fmtp:100 level-asymmetry-allowed=1;packetization-mode=1',
    ].join('\r\n');

    const tuned = tuneVideoSdpForProfile(sampleSdp, mobileAuto)!;
    // Audio fmtp & RTX apt lines must NEVER be touched
    expect(tuned).toContain('a=fmtp:111 minptime=10;useinbandfec=1\r\n');
    expect(tuned).toContain('a=fmtp:97 apt=96\r\n');
    expect(tuned).toContain('a=fmtp:99 apt=98\r\n');
    expect(tuned).not.toMatch(/a=fmtp:97[^\r\n]*x-google-/);
    expect(tuned).not.toMatch(/a=fmtp:99[^\r\n]*x-google-/);
    // Real video codecs (including VP8 without initial fmtp!) receive mobile-friendly bitrates
    expect(tuned).toContain(`b=AS:${mobileAuto.maxBitrateKbps}\r\n`);
    expect(tuned).toContain(
      `a=fmtp:96 x-google-min-bitrate=${mobileAuto.minBitrateKbps};x-google-start-bitrate=${mobileAuto.startBitrateKbps};x-google-max-bitrate=${mobileAuto.maxBitrateKbps}`,
    );
    expect(tuned).toContain(
      `a=fmtp:98 profile-id=0;x-google-min-bitrate=${mobileAuto.minBitrateKbps}`,
    );
    expect(tuned).toContain(
      `a=fmtp:100 level-asymmetry-allowed=1;packetization-mode=1;x-google-min-bitrate=${mobileAuto.minBitrateKbps}`,
    );

    // Frame signature diff helper for static-screen Relay deduplication
    const frameA = new Uint8Array([10, 20, 30, 40]);
    const frameSame = new Uint8Array([10, 20, 30, 40]);
    const frameDiff = new Uint8Array([10, 80, 30, 120]);
    expect(computeFrameSignatureDiff(null, frameA)).toBe(255);
    expect(computeFrameSignatureDiff(frameA, frameSame)).toBe(0);
    expect(computeFrameSignatureDiff(frameA, frameDiff)).toBeGreaterThan(20);
  });

  it('serves mobile-ready web client + PWA manifest + ping/clientProfile on both cloud Relay and Local LAN Relay', async () => {
    const openWs = (url: string) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.addEventListener('open', () => resolve(ws));
        ws.addEventListener('error', (e) => reject(e));
      });
    const nextJson = (ws: WebSocket) =>
      new Promise<Record<string, unknown>>((resolve) => {
        ws.addEventListener(
          'message',
          (ev) => resolve(JSON.parse(String(ev.data))),
          { once: true },
        );
      });

    // 1. Cloud Relay checks (manifest, PWA icons, SW, ping/pong, mobile clientProfile forwarding, valid inline JS)
    const relay = createRelayServer();
    const { port } = await relay.start(0, '127.0.0.1');
    const isValidPng = (buf: Buffer) =>
      buf.length > 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47;
    try {
      const manifestRes = await fetch(`http://127.0.0.1:${port}/manifest.webmanifest`);
      expect(manifestRes.ok).toBe(true);
      expect(manifestRes.headers.get('content-type')).toContain('application/manifest+json');
      const manifest = (await manifestRes.json()) as {
        id: string;
        scope: string;
        start_url: string;
        display: string;
        short_name: string;
        icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
      };
      expect(manifest.id).toBe('/');
      expect(manifest.scope).toBe('/');
      expect(manifest.start_url).toBe('/');
      expect(manifest.display).toBe('standalone');
      expect(manifest.short_name).toBe('NavEasy');
      expect(Array.isArray(manifest.icons)).toBe(true);
      expect(manifest.icons.some((i) => i.sizes === '192x192' && i.purpose === 'any')).toBe(true);
      expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any')).toBe(true);
      expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);

      for (const icon of manifest.icons) {
        const iconRes = await fetch(`http://127.0.0.1:${port}${icon.src}`);
        expect(iconRes.ok).toBe(true);
        expect(iconRes.headers.get('content-type')).toBe('image/png');
        const iconBuf = Buffer.from(await iconRes.arrayBuffer());
        expect(isValidPng(iconBuf)).toBe(true);
      }

      const appleIconRes = await fetch(`http://127.0.0.1:${port}/apple-touch-icon.png`);
      expect(appleIconRes.ok).toBe(true);
      expect(isValidPng(Buffer.from(await appleIconRes.arrayBuffer()))).toBe(true);

      const swRes = await fetch(`http://127.0.0.1:${port}/sw.js`);
      expect(swRes.ok).toBe(true);
      expect(swRes.headers.get('content-type')).toContain('application/javascript');
      expect(swRes.headers.get('service-worker-allowed')).toBe('/');
      const swText = await swRes.text();
      expect(swText).toContain("addEventListener('fetch'");
      expect(() => new Function(swText)).not.toThrow();

      const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
      expect(html).toContain('viewport-fit=cover');
      expect(html).toContain('apple-touch-icon');
      expect(html).toContain("serviceWorker.register('/sw.js'");
      expect(html).toContain('id="pwa-install-btn"');
      expect(html).toContain('id="mobile-dock"');
      expect(html).toContain('id="mobile-keybar"');
      expect(html).toContain('id="virtual-cursor"');
      const scriptMatch = /<script>([\s\S]*?)<\/script>/i.exec(html);
      expect(scriptMatch).toBeTruthy();
      expect(() => new Function(scriptMatch![1])).not.toThrow();

      const hostWs = await openWs(`ws://127.0.0.1:${port}/ws`);
      const regP = nextJson(hostWs);
      hostWs.send(JSON.stringify({ type: 'host-register', deviceId: '777888999', hostName: 'Mobile-Host' }));
      expect((await regP).type).toBe('host-registered');

      // WS ping -> pong RTT support
      const pongP = nextJson(hostWs);
      hostWs.send(JSON.stringify({ type: 'ping', ts: 123456 }));
      expect(await pongP).toEqual({ type: 'pong', ts: 123456 });

      // Mobile clientProfile forwarded to host on auth-request
      const ctrlWs = await openWs(`ws://127.0.0.1:${port}/ws`);
      const authReqP = nextJson(hostWs);
      ctrlWs.send(
        JSON.stringify({
          type: 'controller-connect',
          deviceId: '777888999',
          controllerLabel: 'Celular Web',
          clientProfile: 'mobile',
        }),
      );
      const authReq = await authReqP;
      expect(authReq.type).toBe('auth-request');
      expect(authReq.clientProfile).toBe('mobile');

      ctrlWs.close();
      hostWs.close();
    } finally {
      await relay.stop();
    }

    // 2. Local LAN Relay serves full mobile HTML + manifest + ping/pong
    const lan = new LocalLanRelayServer();
    try {
      const lanUrl = await lan.start(0);
      const lanPort = new URL(lanUrl).port;
      const lanHtmlRes = await fetch(`http://127.0.0.1:${lanPort}/`);
      expect(lanHtmlRes.ok).toBe(true);
      expect(lanHtmlRes.headers.get('content-type')).toContain('text/html');
      const lanHtml = await lanHtmlRes.text();
      expect(lanHtml).toContain('NavEasy Remote');
      expect(lanHtml).toContain('id="mobile-dock"');

      const lanManifestRes = await fetch(`http://127.0.0.1:${lanPort}/manifest.webmanifest`);
      expect(lanManifestRes.ok).toBe(true);
      const lanManifest = (await lanManifestRes.json()) as { icons?: Array<{ src: string }> };
      expect((lanManifest.icons || []).length).toBeGreaterThanOrEqual(4);

      const lanIconRes = await fetch(`http://127.0.0.1:${lanPort}/icons/icon-192.png`);
      expect(lanIconRes.ok).toBe(true);
      expect(lanIconRes.headers.get('content-type')).toBe('image/png');
      expect(isValidPng(Buffer.from(await lanIconRes.arrayBuffer()))).toBe(true);

      const lanSwRes = await fetch(`http://127.0.0.1:${lanPort}/sw.js`);
      expect(lanSwRes.ok).toBe(true);
      expect(lanSwRes.headers.get('content-type')).toContain('application/javascript');

      const lanWs = await openWs(`ws://127.0.0.1:${lanPort}/ws`);
      const lanPongP = nextJson(lanWs);
      lanWs.send(JSON.stringify({ type: 'ping', ts: 98765 }));
      expect(await lanPongP).toEqual({ type: 'pong', ts: 98765 });
      lanWs.close();
    } finally {
      await lan.stop();
    }
  });

  it('generates standards-compliant offline QR code matrices for mobile quick links', () => {
    const url = 'https://relay-production-03c9d334.up.railway.app/?id=897408236';
    const qr = generateQrMatrix(url);
    expect(qr).not.toBeNull();
    expect(qr!.version).toBeGreaterThanOrEqual(4);
    expect(qr!.size).toBe(17 + 4 * qr!.version);

    // Top-left 7x7 finder outer ring and 3x3 center
    expect(qr!.modules[0][0]).toBe(true);
    expect(qr!.modules[0][6]).toBe(true);
    expect(qr!.modules[6][0]).toBe(true);
    expect(qr!.modules[1][1]).toBe(false);
    expect(qr!.modules[3][3]).toBe(true);
    // Top-right & bottom-left finder centers
    expect(qr!.modules[3][qr!.size - 4]).toBe(true);
    expect(qr!.modules[qr!.size - 4][3]).toBe(true);
    // Fixed ISO dark module at (size - 8, 8)
    expect(qr!.modules[qr!.size - 8][8]).toBe(true);
    // Timing pattern alternating on row 6
    expect(qr!.modules[6][8]).toBe(true);
    expect(qr!.modules[6][9]).toBe(false);

    const svg = qrMatrixToSvgPath(qr!, 4);
    expect(svg.viewBoxSize).toBe(qr!.size + 8);
    expect(svg.pathD.startsWith('M')).toBe(true);
    expect(svg.pathD.length).toBeGreaterThan(500);
  });

  it('prioritizes GPU-friendly H.264 Constrained Baseline for low latency, 60fps desktop profiles, and validates fast/modifier-safe inputs', () => {
    const sorted = sortVideoCodecsForLowLatency([
      { mimeType: 'video/VP9', sdpFmtpLine: 'profile-id=0' },
      { mimeType: 'video/rtx', sdpFmtpLine: 'apt=98' },
      { mimeType: 'video/VP8' },
      {
        mimeType: 'video/H264',
        sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f',
      },
      {
        mimeType: 'video/H264',
        sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
      },
      { mimeType: 'video/AV1' },
    ]);
    expect(sorted[0].mimeType).toBe('video/H264');
    expect(sorted[0].sdpFmtpLine).toContain('42e01f');
    expect(sorted[1].mimeType).toBe('video/H264');
    expect(sorted[2].mimeType).toBe('video/VP8');
    expect(sorted.some((c) => c.mimeType === 'video/rtx')).toBe(true);

    const desktopAuto = resolveRemoteStreamProfile('auto', 'desktop');
    expect(desktopAuto.maxFramerate).toBe(60);
    expect(desktopAuto.degradationPreference).toBe('maintain-framerate');

    expect(
      validateRemoteInputPayload({
        sessionId: 'rs-fast-1',
        sourceId: 'screen:0:0',
        event: { t: 'mm', x: 0.25, y: 0.75, q: 12 },
      }),
    ).toEqual({
      ok: true,
      value: {
        sessionId: 'rs-fast-1',
        sourceId: 'screen:0:0',
        event: { t: 'mm', x: 0.25, y: 0.75, q: 12 },
      },
    });

    expect(
      validateRemoteInputPayload({
        sessionId: 'rs-fast-1',
        sourceId: 'screen:0:0',
        event: { t: 'kd', code: 'Digit1', key: '1', mods: 0 },
      }),
    ).toEqual({
      ok: true,
      value: {
        sessionId: 'rs-fast-1',
        sourceId: 'screen:0:0',
        event: { t: 'kd', code: 'Digit1', key: '1', mods: 0 },
      },
    });

    expect(
      validateRemoteInputPayload({
        sessionId: 'rs-fast-1',
        sourceId: 'screen:0:0',
        event: { t: 'rel' },
      }),
    ).toEqual({
      ok: true,
      value: {
        sessionId: 'rs-fast-1',
        sourceId: 'screen:0:0',
        event: { t: 'rel' },
      },
    });
  });
});
