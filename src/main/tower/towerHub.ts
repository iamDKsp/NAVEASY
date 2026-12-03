import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { createDefaultProjectsConfig } from './defaultProjectsConfig';
import {
  formatEmployeeName,
  resolveFloorForSession,
  summarizeToolCall,
  type FloorMatchedBy,
  type ToolCallLike,
  type TowerProjectsConfig,
} from './floorMatcher';

const UI_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const UI_TOKEN_MAX = 200;
const WS_TICKET_TTL_MS = 30 * 1000; // 30s single-use
const AUTH_WINDOW_MS = 5 * 60 * 1000; // 5m
const AUTH_MAX_FAILURES = 10;

const ALLOWED_LOOPBACK_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export interface TowerBridgeCapabilities {
  hooksListening: boolean;
  hooksInstalled: boolean;
  conversationService: boolean;
  pythonSdk: boolean;
  hookPort: number;
}

export interface TowerConnectedMachine {
  machineId: string;
  machineName: string;
  lastHeartbeatAt: string | null;
  capabilities: TowerBridgeCapabilities;
}

export interface TowerBridgeStatus {
  hubConnected: boolean;
  bridgeOnline: boolean;
  machineName: string;
  lastHeartbeatAt: string | null;
  authRequired: boolean;
  capabilities: TowerBridgeCapabilities;
  connectedMachines: TowerConnectedMachine[];
}

export interface TowerTranscriptEvent {
  id: string;
  role: string;
  text: string;
  time: string;
}

export interface TowerLiveSessionRecord {
  id: string;
  floorIndex: number;
  matchedBy: FloorMatchedBy | string;
  workspacePath: string;
  title: string;
  name: string;
  role: string;
  pose: string;
  statusText: string;
  lastTool?: string;
  lastPrompt?: string;
  lastReply?: string;
  streamingReply?: string;
  error?: string;
  source: string;
  runState: string;
  transcriptPath?: string;
  machineName?: string;
  machineId?: string;
  createdAt: string;
  updatedAt: string;
  recentEvents: TowerTranscriptEvent[];
}

export interface TowerActivityEvent {
  id: string;
  time: string;
  floorIndex: number;
  sessionId?: string;
  agentName: string;
  message: string;
  kind: string;
}

export interface TowerSnapshotPayload {
  type: 'snapshot';
  bridge: TowerBridgeStatus;
  projects: TowerProjectsConfig;
  sessions: TowerLiveSessionRecord[];
  events: TowerActivityEvent[];
}

export interface TowerHubOptions {
  dataDir: string;
  preferredPort?: number;
  host?: string;
  bridgeSecret?: string;
  uiPassword?: string;
  sessionTtlMin?: number;
  machineName?: string;
  quiet?: boolean;
  onBridgeStatusChange?: (status: TowerBridgeStatus) => void;
}

export interface TowerHubInstance {
  server: http.Server;
  port: number;
  host: string;
  baseUrl: string;
  wsUrl: string;
  bridgeWsUrl: string;
  projectsConfigPath: string;
  getSnapshotPayload: () => TowerSnapshotPayload;
  getAggregatedBridgeStatus: () => TowerBridgeStatus;
  close: () => Promise<void>;
}

interface AliveWebSocket extends WebSocket {
  isAlive?: boolean;
}

interface BridgeConnEntry {
  ws: AliveWebSocket;
  machineId: string;
  machineName: string;
  lastHeartbeatAt: string;
  capabilities: TowerBridgeCapabilities;
}

interface PendingBridgeRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  machineId: string;
}

function nowTimeStr(): string {
  return new Date().toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * Constant-time UTF-8 string comparison safe against multibyte length mismatches.
 */
export function safeEqualStr(a: unknown, b: unknown): boolean {
  const bufA = Buffer.from(String(a ?? ''), 'utf-8');
  const bufB = Buffer.from(String(b ?? ''), 'utf-8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getClientIp(req: http.IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function readJsonBody(
  req: http.IncomingMessage,
  maxBytes = 512 * 1024,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    let settled = false;
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        settled = true;
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      raw += chunk.toString('utf-8');
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          resolve(parsed as Record<string, unknown>);
        } else {
          reject(new Error('Invalid JSON object body'));
        }
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

function applyCorsHeaders(req: http.IncomingMessage, res: http.ServerResponse): void {
  const origin = req.headers.origin;
  if (origin === 'null') {
    res.setHeader('Access-Control-Allow-Origin', 'null');
    res.setHeader('Vary', 'Origin');
  } else if (typeof origin === 'string' && ALLOWED_LOOPBACK_ORIGIN_RE.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else if (!origin) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '600');
}

function sendJson(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  applyCorsHeaders(req, res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function parseTimestampMs(iso: unknown): number {
  if (!iso) return 0;
  const ms = Date.parse(String(iso));
  return Number.isFinite(ms) ? ms : 0;
}

function listenOnLoopback(
  server: http.Server,
  host: string,
  port: number,
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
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
    server.listen(port, host);
  });
}

/**
 * Starts a self-contained embedded TelTech Tower Hub HTTP + WebSocket server bound
 * strictly to loopback (`127.0.0.1`), with CORS enabled for Electron `file://` (`Origin: null`)
 * and local dev servers, automatic fallback to an ephemeral port on `EADDRINUSE`,
 * and clean deterministic `close()` teardown.
 */
export async function startTowerHub(options: TowerHubOptions): Promise<TowerHubInstance> {
  const host = options.host || '127.0.0.1';
  const preferredPort = options.preferredPort ?? 4179;
  const dataDir = path.resolve(options.dataDir);
  const projectsConfigPath = path.join(dataDir, 'tower.projects.json');

  const bridgeSecret = String(
    options.bridgeSecret !== undefined
      ? options.bridgeSecret
      : process.env.TOWER_BRIDGE_SECRET || '',
  ).trim();
  const uiPassword = String(
    options.uiPassword !== undefined
      ? options.uiPassword
      : process.env.TOWER_UI_PASSWORD || '',
  ).trim();
  const sessionTtlMs = Math.max(
    60 * 1000,
    Number(options.sessionTtlMin ?? process.env.TOWER_SESSION_TTL_MIN ?? 360) * 60 * 1000,
  );
  const quiet = Boolean(options.quiet);

  const logErr = (...args: unknown[]) => {
    if (!quiet) console.error(...args);
  };

  function saveProjectsConfig(nextConfig: TowerProjectsConfig): boolean {
    try {
      fs.mkdirSync(path.dirname(projectsConfigPath), { recursive: true });
      fs.writeFileSync(
        projectsConfigPath,
        `${JSON.stringify(nextConfig, null, 2)}\n`,
        'utf-8',
      );
      return true;
    } catch (err) {
      logErr('[TowerHub] Failed to persist tower.projects.json:', err);
      return false;
    }
  }

  function loadOrSeedProjectsConfig(): TowerProjectsConfig {
    try {
      if (fs.existsSync(projectsConfigPath)) {
        const raw = fs.readFileSync(projectsConfigPath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<TowerProjectsConfig>;
        if (parsed && Array.isArray(parsed.floors) && parsed.floors.length > 0) {
          return {
            version: Number(parsed.version || 1),
            machineName: String(
              parsed.machineName || options.machineName || 'TELTECH-LOCAL-PC',
            ),
            updatedAt: parsed.updatedAt || undefined,
            floors: parsed.floors,
          };
        }
      }
    } catch (err) {
      logErr(
        '[TowerHub] Failed to read tower.projects.json, seeding defaults:',
        err instanceof Error ? err.message : String(err),
      );
    }

    const seeded = createDefaultProjectsConfig(options.machineName);
    saveProjectsConfig(seeded);
    return seeded;
  }

  // === IN-MEMORY HUB STATE ===
  let projectsConfig: TowerProjectsConfig = loadOrSeedProjectsConfig();
  const sessions = new Map<string, TowerLiveSessionRecord>();
  const activityEvents: TowerActivityEvent[] = [];
  let eventSeq = 1;

  const bridges = new Map<string, BridgeConnEntry>();
  const uiClients = new Set<AliveWebSocket>();
  const validUiTokens = new Map<string, number>();
  const wsTickets = new Map<string, number>();
  const authFailures = new Map<string, { count: number; resetAt: number }>();
  const pendingBridgeRequests = new Map<string, PendingBridgeRequest>();
  const scheduledTimers = new Set<ReturnType<typeof setTimeout>>();
  let closed = false;

  function defaultCapabilities(): TowerBridgeCapabilities {
    return {
      hooksListening: false,
      hooksInstalled: false,
      conversationService: false,
      pythonSdk: false,
      hookPort: 4180,
    };
  }

  function getAggregatedBridgeStatus(): TowerBridgeStatus {
    const active = Array.from(bridges.values()).filter(
      (b) => b.ws.readyState === WebSocket.OPEN,
    );
    const caps = defaultCapabilities();
    let latestHeartbeat: string | null = null;
    const connectedMachines: TowerConnectedMachine[] = [];

    for (const b of active) {
      caps.hooksListening = caps.hooksListening || Boolean(b.capabilities?.hooksListening);
      caps.hooksInstalled = caps.hooksInstalled || Boolean(b.capabilities?.hooksInstalled);
      caps.conversationService =
        caps.conversationService || Boolean(b.capabilities?.conversationService);
      caps.pythonSdk = caps.pythonSdk || Boolean(b.capabilities?.pythonSdk);
      if (b.capabilities?.hookPort) caps.hookPort = b.capabilities.hookPort;

      if (b.lastHeartbeatAt && (!latestHeartbeat || b.lastHeartbeatAt > latestHeartbeat)) {
        latestHeartbeat = b.lastHeartbeatAt;
      }
      connectedMachines.push({
        machineId: b.machineId,
        machineName: b.machineName,
        lastHeartbeatAt: b.lastHeartbeatAt,
        capabilities: { ...defaultCapabilities(), ...(b.capabilities || {}) },
      });
    }

    const machineName =
      connectedMachines.length === 0
        ? projectsConfig.machineName || 'Estação Local'
        : connectedMachines.length === 1
          ? connectedMachines[0].machineName
          : `${connectedMachines.length} PCs (${connectedMachines.map((m) => m.machineName).join(' + ')})`;

    return {
      hubConnected: true,
      bridgeOnline: connectedMachines.length > 0,
      machineName,
      lastHeartbeatAt: latestHeartbeat,
      authRequired: Boolean(uiPassword),
      capabilities: caps,
      connectedMachines,
    };
  }

  function notifyBridgeStatus(): void {
    try {
      options.onBridgeStatusChange?.(getAggregatedBridgeStatus());
    } catch {
      // Isolate observer errors
    }
  }

  function pickBridge(opts: {
    machineId?: string;
    machineName?: string;
    sessionId?: string;
    preferExecutor?: string;
  } = {}): BridgeConnEntry | null {
    const active = Array.from(bridges.values()).filter(
      (b) => b.ws.readyState === WebSocket.OPEN,
    );
    if (active.length === 0) return null;

    if (opts.sessionId) {
      const sess = sessions.get(opts.sessionId);
      if (sess?.machineId) {
        const owner = bridges.get(sess.machineId);
        if (owner && owner.ws.readyState === WebSocket.OPEN) return owner;
      }
      if (sess?.machineName) {
        const byName = active.find((b) => b.machineName === sess.machineName);
        if (byName) return byName;
      }
    }

    if (opts.machineId) {
      const exact = bridges.get(opts.machineId);
      if (exact && exact.ws.readyState === WebSocket.OPEN) return exact;
    }

    if (opts.machineName) {
      const targetName = opts.machineName.toLowerCase();
      const byName = active.find((b) => b.machineName.toLowerCase() === targetName);
      if (byName) return byName;
    }

    if (opts.preferExecutor === 'sdk') {
      const withSdk = active.find((b) => b.capabilities?.pythonSdk);
      if (withSdk) return withSdk;
    } else if (opts.preferExecutor === 'conversation_service') {
      const withCs = active.find((b) => b.capabilities?.conversationService);
      if (withCs) return withCs;
    } else {
      const capable = active.find(
        (b) => b.capabilities?.pythonSdk || b.capabilities?.conversationService,
      );
      if (capable) return capable;
    }

    return active[0];
  }

  function broadcastToAllBridges(payload: unknown): void {
    const encoded = JSON.stringify(payload);
    for (const b of bridges.values()) {
      if (b.ws.readyState === WebSocket.OPEN) {
        b.ws.send(encoded);
      }
    }
  }

  function broadcastToUi(payload: unknown): void {
    const encoded = JSON.stringify(payload);
    for (const ws of uiClients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(encoded);
      }
    }
  }

  function getSnapshotPayload(): TowerSnapshotPayload {
    const sortedSessions = Array.from(sessions.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
    return {
      type: 'snapshot',
      bridge: getAggregatedBridgeStatus(),
      projects: projectsConfig,
      sessions: sortedSessions,
      events: activityEvents.slice(0, 40),
    };
  }

  function broadcastSnapshot(): void {
    broadcastToUi(getSnapshotPayload());
  }

  function pushEvent(input: {
    floorIndex?: number;
    sessionId?: string;
    agentName?: string;
    message?: string;
    kind?: string;
  }): TowerActivityEvent {
    const evt: TowerActivityEvent = {
      id: `hub-evt-${eventSeq++}`,
      time: nowTimeStr(),
      floorIndex:
        typeof input.floorIndex === 'number' && Number.isFinite(input.floorIndex)
          ? input.floorIndex
          : 5,
      sessionId: input.sessionId,
      agentName: input.agentName || 'TelTech Hub',
      message: String(input.message || '').slice(0, 180),
      kind: input.kind || 'info',
    };
    activityEvents.unshift(evt);
    if (activityEvents.length > 80) activityEvents.length = 80;
    broadcastToUi({ type: 'event', event: evt });
    return evt;
  }

  function upsertSession(
    record: Partial<TowerLiveSessionRecord> & {
      id?: string;
      appendEvents?: Array<Partial<TowerTranscriptEvent>>;
    },
  ): TowerLiveSessionRecord | null {
    if (!record || !record.id) return null;
    const existing = sessions.get(record.id);
    const nowIso = new Date().toISOString();
    const merged: TowerLiveSessionRecord = {
      id: record.id,
      floorIndex: record.floorIndex ?? existing?.floorIndex ?? 5,
      matchedBy: record.matchedBy ?? existing?.matchedBy ?? 'default',
      workspacePath: record.workspacePath ?? existing?.workspacePath ?? '',
      title: record.title ?? existing?.title ?? '',
      name: record.name ?? existing?.name ?? 'Agente',
      role: record.role ?? existing?.role ?? 'Agente Antigravity',
      pose: record.pose ?? existing?.pose ?? 'idle',
      statusText: record.statusText ?? existing?.statusText ?? 'Online',
      lastTool: record.lastTool ?? existing?.lastTool,
      lastPrompt: record.lastPrompt ?? existing?.lastPrompt,
      lastReply: record.lastReply !== undefined ? record.lastReply : existing?.lastReply,
      streamingReply:
        record.streamingReply !== undefined
          ? record.streamingReply
          : existing?.streamingReply,
      error: record.error !== undefined ? record.error : existing?.error,
      source: record.source ?? existing?.source ?? 'hook',
      runState: record.runState ?? existing?.runState ?? 'RUN_STATE_IDLE',
      transcriptPath: record.transcriptPath ?? existing?.transcriptPath,
      machineName:
        record.machineName ??
        existing?.machineName ??
        getAggregatedBridgeStatus().machineName,
      machineId: record.machineId ?? existing?.machineId,
      createdAt: existing?.createdAt ?? record.createdAt ?? nowIso,
      updatedAt: record.updatedAt ?? nowIso,
      recentEvents: existing?.recentEvents ? [...existing.recentEvents] : [],
    };

    if (Array.isArray(record.appendEvents) && record.appendEvents.length > 0) {
      for (const item of record.appendEvents) {
        merged.recentEvents.push({
          id:
            item.id ||
            `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: item.role || 'system',
          text: String(item.text || '').slice(0, 1500),
          time: item.time || nowTimeStr(),
        });
      }
      if (merged.recentEvents.length > 50) {
        merged.recentEvents = merged.recentEvents.slice(-50);
      }
    } else if (Array.isArray(record.recentEvents) && record.recentEvents.length > 0) {
      merged.recentEvents = record.recentEvents.slice(-50);
    }

    sessions.set(merged.id, merged);
    broadcastToUi({ type: 'session_upsert', session: merged });
    return merged;
  }

  function ingestHookPayload(
    payload: Record<string, unknown>,
    source = 'hook',
    bridgeMeta: { machineId?: string; machineName?: string } = {},
  ): TowerLiveSessionRecord | null {
    const conversationId = String(payload?.conversationId || '').trim();
    if (!conversationId) return null;

    const workspacePaths = Array.isArray(payload.workspacePaths)
      ? payload.workspacePaths.map((p) => String(p || ''))
      : [];
    const cwd = String(payload.cwd || workspacePaths[0] || '');
    const hookEventName = String(payload.hookEventName || 'SessionStart');
    const lastUserInput = String(payload.lastUserInput || '').trim();
    const title = String(payload.title || '').trim();
    const projectId = String(payload.projectId || '').trim();
    const toolCall =
      payload.toolCall && typeof payload.toolCall === 'object'
        ? (payload.toolCall as ToolCallLike)
        : undefined;
    const payloadError = typeof payload.error === 'string' ? payload.error : '';
    const existing = sessions.get(conversationId);

    const match = resolveFloorForSession(projectsConfig, {
      workspacePaths,
      cwd,
      projectId,
      text: `${title} ${lastUserInput}`,
    });

    const floorCfg = match.floor;
    const name =
      existing?.name && existing.title
        ? existing.name
        : formatEmployeeName(
            title || existing?.title,
            lastUserInput || existing?.lastPrompt,
            conversationId,
            floorCfg?.shortName,
          );

    let pose = existing?.pose || 'idle';
    let runState = existing?.runState || 'RUN_STATE_RUNNING';
    let statusText = existing?.statusText || 'Ativo no andar';
    let eventKind = 'info';
    let eventMessage = '';
    const appendEvents: Array<Partial<TowerTranscriptEvent>> = [];

    if (hookEventName === 'SessionStart') {
      pose = 'idle';
      runState = 'RUN_STATE_RUNNING';
      statusText = 'Conectado ao andar';
      eventMessage = `Sessão iniciada em ${floorCfg?.shortName || `Andar ${match.floorIndex}`}`;
      appendEvents.push({ role: 'system', text: eventMessage });
    } else if (hookEventName === 'PreInvocation') {
      pose = 'thinking';
      runState = 'RUN_STATE_RUNNING';
      statusText = lastUserInput
        ? `Pensando: ${lastUserInput.slice(0, 34)}`
        : 'Planejando próximos passos...';
      eventKind = 'thought';
      eventMessage = lastUserInput
        ? `Prompt: "${lastUserInput.slice(0, 72)}"`
        : 'Raciocinando sobre a tarefa...';
      if (lastUserInput && lastUserInput !== existing?.lastPrompt) {
        appendEvents.push({ role: 'user', text: lastUserInput });
      }
    } else if (hookEventName === 'PreToolUse') {
      pose = 'working';
      runState = 'RUN_STATE_RUNNING';
      statusText = summarizeToolCall(toolCall, '');
      eventKind = 'tool';
      eventMessage = statusText;
      appendEvents.push({ role: 'tool', text: statusText });
    } else if (hookEventName === 'PostToolUse') {
      pose = 'working';
      runState = 'RUN_STATE_RUNNING';
      statusText = summarizeToolCall(toolCall, payloadError);
      eventKind = payloadError ? 'error' : 'tool';
      const lastEvt = existing?.recentEvents?.[existing.recentEvents.length - 1];
      const isDupSuccess =
        !payloadError && lastEvt?.role === 'tool' && lastEvt.text === statusText;
      if (!isDupSuccess) {
        eventMessage = statusText;
        appendEvents.push({ role: 'tool', text: statusText });
      }
    } else if (hookEventName === 'PostInvocation') {
      pose = 'working';
      runState = 'RUN_STATE_RUNNING';
      statusText = existing?.statusText || 'Processando resposta...';
    } else if (hookEventName === 'Stop') {
      pose = 'idle';
      runState = 'RUN_STATE_IDLE';
      const reason = String(payload.terminationReason || '');
      statusText = payloadError
        ? 'Parou com erro'
        : reason === 'USER_CANCELED'
          ? 'Cancelado pelo usuário'
          : 'Concluído · Aguardando';
      eventKind = payloadError ? 'error' : 'info';
      eventMessage = statusText;
      appendEvents.push({ role: 'system', text: statusText });
    }

    const saved = upsertSession({
      id: conversationId,
      floorIndex: match.floorIndex,
      matchedBy: match.matchedBy,
      workspacePath: cwd || workspacePaths[0] || existing?.workspacePath || '',
      title: title || existing?.title || lastUserInput.slice(0, 48),
      name,
      role: floorCfg?.defaultRole || `Agente ${floorCfg?.shortName || 'TelTech'}`,
      pose,
      statusText,
      lastTool: toolCall?.name || existing?.lastTool,
      lastPrompt: lastUserInput || existing?.lastPrompt,
      error: payloadError,
      source,
      runState,
      transcriptPath:
        typeof payload.transcriptPath === 'string'
          ? payload.transcriptPath
          : existing?.transcriptPath,
      machineName: bridgeMeta.machineName || existing?.machineName,
      machineId: bridgeMeta.machineId || existing?.machineId,
      appendEvents,
    });

    if (eventMessage && saved) {
      pushEvent({
        floorIndex: match.floorIndex,
        sessionId: conversationId,
        agentName: saved.name,
        message: eventMessage,
        kind: eventKind,
      });
    }

    return saved;
  }

  function sendBridgeRequest(
    type: string,
    payload: Record<string, unknown>,
    targetOpts: {
      machineId?: string;
      machineName?: string;
      sessionId?: string;
      preferExecutor?: string;
    } = {},
    timeoutMs = 12000,
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const target = pickBridge(targetOpts);
      if (!target || target.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('Estação local (Local Bridge) está offline.'));
        return;
      }
      const requestId = `req-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const timer = setTimeout(() => {
        pendingBridgeRequests.delete(requestId);
        reject(new Error('Timeout aguardando resposta da estação local.'));
      }, timeoutMs);
      timer.unref();

      pendingBridgeRequests.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
        machineId: target.machineId,
      });
      target.ws.send(JSON.stringify({ type, requestId, ...payload }));
    });
  }

  function issueUiToken(): string {
    const now = Date.now();
    for (const [tok, exp] of validUiTokens.entries()) {
      if (exp <= now) validUiTokens.delete(tok);
    }
    if (validUiTokens.size >= UI_TOKEN_MAX) {
      const oldestKey = validUiTokens.keys().next().value;
      if (oldestKey) validUiTokens.delete(oldestKey);
    }
    const token = crypto.randomBytes(24).toString('hex');
    validUiTokens.set(token, now + UI_TOKEN_TTL_MS);
    return token;
  }

  function issueWsTicket(): string {
    const now = Date.now();
    for (const [t, exp] of wsTickets.entries()) {
      if (exp <= now) wsTickets.delete(t);
    }
    const ticket = crypto.randomBytes(20).toString('hex');
    wsTickets.set(ticket, now + WS_TICKET_TTL_MS);
    return ticket;
  }

  function isUiTokenValid(token: string): boolean {
    if (!token) return false;
    const exp = validUiTokens.get(token);
    if (!exp) return false;
    if (exp <= Date.now()) {
      validUiTokens.delete(token);
      return false;
    }
    return true;
  }

  function consumeWsTicket(ticket: string): boolean {
    if (!ticket) return false;
    const exp = wsTickets.get(ticket);
    if (!exp) return false;
    wsTickets.delete(ticket);
    return exp > Date.now();
  }

  function isUiAuthorized(
    req: http.IncomingMessage,
    urlObj: URL,
    { allowWsTicket = false } = {},
  ): boolean {
    if (!uiPassword) return true;
    const auth = req.headers.authorization || '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (isUiTokenValid(bearer)) return true;

    if (allowWsTicket) {
      const ticket = urlObj.searchParams.get('ticket') || '';
      if (consumeWsTicket(ticket)) return true;
    }

    const queryToken = urlObj.searchParams.get('token') || '';
    return isUiTokenValid(queryToken);
  }

  function isBridgeAuthorized(req: http.IncomingMessage, urlObj: URL): boolean {
    if (!bridgeSecret) return true;
    const auth = req.headers.authorization || '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const queryToken = urlObj.searchParams.get('token') || '';
    const candidate = bearer || queryToken;
    return safeEqualStr(candidate, bridgeSecret);
  }

  function checkAuthRateLimit(ip: string): { blocked: boolean; retryAfterSec: number } {
    const now = Date.now();
    const rec = authFailures.get(ip);
    if (!rec || rec.resetAt <= now) {
      authFailures.delete(ip);
      return { blocked: false, retryAfterSec: 0 };
    }
    if (rec.count >= AUTH_MAX_FAILURES) {
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((rec.resetAt - now) / 1000)),
      };
    }
    return { blocked: false, retryAfterSec: 0 };
  }

  function recordAuthFailure(ip: string): void {
    const now = Date.now();
    const rec = authFailures.get(ip);
    if (!rec || rec.resetAt <= now) {
      authFailures.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    } else {
      rec.count += 1;
    }
  }

  function scheduleOwnedTimeout(fn: () => void, delayMs: number): void {
    if (closed) return;
    const t = setTimeout(() => {
      scheduledTimers.delete(t);
      if (!closed) fn();
    }, delayMs);
    t.unref();
    scheduledTimers.add(t);
  }

  // === HTTP SERVER ===
  const server = http.createServer(async (req, res) => {
    applyCorsHeaders(req, res);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    // Healthcheck
    if (req.method === 'GET' && pathname === '/api/health') {
      const status = getAggregatedBridgeStatus();
      sendJson(req, res, 200, {
        ok: true,
        service: 'teltech-tower-hub',
        embedded: true,
        bridgeOnline: status.bridgeOnline,
        machineName: status.machineName,
        connectedMachines: status.connectedMachines.length,
        sessions: sessions.size,
        uptimeSec: Math.round(process.uptime()),
      });
      return;
    }

    // Optional UI Login
    if (req.method === 'POST' && pathname === '/api/tower/auth') {
      if (!uiPassword) {
        sendJson(req, res, 200, { ok: true, authRequired: false, token: '' });
        return;
      }
      const ip = getClientIp(req);
      const limit = checkAuthRateLimit(ip);
      if (limit.blocked) {
        res.setHeader('Retry-After', String(limit.retryAfterSec));
        sendJson(req, res, 429, {
          ok: false,
          error: `Muitas tentativas inválidas. Aguarde ${limit.retryAfterSec}s e tente novamente.`,
        });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const pw = String(body.password || '');
        const ok = safeEqualStr(pw, uiPassword);
        if (!ok) {
          recordAuthFailure(ip);
          sendJson(req, res, 401, { ok: false, error: 'Senha inválida.' });
          return;
        }
        authFailures.delete(ip);
        const token = issueUiToken();
        sendJson(req, res, 200, { ok: true, authRequired: true, token });
      } catch (err) {
        sendJson(req, res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    // Direct hook ingestion endpoint
    if (req.method === 'POST' && pathname === '/api/tower/hook-event') {
      if (!isBridgeAuthorized(req, urlObj)) {
        sendJson(req, res, 401, { ok: false, error: 'Unauthorized' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const saved = ingestHookPayload(body, 'hook');
        sendJson(req, res, 200, { ok: true, session: saved });
      } catch (err) {
        sendJson(req, res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    // Protected UI API routes
    if (pathname.startsWith('/api/tower/')) {
      if (!isUiAuthorized(req, urlObj)) {
        sendJson(req, res, 401, {
          ok: false,
          authRequired: true,
          error: 'Autenticação necessária.',
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tower/ws-ticket') {
        const ticket = uiPassword ? issueWsTicket() : '';
        sendJson(req, res, 200, { ok: true, ticket });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tower/state') {
        sendJson(req, res, 200, getSnapshotPayload());
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tower/projects') {
        try {
          const body = await readJsonBody(req);
          if (!body || !Array.isArray(body.floors)) {
            sendJson(req, res, 400, { ok: false, error: 'Formato inválido de projetos.' });
            return;
          }
          projectsConfig = {
            version: Number(body.version || 1),
            machineName: String(
              body.machineName || projectsConfig.machineName || 'TELTECH-LOCAL-PC',
            ),
            updatedAt: new Date().toISOString(),
            floors: body.floors as TowerProjectsConfig['floors'],
          };
          saveProjectsConfig(projectsConfig);
          broadcastToAllBridges({ type: 'update_projects', projects: projectsConfig });
          broadcastSnapshot();
          sendJson(req, res, 200, { ok: true, projects: projectsConfig });
        } catch (err) {
          sendJson(req, res, 400, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tower/validate-paths') {
        try {
          const body = await readJsonBody(req);
          const paths = Array.isArray(body.paths)
            ? body.paths
                .map((p) => String(p || '').trim())
                .filter(Boolean)
                .slice(0, 60)
            : [];
          const machineName = body.machineName ? String(body.machineName) : undefined;
          const result = await sendBridgeRequest(
            'validate_paths',
            { paths },
            { machineName },
            6000,
          );
          sendJson(req, res, 200, result);
        } catch (err) {
          sendJson(req, res, 503, {
            ok: false,
            results: [],
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tower/command') {
        try {
          const body = await readJsonBody(req);
          const floorIndex = Number(body.floorIndex);
          const prompt = String(body.prompt || '').trim();
          const title = String(body.title || '').trim();
          const sessionId = body.sessionId ? String(body.sessionId) : undefined;
          const machineName = body.machineName ? String(body.machineName) : undefined;
          const executor = String(body.executor || 'auto');

          if (!Number.isFinite(floorIndex) || !prompt) {
            sendJson(req, res, 400, {
              ok: false,
              error: 'Informe o andar e o comando/tarefa.',
            });
            return;
          }

          const result = await sendBridgeRequest(
            'dispatch_command',
            { floorIndex, prompt, title, sessionId, executor },
            {
              sessionId,
              machineName,
              preferExecutor: executor === 'auto' ? undefined : executor,
            },
          );
          sendJson(req, res, 200, result);
        } catch (err) {
          sendJson(req, res, 503, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      if (req.method === 'POST' && pathname.startsWith('/api/tower/cancel/')) {
        const sessionId = decodeURIComponent(
          pathname.slice('/api/tower/cancel/'.length),
        );
        if (!sessionId) {
          sendJson(req, res, 400, { ok: false, error: 'Sessão inválida.' });
          return;
        }
        try {
          const result = await sendBridgeRequest(
            'cancel_session',
            { sessionId },
            { sessionId },
            5000,
          );
          sendJson(req, res, 200, result);
        } catch (err) {
          sendJson(req, res, 503, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/tower/transcript/')) {
        const sessionId = decodeURIComponent(
          pathname.slice('/api/tower/transcript/'.length),
        );
        const existing = sessions.get(sessionId);
        if (!existing) {
          sendJson(req, res, 404, { ok: false, error: 'Sessão não encontrada.' });
          return;
        }
        if (existing.transcriptPath && bridges.size > 0) {
          try {
            const resData = await sendBridgeRequest(
              'read_transcript',
              { sessionId, transcriptPath: existing.transcriptPath },
              { sessionId },
              5000,
            );
            const entries = Array.isArray(resData.entries) ? resData.entries : [];
            sendJson(req, res, 200, {
              ok: true,
              entries: entries.length ? entries : existing.recentEvents,
            });
            return;
          } catch {
            // Fall back to recent events cached in memory
          }
        }
        sendJson(req, res, 200, { ok: true, entries: existing.recentEvents || [] });
        return;
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/tower/sessions/')) {
        const sessionId = decodeURIComponent(
          pathname.slice('/api/tower/sessions/'.length),
        );
        const owner = pickBridge({ sessionId });
        sessions.delete(sessionId);
        if (owner && owner.ws.readyState === WebSocket.OPEN) {
          owner.ws.send(JSON.stringify({ type: 'dismiss_session', sessionId }));
        } else {
          broadcastToAllBridges({ type: 'dismiss_session', sessionId });
        }
        broadcastToUi({ type: 'session_remove', sessionId });
        sendJson(req, res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tower/test-event') {
        try {
          const body = await readJsonBody(req);
          const floorIndex = Number(body.floorIndex ?? 4);
          const floorCfg = projectsConfig.floors.find((f) => f.floorIndex === floorIndex);
          const workspacePath =
            floorCfg?.workspacePaths?.[0] ||
            `simulado/${floorCfg?.shortName || 'projeto'}`;
          const convId =
            (typeof body.conversationId === 'string' && body.conversationId) ||
            `sim-live-${floorIndex}-${Date.now().toString(36).slice(-4)}`;
          const title =
            (typeof body.title === 'string' && body.title) ||
            `Dev ${floorCfg?.shortName || 'TelTech'} #${Math.floor(10 + Math.random() * 89)}`;
          const prompt =
            (typeof body.prompt === 'string' && body.prompt) ||
            `Revisando rotina principal de ${floorCfg?.shortName || 'sistema'}`;

          const saved = ingestHookPayload(
            {
              conversationId: convId,
              workspacePaths: [workspacePath],
              cwd: workspacePath,
              projectId: floorCfg?.projectId || '',
              title,
              lastUserInput: prompt,
              hookEventName: 'PreInvocation',
            },
            'simulated_hook',
          );

          scheduleOwnedTimeout(() => {
            if (!sessions.has(convId)) return;
            ingestHookPayload(
              {
                conversationId: convId,
                workspacePaths: [workspacePath],
                cwd: workspacePath,
                projectId: floorCfg?.projectId || '',
                title,
                lastUserInput: prompt,
                hookEventName: 'PreToolUse',
                toolCall: {
                  name: 'edit_file',
                  args: {
                    Path: `src/${(floorCfg?.shortName || 'core').toLowerCase().replace(/\s+/g, '_')}.ts`,
                  },
                },
              },
              'simulated_hook',
            );
          }, 2000);

          scheduleOwnedTimeout(() => {
            if (!sessions.has(convId)) return;
            ingestHookPayload(
              {
                conversationId: convId,
                workspacePaths: [workspacePath],
                cwd: workspacePath,
                projectId: floorCfg?.projectId || '',
                title,
                lastUserInput: prompt,
                hookEventName: 'PreToolUse',
                toolCall: {
                  name: 'run_command',
                  args: { CommandLine: 'npm run typecheck' },
                },
              },
              'simulated_hook',
            );
          }, 4800);

          scheduleOwnedTimeout(() => {
            if (!sessions.has(convId)) return;
            ingestHookPayload(
              {
                conversationId: convId,
                workspacePaths: [workspacePath],
                cwd: workspacePath,
                projectId: floorCfg?.projectId || '',
                title,
                lastUserInput: prompt,
                hookEventName: 'Stop',
                terminationReason: 'NO_TOOL_CALL',
              },
              'simulated_hook',
            );
          }, 8000);

          sendJson(req, res, 200, { ok: true, session: saved });
        } catch (err) {
          sendJson(req, res, 400, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      sendJson(req, res, 404, { ok: false, error: 'API route not found' });
      return;
    }

    // Embedded API-only mode (serveStatic: false)
    sendJson(req, res, 200, {
      service: 'teltech-tower-hub',
      mode: 'embedded-api-only',
      bridgeOnline: getAggregatedBridgeStatus().bridgeOnline,
      sessions: sessions.size,
    });
  });

  // === WEBSOCKET SERVERS ===
  const uiWss = new WebSocketServer({ noServer: true });
  const bridgeWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (urlObj.pathname === '/ws/ui') {
      if (!isUiAuthorized(req, urlObj, { allowWsTicket: true })) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      uiWss.handleUpgrade(req, socket, head, (ws) => {
        uiWss.emit('connection', ws, req);
      });
      return;
    }

    if (urlObj.pathname === '/ws/bridge') {
      if (!isBridgeAuthorized(req, urlObj)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      bridgeWss.handleUpgrade(req, socket, head, (ws) => {
        bridgeWss.emit('connection', ws, req);
      });
      return;
    }

    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
  });

  uiWss.on('connection', (ws: AliveWebSocket) => {
    uiClients.add(ws);
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.send(JSON.stringify(getSnapshotPayload()));
    ws.on('close', () => {
      uiClients.delete(ws);
    });
  });

  bridgeWss.on('connection', (ws: AliveWebSocket) => {
    let connMachineId = `pc-${crypto.randomBytes(4).toString('hex')}`;
    const connEntry: BridgeConnEntry = {
      ws,
      machineId: connMachineId,
      machineName: projectsConfig.machineName || 'Estação Local',
      lastHeartbeatAt: new Date().toISOString(),
      capabilities: defaultCapabilities(),
    };
    bridges.set(connMachineId, connEntry);
    ws.isAlive = true;

    ws.on('pong', () => {
      ws.isAlive = true;
      connEntry.lastHeartbeatAt = new Date().toISOString();
    });

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(raw.toString('utf-8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'bridge_hello') {
        const nextMachineName = String(
          msg.machineName || projectsConfig.machineName || 'Estação Local',
        ).trim();
        const nextMachineId = String(
          msg.machineId ||
            nextMachineName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') ||
            connMachineId,
        );

        if (nextMachineId !== connMachineId) {
          bridges.delete(connMachineId);
          const prevSame = bridges.get(nextMachineId);
          if (prevSame && prevSame.ws !== ws && prevSame.ws.readyState === WebSocket.OPEN) {
            prevSame.ws.close(1000, 'Replaced by newer connection from same station');
          }
          connMachineId = nextMachineId;
          connEntry.machineId = nextMachineId;
          bridges.set(connMachineId, connEntry);
        }

        connEntry.machineName = nextMachineName;
        connEntry.lastHeartbeatAt = new Date().toISOString();
        if (msg.capabilities && typeof msg.capabilities === 'object') {
          connEntry.capabilities = {
            ...connEntry.capabilities,
            ...(msg.capabilities as Partial<TowerBridgeCapabilities>),
          };
        }

        const incomingProjects = msg.projects as Partial<TowerProjectsConfig> | undefined;
        if (incomingProjects && Array.isArray(incomingProjects.floors)) {
          const hubTs = parseTimestampMs(projectsConfig.updatedAt);
          const bridgeTs = parseTimestampMs(incomingProjects.updatedAt);
          if (
            projectsConfig.floors.length === 0 ||
            (bridgeTs > hubTs && incomingProjects.floors.length > 0)
          ) {
            projectsConfig = {
              version: Number(incomingProjects.version || 1),
              machineName: String(
                incomingProjects.machineName || projectsConfig.machineName,
              ),
              updatedAt: incomingProjects.updatedAt,
              floors: incomingProjects.floors,
            };
            saveProjectsConfig(projectsConfig);
          } else if (hubTs > bridgeTs || projectsConfig.floors.length > 0) {
            ws.send(JSON.stringify({ type: 'update_projects', projects: projectsConfig }));
          }
        } else {
          ws.send(JSON.stringify({ type: 'update_projects', projects: projectsConfig }));
        }

        pushEvent({
          floorIndex: 5,
          agentName: connEntry.machineName,
          message: `Estação "${connEntry.machineName}" conectada ao Hub (túnel ativo)`,
          kind: 'system',
        });
        broadcastSnapshot();
        notifyBridgeStatus();
        return;
      }

      if (msg.type === 'bridge_heartbeat') {
        connEntry.lastHeartbeatAt = new Date().toISOString();
        const prevCaps = JSON.stringify(connEntry.capabilities);
        if (msg.capabilities && typeof msg.capabilities === 'object') {
          connEntry.capabilities = {
            ...connEntry.capabilities,
            ...(msg.capabilities as Partial<TowerBridgeCapabilities>),
          };
        }
        if (JSON.stringify(connEntry.capabilities) !== prevCaps) {
          broadcastSnapshot();
          notifyBridgeStatus();
        }
        return;
      }

      if (msg.type === 'hook_event' && msg.payload && typeof msg.payload === 'object') {
        ingestHookPayload(
          msg.payload as Record<string, unknown>,
          typeof msg.source === 'string' ? msg.source : 'hook',
          {
            machineId: connEntry.machineId,
            machineName: connEntry.machineName,
          },
        );
        return;
      }

      if (msg.type === 'session_upsert' && msg.session && typeof msg.session === 'object') {
        const sess = msg.session as Partial<TowerLiveSessionRecord> & {
          appendEvents?: Array<Partial<TowerTranscriptEvent>>;
        };
        upsertSession({
          ...sess,
          machineId: sess.machineId || connEntry.machineId,
          machineName: sess.machineName || connEntry.machineName,
        });
        return;
      }

      if (msg.type === 'sessions_sync' && Array.isArray(msg.sessions)) {
        for (const rawSess of msg.sessions) {
          if (!rawSess || typeof rawSess !== 'object') continue;
          const s = rawSess as Partial<TowerLiveSessionRecord>;
          upsertSession({
            ...s,
            machineId: s.machineId || connEntry.machineId,
            machineName: s.machineName || connEntry.machineName,
          });
        }
        return;
      }

      if (msg.type === 'session_remove' && typeof msg.sessionId === 'string') {
        sessions.delete(msg.sessionId);
        broadcastToUi({ type: 'session_remove', sessionId: msg.sessionId });
        return;
      }

      if (msg.type === 'activity_event' && msg.event && typeof msg.event === 'object') {
        pushEvent(msg.event as Parameters<typeof pushEvent>[0]);
        return;
      }

      if (msg.type === 'projects_updated' && msg.projects && typeof msg.projects === 'object') {
        const nextProj = msg.projects as TowerProjectsConfig;
        projectsConfig = {
          ...nextProj,
          updatedAt: nextProj.updatedAt || new Date().toISOString(),
        };
        saveProjectsConfig(projectsConfig);
        broadcastSnapshot();
        return;
      }

      if (msg.type === 'bridge_response' && typeof msg.requestId === 'string') {
        const pending = pendingBridgeRequests.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          pendingBridgeRequests.delete(msg.requestId);
          pending.resolve(msg.result);
        }
      }
    });

    ws.on('close', () => {
      const current = bridges.get(connMachineId);
      if (current && current.ws === ws) {
        bridges.delete(connMachineId);
        for (const [reqId, pending] of pendingBridgeRequests.entries()) {
          if (pending.machineId === connMachineId) {
            clearTimeout(pending.timer);
            pending.reject(
              new Error(`Estação "${connEntry.machineName}" desconectou.`),
            );
            pendingBridgeRequests.delete(reqId);
          }
        }
        pushEvent({
          floorIndex: 5,
          agentName: connEntry.machineName,
          message: `Estação "${connEntry.machineName}" desconectada do Hub`,
          kind: 'system',
        });
        broadcastSnapshot();
        notifyBridgeStatus();
      }
    });
  });

  // Keep-alive ping every 25s
  const pingInterval = setInterval(() => {
    for (const ws of uiClients) {
      if (ws.isAlive === false) {
        ws.terminate();
        uiClients.delete(ws);
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
    for (const b of bridges.values()) {
      if (b.ws.readyState !== WebSocket.OPEN) continue;
      if (b.ws.isAlive === false) {
        b.ws.terminate();
      } else {
        b.ws.isAlive = false;
        b.ws.ping();
      }
    }
  }, 25000);
  pingInterval.unref();

  // Auto-prune stale idle sessions & expired auth records every 60s
  const pruneInterval = setInterval(() => {
    const now = Date.now();
    for (const [id, sess] of sessions.entries()) {
      if (sess.runState === 'RUN_STATE_RUNNING') continue;
      const age = now - parseTimestampMs(sess.updatedAt);
      if (age > sessionTtlMs) {
        sessions.delete(id);
        broadcastToUi({ type: 'session_remove', sessionId: id });
      }
    }
    for (const [tok, exp] of validUiTokens.entries()) {
      if (exp <= now) validUiTokens.delete(tok);
    }
    for (const [t, exp] of wsTickets.entries()) {
      if (exp <= now) wsTickets.delete(t);
    }
    for (const [ip, rec] of authFailures.entries()) {
      if (rec.resetAt <= now) authFailures.delete(ip);
    }
  }, 60000);
  pruneInterval.unref();

  let actualPort: number;
  try {
    actualPort = await listenOnLoopback(server, host, preferredPort);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EADDRINUSE' && preferredPort !== 0) {
      actualPort = await listenOnLoopback(server, host, 0);
    } else {
      clearInterval(pingInterval);
      clearInterval(pruneInterval);
      throw err;
    }
  }

  let closePromise: Promise<void> | null = null;
  function close(): Promise<void> {
    if (closePromise) return closePromise;
    closed = true;
    clearInterval(pingInterval);
    clearInterval(pruneInterval);

    for (const t of scheduledTimers) {
      clearTimeout(t);
    }
    scheduledTimers.clear();

    for (const pending of pendingBridgeRequests.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Hub encerrado.'));
    }
    pendingBridgeRequests.clear();

    for (const ws of uiClients) {
      try {
        ws.close(1001, 'Hub shutting down');
        ws.terminate();
      } catch {
        // Ignore teardown errors
      }
    }
    uiClients.clear();

    for (const b of bridges.values()) {
      try {
        b.ws.close(1001, 'Hub shutting down');
        b.ws.terminate();
      } catch {
        // Ignore teardown errors
      }
    }
    bridges.clear();

    uiWss.close();
    bridgeWss.close();

    closePromise = new Promise<void>((resolve) => {
      (server as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
      server.close(() => resolve());
    });
    return closePromise;
  }

  const baseUrl = `http://${host}:${actualPort}`;
  const wsUrl = `ws://${host}:${actualPort}/ws/ui`;
  const bridgeWsUrl = `ws://${host}:${actualPort}/ws/bridge`;

  return {
    server,
    port: actualPort,
    host,
    baseUrl,
    wsUrl,
    bridgeWsUrl,
    projectsConfigPath,
    getSnapshotPayload,
    getAggregatedBridgeStatus,
    close,
  };
}
