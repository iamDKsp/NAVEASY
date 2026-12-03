import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultProjectsConfig } from '../src/main/tower/defaultProjectsConfig';
import {
  formatEmployeeName,
  isPathInside,
  isWorkspaceWhitelisted,
  normalizeFsPath,
  resolveFloorForSession,
  summarizeToolCall,
} from '../src/main/tower/floorMatcher';
import { startTowerBridge, type TowerBridgeInstance } from '../src/main/tower/towerBridge';
import {
  getAntigravityHooksStatus,
  installAntigravityHooks,
  uninstallAntigravityHooks,
} from '../src/main/tower/towerHooks';
import { startTowerHub, type TowerHubInstance } from '../src/main/tower/towerHub';
import { TowerServiceManager } from '../src/main/tower/towerServiceManager';

const REPO_TOWER_RESOURCES_DIR = path.resolve(__dirname, '../resources/tower');

const tempDirs: string[] = [];
const activeClosers: Array<() => Promise<void> | void> = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function listenDummyLoopbackServer(): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200);
      res.end('busy');
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind dummy server'));
        return;
      }
      resolve({ server, port: addr.port });
    });
  });
}

async function waitForCondition(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 5000,
  intervalMs = 40,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

afterEach(async () => {
  while (activeClosers.length > 0) {
    const close = activeClosers.pop();
    if (close) {
      try {
        await close();
      } catch {
        // Ignore cleanup errors
      }
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }
});

describe('createDefaultProjectsConfig', () => {
  it('creates all 5 TelTech floors with empty workspacePaths for public repo safety', () => {
    const cfg = createDefaultProjectsConfig('TEST-HOST');
    expect(cfg.version).toBe(1);
    expect(cfg.machineName).toBe('TEST-HOST');
    expect(cfg.floors).toHaveLength(5);

    expect(cfg.floors.map((f) => f.floorIndex)).toEqual([5, 4, 3, 2, 1]);
    expect(cfg.floors.map((f) => f.code)).toEqual(['05', '04', '03', '02', '01']);
    expect(cfg.floors.map((f) => f.shortName)).toEqual([
      'Sócios',
      'PRATIC PET',
      'PDV ADEGA',
      'PDV LOJISTA',
      'SHARK SYSTEM',
    ]);

    for (const floor of cfg.floors) {
      expect(floor.workspacePaths).toEqual([]);
      expect(floor.projectId).toBe('');
      expect(floor.defaultRole.length).toBeGreaterThan(0);
      expect(floor.keywords.length).toBeGreaterThan(0);
    }
  });
});

describe('floorMatcher', () => {
  it('normalizes filesystem paths and enforces boundary checks in isPathInside', () => {
    expect(normalizeFsPath('E:\\Projects\\MyApp\\')).toBe(
      process.platform === 'win32' ? 'e:/projects/myapp' : 'E:/Projects/MyApp',
    );
    expect(isPathInside('E:\\Projects\\MyApp', 'E:\\Projects\\MyApp')).toBe(true);
    expect(isPathInside('E:\\Projects\\MyApp\\src\\index.ts', 'E:\\Projects\\MyApp')).toBe(true);
    expect(isPathInside('E:\\Projects\\MyApp2\\src', 'E:\\Projects\\MyApp')).toBe(false);
    expect(isPathInside('', 'E:\\Projects\\MyApp')).toBe(false);
  });

  it('resolves floors in priority order: projectId > deepest workspacePath > keyword > default', () => {
    const cfg = createDefaultProjectsConfig('TEST-HOST');
    // Assign projectId on floor 3 and nested workspacePaths on floors 1 and 4
    cfg.floors.find((f) => f.floorIndex === 3)!.projectId = 'proj-adega-001';
    cfg.floors.find((f) => f.floorIndex === 1)!.workspacePaths = ['C:/work/teltech'];
    cfg.floors.find((f) => f.floorIndex === 4)!.workspacePaths = ['C:/work/teltech/pratic-pet'];

    // 1. Explicit projectId takes top priority even if cwd points elsewhere
    const byId = resolveFloorForSession(cfg, {
      projectId: 'proj-adega-001',
      cwd: 'C:/work/teltech/pratic-pet',
    });
    expect(byId.floorIndex).toBe(3);
    expect(byId.matchedBy).toBe('projectId');

    // 2. Deepest workspace path beats parent workspace path
    const byDeepPath = resolveFloorForSession(cfg, {
      cwd: 'C:/work/teltech/pratic-pet/apps/web',
    });
    expect(byDeepPath.floorIndex).toBe(4);
    expect(byDeepPath.matchedBy).toBe('workspacePath');

    const byParentPath = resolveFloorForSession(cfg, { cwd: 'C:/work/teltech/core' });
    expect(byParentPath.floorIndex).toBe(1);
    expect(byParentPath.matchedBy).toBe('workspacePath');

    // 3. Keyword fallback when path is not mapped
    const byKeyword = resolveFloorForSession(cfg, {
      cwd: 'C:/other/random',
      text: 'Ajustando carrinho do PDV Lojista',
    });
    expect(byKeyword.floorIndex).toBe(2);
    expect(byKeyword.matchedBy).toBe('keyword');

    // 4. Default penthouse (floor 5) when nothing matches
    const byDefault = resolveFloorForSession(cfg, {
      cwd: 'C:/unmapped/folder',
      text: 'Reunião geral',
    });
    expect(byDefault.floorIndex).toBe(5);
    expect(byDefault.matchedBy).toBe('default');
  });

  it('checks workspace whitelist accurately', () => {
    const cfg = createDefaultProjectsConfig('TEST-HOST');
    cfg.floors.find((f) => f.floorIndex === 3)!.workspacePaths = ['C:/workspaces/adega'];

    expect(isWorkspaceWhitelisted(cfg, 'C:/workspaces/adega')).toBe(true);
    expect(isWorkspaceWhitelisted(cfg, 'C:/workspaces/adega/backend')).toBe(true);
    expect(isWorkspaceWhitelisted(cfg, 'C:/workspaces/adega-other')).toBe(false);
    expect(isWorkspaceWhitelisted(cfg, 'C:/workspaces/unknown')).toBe(false);
    expect(isWorkspaceWhitelisted(cfg, '')).toBe(false);
  });

  it('formats tool call summaries and employee names', () => {
    expect(
      summarizeToolCall({ name: 'edit_file', args: { path: 'src/main/index.ts' } }),
    ).toBe('Editando index.ts');
    expect(
      summarizeToolCall({ name: 'run_command', args: { command: 'npm test' } }),
    ).toBe('Rodando: npm test');
    expect(formatEmployeeName('Ana Dev', null, 'sess-1234', 'PRATIC PET')).toBe('Ana Dev');
    expect(formatEmployeeName(null, null, 'abcdef123456', 'PRATIC PET')).toBe('PRATIC PET #ABCD');
  });
});

describe('startTowerHub', () => {
  it('starts on loopback, seeds projects, serves health/state, handles CORS (Origin: null & OPTIONS 204), and persists projects', async () => {
    const dataDir = createTempDir('naveasy-tower-hub-');
    const hub: TowerHubInstance = await startTowerHub({
      dataDir,
      preferredPort: 0,
      quiet: true,
    });
    activeClosers.push(() => hub.close());

    expect(hub.host).toBe('127.0.0.1');
    expect(hub.port).toBeGreaterThan(0);
    expect(hub.baseUrl).toBe(`http://127.0.0.1:${hub.port}`);
    expect(hub.wsUrl).toBe(`ws://127.0.0.1:${hub.port}/ws/ui`);
    expect(fs.existsSync(hub.projectsConfigPath)).toBe(true);

    // Health check with Origin: null (packaged Electron file:// renderer)
    const healthRes = await fetch(`${hub.baseUrl}/api/health`, {
      headers: { Origin: 'null' },
    });
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('access-control-allow-origin')).toBe('null');
    expect(healthRes.headers.get('access-control-allow-methods')).toContain('DELETE');
    expect(healthRes.headers.get('access-control-allow-headers')).toContain('Authorization');
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      service: string;
      embedded: boolean;
      bridgeOnline: boolean;
      sessions: number;
    };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.service).toBe('teltech-tower-hub');
    expect(healthJson.embedded).toBe(true);
    expect(healthJson.bridgeOnline).toBe(false);
    expect(healthJson.sessions).toBe(0);

    // OPTIONS preflight with Origin: null -> 204
    const preflightNull = await fetch(`${hub.baseUrl}/api/tower/projects`, {
      method: 'OPTIONS',
      headers: { Origin: 'null' },
    });
    expect(preflightNull.status).toBe(204);
    expect(preflightNull.headers.get('access-control-allow-origin')).toBe('null');

    // OPTIONS preflight with localhost origin -> 204 & reflected origin
    const preflightLocal = await fetch(`${hub.baseUrl}/api/tower/state`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(preflightLocal.status).toBe(204);
    expect(preflightLocal.headers.get('access-control-allow-origin')).toBe(
      'http://localhost:5173',
    );

    // Untrusted origin must NOT be reflected
    const untrustedRes = await fetch(`${hub.baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(untrustedRes.status).toBe(200);
    expect(untrustedRes.headers.get('access-control-allow-origin')).toBeNull();

    // State snapshot returns 5 seeded floors with empty workspacePaths
    const stateRes = await fetch(`${hub.baseUrl}/api/tower/state`);
    expect(stateRes.status).toBe(200);
    const state = (await stateRes.json()) as {
      projects: { floors: Array<{ floorIndex: number; workspacePaths: string[] }> };
    };
    expect(state.projects.floors).toHaveLength(5);
    expect(state.projects.floors.every((f) => f.workspacePaths.length === 0)).toBe(true);

    // Persist updated projects config to disk
    const updatedFloors = state.projects.floors.map((f) =>
      f.floorIndex === 4 ? { ...f, workspacePaths: [dataDir] } : f,
    );
    const postRes = await fetch(`${hub.baseUrl}/api/tower/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'null' },
      body: JSON.stringify({ floors: updatedFloors }),
    });
    expect(postRes.status).toBe(200);
    expect(postRes.headers.get('access-control-allow-origin')).toBe('null');

    const persisted = JSON.parse(fs.readFileSync(hub.projectsConfigPath, 'utf-8')) as {
      floors: Array<{ floorIndex: number; workspacePaths: string[] }>;
    };
    const floor4 = persisted.floors.find((f) => f.floorIndex === 4);
    expect(floor4?.workspacePaths).toEqual([dataDir]);

    await hub.close();
  });

  it('falls back to an ephemeral port when preferredPort is already in use (EADDRINUSE)', async () => {
    const busy = await listenDummyLoopbackServer();
    activeClosers.push(
      () =>
        new Promise<void>((resolve) => {
          busy.server.close(() => resolve());
        }),
    );

    const dataDir = createTempDir('naveasy-tower-hub-fallback-');
    const hub = await startTowerHub({
      dataDir,
      preferredPort: busy.port,
      quiet: true,
    });
    activeClosers.push(() => hub.close());

    expect(hub.port).not.toBe(busy.port);
    expect(hub.port).toBeGreaterThan(0);

    const res = await fetch(`${hub.baseUrl}/api/health`);
    expect(res.status).toBe(200);
  });
});

describe('startTowerBridge + embedded Hub integration', () => {
  it('connects to Hub, falls back on EADDRINUSE hook port, routes hook events to Hub state, and validates paths', async () => {
    const dataDir = createTempDir('naveasy-tower-bridge-');
    const mappedWorkspace = createTempDir('naveasy-tower-workspace-');
    const hooksFilePath = path.join(dataDir, 'hooks.json');

    const busyHook = await listenDummyLoopbackServer();
    activeClosers.push(
      () =>
        new Promise<void>((resolve) => {
          busyHook.server.close(() => resolve());
        }),
    );

    const hub = await startTowerHub({
      dataDir,
      preferredPort: 0,
      quiet: true,
    });
    activeClosers.push(() => hub.close());

    const bridge: TowerBridgeInstance = await startTowerBridge({
      hubWsUrl: hub.bridgeWsUrl,
      preferredHookPort: busyHook.port,
      dataDir,
      projectsConfigPath: hub.projectsConfigPath,
      persistProjectsConfig: false,
      sdkRunnerPath: path.join(REPO_TOWER_RESOURCES_DIR, 'sdk-runner.py'),
      hooksFilePath,
      skipPythonProbe: true,
      quiet: true,
    });
    activeClosers.push(() => bridge.close());

    expect(bridge.hookPort).not.toBe(busyHook.port);
    expect(bridge.hookPort).toBeGreaterThan(0);

    await waitForCondition(() => bridge.isConnected());
    await waitForCondition(async () => {
      const res = await fetch(`${hub.baseUrl}/api/health`);
      const json = (await res.json()) as { bridgeOnline: boolean };
      return json.bridgeOnline === true;
    });

    // Post an Antigravity hook event to the bridge's local HTTP listener
    const hookRes = await fetch(`http://127.0.0.1:${bridge.hookPort}/hook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'sess-backend-test-01',
        hookEventName: 'PreToolUse',
        cwd: mappedWorkspace,
        workspacePaths: [mappedWorkspace],
        toolCall: {
          name: 'edit_file',
          args: { path: path.join(mappedWorkspace, 'app.ts') },
        },
      }),
    });
    expect(hookRes.status).toBe(200);

    // Wait for session to materialize in Hub state
    await waitForCondition(async () => {
      const res = await fetch(`${hub.baseUrl}/api/tower/state`);
      const snap = (await res.json()) as {
        sessions: Array<{ id: string; pose: string; statusText: string }>;
      };
      return snap.sessions.some(
        (s) =>
          s.id === 'sess-backend-test-01' &&
          s.pose === 'working' &&
          s.statusText.includes('Editando app.ts'),
      );
    });

    // Validate paths round-trip through Hub -> Bridge -> Hub
    const missingPath = path.join(mappedWorkspace, 'does-not-exist-subdir');
    const validateRes = await fetch(`${hub.baseUrl}/api/tower/validate-paths`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: [mappedWorkspace, missingPath] }),
    });
    expect(validateRes.status).toBe(200);
    const validateJson = (await validateRes.json()) as {
      ok: boolean;
      results: Array<{ path: string; exists: boolean; isDirectory: boolean }>;
    };
    expect(validateJson.ok).toBe(true);
    expect(validateJson.results).toHaveLength(2);
    expect(validateJson.results[0]).toMatchObject({
      path: mappedWorkspace,
      exists: true,
      isDirectory: true,
    });
    expect(validateJson.results[1]).toMatchObject({
      path: missingPath,
      exists: false,
      isDirectory: false,
    });

    await bridge.close();
    await hub.close();
  });
});

describe('towerHooks (install / status / uninstall)', () => {
  it('copies antigravity-hook.mjs to userData, installs & uninstalls teltech-tower hooks while preserving existing entries', async () => {
    const fakeHome = createTempDir('naveasy-tower-home-');
    const userDataTowerDir = createTempDir('naveasy-tower-userdata-');
    const sourceHookScriptPath = path.join(REPO_TOWER_RESOURCES_DIR, 'antigravity-hook.mjs');

    const hooksDir = path.join(fakeHome, '.gemini', 'config');
    const hooksConfigPath = path.join(hooksDir, 'hooks.json');
    fs.mkdirSync(hooksDir, { recursive: true });
    fs.writeFileSync(
      hooksConfigPath,
      JSON.stringify(
        {
          'other-plugin': {
            enabled: true,
            SessionStart: [{ type: 'command', command: 'node other.mjs' }],
          },
        },
        null,
        2,
      ),
      'utf-8',
    );

    const opts = {
      sourceHookScriptPath,
      userDataTowerDir,
      homeDir: fakeHome,
    };

    const beforeStatus = await getAntigravityHooksStatus(opts);
    expect(beforeStatus.installed).toBe(false);

    const installRes = await installAntigravityHooks(opts);
    expect(installRes.ok).toBe(true);
    expect(installRes.installed).toBe(true);
    expect(installRes.hooksConfigPath).toBe(hooksConfigPath);
    expect(fs.existsSync(installRes.hookScriptPath)).toBe(true);

    const installedConfig = JSON.parse(fs.readFileSync(hooksConfigPath, 'utf-8')) as Record<
      string,
      { enabled?: boolean; SessionStart?: unknown[]; PreToolUse?: unknown[] }
    >;
    expect(installedConfig['other-plugin']?.enabled).toBe(true);
    expect(installedConfig['teltech-tower']?.enabled).toBe(true);
    expect(Array.isArray(installedConfig['teltech-tower']?.SessionStart)).toBe(true);
    expect(Array.isArray(installedConfig['teltech-tower']?.PreToolUse)).toBe(true);

    const afterInstallStatus = await getAntigravityHooksStatus(opts);
    expect(afterInstallStatus.installed).toBe(true);

    const uninstallRes = await uninstallAntigravityHooks(opts);
    expect(uninstallRes.ok).toBe(true);
    expect(uninstallRes.installed).toBe(false);

    const afterUninstallConfig = JSON.parse(fs.readFileSync(hooksConfigPath, 'utf-8')) as Record<
      string,
      unknown
    >;
    expect(afterUninstallConfig['other-plugin']).toBeDefined();
    expect(afterUninstallConfig['teltech-tower']).toBeUndefined();

    const finalStatus = await getAntigravityHooksStatus(opts);
    expect(finalStatus.installed).toBe(false);
  });
});

describe('TowerServiceManager', () => {
  it('starts embedded Hub + Bridge asynchronously, emits status changes, toggles hooks, and disposes cleanly', async () => {
    const dataDir = createTempDir('naveasy-tower-mgr-data-');
    const fakeHome = createTempDir('naveasy-tower-mgr-home-');

    const manager = new TowerServiceManager({
      dataDir,
      resourcesDir: REPO_TOWER_RESOURCES_DIR,
      homeDir: fakeHome,
      preferredHubPort: 0,
      preferredHookPort: 0,
      externalHubUrl: '',
      skipPythonProbe: true,
      quiet: true,
    });
    activeClosers.push(() => manager.dispose());

    const updates: boolean[] = [];
    const unsub = manager.onChange((cfg) => {
      updates.push(cfg.bridgeConnected);
    });

    const initial = manager.getRuntimeConfig();
    expect(initial.embedded).toBe(true);
    expect(initial.hubReady).toBe(false);

    const started = await manager.start();
    expect(started.embedded).toBe(true);
    expect(started.hubReady).toBe(true);
    expect(started.hubPort).toBeGreaterThan(0);
    expect(started.hookPort).toBeGreaterThan(0);
    expect(started.error).toBeNull();

    await waitForCondition(() => manager.getRuntimeConfig().bridgeConnected === true);
    expect(updates.includes(true)).toBe(true);

    const installResult = await manager.installHooks();
    expect(installResult.ok).toBe(true);
    expect(manager.getRuntimeConfig().hooksInstalled).toBe(true);

    const uninstallResult = await manager.uninstallHooks();
    expect(uninstallResult.ok).toBe(true);
    expect(manager.getRuntimeConfig().hooksInstalled).toBe(false);

    unsub();
    await manager.dispose();
  });
});
