import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import WebSocket from 'ws';
import { createDefaultProjectsConfig } from './defaultProjectsConfig';
import {
  formatEmployeeName,
  isWorkspaceWhitelisted,
  normalizeFsPath,
  resolveFloorForSession,
  summarizeToolCall,
  type ToolCallLike,
  type TowerFloorConfig,
  type TowerProjectsConfig,
} from './floorMatcher';
import type { TowerBridgeCapabilities } from './towerHub';

const MAX_HOOK_BODY_BYTES = 512 * 1024;
const MAX_OFFLINE_QUEUE = 50;

export interface TowerBridgeLocalStatus {
  hookPort: number;
  connected: boolean;
  hooksListening: boolean;
  hooksInstalled: boolean;
  pythonSdkAvailable: boolean;
  conversationService: boolean;
}

export interface TowerBridgeOptions {
  hubWsUrl: string;
  bridgeSecret?: string;
  preferredHookPort?: number;
  dataDir: string;
  projectsConfigPath?: string;
  /** False when paired with the in-process Hub so Hub remains the single disk writer. */
  persistProjectsConfig?: boolean;
  sdkRunnerPath: string;
  hooksFilePath?: string;
  machineName?: string;
  machineId?: string;
  pythonBin?: string;
  skipPythonProbe?: boolean;
  quiet?: boolean;
  onStatusChange?: (status: TowerBridgeLocalStatus) => void;
}

export interface TowerBridgeInstance {
  hookPort: number;
  isConnected: () => boolean;
  isPythonSdkAvailable: () => boolean;
  getStatus: () => TowerBridgeLocalStatus;
  refreshHooksInstalled: () => boolean;
  close: () => Promise<void>;
}

interface SdkWorkerRecord {
  proc: ChildProcess;
  sessionId: string;
  floorIndex: number;
  workspacePath: string;
  name: string;
  role: string;
}

function nowTimeStr(): string {
  return new Date().toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function listenOnLoopback(server: http.Server, port: number): Promise<number> {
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
    server.listen(port, '127.0.0.1');
  });
}

/**
 * Starts the embedded TelTech Tower Local Bridge inside Electron's main process.
 * Encapsulates all state, timers, HTTP hook listener, Hub WebSocket tunnel,
 * and optional Python SDK subprocesses with zero module globals and clean `close()`.
 */
export async function startTowerBridge(
  options: TowerBridgeOptions,
): Promise<TowerBridgeInstance> {
  const dataDir = path.resolve(options.dataDir);
  const projectsConfigPath =
    options.projectsConfigPath || path.join(dataDir, 'tower.projects.json');
  const persistProjectsConfig = options.persistProjectsConfig ?? false;
  const hooksFilePath =
    options.hooksFilePath || path.join(os.homedir(), '.gemini', 'config', 'hooks.json');
  const sdkRunnerPath = options.sdkRunnerPath;
  const hubWsUrl = options.hubWsUrl;
  const bridgeSecret = String(
    options.bridgeSecret !== undefined
      ? options.bridgeSecret
      : process.env.TOWER_BRIDGE_SECRET || '',
  ).trim();
  const preferredHookPort = options.preferredHookPort ?? 4180;
  const quiet = Boolean(options.quiet);

  const logWarn = (...args: unknown[]) => {
    if (!quiet) console.warn(...args);
  };
  const logErr = (...args: unknown[]) => {
    if (!quiet) console.error(...args);
  };

  function loadProjectsConfig(): TowerProjectsConfig {
    try {
      if (fs.existsSync(projectsConfigPath)) {
        const parsed = JSON.parse(
          fs.readFileSync(projectsConfigPath, 'utf-8'),
        ) as Partial<TowerProjectsConfig>;
        if (parsed && Array.isArray(parsed.floors)) {
          return {
            version: Number(parsed.version || 1),
            machineName: String(
              parsed.machineName || options.machineName || os.hostname(),
            ),
            updatedAt: parsed.updatedAt,
            floors: parsed.floors,
          };
        }
      }
    } catch {
      // Fall back to default template
    }
    return createDefaultProjectsConfig(options.machineName);
  }

  function saveProjectsConfig(cfg: TowerProjectsConfig): void {
    if (!persistProjectsConfig) return;
    try {
      fs.mkdirSync(path.dirname(projectsConfigPath), { recursive: true });
      fs.writeFileSync(
        projectsConfigPath,
        `${JSON.stringify(cfg, null, 2)}\n`,
        'utf-8',
      );
    } catch (err) {
      logErr('[TowerBridge] Erro ao salvar tower.projects.json:', err);
    }
  }

  function detectHooksInstalled(): boolean {
    try {
      if (!fs.existsSync(hooksFilePath)) return false;
      const data = JSON.parse(fs.readFileSync(hooksFilePath, 'utf-8')) as Record<
        string,
        { enabled?: boolean } | undefined
      >;
      return Boolean(data['teltech-tower'] && data['teltech-tower']?.enabled !== false);
    } catch {
      return false;
    }
  }

  let pythonCmd: [string, string[]] =
    options.pythonBin || process.env.TOWER_PYTHON_BIN
      ? [String(options.pythonBin || process.env.TOWER_PYTHON_BIN), []]
      : ['python', []];

  function probePythonSdkAsync(): Promise<boolean> {
    if (options.skipPythonProbe) return Promise.resolve(false);
    const explicitBin = options.pythonBin || process.env.TOWER_PYTHON_BIN;
    const candidates: Array<[string, string[]]> = explicitBin
      ? [[explicitBin, []]]
      : [
          ['python', []],
          ['py', ['-3']],
          ['python3', []],
        ];

    return new Promise((resolve) => {
      const tryNext = (idx: number): void => {
        if (closed || idx >= candidates.length) {
          resolve(false);
          return;
        }
        const [bin, prefix] = candidates[idx];
        execFile(
          bin,
          [...prefix, '-c', 'import google.antigravity'],
          { timeout: 3000, windowsHide: true },
          (err) => {
            if (closed) {
              resolve(false);
              return;
            }
            if (!err) {
              pythonCmd = [bin, prefix];
              resolve(true);
            } else {
              tryNext(idx + 1);
            }
          },
        );
      };
      tryNext(0);
    });
  }

  let projectsConfig: TowerProjectsConfig = loadProjectsConfig();
  const machineName =
    options.machineName ||
    process.env.TOWER_MACHINE_NAME ||
    projectsConfig.machineName ||
    os.hostname();
  const safeUser = (() => {
    try {
      return os.userInfo().username;
    } catch {
      return 'user';
    }
  })();
  const machineId = (
    options.machineId ||
    process.env.TOWER_MACHINE_ID ||
    `${os.hostname()}-${safeUser}`
  )
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-');

  const capabilities: TowerBridgeCapabilities = {
    hooksListening: false,
    hooksInstalled: detectHooksInstalled(),
    conversationService: Boolean(
      process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN,
    ),
    pythonSdk: false,
    hookPort: preferredHookPort,
  };

  let closed = false;
  let hubWs: WebSocket | null = null;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  const offlineQueue: unknown[] = [];
  const sdkWorkers = new Map<string, SdkWorkerRecord>();

  function getStatus(): TowerBridgeLocalStatus {
    return {
      hookPort: capabilities.hookPort,
      connected: Boolean(hubWs && hubWs.readyState === WebSocket.OPEN),
      hooksListening: capabilities.hooksListening,
      hooksInstalled: capabilities.hooksInstalled,
      pythonSdkAvailable: capabilities.pythonSdk,
      conversationService: capabilities.conversationService,
    };
  }

  function notifyStatus(): void {
    try {
      options.onStatusChange?.(getStatus());
    } catch {
      // Isolate observer errors
    }
  }

  function sendToHub(msg: unknown, { queueIfOffline = false } = {}): boolean {
    if (hubWs && hubWs.readyState === WebSocket.OPEN) {
      hubWs.send(JSON.stringify(msg));
      return true;
    }
    if (queueIfOffline) {
      offlineQueue.push(msg);
      if (offlineQueue.length > MAX_OFFLINE_QUEUE) {
        offlineQueue.shift();
      }
    }
    return false;
  }

  function flushOfflineQueue(): void {
    if (!hubWs || hubWs.readyState !== WebSocket.OPEN || offlineQueue.length === 0) return;
    const queued = offlineQueue.splice(0, offlineQueue.length);
    for (const msg of queued) {
      hubWs.send(JSON.stringify(msg));
    }
  }

  // === 1. LOCAL HTTP HOOK RECEIVER ===
  const hookServer = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          ok: true,
          machineId,
          machineName,
          hubConnected: hubWs?.readyState === WebSocket.OPEN,
          queuedEvents: offlineQueue.length,
          capabilities,
        }),
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/hook') {
      let raw = '';
      let size = 0;
      let aborted = false;
      req.on('data', (chunk: Buffer) => {
        if (aborted) return;
        size += chunk.length;
        if (size > MAX_HOOK_BODY_BYTES) {
          aborted = true;
          res.statusCode = 413;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
          req.destroy();
          return;
        }
        raw += chunk.toString('utf-8');
      });
      req.on('end', () => {
        if (aborted) return;
        try {
          const payload: unknown = JSON.parse(raw || '{}');
          sendToHub(
            { type: 'hook_event', payload, source: 'hook' },
            { queueIfOffline: true },
          );
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: true }));
        } catch {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false }));
        }
      });
      return;
    }

    res.statusCode = 404;
    res.end('Not found');
  });

  let actualHookPort = preferredHookPort;
  try {
    actualHookPort = await listenOnLoopback(hookServer, preferredHookPort);
    capabilities.hookPort = actualHookPort;
    capabilities.hooksListening = true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EADDRINUSE' && preferredHookPort !== 0) {
      actualHookPort = await listenOnLoopback(hookServer, 0);
      capabilities.hookPort = actualHookPort;
      capabilities.hooksListening = true;
    } else {
      logWarn(
        `[TowerBridge] Aviso ao abrir porta de hooks ${preferredHookPort}:`,
        err instanceof Error ? err.message : String(err),
      );
      capabilities.hooksListening = false;
    }
  }

  // === 2. OPTIONAL ANTIGRAVITY CONVERSATIONSERVICE SYNC ===
  async function callConversationService(
    method: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
    const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
    if (!addr || !csrf) {
      throw new Error(
        'ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN não disponíveis neste terminal.',
      );
    }

    const res = await fetch(`http://${addr}/product.v1.ConversationService/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      throw new Error(`ConversationService/${method} retornou HTTP ${res.status}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async function syncConversationService(): Promise<void> {
    if (
      closed ||
      !capabilities.conversationService ||
      !hubWs ||
      hubWs.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    try {
      const data = await callConversationService('ListConversations', {
        pageSize: 30,
        includeArchived: false,
      });
      const list = Array.isArray(data?.conversations)
        ? (data.conversations as Array<Record<string, unknown>>)
        : [];
      const normalized: Array<Record<string, unknown>> = [];

      for (const conv of list) {
        const id = typeof conv?.id === 'string' ? conv.id : '';
        if (!id) continue;
        const annotations = (conv?.annotations as Record<string, unknown>) || {};
        const state = (conv?.state as Record<string, unknown>) || {};
        const metadata = (conv?.metadata as Record<string, unknown>) || {};
        const title = String(annotations.title || '').trim();
        const summary = String(state.summary || '').trim();
        const runState = String(state.runState || 'RUN_STATE_IDLE');
        const updateTime = String(
          state.updateTime || metadata.createTime || new Date().toISOString(),
        );
        const projectId = String(metadata.projectId || '');
        const tags = [
          ...(Array.isArray(metadata.tags) ? metadata.tags : []),
          ...(Array.isArray(annotations.tags) ? annotations.tags : []),
        ].map((t) => String(t));

        const ageMs = Date.now() - new Date(updateTime).getTime();
        if (runState !== 'RUN_STATE_RUNNING' && ageMs > 30 * 60 * 1000) continue;

        const match = resolveFloorForSession(projectsConfig, {
          projectId,
          text: `${title} ${summary} ${tags.join(' ')}`,
        });
        const floorCfg = match.floor;

        normalized.push({
          id,
          floorIndex: match.floorIndex,
          matchedBy: match.matchedBy,
          workspacePath: floorCfg?.workspacePaths?.[0] || '',
          title: title || summary,
          name: formatEmployeeName(title, summary, id, floorCfg?.shortName),
          role: floorCfg?.defaultRole || `Agente ${floorCfg?.shortName || 'TelTech'}`,
          pose: runState === 'RUN_STATE_RUNNING' ? 'working' : 'idle',
          statusText:
            runState === 'RUN_STATE_RUNNING'
              ? (summary || title || 'Agente Antigravity ativo').slice(0, 42)
              : 'Sessão Antigravity · Aguardando',
          source: 'conversation_service',
          runState,
          machineName,
          machineId,
          updatedAt: updateTime,
        });
      }

      if (normalized.length > 0) {
        sendToHub({ type: 'sessions_sync', sessions: normalized });
      }
    } catch {
      // Keep silent if LS is temporarily unreachable
    }
  }

  // === 3. OPTIONAL PYTHON SDK WORKER MANAGEMENT ===
  function safeWriteStdin(proc: ChildProcess, obj: unknown): boolean {
    try {
      if (proc && !proc.killed && proc.stdin && proc.stdin.writable) {
        proc.stdin.write(`${JSON.stringify(obj)}\n`);
        return true;
      }
    } catch (err) {
      logWarn(
        '[TowerBridge] Falha ao escrever no stdin do worker SDK:',
        err instanceof Error ? err.message : String(err),
      );
    }
    return false;
  }

  function ensureSdkWorker(params: {
    sessionId: string;
    floorCfg: TowerFloorConfig;
    workspacePath: string;
    title: string;
  }): SdkWorkerRecord {
    const { sessionId, floorCfg, workspacePath, title } = params;
    const existing = sdkWorkers.get(sessionId);
    if (existing && !existing.proc.killed && existing.proc.exitCode === null) {
      return existing;
    }

    if (!fs.existsSync(workspacePath)) {
      throw new Error(`A pasta do projeto não existe neste PC: ${workspacePath}`);
    }
    if (!isWorkspaceWhitelisted(projectsConfig, workspacePath)) {
      throw new Error(
        `Pasta não autorizada na whitelist do tower.projects.json: ${workspacePath}`,
      );
    }
    if (!fs.existsSync(sdkRunnerPath)) {
      throw new Error(`Script sdk-runner.py não encontrado em: ${sdkRunnerPath}`);
    }

    const name = formatEmployeeName(title, '', sessionId, floorCfg.shortName);
    const role = floorCfg.defaultRole || `Agente ${floorCfg.shortName}`;

    const [pyBin, pyPrefix] = pythonCmd;
    const proc = spawn(pyBin, [...pyPrefix, '-u', sdkRunnerPath], {
      cwd: workspacePath,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const worker: SdkWorkerRecord = {
      proc,
      sessionId,
      floorIndex: floorCfg.floorIndex,
      workspacePath,
      name,
      role,
    };
    sdkWorkers.set(sessionId, worker);

    proc.on('error', (err) => {
      logErr(`[TowerBridge] Erro ao iniciar Python SDK (${pyBin}):`, err.message);
      sdkWorkers.delete(sessionId);
      sendToHub({
        type: 'session_upsert',
        session: {
          id: sessionId,
          floorIndex: worker.floorIndex,
          matchedBy: 'workspacePath',
          workspacePath: worker.workspacePath,
          name: worker.name,
          role: worker.role,
          pose: 'idle',
          statusText: 'Erro ao abrir Python SDK',
          error: err.message,
          source: 'sdk',
          runState: 'RUN_STATE_IDLE',
          machineName,
          machineId,
          appendEvents: [
            { role: 'system', text: `Erro ao iniciar Python (${pyBin}): ${err.message}` },
          ],
        },
      });
    });

    proc.stdin?.on('error', (err) => {
      logWarn(`[TowerBridge] Erro no stdin do worker ${sessionId}:`, err.message);
    });

    if (proc.stderr) {
      const errRl = readline.createInterface({ input: proc.stderr });
      errRl.on('line', (line) => {
        if (line.trim()) {
          logWarn(`[SDK ${sessionId}] ${line}`);
        }
      });
    }

    if (proc.stdout) {
      const rl = readline.createInterface({ input: proc.stdout });
      rl.on('line', (line) => {
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(line) as Record<string, unknown>;
        } catch {
          return;
        }

        if (evt.type === 'thought') {
          sendToHub({
            type: 'session_upsert',
            session: {
              id: sessionId,
              floorIndex: worker.floorIndex,
              matchedBy: 'workspacePath',
              workspacePath: worker.workspacePath,
              name: worker.name,
              role: worker.role,
              pose: 'thinking',
              statusText: `Pensando: ${String(evt.text || '').slice(0, 34)}`,
              error: '',
              source: 'sdk',
              runState: 'RUN_STATE_RUNNING',
              machineName,
              machineId,
              appendEvents: [{ role: 'thought', text: String(evt.text || '') }],
            },
          });
        } else if (evt.type === 'tool_call') {
          const summary = summarizeToolCall({
            name: typeof evt.name === 'string' ? evt.name : 'tool',
            args:
              evt.args && typeof evt.args === 'object'
                ? (evt.args as Record<string, unknown>)
                : {},
          });
          sendToHub({
            type: 'session_upsert',
            session: {
              id: sessionId,
              floorIndex: worker.floorIndex,
              matchedBy: 'workspacePath',
              workspacePath: worker.workspacePath,
              name: worker.name,
              role: worker.role,
              pose: 'working',
              statusText: summary,
              lastTool: typeof evt.name === 'string' ? evt.name : undefined,
              error: '',
              source: 'sdk',
              runState: 'RUN_STATE_RUNNING',
              machineName,
              machineId,
              appendEvents: [{ role: 'tool', text: summary }],
            },
          });
          sendToHub({
            type: 'activity_event',
            event: {
              floorIndex: worker.floorIndex,
              sessionId,
              agentName: worker.name,
              message: summary,
              kind: 'tool',
            },
          });
        } else if (evt.type === 'reply_delta') {
          sendToHub({
            type: 'session_upsert',
            session: {
              id: sessionId,
              floorIndex: worker.floorIndex,
              matchedBy: 'workspacePath',
              workspacePath: worker.workspacePath,
              name: worker.name,
              role: worker.role,
              pose: 'working',
              statusText: 'Escrevendo resposta...',
              streamingReply: String(evt.text || '').slice(0, 3000),
              source: 'sdk',
              runState: 'RUN_STATE_RUNNING',
              machineName,
              machineId,
            },
          });
        } else if (evt.type === 'reply') {
          sendToHub({
            type: 'session_upsert',
            session: {
              id: sessionId,
              floorIndex: worker.floorIndex,
              matchedBy: 'workspacePath',
              workspacePath: worker.workspacePath,
              name: worker.name,
              role: worker.role,
              pose: 'idle',
              statusText: 'Respondeu · Aguardando',
              lastReply: String(evt.text || '').slice(0, 4000),
              streamingReply: '',
              error: '',
              source: 'sdk',
              runState: 'RUN_STATE_IDLE',
              machineName,
              machineId,
              appendEvents: [
                { role: 'assistant', text: String(evt.text || '').slice(0, 1500) },
              ],
            },
          });
          sendToHub({
            type: 'activity_event',
            event: {
              floorIndex: worker.floorIndex,
              sessionId,
              agentName: worker.name,
              message: 'Tarefa concluída e resposta enviada',
              kind: 'info',
            },
          });
        } else if (evt.type === 'cancelled') {
          sendToHub({
            type: 'session_upsert',
            session: {
              id: sessionId,
              floorIndex: worker.floorIndex,
              matchedBy: 'workspacePath',
              workspacePath: worker.workspacePath,
              name: worker.name,
              role: worker.role,
              pose: 'idle',
              statusText: 'Cancelado pelo usuário',
              streamingReply: '',
              source: 'sdk',
              runState: 'RUN_STATE_IDLE',
              machineName,
              machineId,
              appendEvents: [
                { role: 'system', text: 'Execução cancelada pelo usuário.' },
              ],
            },
          });
          sendToHub({
            type: 'activity_event',
            event: {
              floorIndex: worker.floorIndex,
              sessionId,
              agentName: worker.name,
              message: 'Execução cancelada',
              kind: 'info',
            },
          });
        } else if (evt.type === 'error' || evt.type === 'fatal') {
          sendToHub({
            type: 'session_upsert',
            session: {
              id: sessionId,
              floorIndex: worker.floorIndex,
              matchedBy: 'workspacePath',
              workspacePath: worker.workspacePath,
              name: worker.name,
              role: worker.role,
              pose: 'idle',
              statusText: `Erro: ${String(evt.error || '').slice(0, 32)}`,
              streamingReply: '',
              error: String(evt.error || ''),
              source: 'sdk',
              runState: 'RUN_STATE_IDLE',
              machineName,
              machineId,
              appendEvents: [{ role: 'system', text: `Erro: ${String(evt.error || '')}` }],
            },
          });
          sendToHub({
            type: 'activity_event',
            event: {
              floorIndex: worker.floorIndex,
              sessionId,
              agentName: worker.name,
              message: `Erro: ${String(evt.error || '').slice(0, 100)}`,
              kind: 'error',
            },
          });
        }
      });
    }

    proc.on('exit', () => {
      sdkWorkers.delete(sessionId);
    });

    const systemInstructions = `Você é "${name}" (${role}) atuando no projeto "${floorCfg.name}" em ${workspacePath}. Seja objetivo e responda em português.`;
    safeWriteStdin(proc, { systemInstructions, allowWrite: true });
    return worker;
  }

  // === 4. SAFE TRANSCRIPT TAIL READER & PATH VALIDATOR ===
  function readTranscriptTail(
    transcriptPath: string,
    limit = 30,
  ): Array<{ id: string; role: string; text: string; time: string }> {
    if (!transcriptPath || !fs.existsSync(transcriptPath)) return [];

    const geminiRoot = path.join(os.homedir(), '.gemini');
    const normTarget = normalizeFsPath(transcriptPath);
    const allowed =
      normTarget.startsWith(normalizeFsPath(geminiRoot)) ||
      isWorkspaceWhitelisted(projectsConfig, transcriptPath);
    if (!allowed) return [];

    const raw = fs.readFileSync(transcriptPath, 'utf-8');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim());
    const tail = lines.slice(-80);
    const entries: Array<{ id: string; role: string; text: string; time: string }> = [];

    for (const line of tail) {
      let item: Record<string, unknown>;
      try {
        item = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }

      const time = item.timestamp
        ? new Date(String(item.timestamp)).toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        : nowTimeStr();

      if (item.userInput || item.role === 'user') {
        const txt =
          typeof item.userInput === 'string'
            ? item.userInput
            : String(item.text || item.content || '');
        if (txt) {
          entries.push({
            id: `tr-${entries.length}`,
            role: 'user',
            text: txt.slice(0, 1200),
            time,
          });
        }
      } else if (item.toolCall || item.toolName) {
        const tc =
          item.toolCall && typeof item.toolCall === 'object'
            ? (item.toolCall as ToolCallLike)
            : {
                name: String(item.toolName || ''),
                args:
                  item.args && typeof item.args === 'object'
                    ? (item.args as Record<string, unknown>)
                    : {},
              };
        const summary = summarizeToolCall(tc);
        entries.push({ id: `tr-${entries.length}`, role: 'tool', text: summary, time });
      } else if (
        item.response ||
        item.assistantText ||
        item.role === 'assistant' ||
        item.role === 'model'
      ) {
        const txt = String(
          item.response || item.assistantText || item.text || item.content || '',
        );
        if (txt) {
          entries.push({
            id: `tr-${entries.length}`,
            role: 'assistant',
            text: txt.slice(0, 1500),
            time,
          });
        }
      }
    }

    return entries.slice(-limit);
  }

  function validateLocalPaths(
    paths: string[],
  ): Array<{ path: string; exists: boolean; isDirectory: boolean }> {
    const results: Array<{ path: string; exists: boolean; isDirectory: boolean }> = [];
    for (const p of paths) {
      const clean = String(p || '').trim();
      if (!clean) continue;
      try {
        const stat = fs.statSync(clean);
        results.push({ path: clean, exists: true, isDirectory: stat.isDirectory() });
      } catch {
        results.push({ path: clean, exists: false, isDirectory: false });
      }
    }
    return results;
  }

  // === 5. HANDLE COMMANDS FROM HUB ===
  async function handleDispatchCommand(params: {
    floorIndex: number;
    prompt: string;
    title?: string;
    sessionId?: string;
    executor?: string;
  }): Promise<Record<string, unknown>> {
    const { floorIndex, prompt, title = '', sessionId, executor = 'auto' } = params;
    const floorCfg = projectsConfig.floors.find((f) => f.floorIndex === floorIndex);
    if (!floorCfg) {
      return {
        ok: false,
        error: `Andar ${floorIndex} não configurado em tower.projects.json.`,
      };
    }

    const workspacePath = floorCfg.workspacePaths?.[0] || '';
    const preferSdk =
      executor === 'sdk' ||
      (executor === 'auto' && capabilities.pythonSdk && Boolean(workspacePath));
    const preferConvService =
      executor === 'conversation_service' ||
      (executor === 'auto' && !preferSdk && capabilities.conversationService);

    if (preferSdk) {
      if (!capabilities.pythonSdk) {
        return {
          ok: false,
          error:
            'SDK Python não instalado. Rode `pip install google-antigravity` (detecção automática em até 30s).',
        };
      }
      if (!workspacePath) {
        return {
          ok: false,
          error: `Defina a pasta do projeto no andar ${floorCfg.code} · ${floorCfg.shortName} (botão Projetos no topo).`,
        };
      }

      const sid =
        sessionId && sessionId.startsWith('sdk-')
          ? sessionId
          : `sdk-${floorIndex}-${Date.now().toString(36)}`;
      const worker = ensureSdkWorker({
        sessionId: sid,
        floorCfg,
        workspacePath,
        title: title || prompt.slice(0, 32),
      });

      sendToHub({
        type: 'session_upsert',
        session: {
          id: sid,
          floorIndex,
          matchedBy: 'workspacePath',
          workspacePath,
          title: title || prompt.slice(0, 48),
          name: worker.name,
          role: worker.role,
          pose: 'thinking',
          statusText: `Recebeu: ${prompt.slice(0, 34)}`,
          lastPrompt: prompt,
          streamingReply: '',
          error: '',
          source: 'sdk',
          runState: 'RUN_STATE_RUNNING',
          machineName,
          machineId,
          appendEvents: [{ role: 'user', text: prompt }],
        },
      });
      sendToHub({
        type: 'activity_event',
        event: {
          floorIndex,
          sessionId: sid,
          agentName: worker.name,
          message: `Comando recebido: "${prompt.slice(0, 68)}"`,
          kind: 'command',
        },
      });

      safeWriteStdin(worker.proc, { action: 'chat', prompt });
      return { ok: true, executor: 'sdk', sessionId: sid };
    }

    if (preferConvService && capabilities.conversationService) {
      const projectId = floorCfg.projectId || process.env.ANTIGRAVITY_PROJECT_ID || undefined;
      const convTitle = title || `[${floorCfg.shortName}] ${prompt.slice(0, 40)}`;
      const body: Record<string, unknown> = {
        title: convTitle,
        model: process.env.TOWER_DEFAULT_MODEL || 'flash',
        tags: ['teltech-tower', `floor:${floorIndex}`],
        prompt: [
          {
            text: workspacePath
              ? `[Projeto ${floorCfg.name} | Pasta: ${workspacePath}]\n\n${prompt}`
              : prompt,
          },
        ],
      };
      if (projectId) body.projectId = projectId;

      const created = await callConversationService('CreateConversation', body);
      const conv = created?.conversation as { id?: string } | undefined;
      const cid = conv?.id || `conv-${Date.now().toString(36)}`;

      sendToHub({
        type: 'session_upsert',
        session: {
          id: cid,
          floorIndex,
          matchedBy: projectId ? 'projectId' : 'workspacePath',
          workspacePath,
          title: convTitle,
          name: formatEmployeeName(convTitle, prompt, cid, floorCfg.shortName),
          role: floorCfg.defaultRole || `Agente ${floorCfg.shortName}`,
          pose: 'thinking',
          statusText: `Iniciando: ${prompt.slice(0, 32)}`,
          lastPrompt: prompt,
          error: '',
          source: 'conversation_service',
          runState: 'RUN_STATE_RUNNING',
          machineName,
          machineId,
          appendEvents: [{ role: 'user', text: prompt }],
        },
      });
      sendToHub({
        type: 'activity_event',
        event: {
          floorIndex,
          sessionId: cid,
          agentName: formatEmployeeName(convTitle, prompt, cid, floorCfg.shortName),
          message: `Nova conversa criada no Antigravity: "${prompt.slice(0, 60)}"`,
          kind: 'command',
        },
      });

      return { ok: true, executor: 'conversation_service', sessionId: cid };
    }

    return {
      ok: false,
      error:
        'Nenhum executor de comando ativo no Local Bridge. Instale o SDK (`pip install google-antigravity`) para rodar agentes direto pela Torre, ou inicie o bridge dentro de um terminal do Antigravity. (A observação via Hooks já funciona normalmente!)',
    };
  }

  // === 6. OUTBOUND WEBSOCKET TUNNEL TO HUB ===
  function connectToHub(): void {
    if (closed) return;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    const headers: Record<string, string> = {};
    if (bridgeSecret) {
      headers.Authorization = `Bearer ${bridgeSecret}`;
    }

    const ws = new WebSocket(hubWsUrl, { headers });
    hubWs = ws;

    ws.on('open', () => {
      if (closed) {
        ws.close();
        return;
      }
      reconnectAttempt = 0;
      capabilities.hooksInstalled = detectHooksInstalled();

      sendToHub({
        type: 'bridge_hello',
        machineId,
        machineName,
        capabilities,
        projects: projectsConfig,
      });
      flushOfflineQueue();
      void syncConversationService();
      notifyStatus();
    });

    ws.on('message', async (raw) => {
      if (closed) return;
      let msg: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(raw.toString('utf-8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'update_projects' && msg.projects && typeof msg.projects === 'object') {
        projectsConfig = msg.projects as TowerProjectsConfig;
        saveProjectsConfig(projectsConfig);
        return;
      }

      if (msg.type === 'dismiss_session' && typeof msg.sessionId === 'string') {
        const worker = sdkWorkers.get(msg.sessionId);
        if (worker) {
          safeWriteStdin(worker.proc, { action: 'close' });
          try {
            worker.proc.kill();
          } catch {
            // Ignore kill errors
          }
          sdkWorkers.delete(msg.sessionId);
        }
        return;
      }

      if (msg.type === 'cancel_session' && typeof msg.requestId === 'string') {
        const sid = typeof msg.sessionId === 'string' ? msg.sessionId : '';
        const worker = sdkWorkers.get(sid);
        if (worker) {
          safeWriteStdin(worker.proc, { action: 'cancel' });
          sendToHub({
            type: 'bridge_response',
            requestId: msg.requestId,
            result: { ok: true },
          });
        } else {
          sendToHub({
            type: 'bridge_response',
            requestId: msg.requestId,
            result: { ok: false, error: 'Nenhum worker SDK ativo para cancelar.' },
          });
        }
        return;
      }

      if (msg.type === 'validate_paths' && typeof msg.requestId === 'string') {
        const paths = Array.isArray(msg.paths) ? msg.paths.map((p) => String(p || '')) : [];
        const results = validateLocalPaths(paths);
        sendToHub({
          type: 'bridge_response',
          requestId: msg.requestId,
          result: { ok: true, machineName, results },
        });
        return;
      }

      if (msg.type === 'read_transcript' && typeof msg.requestId === 'string') {
        try {
          const entries = readTranscriptTail(String(msg.transcriptPath || ''));
          sendToHub({
            type: 'bridge_response',
            requestId: msg.requestId,
            result: { ok: true, entries },
          });
        } catch (err) {
          sendToHub({
            type: 'bridge_response',
            requestId: msg.requestId,
            result: {
              ok: false,
              entries: [],
              error: err instanceof Error ? err.message : String(err),
            },
          });
        }
        return;
      }

      if (msg.type === 'dispatch_command' && typeof msg.requestId === 'string') {
        try {
          const result = await handleDispatchCommand({
            floorIndex: Number(msg.floorIndex),
            prompt: String(msg.prompt || ''),
            title: typeof msg.title === 'string' ? msg.title : '',
            sessionId: typeof msg.sessionId === 'string' ? msg.sessionId : undefined,
            executor: typeof msg.executor === 'string' ? msg.executor : 'auto',
          });
          sendToHub({
            type: 'bridge_response',
            requestId: msg.requestId,
            result,
          });
        } catch (err) {
          sendToHub({
            type: 'bridge_response',
            requestId: msg.requestId,
            result: {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            },
          });
        }
      }
    });

    ws.on('close', () => {
      if (hubWs === ws) {
        hubWs = null;
      }
      notifyStatus();
      if (closed) return;
      const delayMs = Math.min(10000, 1000 * Math.pow(1.6, reconnectAttempt++));
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectToHub();
      }, delayMs);
      reconnectTimer.unref();
    });

    ws.on('error', () => {
      // 'close' event handles reconnect cleanly
    });
  }

  // Connect immediately so local bridge is ready in milliseconds, and probe Python SDK in parallel
  connectToHub();
  void probePythonSdkAsync().then((hasSdk) => {
    if (closed) return;
    if (capabilities.pythonSdk !== hasSdk) {
      capabilities.pythonSdk = hasSdk;
      sendToHub({ type: 'bridge_heartbeat', capabilities });
      notifyStatus();
    }
  });

  // Periodic heartbeat + ConversationService sync + periodic SDK re-probe when missing
  let heartbeatTick = 0;
  const heartbeatInterval = setInterval(() => {
    if (closed) return;
    heartbeatTick += 1;
    const prevHooks = capabilities.hooksInstalled;
    const prevSdk = capabilities.pythonSdk;
    capabilities.hooksInstalled = detectHooksInstalled();

    const finishTick = () => {
      if (closed) return;
      sendToHub({ type: 'bridge_heartbeat', capabilities });
      void syncConversationService();
      if (
        prevHooks !== capabilities.hooksInstalled ||
        prevSdk !== capabilities.pythonSdk
      ) {
        notifyStatus();
      }
    };

    if (!capabilities.pythonSdk && heartbeatTick % 5 === 0) {
      void probePythonSdkAsync().then((hasSdk) => {
        capabilities.pythonSdk = hasSdk;
        finishTick();
      });
    } else {
      finishTick();
    }
  }, 6000);
  heartbeatInterval.unref();

  function refreshHooksInstalled(): boolean {
    const installed = detectHooksInstalled();
    capabilities.hooksInstalled = installed;
    sendToHub({ type: 'bridge_heartbeat', capabilities });
    notifyStatus();
    return installed;
  }

  let closePromise: Promise<void> | null = null;
  function close(): Promise<void> {
    if (closePromise) return closePromise;
    closed = true;

    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    clearInterval(heartbeatInterval);

    for (const w of sdkWorkers.values()) {
      try {
        safeWriteStdin(w.proc, { action: 'close' });
        w.proc.kill();
      } catch {
        // Ignore kill errors
      }
    }
    sdkWorkers.clear();

    if (hubWs) {
      const ws = hubWs;
      hubWs = null;
      try {
        ws.close(1000, 'Bridge shutting down');
        ws.terminate();
      } catch {
        // Ignore teardown errors
      }
    }

    closePromise = new Promise<void>((resolve) => {
      if (!hookServer.listening) {
        resolve();
        return;
      }
      (hookServer as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
      hookServer.close(() => resolve());
    });
    return closePromise;
  }

  return {
    hookPort: actualHookPort,
    isConnected: () => Boolean(hubWs && hubWs.readyState === WebSocket.OPEN),
    isPythonSdkAvailable: () => capabilities.pythonSdk,
    getStatus,
    refreshHooksInstalled,
    close,
  };
}
