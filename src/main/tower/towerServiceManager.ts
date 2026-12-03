import path from 'node:path';
import type {
  TowerHookInstallResult,
  TowerRuntimeConfig,
} from '../../shared/types';
import {
  startTowerBridge,
  type TowerBridgeInstance,
} from './towerBridge';
import {
  getAntigravityHooksStatus,
  installAntigravityHooks,
  uninstallAntigravityHooks,
} from './towerHooks';
import { startTowerHub, type TowerHubInstance } from './towerHub';

export interface TowerServiceManagerOptions {
  /** Writable data directory, e.g. `path.join(app.getPath('userData'), 'tower')` */
  dataDir: string;
  /** Unpacked resources directory containing `sdk-runner.py` & `antigravity-hook.mjs` */
  resourcesDir: string;
  /** Optional homeDir override (used by tests) */
  homeDir?: string;
  preferredHubPort?: number;
  preferredHookPort?: number;
  /** Optional external Hub URL override (defaults to `process.env.TOWER_HUB_URL`) */
  externalHubUrl?: string;
  /** Skip Python SDK probe on startup (useful for deterministic unit tests) */
  skipPythonProbe?: boolean;
  quiet?: boolean;
}

function parseExternalHubUrls(rawUrl: string): {
  hubBaseUrl: string;
  hubWsUrl: string;
  bridgeWsUrl: string;
  hubPort: number;
} {
  const normalized = rawUrl.trim().replace(/\/+$/, '');
  const asHttp = normalized
    .replace(/^wss:\/\//i, 'https://')
    .replace(/^ws:\/\//i, 'http://')
    .replace(/\/ws\/(ui|bridge)$/i, '');
  const parsed = new URL(asHttp);
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  const defaultPort = parsed.protocol === 'https:' ? 443 : 80;
  const hubPort = parsed.port ? Number(parsed.port) : defaultPort;
  const basePath = parsed.pathname.replace(/\/+$/, '');
  const hubBaseUrl = `${parsed.origin}${basePath}`;
  const hubWsUrl = `${wsProto}//${parsed.host}${basePath}/ws/ui`;
  const bridgeWsUrl = `${wsProto}//${parsed.host}${basePath}/ws/bridge`;
  return { hubBaseUrl, hubWsUrl, bridgeWsUrl, hubPort };
}

/**
 * Manages the embedded TelTech Tower Hub + Local Bridge + Antigravity Hooks lifecycle
 * asynchronously inside Electron's main process without ever blocking window startup.
 */
export class TowerServiceManager {
  private readonly dataDir: string;
  private readonly resourcesDir: string;
  private readonly homeDir?: string;
  private readonly preferredHubPort: number;
  private readonly preferredHookPort: number;
  private readonly externalHubUrl: string;
  private readonly skipPythonProbe: boolean;
  private readonly quiet: boolean;

  private hub: TowerHubInstance | null = null;
  private bridge: TowerBridgeInstance | null = null;
  private startPromise: Promise<TowerRuntimeConfig> | null = null;
  private disposed = false;

  private config: TowerRuntimeConfig;
  private readonly listeners = new Set<(config: TowerRuntimeConfig) => void>();

  constructor(options: TowerServiceManagerOptions) {
    this.dataDir = path.resolve(options.dataDir);
    this.resourcesDir = path.resolve(options.resourcesDir);
    this.homeDir = options.homeDir;
    this.preferredHubPort = options.preferredHubPort ?? 4179;
    this.preferredHookPort = options.preferredHookPort ?? 4180;
    this.externalHubUrl = String(
      options.externalHubUrl !== undefined
        ? options.externalHubUrl
        : process.env.TOWER_HUB_URL || '',
    ).trim();
    this.skipPythonProbe = Boolean(options.skipPythonProbe);
    this.quiet = Boolean(options.quiet);

    const projectsConfigPath = path.join(this.dataDir, 'tower.projects.json');
    if (this.externalHubUrl) {
      try {
        const ext = parseExternalHubUrls(this.externalHubUrl);
        this.config = {
          hubBaseUrl: ext.hubBaseUrl,
          hubWsUrl: ext.hubWsUrl,
          hubPort: ext.hubPort,
          hookPort: this.preferredHookPort,
          bridgeConnected: false,
          hooksInstalled: false,
          pythonSdkAvailable: false,
          projectsConfigPath,
          embedded: false,
          hubReady: true,
          error: null,
        };
      } catch (err) {
        this.config = {
          hubBaseUrl: `http://127.0.0.1:${this.preferredHubPort}`,
          hubWsUrl: `ws://127.0.0.1:${this.preferredHubPort}/ws/ui`,
          hubPort: this.preferredHubPort,
          hookPort: this.preferredHookPort,
          bridgeConnected: false,
          hooksInstalled: false,
          pythonSdkAvailable: false,
          projectsConfigPath,
          embedded: false,
          hubReady: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    } else {
      this.config = {
        hubBaseUrl: `http://127.0.0.1:${this.preferredHubPort}`,
        hubWsUrl: `ws://127.0.0.1:${this.preferredHubPort}/ws/ui`,
        hubPort: this.preferredHubPort,
        hookPort: this.preferredHookPort,
        bridgeConnected: false,
        hooksInstalled: false,
        pythonSdkAvailable: false,
        projectsConfigPath,
        embedded: true,
        hubReady: false,
        error: null,
      };
    }
  }

  private getHooksOptions() {
    return {
      sourceHookScriptPath: path.join(this.resourcesDir, 'antigravity-hook.mjs'),
      userDataTowerDir: this.dataDir,
      homeDir: this.homeDir,
    };
  }

  private emit(): void {
    const snap = this.getRuntimeConfig();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private patchConfig(patch: Partial<TowerRuntimeConfig>): void {
    const prev = JSON.stringify(this.config);
    this.config = { ...this.config, ...patch };
    if (JSON.stringify(this.config) !== prev) {
      this.emit();
    }
  }

  onChange(listener: (config: TowerRuntimeConfig) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getRuntimeConfig(): TowerRuntimeConfig {
    return { ...this.config };
  }

  start(): Promise<TowerRuntimeConfig> {
    if (this.disposed) return Promise.resolve(this.getRuntimeConfig());
    if (this.startPromise) return this.startPromise;

    this.startPromise = this.bootInternal();
    return this.startPromise;
  }

  private async bootInternal(): Promise<TowerRuntimeConfig> {
    try {
      const hooksStatus = await getAntigravityHooksStatus(this.getHooksOptions());
      if (this.disposed) return this.getRuntimeConfig();
      this.patchConfig({ hooksInstalled: hooksStatus.installed });

      let bridgeTargetWsUrl: string;
      let persistProjectsInBridge = false;

      if (this.externalHubUrl) {
        const ext = parseExternalHubUrls(this.externalHubUrl);
        bridgeTargetWsUrl = ext.bridgeWsUrl;
        persistProjectsInBridge = true;
        this.patchConfig({
          hubBaseUrl: ext.hubBaseUrl,
          hubWsUrl: ext.hubWsUrl,
          hubPort: ext.hubPort,
          embedded: false,
          hubReady: true,
          error: null,
        });
      } else {
        const hub = await startTowerHub({
          dataDir: this.dataDir,
          preferredPort: this.preferredHubPort,
          quiet: this.quiet,
          onBridgeStatusChange: (status) => {
            if (this.disposed) return;
            this.patchConfig({
              bridgeConnected: status.bridgeOnline,
              hooksInstalled: status.capabilities.hooksInstalled,
              pythonSdkAvailable: status.capabilities.pythonSdk,
            });
          },
        });

        if (this.disposed) {
          await hub.close();
          return this.getRuntimeConfig();
        }

        this.hub = hub;
        bridgeTargetWsUrl = hub.bridgeWsUrl;
        persistProjectsInBridge = false;
        this.patchConfig({
          hubBaseUrl: hub.baseUrl,
          hubWsUrl: hub.wsUrl,
          hubPort: hub.port,
          projectsConfigPath: hub.projectsConfigPath,
          embedded: true,
          hubReady: true,
          error: null,
        });
      }

      const bridge = await startTowerBridge({
        hubWsUrl: bridgeTargetWsUrl,
        preferredHookPort: this.preferredHookPort,
        dataDir: this.dataDir,
        projectsConfigPath: this.config.projectsConfigPath,
        persistProjectsConfig: persistProjectsInBridge,
        sdkRunnerPath: path.join(this.resourcesDir, 'sdk-runner.py'),
        hooksFilePath: this.homeDir
          ? path.join(this.homeDir, '.gemini', 'config', 'hooks.json')
          : undefined,
        skipPythonProbe: this.skipPythonProbe,
        quiet: this.quiet,
        onStatusChange: (st) => {
          if (this.disposed) return;
          this.patchConfig({
            hookPort: st.hookPort,
            bridgeConnected: st.connected,
            hooksInstalled: st.hooksInstalled,
            pythonSdkAvailable: st.pythonSdkAvailable,
          });
        },
      });

      if (this.disposed) {
        await bridge.close();
        return this.getRuntimeConfig();
      }

      this.bridge = bridge;
      const st = bridge.getStatus();
      this.patchConfig({
        hookPort: st.hookPort,
        bridgeConnected: st.connected,
        hooksInstalled: st.hooksInstalled,
        pythonSdkAvailable: st.pythonSdkAvailable,
        error: null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!this.quiet) {
        console.error('[NavEasy Tower] Failed to start embedded Tower services:', err);
      }
      this.patchConfig({
        hubReady: Boolean(this.hub),
        error: message,
      });
    }

    return this.getRuntimeConfig();
  }

  async installHooks(): Promise<TowerHookInstallResult> {
    const res = await installAntigravityHooks(this.getHooksOptions());
    const installed = this.bridge ? this.bridge.refreshHooksInstalled() : res.installed;
    this.patchConfig({ hooksInstalled: installed });
    return res;
  }

  async uninstallHooks(): Promise<TowerHookInstallResult> {
    const res = await uninstallAntigravityHooks(this.getHooksOptions());
    const installed = this.bridge ? this.bridge.refreshHooksInstalled() : res.installed;
    this.patchConfig({ hooksInstalled: installed });
    return res;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();

    const activeBridge = this.bridge;
    this.bridge = null;
    if (activeBridge) {
      try {
        await activeBridge.close();
      } catch {
        // Ignore shutdown errors
      }
    }

    const activeHub = this.hub;
    this.hub = null;
    if (activeHub) {
      try {
        await activeHub.close();
      } catch {
        // Ignore shutdown errors
      }
    }
  }
}
