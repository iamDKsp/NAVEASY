import type { AppUpdateState } from '../shared/types';

export interface UpdaterInfoLike {
  version: string;
  releaseName?: string | null;
  releaseDate?: string | null;
  releaseNotes?:
    | string
    | Array<{ version?: string | null; note?: string | null }>
    | null;
  files?: Array<{ url?: string; size?: number; sha512?: string }> | null;
}

export interface UpdaterProgressLike {
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
}

export interface ElectronAutoUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  autoRunAppAfterInstall?: boolean;
  allowPrerelease?: boolean;
  allowDowngrade?: boolean;
  disableWebInstaller?: boolean;
  logger?: {
    info: (...args: unknown[]) => void;
    warn: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
  } | null;
  on(event: 'checking-for-update', listener: () => void): unknown;
  on(
    event: 'update-available',
    listener: (info: UpdaterInfoLike) => void,
  ): unknown;
  on(
    event: 'update-not-available',
    listener: (info: UpdaterInfoLike) => void,
  ): unknown;
  on(
    event: 'download-progress',
    listener: (progress: UpdaterProgressLike) => void,
  ): unknown;
  on(
    event: 'update-downloaded',
    listener: (info: UpdaterInfoLike) => void,
  ): unknown;
  on(
    event: 'error',
    listener: (error: Error, message?: string) => void,
  ): unknown;
  removeListener?(
    event: string,
    listener: (...args: unknown[]) => void,
  ): unknown;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface AppUpdateManagerOptions {
  currentVersion: string;
  isPackaged: boolean;
  env?: NodeJS.ProcessEnv;
  adapter?: ElectronAutoUpdaterLike | null;
  onBeforeQuitForInstall?: () => void;
  now?: () => number;
}

const DEFAULT_INITIAL_CHECK_DELAY_MS = 8_000;
const DEFAULT_POLL_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 horas
const PROGRESS_EMIT_THROTTLE_MS = 250;
const MAX_RELEASE_NOTES_CHARS = 1200;

export function shouldEnableAutoUpdater(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!isPackaged) return false;
  if (
    env.NAVEASY_DISABLE_AUTO_UPDATE === '1' ||
    env.NAVEASY_DISABLE_AUTO_UPDATE === 'true'
  ) {
    return false;
  }
  return true;
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

export function normalizeReleaseNotes(
  raw: UpdaterInfoLike['releaseNotes'],
): string | null {
  if (!raw) return null;

  let text = '';
  if (typeof raw === 'string') {
    text = stripHtmlTags(raw);
  } else if (Array.isArray(raw)) {
    const parts: string[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const note = typeof item.note === 'string' ? stripHtmlTags(item.note).trim() : '';
      if (!note) continue;
      const header =
        typeof item.version === 'string' && item.version.trim()
          ? `v${item.version.trim()}: `
          : '';
      parts.push(`${header}${note}`);
    }
    text = parts.join('\n\n');
  } else {
    return null;
  }

  const cleaned = text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleaned) return null;
  if (cleaned.length > MAX_RELEASE_NOTES_CHARS) {
    return `${cleaned.slice(0, MAX_RELEASE_NOTES_CHARS - 1).trimEnd()}…`;
  }
  return cleaned;
}

export function formatUpdaterError(rawError: unknown): string {
  const rawMessage =
    rawError instanceof Error
      ? rawError.message
      : typeof rawError === 'string'
        ? rawError
        : 'Erro desconhecido ao verificar atualizações.';

  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('no published versions on github') ||
    lower.includes('cannot find latest.yml') ||
    (lower.includes('404') &&
      (lower.includes('latest.yml') || lower.includes('releases')))
  ) {
    return 'Nenhuma versão publicada ainda no GitHub Releases.';
  }

  if (
    lower.includes('err_internet_disconnected') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('err_name_not_resolved') ||
    lower.includes('err_network_changed')
  ) {
    return 'Sem conexão com a internet para verificar atualizações.';
  }

  if (lower.includes('sha512') || lower.includes('checksum')) {
    return 'Falha na verificação de integridade (SHA-512) do pacote de atualização.';
  }

  if (lower.includes('enoent') && lower.includes('app-update.yml')) {
    return 'Arquivo de configuração de atualização (app-update.yml) não encontrado.';
  }

  const singleLine = rawMessage.replace(/\s+/g, ' ').trim();
  return singleLine.length > 220 ? `${singleLine.slice(0, 219)}…` : singleLine;
}

export class AppUpdateManager {
  private readonly enabled: boolean;
  private readonly adapter: ElectronAutoUpdaterLike | null;
  private readonly onBeforeQuitForInstall?: () => void;
  private readonly now: () => number;
  private readonly listeners = new Set<(state: AppUpdateState) => void>();

  private state: AppUpdateState;
  private isManualCheck = false;
  private lastProgressEmitAt = 0;
  private lastProgressPercent = -1;
  private initialCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private pollIntervalTimer: ReturnType<typeof setInterval> | null = null;
  private adapterBound = false;
  private disposed = false;

  private readonly boundHandlers: Array<{
    event: string;
    fn: (...args: unknown[]) => void;
  }> = [];

  constructor(options: AppUpdateManagerOptions) {
    this.now = options.now ?? (() => Date.now());
    this.onBeforeQuitForInstall = options.onBeforeQuitForInstall;
    this.enabled =
      shouldEnableAutoUpdater(options.isPackaged, options.env) &&
      Boolean(options.adapter);
    this.adapter = this.enabled ? (options.adapter ?? null) : null;

    this.state = {
      status: this.enabled ? 'idle' : 'unsupported',
      currentVersion: options.currentVersion || '0.0.0',
      availableVersion: null,
      releaseName: null,
      releaseDate: null,
      releaseNotes: null,
      downloadPercent: null,
      bytesPerSecond: null,
      transferredBytes: null,
      totalBytes: null,
      checkedAt: null,
      error: null,
      isPackaged: options.isPackaged,
    };

    if (this.adapter) {
      this.configureAndBindAdapter(this.adapter);
    }
  }

  private configureAndBindAdapter(adapter: ElectronAutoUpdaterLike): void {
    if (this.adapterBound) return;
    this.adapterBound = true;

    // Wait for explicit user confirmation in the persistent update pop-up so the
    // Kinetic Reforge update animation tracks live download progress on demand.
    adapter.autoDownload = false;
    adapter.autoInstallOnAppQuit = true;
    adapter.autoRunAppAfterInstall = true;
    adapter.allowPrerelease = false;
    adapter.allowDowngrade = false;
    adapter.disableWebInstaller = true;

    const register = <T extends (...args: never[]) => void>(
      event: string,
      fn: T,
    ): void => {
      (adapter.on as (ev: string, listener: (...args: unknown[]) => void) => void)(
        event,
        fn as unknown as (...args: unknown[]) => void,
      );
      this.boundHandlers.push({
        event,
        fn: fn as unknown as (...args: unknown[]) => void,
      });
    };

    register('checking-for-update', () => {
      if (this.disposed) return;
      this.setState({
        status: 'checking',
        error: null,
        checkedAt: this.now(),
      });
    });

    register('update-available', (info: UpdaterInfoLike) => {
      if (this.disposed) return;
      this.lastProgressEmitAt = 0;
      this.lastProgressPercent = -1;
      const firstFileSize = Array.isArray(info?.files)
        ? info.files.find(
            (f) => typeof f?.size === 'number' && Number.isFinite(f.size) && f.size > 0,
          )?.size ?? null
        : null;
      this.setState({
        status: 'available',
        availableVersion: info?.version ?? null,
        releaseName:
          typeof info?.releaseName === 'string' && info.releaseName.trim()
            ? info.releaseName.trim()
            : null,
        releaseDate:
          typeof info?.releaseDate === 'string' && info.releaseDate.trim()
            ? info.releaseDate.trim()
            : null,
        releaseNotes: normalizeReleaseNotes(info?.releaseNotes),
        downloadPercent: 0,
        bytesPerSecond: null,
        transferredBytes: 0,
        totalBytes: firstFileSize !== null ? Math.round(firstFileSize) : null,
        checkedAt: this.now(),
        error: null,
      });
    });

    register('update-not-available', () => {
      if (this.disposed) return;
      const wasManual = this.isManualCheck;
      this.isManualCheck = false;
      this.setState({
        status: wasManual ? 'not-available' : 'idle',
        availableVersion: null,
        releaseName: null,
        releaseDate: null,
        releaseNotes: null,
        downloadPercent: null,
        bytesPerSecond: null,
        transferredBytes: null,
        totalBytes: null,
        checkedAt: this.now(),
        error: null,
      });
    });

    register('download-progress', (progress: UpdaterProgressLike) => {
      if (this.disposed) return;
      const rawPercent =
        typeof progress?.percent === 'number' && Number.isFinite(progress.percent)
          ? Math.max(0, Math.min(100, Math.round(progress.percent)))
          : 0;
      const ts = this.now();
      const shouldEmit =
        this.state.status !== 'downloading' ||
        rawPercent === 100 ||
        rawPercent - this.lastProgressPercent >= 2 ||
        ts - this.lastProgressEmitAt >= PROGRESS_EMIT_THROTTLE_MS;

      if (!shouldEmit) return;
      this.lastProgressEmitAt = ts;
      this.lastProgressPercent = rawPercent;

      this.setState({
        status: 'downloading',
        downloadPercent: rawPercent,
        bytesPerSecond:
          typeof progress?.bytesPerSecond === 'number' &&
          Number.isFinite(progress.bytesPerSecond)
            ? Math.round(progress.bytesPerSecond)
            : null,
        transferredBytes:
          typeof progress?.transferred === 'number' &&
          Number.isFinite(progress.transferred)
            ? Math.round(progress.transferred)
            : null,
        totalBytes:
          typeof progress?.total === 'number' && Number.isFinite(progress.total)
            ? Math.round(progress.total)
            : null,
        error: null,
      });
    });

    register('update-downloaded', (info: UpdaterInfoLike) => {
      if (this.disposed) return;
      this.isManualCheck = false;
      this.setState({
        status: 'downloaded',
        availableVersion: info?.version ?? this.state.availableVersion,
        releaseName:
          typeof info?.releaseName === 'string' && info.releaseName.trim()
            ? info.releaseName.trim()
            : this.state.releaseName,
        releaseDate:
          typeof info?.releaseDate === 'string' && info.releaseDate.trim()
            ? info.releaseDate.trim()
            : this.state.releaseDate,
        releaseNotes:
          normalizeReleaseNotes(info?.releaseNotes) ?? this.state.releaseNotes,
        downloadPercent: 100,
        bytesPerSecond: null,
        checkedAt: this.now(),
        error: null,
      });
    });

    register('error', (err: Error, message?: string) => {
      if (this.disposed) return;
      const wasManual = this.isManualCheck;
      this.isManualCheck = false;
      const friendly = formatUpdaterError(err ?? message);
      if (!wasManual) {
        // Silent background check errors should not alarm the user when offline
        // or before the very first GitHub Release is published.
        console.warn('[NavEasy AutoUpdate] Background check skipped:', friendly);
        if (
          this.state.status !== 'downloaded' &&
          this.state.status !== 'available'
        ) {
          this.setState({
            status: 'idle',
            checkedAt: this.now(),
            error: null,
          });
        }
        return;
      }
      this.setState({
        status: 'error',
        checkedAt: this.now(),
        error: friendly,
      });
    });
  }

  private setState(patch: Partial<AppUpdateState>): void {
    this.state = {
      ...this.state,
      ...patch,
    };
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore listener errors
      }
    }
  }

  getState(): AppUpdateState {
    return { ...this.state };
  }

  onChange(listener: (state: AppUpdateState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  startScheduledChecks(options?: {
    initialDelayMs?: number;
    intervalMs?: number;
  }): void {
    if (!this.enabled || !this.adapter || this.disposed) return;
    this.stopScheduledChecks();

    const initialDelayMs = Math.max(
      0,
      options?.initialDelayMs ?? DEFAULT_INITIAL_CHECK_DELAY_MS,
    );
    const intervalMs = Math.max(
      60_000,
      options?.intervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    );

    this.initialCheckTimer = setTimeout(() => {
      this.initialCheckTimer = null;
      void this.checkForUpdates({ manual: false });
    }, initialDelayMs);

    this.pollIntervalTimer = setInterval(() => {
      if (
        this.state.status === 'available' ||
        this.state.status === 'downloading' ||
        this.state.status === 'downloaded'
      ) {
        return;
      }
      void this.checkForUpdates({ manual: false });
    }, intervalMs);
  }

  stopScheduledChecks(): void {
    if (this.initialCheckTimer) {
      clearTimeout(this.initialCheckTimer);
      this.initialCheckTimer = null;
    }
    if (this.pollIntervalTimer) {
      clearInterval(this.pollIntervalTimer);
      this.pollIntervalTimer = null;
    }
  }

  async checkForUpdates(options?: { manual?: boolean }): Promise<AppUpdateState> {
    if (this.disposed || !this.enabled || !this.adapter) {
      return this.getState();
    }

    if (
      this.state.status === 'checking' ||
      this.state.status === 'downloading' ||
      this.state.status === 'downloaded'
    ) {
      return this.getState();
    }

    const manual = options?.manual ?? true;
    const previousStatus = this.state.status;
    this.isManualCheck = manual;

    this.setState({
      status: 'checking',
      error: null,
      checkedAt: this.now(),
    });

    try {
      await this.adapter.checkForUpdates();
    } catch (err) {
      const friendly = formatUpdaterError(err);
      this.isManualCheck = false;
      if (manual) {
        this.setState({
          status: 'error',
          checkedAt: this.now(),
          error: friendly,
        });
      } else {
        console.warn('[NavEasy AutoUpdate] Background check failed:', friendly);
        this.setState({
          status: previousStatus === 'available' ? 'available' : 'idle',
          checkedAt: this.now(),
          error: null,
        });
      }
    }

    return this.getState();
  }

  async downloadUpdate(): Promise<{ ok: boolean; error?: string }> {
    if (this.disposed || !this.enabled || !this.adapter) {
      return {
        ok: false,
        error: 'Atualização automática disponível apenas na versão instalada.',
      };
    }

    if (this.state.status === 'downloaded') {
      return { ok: true };
    }

    if (this.state.status === 'downloading') {
      return { ok: true };
    }

    // User explicitly started the update -> surface any download/integrity errors cleanly
    this.isManualCheck = true;
    this.lastProgressEmitAt = 0;
    this.lastProgressPercent = -1;
    this.setState({
      status: 'downloading',
      downloadPercent: 0,
      bytesPerSecond: null,
      transferredBytes: 0,
      error: null,
    });

    try {
      await this.adapter.downloadUpdate();
      return { ok: true };
    } catch (err) {
      const friendly = formatUpdaterError(err);
      this.isManualCheck = false;
      this.setState({
        status: 'error',
        error: friendly,
      });
      return { ok: false, error: friendly };
    }
  }

  installAndRestart(): { ok: boolean } {
    if (
      this.disposed ||
      !this.enabled ||
      !this.adapter ||
      this.state.status !== 'downloaded'
    ) {
      return { ok: false };
    }

    this.stopScheduledChecks();
    try {
      this.onBeforeQuitForInstall?.();
    } catch {
      // Never block quitAndInstall if cleanup throws
    }

    // Silent NSIS install (/S) into the existing install directory + force relaunch (--force-run)
    this.adapter.quitAndInstall(true, true);
    return { ok: true };
  }

  dispose(): void {
    this.disposed = true;
    this.stopScheduledChecks();
    if (this.adapter?.removeListener) {
      for (const { event, fn } of this.boundHandlers) {
        try {
          this.adapter.removeListener(event, fn);
        } catch {
          // Ignore removeListener errors
        }
      }
    }
    this.boundHandlers.length = 0;
    this.listeners.clear();
  }
}
