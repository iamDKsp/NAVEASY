import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  ipcMain,
  nativeImage,
  screen,
  shell,
  type DownloadItem as ElectronDownloadItem,
  type IpcMainInvokeEvent,
} from 'electron';
import {
  buildChromeClientHintsHeaders,
  buildNativeDesktopUserAgent,
  buildReducedChromeUserAgent,
  buildSearchUrl,
  IPC_CHANNELS,
  isAllowedNavigationUrl,
  isProtectedAuthUrl,
  validateBookmarkInput,
  validateCreatePasswordInput,
  validateCreateTabInput,
  validateCreateViewportInput,
  validateHistoryQuery,
  validateId,
  validateInstallWebAppInput,
  validateJwtInput,
  validateMockImportInput,
  validateMockMoveInput,
  validateMockRuleInput,
  validateMockRulePatch,
  validateNavigationUrl,
  validateNetworkConditionPreset,
  validateOmniboxQuery,
  validatePasswordImportCsvInput,
  validatePasswordPromptResolution,
  validatePasswordSettingsPatch,
  validatePreferencesPatch,
  validateProfileInput,
  validateProxyConfig,
  validateRemoteConfigUpdate,
  validateRemoteInputPayload,
  validateRemoteSystemAction,
  validateRemoteWhiteboardStroke,
  validateRemoveCookieInput,
  validateReplayRequestInput,
  validateScreenshotMode,
  validateSearchEngineId,
  validateSecurityExportInput,
  validateSetCookieInput,
  validateUpdatePasswordInput,
  validateViewportBounds,
  validateWebStorageKind,
  validateWebStorageRemoveInput,
  validateWebStorageSetInput,
} from '../shared/ipc';
import {
  exportSecurityReportMarkdown,
  toHarArchive,
} from '../shared/networkExport';
import {
  SEARCH_ENGINES,
  type AppPreferences,
  type AppSettings,
  type AppStateSnapshot,
  type AppTheme,
  type DownloadItem,
  type DownloadState,
  type ExportResult,
  type HistoryItem,
  type InstalledWebApp,
  type NetworkHeader,
  type OmniboxSuggestion,
  type RemoteDisplayInfo,
  type ReplayRequestResult,
  type SearchEngineId,
  type SecurityAuditReport,
  type SplashConfig,
  type SplashMode,
  type WindowState,
} from '../shared/types';
import { autoUpdater as electronAutoUpdater } from 'electron-updater';
import {
  AppUpdateManager,
  shouldEnableAutoUpdater,
  type ElectronAutoUpdaterLike,
} from './autoUpdater';
import { BookmarkStore, type BookmarkFetchResponse } from './bookmarkStore';
import { CdpNetworkManager } from './cdpNetwork';
import { LocalLanRelayServer } from './localRelay';
import { MockEngine } from './mockEngine';
import { RemoteCursorOverlay } from './remoteCursorOverlay';
import { RemoteFileTransferManager } from './remoteFileTransfer';
import {
  DEFAULT_REMOTE_RELAY_URL,
  LEGACY_REMOTE_RELAY_URLS,
  RemoteManager,
} from './remoteManager';
import {
  isParallelSourceId,
  RemoteParallelSurfaceManager,
} from './remoteParallelSurface';
import { RemotePrivacyOverlay } from './remotePrivacyOverlay';
import {
  collectRemoteSystemInfo,
  executeRemoteSystemAction,
} from './remoteSystemInfo';
import { RemoteWhiteboardOverlay } from './remoteWhiteboardOverlay';
import { Win32InputController } from './win32Input';
import {
  DEFAULT_APP_PREFERENCES,
  PreferencesStore,
  shouldShowStartupSplash,
} from './preferencesStore';
import {
  generateStrongPassword,
  PasswordManager,
} from './passwordManager';
import { decodeJwtSafe } from './securityAuditor';
import {
  HistoryStore,
  sanitizeDownloadFilename,
  SessionManager,
  type SessionLike,
} from './sessionManager';
import { matchShortcutInput, ViewportManager } from './viewportManager';
import {
  buildWebAppLaunchArgs,
  createFallbackTileBgra64,
  parseAppIdArg,
  WebAppManager,
} from './webAppManager';
import { TowerServiceManager } from './tower/towerServiceManager';

let mainWindow: BrowserWindow | null = null;
let mainWindowBooting = false;
let mainWindowRevealFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let splashWindow: BrowserWindow | null = null;
let splashMode: SplashMode = 'startup';
let splashMainReady = false;
let splashPlayDispatched = false;
let splashRevealed = false;
let splashPendingReveal = false;
let splashWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
let preferencesStore: PreferencesStore | null = null;
let sessionManager: SessionManager | null = null;
let mockEngine: MockEngine | null = null;
let cdpNetwork: CdpNetworkManager | null = null;
let viewportManager: ViewportManager | null = null;
let initialViewportReady: Promise<void> | null = null;
let bookmarksStore: BookmarkStore | null = null;
let settingsStore: SettingsStore | null = null;
let historyStore: HistoryStore | null = null;
let passwordManager: PasswordManager | null = null;
let downloadManager: DownloadManager | null = null;
const configuredAuthSessions = new WeakSet<SessionLike>();
let webAppManager: WebAppManager | null = null;
let remoteManager: RemoteManager | null = null;
let win32InputController: Win32InputController | null = null;
let remoteCursorOverlay: RemoteCursorOverlay | null = null;
let remotePrivacyOverlay: RemotePrivacyOverlay | null = null;
let remoteWhiteboardOverlay: RemoteWhiteboardOverlay | null = null;
let remoteFileTransfer: RemoteFileTransferManager | null = null;
let remoteParallelSurface: RemoteParallelSurfaceManager | null = null;
let localLanRelay: LocalLanRelayServer | null = null;
let hostClipboardPollTimer: ReturnType<typeof setInterval> | null = null;
let lastHostClipboardText = '';
let appUpdateManager: AppUpdateManager | null = null;
let towerServiceManager: TowerServiceManager | null = null;
let towerDisposePromise: Promise<void> | null = null;
let quittingForUpdateInstall = false;
let cachedRemoteDisplays: RemoteDisplayInfo[] = [];
const openWebAppWindows = new Map<string, BrowserWindow>();
const bookmarkThumbTimers = new Map<string, ReturnType<typeof setTimeout>>();
let bookmarkWarmupTimer: ReturnType<typeof setTimeout> | null = null;
let cleanupListeners: Array<() => void> = [];

const INITIAL_VIEWPORT_WAIT_MS = 3000;
const SPLASH_WATCHDOG_MS = 5800;
const SPLASH_SHOW_TIMEOUT_MS = 700;
const REPLAY_MAX_BODY_BYTES = 64 * 1024;
const OMNIBOX_SUGGEST_TIMEOUT_MS = 1200;
const DOWNLOAD_PROGRESS_THROTTLE_MS = 150;
const BOOKMARK_THUMB_CAPTURE_DELAY_MS = 1100;
const BOOKMARK_WARMUP_DELAY_MS = 950;

function clearBookmarkPreviewTimers(): void {
  for (const timer of bookmarkThumbTimers.values()) {
    clearTimeout(timer);
  }
  bookmarkThumbTimers.clear();
  if (bookmarkWarmupTimer) {
    clearTimeout(bookmarkWarmupTimer);
    bookmarkWarmupTimer = null;
  }
}

async function fetchBookmarkAssetWithLimit(
  url: string,
  timeoutMs: number,
  maxBytes: number,
): Promise<BookmarkFetchResponse | null> {
  if (!isAllowedNavigationUrl(url)) return null;
  const sm = ensureSessionManager();
  const defaultProfile =
    sm.listProfiles().find((p) => p.isDefault && p.kind === 'persist') ??
    sm.listProfiles().find((p) => p.kind === 'persist');
  const ses = await sm.ensureSessionReady(defaultProfile?.id ?? 'default');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();
  try {
    const fetchImpl =
      typeof ses.fetch === 'function' ? ses.fetch.bind(ses) : globalThis.fetch;
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const finalUrl = res.url || url;
    if (!isAllowedNavigationUrl(finalUrl)) return null;
    const contentType = res.headers.get('content-type') ?? '';
    const isHtml = contentType.toLowerCase().includes('html');

    // Stream chunks up to maxBytes so HTML head discovery never downloads multi-MB pages
    const reader = res.body?.getReader?.();
    if (reader) {
      const chunks: Buffer[] = [];
      let total = 0;
      try {
        while (total < maxBytes) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const remaining = maxBytes - total;
          if (value.byteLength > remaining) {
            if (!isHtml) {
              // Binary icon exceeds cap -> abort rather than corrupting image bytes
              await reader.cancel().catch(() => {});
              return null;
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, remaining));
            total += remaining;
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(
            Buffer.from(value.buffer, value.byteOffset, value.byteLength),
          );
          total += value.byteLength;
        }
      } finally {
        reader.releaseLock();
      }
      if (total === 0) return null;
      return {
        buffer: Buffer.concat(chunks, total),
        contentType,
        finalUrl,
      };
    }

    const arr = await res.arrayBuffer();
    if (arr.byteLength === 0) return null;
    if (arr.byteLength > maxBytes) {
      if (!isHtml) return null;
      return {
        buffer: Buffer.from(arr, 0, maxBytes),
        contentType,
        finalUrl,
      };
    }
    return {
      buffer: Buffer.from(arr),
      contentType,
      finalUrl,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeBookmarkFaviconToPng(
  raw: Buffer,
): { png: Buffer; sourceWidth: number; sourceHeight: number } | null {
  try {
    const img = nativeImage.createFromBuffer(raw);
    if (img.isEmpty()) return null;
    const { width, height } = img.getSize();
    if (width <= 0 || height <= 0) return null;

    let out = img;
    if (width > 64 || height > 64) {
      out = img.resize(
        width >= height
          ? { width: 64, quality: 'best' }
          : { height: 64, quality: 'best' },
      );
    }
    const png = out.toPNG();
    if (png.length < 16) return null;
    return { png, sourceWidth: width, sourceHeight: height };
  } catch {
    return null;
  }
}

function scheduleBookmarkThumbnailCapture(
  bookmarkId: string,
  viewportId: string,
  expectedUrl: string,
  delayMs = BOOKMARK_THUMB_CAPTURE_DELAY_MS,
): void {
  const prev = bookmarkThumbTimers.get(bookmarkId);
  if (prev) clearTimeout(prev);

  const timer = setTimeout(() => {
    bookmarkThumbTimers.delete(bookmarkId);
    if (!bookmarksStore || !viewportManager) return;
    if (!bookmarksStore.get(bookmarkId)) return;
    void viewportManager
      .captureViewportThumbnail(viewportId, expectedUrl)
      .then((jpeg) => {
        if (jpeg && bookmarksStore) {
          bookmarksStore.setThumbnailJpeg(bookmarkId, jpeg);
        }
      })
      .catch(() => {
        // Ignore transient capture errors
      });
  }, delayMs);
  timer.unref();
  bookmarkThumbTimers.set(bookmarkId, timer);
}

class SettingsStore {
  private settings: AppSettings = { searchEngine: 'google' };
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      const engineCheck = validateSearchEngineId(
        (parsed as Record<string, unknown>).searchEngine,
      );
      if (engineCheck.ok) {
        this.settings = { searchEngine: engineCheck.value };
      }
    } catch {
      this.settings = { searchEngine: 'google' };
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.filePath,
        JSON.stringify(this.settings, null, 2),
        'utf8',
      );
    } catch (err) {
      console.error('[NavEasy] Failed to persist settings:', err);
    }
  }

  get(): AppSettings {
    return { ...this.settings };
  }

  getSearchEngine(): SearchEngineId {
    return this.settings.searchEngine;
  }

  setSearchEngine(engine: SearchEngineId): AppSettings {
    this.settings = { ...this.settings, searchEngine: engine };
    this.save();
    return this.get();
  }
}

function resolveUniqueSavePath(downloadsDir: string, safeName: string): string {
  if (!fs.existsSync(downloadsDir)) {
    fs.mkdirSync(downloadsDir, { recursive: true });
  }
  const parsed = path.parse(safeName);
  let candidate = path.join(downloadsDir, safeName);
  if (!fs.existsSync(candidate)) {
    return candidate;
  }
  for (let i = 1; i <= 999; i += 1) {
    candidate = path.join(
      downloadsDir,
      `${parsed.name} (${i})${parsed.ext}`,
    );
    if (!fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return path.join(
    downloadsDir,
    `${parsed.name}-${Date.now()}${parsed.ext}`,
  );
}

class DownloadManager {
  private readonly items = new Map<string, DownloadItem>();
  private readonly activeHandles = new Map<string, ElectronDownloadItem>();
  private readonly attachedSessions = new WeakSet<SessionLike>();
  private readonly onChanged: (downloads: DownloadItem[]) => void;
  private lastProgressEmit = 0;

  constructor(onChanged: (downloads: DownloadItem[]) => void) {
    this.onChanged = onChanged;
  }

  private emit(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastProgressEmit < DOWNLOAD_PROGRESS_THROTTLE_MS) {
      return;
    }
    this.lastProgressEmit = now;
    this.onChanged(this.list());
  }

  attachSession(ses: SessionLike, profileId: string): void {
    if (this.attachedSessions.has(ses) || typeof ses.on !== 'function') {
      return;
    }
    this.attachedSessions.add(ses);

    ses.on('will-download', (_event: unknown, rawItem: unknown) => {
      const item = rawItem as ElectronDownloadItem;
      if (!item || typeof item.getFilename !== 'function') return;

      const downloadsDir = app.getPath('downloads');
      const safeName = sanitizeDownloadFilename(item.getFilename());
      const savePath = resolveUniqueSavePath(downloadsDir, safeName);
      item.setSavePath(savePath);

      const id = `dl-${crypto.randomBytes(4).toString('hex')}`;
      const record: DownloadItem = {
        id,
        filename: path.basename(savePath),
        url: item.getURL(),
        savePath,
        totalBytes: item.getTotalBytes(),
        receivedBytes: item.getReceivedBytes(),
        state: 'progressing',
        profileId,
        startedAt: Date.now(),
      };

      this.items.set(id, record);
      this.activeHandles.set(id, item);
      this.emit(true);

      item.on('updated', (_ev, state) => {
        record.receivedBytes = item.getReceivedBytes();
        record.totalBytes = item.getTotalBytes();
        if (state === 'interrupted') {
          record.state = 'interrupted';
        } else {
          record.state = 'progressing';
        }
        this.emit(false);
      });

      item.once('done', (_ev, state) => {
        record.receivedBytes = item.getReceivedBytes();
        record.totalBytes = item.getTotalBytes();
        record.completedAt = Date.now();
        const finalState: DownloadState =
          state === 'completed'
            ? 'completed'
            : state === 'cancelled'
              ? 'cancelled'
              : 'interrupted';
        record.state = finalState;
        this.activeHandles.delete(id);
        this.emit(true);
      });
    });
  }

  list(): DownloadItem[] {
    return Array.from(this.items.values())
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((item) => ({ ...item }));
  }

  cancel(id: string): boolean {
    const handle = this.activeHandles.get(id);
    if (!handle) return false;
    try {
      handle.cancel();
      return true;
    } catch {
      return false;
    }
  }

  showInFolder(id: string): boolean {
    const record = this.items.get(id);
    if (!record || !record.savePath) return false;
    if (!fs.existsSync(record.savePath)) return false;
    shell.showItemInFolder(record.savePath);
    return true;
  }

  clearFinished(): boolean {
    let changed = false;
    for (const [id, item] of this.items.entries()) {
      if (item.state !== 'progressing') {
        this.items.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.emit(true);
    }
    return changed;
  }

  dispose(): void {
    this.activeHandles.clear();
    this.items.clear();
  }
}

async function fetchRemoteSearchSuggestions(
  query: string,
  engine: SearchEngineId,
  ses: SessionLike,
): Promise<string[]> {
  const cfg = SEARCH_ENGINES[engine] ?? SEARCH_ENGINES.google;
  const suggestUrl = cfg.suggestUrlTemplate.replace(
    '{query}',
    encodeURIComponent(query),
  );
  if (!isAllowedNavigationUrl(suggestUrl)) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OMNIBOX_SUGGEST_TIMEOUT_MS);
  timer.unref();

  try {
    const fetchImpl =
      typeof ses.fetch === 'function' ? ses.fetch.bind(ses) : globalThis.fetch;
    const response = await fetchImpl(suggestUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) return [];
    const data: unknown = await response.json();
    // Standard OpenSearch JSON format: [originalQuery, [suggestion1, suggestion2, ...]]
    if (Array.isArray(data) && Array.isArray(data[1])) {
      const results: string[] = [];
      for (const item of data[1]) {
        if (typeof item === 'string' && item.trim().length > 0) {
          results.push(item.trim());
          if (results.length >= 6) break;
        }
      }
      return results;
    }
    return [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function awaitWithTimeout(promise: Promise<void>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
    promise.finally(() => {
      if (timer) clearTimeout(timer);
      resolve();
    });
  });
}

function assertTrustedSender(event: {
  sender: Electron.WebContents;
  senderFrame?: Electron.WebFrameMain | null;
}): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error('Main window is unavailable');
  }
  if (event.sender !== mainWindow.webContents) {
    throw new Error('Unauthorized IPC sender');
  }
  if (
    event.senderFrame &&
    mainWindow.webContents.mainFrame &&
    event.senderFrame !== mainWindow.webContents.mainFrame
  ) {
    throw new Error('Unauthorized IPC sender frame');
  }
}

function assertSplashSender(event: IpcMainInvokeEvent): void {
  if (!splashWindow || splashWindow.isDestroyed()) {
    throw new Error('Splash window is unavailable');
  }
  if (event.sender !== splashWindow.webContents) {
    throw new Error('Unauthorized splash IPC sender');
  }
  if (
    event.senderFrame &&
    splashWindow.webContents.mainFrame &&
    event.senderFrame !== splashWindow.webContents.mainFrame
  ) {
    throw new Error('Unauthorized splash IPC sender frame');
  }
}

function getThemeBackgroundColor(theme: AppTheme): string {
  return theme === 'light' ? '#FAFAFA' : '#050505';
}

function resolveAppIcon(): Electron.NativeImage | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(__dirname, '../../build/icon.png'),
  ];
  for (const iconPath of candidates) {
    try {
      if (!fs.existsSync(iconPath)) continue;
      const img = nativeImage.createFromPath(iconPath);
      if (!img.isEmpty()) return img;
    } catch {
      // Fall through to next candidate
    }
  }
  return undefined;
}

function ensurePreferencesStore(): PreferencesStore {
  if (!preferencesStore) {
    const prefsPath = path.join(app.getPath('userData'), 'naveasy-preferences.json');
    preferencesStore = new PreferencesStore(prefsPath);
  }
  return preferencesStore;
}

function ensureRemoteManager(): RemoteManager {
  if (!remoteManager) {
    const storagePath = path.join(app.getPath('userData'), 'naveasy-remote.json');
    remoteManager = new RemoteManager({
      storagePath,
      defaultRelayUrl: DEFAULT_REMOTE_RELAY_URL,
      deprecatedRelayUrls: LEGACY_REMOTE_RELAY_URLS,
    });
  }
  return remoteManager;
}

function ensureAppUpdateManager(): AppUpdateManager {
  if (!appUpdateManager) {
    let adapter: ElectronAutoUpdaterLike | null = null;
    if (shouldEnableAutoUpdater(app.isPackaged)) {
      try {
        electronAutoUpdater.logger = {
          info: (...args: unknown[]) =>
            console.info('[NavEasy AutoUpdate]', ...args),
          warn: (...args: unknown[]) =>
            console.warn('[NavEasy AutoUpdate]', ...args),
          error: (...args: unknown[]) =>
            console.error('[NavEasy AutoUpdate]', ...args),
        };
        adapter = electronAutoUpdater as unknown as ElectronAutoUpdaterLike;
      } catch (err) {
        console.error(
          '[NavEasy AutoUpdate] Failed to initialize electron-updater:',
          err,
        );
        adapter = null;
      }
    }
    appUpdateManager = new AppUpdateManager({
      currentVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      adapter,
      onBeforeQuitForInstall: () => {
        quittingForUpdateInstall = true;
        closeSplashWindow();
        void disposeTowerServiceManager();
      },
    });
  }
  return appUpdateManager;
}

function resolveTowerResourcesDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'tower')
    : path.join(app.getAppPath(), 'resources', 'tower');
}

function ensureTowerServiceManager(): TowerServiceManager {
  if (!towerServiceManager) {
    towerServiceManager = new TowerServiceManager({
      dataDir: path.join(app.getPath('userData'), 'tower'),
      resourcesDir: resolveTowerResourcesDir(),
    });
  }
  return towerServiceManager;
}

function disposeTowerServiceManager(): Promise<void> {
  if (towerServiceManager) {
    const activeTower = towerServiceManager;
    towerServiceManager = null;
    towerDisposePromise = activeTower.dispose().finally(() => {
      towerDisposePromise = null;
    });
    return towerDisposePromise;
  }
  return towerDisposePromise ?? Promise.resolve();
}

function ensureWin32Input(): Win32InputController {
  if (!win32InputController) {
    win32InputController = new Win32InputController();
    win32InputController.onEmergencyUnblock(() => {
      remoteManager?.clearAllHostInputBlockedFlags();
      sendToRenderer(IPC_CHANNELS.EVENT_REMOTE_SECURITY_ESCAPE, {
        kind: 'input-unblock',
      });
    });
  }
  return win32InputController;
}

function ensureRemoteCursorOverlay(): RemoteCursorOverlay {
  if (!remoteCursorOverlay) {
    remoteCursorOverlay = new RemoteCursorOverlay();
  }
  return remoteCursorOverlay;
}

function ensureRemotePrivacyOverlay(): RemotePrivacyOverlay {
  if (!remotePrivacyOverlay) {
    remotePrivacyOverlay = new RemotePrivacyOverlay();
    remotePrivacyOverlay.setOnEmergencyExit(() => {
      remoteManager?.clearAllPrivacyFlags();
      sendToRenderer(IPC_CHANNELS.EVENT_REMOTE_SECURITY_ESCAPE, {
        kind: 'privacy',
      });
    });
  }
  return remotePrivacyOverlay;
}

function ensureRemoteWhiteboardOverlay(): RemoteWhiteboardOverlay {
  if (!remoteWhiteboardOverlay) {
    remoteWhiteboardOverlay = new RemoteWhiteboardOverlay();
  }
  return remoteWhiteboardOverlay;
}

function ensureRemoteFileTransfer(): RemoteFileTransferManager {
  if (!remoteFileTransfer) {
    remoteFileTransfer = new RemoteFileTransferManager();
  }
  return remoteFileTransfer;
}

function syncHostSecurityOverlays(): void {
  const rm = remoteManager;
  const needPrivacy = Boolean(rm && rm.hasAnyAuthorizedSession() && rm.hasAnyPrivacyActive());
  const needBlockInput = Boolean(
    rm && rm.hasAnyAuthorizedSession() && rm.hasAnyHostInputBlocked(),
  );

  if (remotePrivacyOverlay || needPrivacy) {
    ensureRemotePrivacyOverlay().setEnabled(needPrivacy);
  }
  if (win32InputController || needBlockInput) {
    ensureWin32Input().setLocalInputBlocked(needBlockInput);
  }
}

function syncHostClipboardWatcher(): void {
  const active = Boolean(remoteManager?.hasAnyAuthorizedSession());
  if (!active) {
    if (hostClipboardPollTimer) {
      clearInterval(hostClipboardPollTimer);
      hostClipboardPollTimer = null;
    }
    return;
  }
  if (hostClipboardPollTimer) return;
  void Promise.resolve(clipboard.readText())
    .then((initial) => {
      lastHostClipboardText = typeof initial === 'string' ? initial : '';
    })
    .catch(() => {
      lastHostClipboardText = '';
    });
  hostClipboardPollTimer = setInterval(() => {
    if (!remoteManager?.hasAnyAuthorizedSession()) {
      syncHostClipboardWatcher();
      return;
    }
    void Promise.resolve(clipboard.readText())
      .then((raw) => {
        const current = typeof raw === 'string' ? raw : '';
        if (
          current &&
          current !== lastHostClipboardText &&
          current.length <= 64 * 1024
        ) {
          lastHostClipboardText = current;
          sendToRenderer(IPC_CHANNELS.EVENT_REMOTE_HOST_CLIPBOARD, {
            text: current,
          });
        }
      })
      .catch(() => {
        // Ignore transient clipboard lock on Windows
      });
  }, 750);
  hostClipboardPollTimer.unref();
}

function ensureRemoteParallelSurface(): RemoteParallelSurfaceManager {
  if (!remoteParallelSurface) {
    remoteParallelSurface = new RemoteParallelSurfaceManager({
      getSessionForVirtual: async () => {
        const sm = ensureSessionManager();
        const ses = await sm.ensureSessionReady(sm.getActiveProfileId());
        return ses as Electron.Session;
      },
      getNativeDesktopUserAgent: () =>
        buildNativeDesktopUserAgent(
          app.userAgentFallback,
          process.versions.chrome,
        ),
      getSearchEngine: () => settingsStore?.getSearchEngine() ?? 'google',
      listOpenTabs: () => {
        if (!viewportManager) return [];
        const all = viewportManager.listAllViewports();
        const items: Array<{
          viewportId: string;
          title: string;
          url: string;
          width: number;
          height: number;
          wc: Electron.WebContents;
        }> = [];
        for (const vp of all) {
          const wc = viewportManager.getViewportWebContents(vp.id);
          if (wc && !wc.isDestroyed() && vp.url) {
            items.push({
              viewportId: vp.id,
              title: vp.title || vp.label || vp.url,
              url: vp.url,
              width: vp.width,
              height: vp.height,
              wc,
            });
          }
        }
        return items;
      },
      listOpenWebApps: () => {
        const items: Array<{
          appId: string;
          name: string;
          url: string;
          wc: Electron.WebContents;
        }> = [];
        const wam = ensureWebAppManager();
        for (const [appId, win] of openWebAppWindows.entries()) {
          if (win && !win.isDestroyed()) {
            const meta = wam.get(appId);
            items.push({
              appId,
              name: meta?.name || win.getTitle() || appId,
              url: win.webContents.getURL() || meta?.url || '',
              wc: win.webContents,
            });
          }
        }
        return items;
      },
      onFrame: (frame) => {
        sendToRenderer(IPC_CHANNELS.EVENT_REMOTE_PARALLEL_FRAME, frame);
      },
    });
  }
  return remoteParallelSurface;
}

async function listRemoteDisplays(): Promise<RemoteDisplayInfo[]> {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 1, height: 1 },
  });
  const displays = screen.getAllDisplays();
  const primaryDisplay = screen.getPrimaryDisplay();

  const screens: RemoteDisplayInfo[] = sources.map((src, idx) => {
    const matched =
      displays.find((d) => String(d.id) === String(src.display_id)) ??
      displays[idx] ??
      primaryDisplay;
    const isPrimary = matched.id === primaryDisplay.id;
    let physRect = {
      x: Math.round(matched.bounds.x * matched.scaleFactor),
      y: Math.round(matched.bounds.y * matched.scaleFactor),
      width: Math.round(matched.bounds.width * matched.scaleFactor),
      height: Math.round(matched.bounds.height * matched.scaleFactor),
    };
    if (
      process.platform === 'win32' &&
      typeof screen.dipToScreenRect === 'function'
    ) {
      try {
        const converted = screen.dipToScreenRect(null, matched.bounds);
        if (converted.width > 0 && converted.height > 0) {
          physRect = converted;
        }
      } catch {
        // Fallback to scaleFactor multiplication
      }
    }
    return {
      sourceId: src.id,
      displayId: String(matched.id),
      name: isPrimary
        ? `Monitor ${idx + 1} (Principal · ${physRect.width}×${physRect.height})`
        : `Monitor ${idx + 1} (${physRect.width}×${physRect.height})`,
      primary: isPrimary,
      kind: 'screen',
      physX: physRect.x,
      physY: physRect.y,
      physWidth: physRect.width,
      physHeight: physRect.height,
      scaleFactor: matched.scaleFactor,
    };
  });

  const parallelTargets = ensureRemoteParallelSurface().listTargets();
  const combined = [...screens, ...parallelTargets];
  cachedRemoteDisplays = combined;
  return combined;
}

function ensureSessionManager(): SessionManager {
  if (!sessionManager) {
    const profilesStoragePath = path.join(
      app.getPath('userData'),
      'naveasy-profiles.json',
    );
    sessionManager = new SessionManager({ storagePath: profilesStoragePath });
  }
  return sessionManager;
}

function ensurePasswordManager(): PasswordManager {
  if (!passwordManager) {
    const userDataDir = app.getPath('userData');
    passwordManager = new PasswordManager({
      storagePath: path.join(userDataDir, 'naveasy-passwords.json'),
      fallbackKeyPath: path.join(userDataDir, '.naveasy-vault.key'),
      isPersistentProfile: (profileId) =>
        ensureSessionManager().getProfile(profileId)?.kind === 'persist',
    });
  }
  return passwordManager;
}

const DEFAULT_ACCEPT_LANGUAGES = 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7';

function setHeaderCaseInsensitive(
  headers: Record<string, string>,
  name: string,
  value: string,
): void {
  const target = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) {
      delete headers[key];
    }
  }
  headers[name] = value;
}

function getHeaderCaseInsensitive(
  headers: Record<string, string>,
  name: string,
): string | undefined {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

/**
 * Configures native Chrome User-Agent, Accept-Language, and coherent Sec-CH-UA
 * Client Hints on an isolated session so Google / Microsoft / Apple login flows
 * never fail due to Electron/Chromium Client Hints mismatches.
 */
function configureSessionAuthCompatibility(
  ses: SessionLike,
  nativeDesktopUa: string,
): void {
  ses.setUserAgent?.(nativeDesktopUa, DEFAULT_ACCEPT_LANGUAGES);
  if (configuredAuthSessions.has(ses)) return;
  configuredAuthSessions.add(ses);

  if (!ses.webRequest || typeof ses.webRequest.onBeforeSendHeaders !== 'function') {
    return;
  }

  const clientHints = buildChromeClientHintsHeaders(
    process.versions.chrome,
    process.platform,
  );
  const reducedAuthUa = buildReducedChromeUserAgent(
    process.versions.chrome,
    process.platform,
  );

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    const existingUa = getHeaderCaseInsensitive(headers, 'User-Agent') ?? '';
    const isMobileEmulated = /iPhone|iPad|Mobile Safari/i.test(existingUa);

    if (!isMobileEmulated) {
      if (getHeaderCaseInsensitive(headers, 'Sec-CH-UA') !== undefined) {
        setHeaderCaseInsensitive(headers, 'Sec-CH-UA', clientHints.secChUa);
      }
      if (
        getHeaderCaseInsensitive(headers, 'Sec-CH-UA-Full-Version-List') !==
        undefined
      ) {
        setHeaderCaseInsensitive(
          headers,
          'Sec-CH-UA-Full-Version-List',
          clientHints.secChUaFullVersionList,
        );
      }

      if (isProtectedAuthUrl(details.url)) {
        setHeaderCaseInsensitive(headers, 'User-Agent', reducedAuthUa);
        setHeaderCaseInsensitive(headers, 'Sec-CH-UA', clientHints.secChUa);
        setHeaderCaseInsensitive(
          headers,
          'Sec-CH-UA-Platform',
          clientHints.secChUaPlatform,
        );
        setHeaderCaseInsensitive(
          headers,
          'Sec-CH-UA-Mobile',
          clientHints.secChUaMobile,
        );
        const existingLang = getHeaderCaseInsensitive(
          headers,
          'Accept-Language',
        );
        if (!existingLang || !existingLang.includes(',')) {
          setHeaderCaseInsensitive(
            headers,
            'Accept-Language',
            DEFAULT_ACCEPT_LANGUAGES,
          );
        }
      }
    }

    callback({ requestHeaders: headers });
  });
}

function resolveAutofillPreloadPath(): string | undefined {
  const candidate = path.join(__dirname, '../preload/autofill.js');
  return fs.existsSync(candidate) ? candidate : undefined;
}

function resolveAutofillSenderContext(
  sender: Electron.WebContents,
): { viewportId: string; profileId: string } | null {
  const vpCtx = viewportManager?.resolveWebContentsContext(sender);
  if (vpCtx) return vpCtx;

  const wam = ensureWebAppManager();
  for (const [appId, win] of openWebAppWindows.entries()) {
    if (win && !win.isDestroyed() && win.webContents === sender) {
      const meta = wam.get(appId);
      const pid =
        meta?.profileId ?? ensureSessionManager().getActiveProfileId();
      return { viewportId: `webapp:${appId}`, profileId: pid };
    }
  }
  return null;
}

function ensureWebAppManager(): WebAppManager {
  if (!webAppManager) {
    const userDataDir = app.getPath('userData');
    const storagePath = path.join(userDataDir, 'naveasy-apps.json');
    const iconsDir = path.join(userDataDir, 'web-apps', 'icons');
    const startMenuDir =
      process.platform === 'win32'
        ? path.join(
            app.getPath('appData'),
            'Microsoft',
            'Windows',
            'Start Menu',
            'Programs',
            'NavEasy Apps',
          )
        : undefined;

    webAppManager = new WebAppManager({
      storagePath,
      iconsDir,
      hooks: {
        platform: process.platform,
        execPath: process.execPath,
        appPath: app.getAppPath(),
        isPackaged: app.isPackaged,
        desktopDir: app.getPath('desktop'),
        startMenuDir,
        writeShortcutLink: (shortcutPath, operation, options) =>
          shell.writeShortcutLink(shortcutPath, operation, options),
        normalizeImageToPng: (raw) => {
          const img = nativeImage.createFromBuffer(raw);
          if (img.isEmpty()) return null;
          return img.resize({ width: 64, height: 64, quality: 'best' }).toPNG();
        },
        createFallbackIconPng: () => {
          const bgra = createFallbackTileBgra64();
          const img = nativeImage.createFromBitmap(bgra, {
            width: 64,
            height: 64,
          });
          return img.isEmpty() ? null : img.toPNG();
        },
        fetchUrlBytes: async (url, profileId, timeoutMs, maxBytes) => {
          if (!isAllowedNavigationUrl(url)) return null;
          const sm = ensureSessionManager();
          const ses = await sm.ensureSessionReady(profileId);
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), timeoutMs);
          timer.unref();
          try {
            const fetchImpl =
              typeof ses.fetch === 'function'
                ? ses.fetch.bind(ses)
                : globalThis.fetch;
            const res = await fetchImpl(url, {
              method: 'GET',
              signal: controller.signal,
            });
            if (!res.ok) return null;
            const arr = await res.arrayBuffer();
            if (arr.byteLength === 0 || arr.byteLength > maxBytes) return null;
            return Buffer.from(arr);
          } catch {
            return null;
          } finally {
            clearTimeout(timer);
          }
        },
      },
    });
  }
  return webAppManager;
}

async function openWebAppWindow(webApp: InstalledWebApp): Promise<BrowserWindow> {
  const existing = openWebAppWindows.get(webApp.id);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return existing;
  }

  const sm = ensureSessionManager();
  const targetProfileId = sm.getProfile(webApp.profileId)
    ? webApp.profileId
    : sm.getActiveProfileId();
  const ses = await sm.ensureSessionReady(targetProfileId);
  const nativeDesktopUa = buildNativeDesktopUserAgent(
    app.userAgentFallback,
    process.versions.chrome,
  );
  configureSessionAuthCompatibility(ses, nativeDesktopUa);
  const autofillPreload = resolveAutofillPreloadPath();

  const initialTheme = ensurePreferencesStore().get().theme;
  let winIcon: Electron.NativeImage | undefined;
  if (webApp.iconPath && fs.existsSync(webApp.iconPath)) {
    const loaded = nativeImage.createFromPath(webApp.iconPath);
    if (!loaded.isEmpty()) winIcon = loaded;
  }

  const appWin = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 460,
    minHeight: 360,
    title: webApp.name,
    backgroundColor: getThemeBackgroundColor(initialTheme),
    autoHideMenuBar: true,
    ...(winIcon ? { icon: winIcon } : {}),
    webPreferences: {
      session: ses as Electron.Session,
      ...(autofillPreload ? { preload: autofillPreload } : {}),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  });

  // Give this dedicated app window its own Windows Taskbar AppUserModelId & pin relaunch command
  if (process.platform === 'win32' && typeof appWin.setAppDetails === 'function') {
    const launchArgs = buildWebAppLaunchArgs(webApp.id, {
      isPackaged: app.isPackaged,
      appPath: app.getAppPath(),
    });
    appWin.setAppDetails({
      appId: webApp.appUserModelId,
      appIconPath:
        webApp.iconPath && fs.existsSync(webApp.iconPath)
          ? webApp.iconPath
          : process.execPath,
      appIconIndex: 0,
      relaunchCommand: `"${process.execPath}" ${launchArgs}`,
      relaunchDisplayName: webApp.name,
    });
  }

  appWin.setMenuBarVisibility(false);
  appWin.webContents.setUserAgent(nativeDesktopUa);

  appWin.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  appWin.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedNavigationUrl(targetUrl)) {
      event.preventDefault();
    }
  });

  appWin.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAllowedNavigationUrl(url)) {
      return { action: 'deny' };
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        autoHideMenuBar: true,
        backgroundColor: getThemeBackgroundColor(initialTheme),
        ...(winIcon ? { icon: winIcon } : {}),
        webPreferences: {
          session: ses as Electron.Session,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webSecurity: true,
          allowRunningInsecureContent: false,
          webviewTag: false,
        },
      },
    };
  });

  appWin.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    const key = input.key.toLowerCase();
    if (key === 'f5' || (ctrl && key === 'r')) {
      event.preventDefault();
      if (input.shift) {
        appWin.webContents.reloadIgnoringCache();
      } else {
        appWin.webContents.reload();
      }
      return;
    }
    if (key === 'f12') {
      event.preventDefault();
      if (appWin.webContents.isDevToolsOpened()) {
        appWin.webContents.closeDevTools();
      } else {
        appWin.webContents.openDevTools({ mode: 'detach' });
      }
      return;
    }
    if (input.alt && key === 'arrowleft' && appWin.webContents.canGoBack()) {
      event.preventDefault();
      appWin.webContents.goBack();
      return;
    }
    if (input.alt && key === 'arrowright' && appWin.webContents.canGoForward()) {
      event.preventDefault();
      appWin.webContents.goForward();
      return;
    }
    if (ctrl && (key === '=' || key === '+')) {
      event.preventDefault();
      appWin.webContents.setZoomFactor(
        Math.min(2, Number((appWin.webContents.getZoomFactor() + 0.1).toFixed(2))),
      );
      return;
    }
    if (ctrl && key === '-') {
      event.preventDefault();
      appWin.webContents.setZoomFactor(
        Math.max(0.5, Number((appWin.webContents.getZoomFactor() - 0.1).toFixed(2))),
      );
      return;
    }
    if (ctrl && key === '0') {
      event.preventDefault();
      appWin.webContents.setZoomFactor(1);
    }
  });

  openWebAppWindows.set(webApp.id, appWin);
  appWin.on('closed', () => {
    openWebAppWindows.delete(webApp.id);
  });

  ensureWebAppManager().markOpened(webApp.id);
  await appWin.loadURL(webApp.url);
  return appWin;
}

function clearSplashWatchdog(): void {
  if (splashWatchdogTimer) {
    clearTimeout(splashWatchdogTimer);
    splashWatchdogTimer = null;
  }
}

function sendPlayToSplash(): void {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send(IPC_CHANNELS.EVENT_SPLASH_PLAY);
  }
}

function sendMainReadyToSplash(): void {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send(IPC_CHANNELS.EVENT_SPLASH_MAIN_READY);
  }
}

function markMainReadyForSplash(): void {
  if (splashMainReady) return;
  splashMainReady = true;
  sendMainReadyToSplash();
}

function clearMainWindowRevealFallback(): void {
  if (mainWindowRevealFallbackTimer) {
    clearTimeout(mainWindowRevealFallbackTimer);
    mainWindowRevealFallbackTimer = null;
  }
}

function revealMainWindow(): void {
  clearMainWindowRevealFallback();
  if (mainWindow && !mainWindow.isDestroyed()) {
    splashRevealed = true;
    splashPendingReveal = false;
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    if (!mainWindow.isVisible()) {
      mainWindow.show();
    }
    mainWindow.focus();
    return;
  }
  // Splash ended before mainWindow was constructed (e.g. splash load error or early watchdog):
  // flag pending reveal so createMainWindow shows immediately once constructed.
  splashPendingReveal = true;
}

function closeSplashWindow(): void {
  clearSplashWatchdog();
  if (splashWindow && !splashWindow.isDestroyed()) {
    const winToClose = splashWindow;
    splashWindow = null;
    winToClose.destroy();
  } else {
    splashWindow = null;
  }
}

function finishSplash(): void {
  clearSplashWatchdog();
  const currentMode = splashMode;

  if (currentMode === 'startup') {
    revealMainWindow();
    // Brief overlap so mainWindow paints its first visible frame underneath before splash closes
    const timer = setTimeout(() => {
      closeSplashWindow();
    }, 35);
    timer.unref();
    return;
  }

  closeSplashWindow();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
  }
}

function registerSplashIpcHandlers(): void {
  ipcMain.removeHandler(IPC_CHANNELS.SPLASH_GET_CONFIG);
  ipcMain.handle(IPC_CHANNELS.SPLASH_GET_CONFIG, (event): SplashConfig => {
    assertSplashSender(event);
    const prefs = ensurePreferencesStore().get();
    if (splashPlayDispatched) {
      setImmediate(() => {
        sendPlayToSplash();
      });
    }
    if (splashMainReady || splashMode === 'preview') {
      setImmediate(() => {
        sendMainReadyToSplash();
      });
    }
    return {
      version: app.getVersion(),
      soundEnabled: prefs.splashSound,
      mode: splashMode,
      theme: prefs.theme,
      autoPlay: splashPlayDispatched,
    };
  });

  ipcMain.removeHandler(IPC_CHANNELS.SPLASH_FINISHED);
  ipcMain.handle(IPC_CHANNELS.SPLASH_FINISHED, (event): { ok: boolean } => {
    assertSplashSender(event);
    finishSplash();
    return { ok: true };
  });
}

function openSplashWindow(mode: SplashMode): Promise<void> {
  if (splashWindow && !splashWindow.isDestroyed()) {
    if (mode === 'preview') {
      splashWindow.moveTop();
      splashWindow.focus();
    }
    return Promise.resolve();
  }

  splashMode = mode;
  splashPlayDispatched = false;
  if (mode === 'startup') {
    splashMainReady = false;
    splashRevealed = false;
    splashPendingReveal = false;
  } else {
    splashMainReady = true;
  }

  const splashPreloadPath = path.join(__dirname, '../preload/splash.js');
  // Omit backgroundColor when transparent: true to avoid Windows DWM composition glitches
  const win = new BrowserWindow({
    width: 580,
    height: 340,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    center: true,
    show: false,
    paintWhenInitiallyHidden: true,
    title: 'NavEasy Splash',
    webPreferences: {
      preload: splashPreloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  splashWindow = win;

  // Lock down splash window navigation strictly
  const rendererDevUrl = process.env.ELECTRON_RENDERER_URL;
  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!app.isPackaged && rendererDevUrl) {
      try {
        if (new URL(targetUrl).origin === new URL(rendererDevUrl).origin) {
          return;
        }
      } catch {
        // Fall through and block
      }
    }
    event.preventDefault();
  });

  return new Promise<void>((resolveShown) => {
    let shown = false;
    let showFallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const clearShowFallback = (): void => {
      if (showFallbackTimer) {
        clearTimeout(showFallbackTimer);
        showFallbackTimer = null;
      }
    };

    const showAndStartSplash = (): void => {
      if (shown) return;
      shown = true;
      clearShowFallback();

      if (!win.isDestroyed()) {
        win.center();
        win.setAlwaysOnTop(true, 'screen-saver');
        win.show();
        win.moveTop();
        win.focus();
        splashPlayDispatched = true;

        // Wait one compositor frame (~24ms) so DWM presents the visible window before starting animations
        const playTimer = setTimeout(() => {
          sendPlayToSplash();
          if (splashMainReady || splashMode === 'preview') {
            sendMainReadyToSplash();
          }
        }, 24);
        playTimer.unref();
      }

      resolveShown();
    };

    showFallbackTimer = setTimeout(() => {
      showAndStartSplash();
    }, SPLASH_SHOW_TIMEOUT_MS);
    showFallbackTimer.unref();

    win.once('ready-to-show', () => {
      showAndStartSplash();
    });

    win.webContents.on('did-finish-load', () => {
      if (!shown) {
        const afterLoadTimer = setTimeout(() => {
          showAndStartSplash();
        }, 50);
        afterLoadTimer.unref();
      } else {
        sendPlayToSplash();
        if (splashMainReady || splashMode === 'preview') {
          sendMainReadyToSplash();
        }
      }
    });

    win.webContents.on('did-fail-load', () => {
      clearShowFallback();
      resolveShown();
      finishSplash();
    });

    win.webContents.on('render-process-gone', () => {
      clearShowFallback();
      resolveShown();
      finishSplash();
    });

    win.on('closed', () => {
      clearShowFallback();
      clearSplashWatchdog();
      resolveShown();
      if (splashWindow === win) {
        splashWindow = null;
      }
      if (splashMode === 'startup' && !splashRevealed) {
        revealMainWindow();
      }
    });

    // Safety watchdog guarantees the app never stalls invisible if splash fails
    clearSplashWatchdog();
    splashWatchdogTimer = setTimeout(() => {
      finishSplash();
    }, SPLASH_WATCHDOG_MS);
    splashWatchdogTimer.unref();

    if (!app.isPackaged && rendererDevUrl) {
      const devBase = rendererDevUrl.endsWith('/')
        ? rendererDevUrl
        : `${rendererDevUrl}/`;
      const splashUrl = new URL('splash.html', devBase).toString();
      void win.loadURL(splashUrl).catch(() => {
        clearShowFallback();
        resolveShown();
        finishSplash();
      });
    } else {
      void win
        .loadFile(path.join(__dirname, '../renderer/splash.html'))
        .catch(() => {
          clearShowFallback();
          resolveShown();
          finishSplash();
        });
    }
  });
}

function getCurrentWindowState(): WindowState {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return { isMaximized: false, isFullScreen: false };
  }
  return {
    isMaximized: mainWindow.isMaximized(),
    isFullScreen: mainWindow.isFullScreen(),
  };
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function unwrapValidation<T>(
  result: { ok: true; value: T } | { ok: false; error: string },
): T {
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.value;
}

function validateTargetViewportOrAll(raw: unknown): string | 'all' {
  if (raw === undefined || raw === null || raw === 'all') {
    return 'all';
  }
  return unwrapValidation(validateId(raw, 'viewportId'));
}

function registerIpcHandlers(): void {
  const registeredChannels: string[] = [];

  const handle = <Args extends unknown[], Ret>(
    channel: string,
    fn: (...args: Args) => Ret | Promise<Ret>,
  ): void => {
    registeredChannels.push(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event, ...args) => {
      assertTrustedSender(event);
      return fn(...(args as Args));
    });
  };

  // Bootstrap
  handle(IPC_CHANNELS.APP_GET_INITIAL_STATE, async (): Promise<AppStateSnapshot> => {
    if (!sessionManager || !viewportManager || !cdpNetwork || !mockEngine) {
      throw new Error('Managers not initialized');
    }
    if (initialViewportReady) {
      await awaitWithTimeout(initialViewportReady, INITIAL_VIEWPORT_WAIT_MS);
    }
    const allViewports = viewportManager.listAllViewports();
    const viewports = viewportManager.listViewports();
    const securityReports: Record<string, SecurityAuditReport> = {};
    for (const vp of allViewports) {
      const rep = cdpNetwork.getSecurityReport(vp.id);
      if (rep) {
        securityReports[vp.id] = rep;
      }
    }

    return {
      profiles: sessionManager.listProfiles(),
      activeProfileId: sessionManager.getActiveProfileId(),
      tabs: viewportManager.listTabs(),
      activeTabId: viewportManager.getActiveTabId(),
      viewports,
      activeViewportId: viewportManager.getActiveViewportId(),
      syncNavigation: viewportManager.isSyncNavigationEnabled(),
      syncScroll: viewportManager.isSyncScrollEnabled(),
      mockRules: mockEngine.listRules(),
      networkEntries: cdpNetwork.listEntries(),
      consoleEntries: cdpNetwork.listConsoleEntries?.() ?? [],
      networkCondition: cdpNetwork.getNetworkCondition?.() ?? 'online',
      cacheDisabled: cdpNetwork.isCacheDisabled?.() ?? false,
      securityReports,
      bookmarks: bookmarksStore?.list() ?? [],
      installedApps: ensureWebAppManager().list(),
      remoteState: ensureRemoteManager().getPublicState(),
      updateState: ensureAppUpdateManager().getState(),
      passwords: ensurePasswordManager().getVaultSnapshot(),
      searchEngine: settingsStore?.getSearchEngine() ?? 'google',
      history:
        historyStore?.list({
          profileId: sessionManager.getActiveProfileId(),
          limit: 200,
        }) ?? [],
      downloads: downloadManager?.list() ?? [],
      windowState: getCurrentWindowState(),
      preferences: preferencesStore?.get() ?? { ...DEFAULT_APP_PREFERENCES },
      appVersions: {
        app: app.getVersion(),
        electron: process.versions.electron ?? 'unknown',
        chrome: process.versions.chrome ?? 'unknown',
        node: process.versions.node ?? 'unknown',
      },
    };
  });

  handle(
    IPC_CHANNELS.APP_UPDATE_PREFERENCES,
    (rawPatch: unknown): AppPreferences => {
      const patch = unwrapValidation(validatePreferencesPatch(rawPatch));
      const updated = ensurePreferencesStore().update(patch);
      if (patch.theme && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setBackgroundColor(getThemeBackgroundColor(updated.theme));
      }
      sendToRenderer(IPC_CHANNELS.EVENT_PREFERENCES_CHANGED, updated);
      return updated;
    },
  );

  handle(IPC_CHANNELS.APP_REPLAY_SPLASH, (): { ok: boolean } => {
    void openSplashWindow('preview');
    return { ok: true };
  });

  // Frameless Window Controls (strictly validated to mainWindow via handle())
  handle(IPC_CHANNELS.WINDOW_MINIMIZE, () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false };
    }
    mainWindow.minimize();
    return { ok: true };
  });

  handle(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE, (): WindowState => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { isMaximized: false, isFullScreen: false };
    }
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false);
    } else if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return getCurrentWindowState();
  });

  handle(IPC_CHANNELS.WINDOW_CLOSE, () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false };
    }
    mainWindow.close();
    return { ok: true };
  });

  handle(IPC_CHANNELS.WINDOW_GET_STATE, (): WindowState => {
    return getCurrentWindowState();
  });

  // Browser Tabs
  handle(IPC_CHANNELS.TAB_CREATE, async (rawInput?: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const input = unwrapValidation(validateCreateTabInput(rawInput));
    return viewportManager.createTab(input);
  });

  handle(IPC_CHANNELS.TAB_SWITCH, (rawTabId: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const tabId = unwrapValidation(validateId(rawTabId, 'tabId'));
    return viewportManager.switchTab(tabId);
  });

  handle(IPC_CHANNELS.TAB_CLOSE, async (rawTabId: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const tabId = unwrapValidation(validateId(rawTabId, 'tabId'));
    return viewportManager.closeTab(tabId);
  });

  handle(IPC_CHANNELS.TAB_DUPLICATE, async (rawTabId: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const tabId = unwrapValidation(validateId(rawTabId, 'tabId'));
    return viewportManager.duplicateTab(tabId);
  });

  // Viewports & Navigation
  handle(IPC_CHANNELS.VIEWPORT_CREATE, async (rawInput: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const input = unwrapValidation(validateCreateViewportInput(rawInput));
    return viewportManager.createViewport(input);
  });

  handle(IPC_CHANNELS.VIEWPORT_CLOSE, (rawViewportId: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const viewportId = unwrapValidation(validateId(rawViewportId, 'viewportId'));
    return { ok: viewportManager.closeViewport(viewportId) };
  });

  handle(IPC_CHANNELS.VIEWPORT_SET_ACTIVE, (rawViewportId: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const viewportId = unwrapValidation(validateId(rawViewportId, 'viewportId'));
    return { ok: viewportManager.setActiveViewport(viewportId) };
  });

  handle(IPC_CHANNELS.VIEWPORT_UPDATE_PRESET, async (rawPayload: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid updateViewportPreset payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const viewportId = unwrapValidation(validateId(rec.viewportId, 'viewportId'));
    const input = unwrapValidation(validateCreateViewportInput(rec.input));
    return viewportManager.updateViewportPreset(viewportId, input);
  });

  handle(IPC_CHANNELS.VIEWPORT_ROTATE, async (rawViewportId: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const viewportId = unwrapValidation(validateId(rawViewportId, 'viewportId'));
    return viewportManager.rotateViewport(viewportId);
  });

  handle(IPC_CHANNELS.VIEWPORT_SET_PROFILE, async (rawPayload: unknown) => {
    if (!viewportManager || !sessionManager || !cdpNetwork) {
      throw new Error('Managers not initialized');
    }
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid setViewportProfile payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const viewportId = unwrapValidation(validateId(rec.viewportId, 'viewportId'));
    const profileId = unwrapValidation(validateId(rec.profileId, 'profileId'));
    const profile = sessionManager.getProfile(profileId);
    if (!profile) {
      throw new Error(`Profile "${profileId}" does not exist`);
    }
    cdpNetwork.clearSecurityReport?.(viewportId);
    return viewportManager.setViewportProfile(viewportId, profile);
  });

  handle(IPC_CHANNELS.VIEWPORT_SET_FLUID_MODE, async (rawPayload: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid setViewportFluidMode payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const viewportId = unwrapValidation(validateId(rec.viewportId, 'viewportId'));
    if (typeof rec.fluidMode !== 'boolean') {
      throw new Error('fluidMode must be a boolean');
    }
    return viewportManager.setViewportFluidMode(viewportId, rec.fluidMode);
  });

  handle(IPC_CHANNELS.VIEWPORT_NAVIGATE, async (rawPayload: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid navigate payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    if (typeof rec.url !== 'string') {
      return { ok: false, error: 'URL must be a string' };
    }
    let viewportId: string | undefined;
    if (rec.viewportId !== undefined && rec.viewportId !== null) {
      viewportId = unwrapValidation(validateId(rec.viewportId, 'viewportId'));
    }
    const sync = typeof rec.sync === 'boolean' ? rec.sync : undefined;
    return viewportManager.navigate(rec.url, viewportId, sync);
  });

  handle(IPC_CHANNELS.VIEWPORT_GO_BACK, (rawViewportId?: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const viewportId =
      rawViewportId !== undefined && rawViewportId !== null
        ? unwrapValidation(validateId(rawViewportId, 'viewportId'))
        : undefined;
    return { ok: viewportManager.goBack(viewportId) };
  });

  handle(IPC_CHANNELS.VIEWPORT_GO_FORWARD, (rawViewportId?: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const viewportId =
      rawViewportId !== undefined && rawViewportId !== null
        ? unwrapValidation(validateId(rawViewportId, 'viewportId'))
        : undefined;
    return { ok: viewportManager.goForward(viewportId) };
  });

  handle(IPC_CHANNELS.VIEWPORT_RELOAD, (rawViewportId?: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const viewportId =
      rawViewportId !== undefined && rawViewportId !== null
        ? unwrapValidation(validateId(rawViewportId, 'viewportId'))
        : undefined;
    return { ok: viewportManager.reload(viewportId) };
  });

  handle(IPC_CHANNELS.VIEWPORT_STOP, (rawViewportId?: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const viewportId =
      rawViewportId !== undefined && rawViewportId !== null
        ? unwrapValidation(validateId(rawViewportId, 'viewportId'))
        : undefined;
    return { ok: viewportManager.stop(viewportId) };
  });

  handle(IPC_CHANNELS.VIEWPORT_SET_SYNC, (rawEnabled: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    if (typeof rawEnabled !== 'boolean') {
      throw new Error('syncNavigation must be a boolean');
    }
    return { syncNavigation: viewportManager.setSyncNavigation(rawEnabled) };
  });

  handle(IPC_CHANNELS.VIEWPORT_SET_SYNC_SCROLL, (rawEnabled: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    if (typeof rawEnabled !== 'boolean') {
      throw new Error('syncScroll must be a boolean');
    }
    return { syncScroll: viewportManager.setSyncScroll(rawEnabled) };
  });

  handle(IPC_CHANNELS.VIEWPORT_UPDATE_BOUNDS, (rawBounds: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const bounds = unwrapValidation(validateViewportBounds(rawBounds));
    viewportManager.updateBounds(bounds);
    return { ok: true };
  });

  handle(IPC_CHANNELS.VIEWPORT_SET_SUSPENDED, (rawSuspended: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    if (typeof rawSuspended !== 'boolean') {
      throw new Error('suspended must be a boolean');
    }
    return { suspended: viewportManager.setViewsSuspended(rawSuspended) };
  });

  handle(IPC_CHANNELS.VIEWPORT_OPEN_DEVTOOLS, async (rawViewportId: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const viewportId = unwrapValidation(validateId(rawViewportId, 'viewportId'));
    return { ok: await viewportManager.openDevTools(viewportId) };
  });

  handle(IPC_CHANNELS.VIEWPORT_CLOSE_DEVTOOLS, (rawViewportId: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const viewportId = unwrapValidation(validateId(rawViewportId, 'viewportId'));
    return { ok: viewportManager.closeDevTools(viewportId) };
  });

  handle(
    IPC_CHANNELS.VIEWPORT_CAPTURE_SCREENSHOT,
    async (rawPayload: unknown) => {
      if (!viewportManager) throw new Error('ViewportManager not initialized');
      if (
        typeof rawPayload !== 'object' ||
        rawPayload === null ||
        Array.isArray(rawPayload)
      ) {
        throw new Error('Invalid captureScreenshot payload');
      }
      const rec = rawPayload as Record<string, unknown>;
      const viewportId = unwrapValidation(validateId(rec.viewportId, 'viewportId'));
      const mode = unwrapValidation(validateScreenshotMode(rec.mode));
      return viewportManager.captureScreenshot(viewportId, mode);
    },
  );

  // Isolated Profiles & Proxy
  handle(IPC_CHANNELS.PROFILE_LIST, () => {
    if (!sessionManager) throw new Error('SessionManager not initialized');
    return sessionManager.listProfiles();
  });

  handle(IPC_CHANNELS.PROFILE_CREATE, async (rawInput: unknown) => {
    if (!sessionManager) throw new Error('SessionManager not initialized');
    const input = unwrapValidation(validateProfileInput(rawInput));
    return sessionManager.createProfile(input);
  });

  handle(IPC_CHANNELS.PROFILE_SWITCH, async (rawProfileId: unknown) => {
    if (!sessionManager || !viewportManager || !cdpNetwork) {
      throw new Error('Managers not initialized');
    }
    const profileId = unwrapValidation(validateId(rawProfileId, 'profileId'));
    const profile = sessionManager.switchProfile(profileId);
    // Clear stale security reports & network logs when switching global profile
    cdpNetwork.clearSecurityReport?.();
    cdpNetwork.clearEntries();
    const viewports = await viewportManager.rebuildForProfile(profile);
    if (historyStore) {
      sendToRenderer(
        IPC_CHANNELS.EVENT_HISTORY_CHANGED,
        historyStore.list({ profileId: profile.id, limit: 200 }),
      );
    }
    return { activeProfileId: profile.id, viewports };
  });

  handle(IPC_CHANNELS.PROFILE_DELETE, async (rawProfileId: unknown) => {
    if (!sessionManager || !viewportManager || !cdpNetwork) {
      throw new Error('Managers not initialized');
    }
    const profileId = unwrapValidation(validateId(rawProfileId, 'profileId'));
    const res = await sessionManager.deleteProfile(profileId);
    historyStore?.clearProfile(profileId);
    passwordManager?.deleteProfilePasswords(profileId);
    const fallbackProfile = sessionManager.getActiveProfile();
    await viewportManager.migrateViewportsFromProfile(
      profileId,
      fallbackProfile,
    );
    cdpNetwork.clearSecurityReport?.();
    if (historyStore) {
      sendToRenderer(
        IPC_CHANNELS.EVENT_HISTORY_CHANGED,
        historyStore.list({ profileId: fallbackProfile.id, limit: 200 }),
      );
    }
    return { ok: res.deleted, activeProfileId: res.activeProfileId };
  });

  handle(IPC_CHANNELS.PROFILE_SET_PROXY, async (rawPayload: unknown) => {
    if (!sessionManager) throw new Error('SessionManager not initialized');
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid setProfileProxy payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const profileId = unwrapValidation(validateId(rec.profileId, 'profileId'));
    const proxy = unwrapValidation(validateProxyConfig(rec.proxy));
    return sessionManager.setProfileProxy(profileId, proxy);
  });

  handle(IPC_CHANNELS.PROFILE_CLEAR_DATA, async (rawProfileId: unknown) => {
    if (!sessionManager) throw new Error('SessionManager not initialized');
    const profileId = unwrapValidation(validateId(rawProfileId, 'profileId'));
    await sessionManager.clearProfileData(profileId);
    if (historyStore?.clearProfile(profileId)) {
      if (profileId === sessionManager.getActiveProfileId()) {
        sendToRenderer(IPC_CHANNELS.EVENT_HISTORY_CHANGED, []);
      }
    }
    return { ok: true };
  });

  // Network / CDP / JWT / Throttling / Replay / HAR
  handle(IPC_CHANNELS.NETWORK_LIST, (rawViewportId?: unknown) => {
    if (!cdpNetwork) throw new Error('CdpNetworkManager not initialized');
    const viewportId =
      rawViewportId !== undefined && rawViewportId !== null
        ? unwrapValidation(validateId(rawViewportId, 'viewportId'))
        : undefined;
    return cdpNetwork.listEntries(viewportId);
  });

  handle(IPC_CHANNELS.NETWORK_CLEAR, (rawViewportId?: unknown) => {
    if (!cdpNetwork) throw new Error('CdpNetworkManager not initialized');
    const viewportId =
      rawViewportId !== undefined && rawViewportId !== null
        ? unwrapValidation(validateId(rawViewportId, 'viewportId'))
        : undefined;
    cdpNetwork.clearEntries(viewportId);
    return { ok: true };
  });

  handle(IPC_CHANNELS.NETWORK_SET_CONDITIONS, async (rawPayload: unknown) => {
    if (!cdpNetwork || !viewportManager) {
      throw new Error('Managers not initialized');
    }
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid setNetworkConditions payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const preset = unwrapValidation(validateNetworkConditionPreset(rec.preset));
    const target = validateTargetViewportOrAll(rec.viewportId);
    await cdpNetwork.setNetworkConditions?.(target, preset);
    viewportManager.updateNetworkFlags(target, { networkCondition: preset });
    return { preset };
  });

  handle(
    IPC_CHANNELS.NETWORK_SET_CACHE_DISABLED,
    async (rawPayload: unknown) => {
      if (!cdpNetwork || !viewportManager) {
        throw new Error('Managers not initialized');
      }
      if (
        typeof rawPayload !== 'object' ||
        rawPayload === null ||
        Array.isArray(rawPayload)
      ) {
        throw new Error('Invalid setCacheDisabled payload');
      }
      const rec = rawPayload as Record<string, unknown>;
      if (typeof rec.disabled !== 'boolean') {
        throw new Error('disabled must be a boolean');
      }
      const target = validateTargetViewportOrAll(rec.viewportId);
      await cdpNetwork.setCacheDisabled?.(target, rec.disabled);
      viewportManager.updateNetworkFlags(target, {
        cacheDisabled: rec.disabled,
      });
      return { cacheDisabled: rec.disabled };
    },
  );

  handle(
    IPC_CHANNELS.NETWORK_REPLAY,
    async (rawInput: unknown): Promise<ReplayRequestResult> => {
      if (!sessionManager || !viewportManager || !cdpNetwork) {
        throw new Error('Managers not initialized');
      }
      const input = unwrapValidation(validateReplayRequestInput(rawInput));

      const vp = input.viewportId
        ? viewportManager.getViewport(input.viewportId)
        : undefined;
      const profileId =
        input.profileId ?? vp?.profileId ?? sessionManager.getActiveProfileId();
      const viewportId =
        input.viewportId ?? viewportManager.getActiveViewportId() ?? 'replay';

      const ses = await sessionManager.ensureSessionReady(profileId);
      const startedAt = Date.now();
      const cleanHeaders: Record<string, string> = {};
      const recordedReqHeaders: NetworkHeader[] = [];

      for (const h of input.headers ?? []) {
        const lower = h.name.toLowerCase();
        if (
          h.name.startsWith(':') ||
          lower === 'host' ||
          lower === 'content-length' ||
          lower === 'connection'
        ) {
          continue;
        }
        cleanHeaders[h.name] = h.value;
        recordedReqHeaders.push({ name: h.name, value: h.value });
      }

      const fetchImpl =
        typeof ses.fetch === 'function' ? ses.fetch.bind(ses) : globalThis.fetch;

      try {
        const response = await fetchImpl(input.url, {
          method: input.method,
          headers: cleanHeaders,
          ...(input.body !== undefined &&
          input.body.length > 0 &&
          input.method !== 'GET' &&
          input.method !== 'HEAD'
            ? { body: input.body }
            : {}),
        });

        const durationMs = Math.max(0, Date.now() - startedAt);
        const responseHeaders: NetworkHeader[] = [];
        response.headers.forEach((value, name) => {
          responseHeaders.push({ name, value });
        });

        const rawText = await response.text();
        const byteLen = Buffer.byteLength(rawText, 'utf8');
        const truncated = byteLen > REPLAY_MAX_BODY_BYTES;
        const preview = truncated
          ? Buffer.from(rawText, 'utf8')
              .subarray(0, REPLAY_MAX_BODY_BYTES)
              .toString('utf8')
          : rawText;

        cdpNetwork.recordSyntheticEntry?.({
          requestId: `replay-${crypto.randomBytes(4).toString('hex')}`,
          viewportId,
          profileId,
          url: input.url,
          method: input.method,
          resourceType: 'Fetch',
          status: response.status,
          statusText: response.statusText,
          mimeType: response.headers.get('content-type') ?? undefined,
          startedAt,
          durationMs,
          encodedDataLength: byteLen,
          requestHeaders: recordedReqHeaders,
          responseHeaders,
          requestPostData: input.body,
          responseBodyPreview: preview,
          responseBodyTruncated: truncated,
          mocked: false,
          jwts: [],
        });

        return {
          ok: true,
          status: response.status,
          statusText: response.statusText,
          durationMs,
          responseHeaders,
          responseBodyPreview: preview,
          responseBodyTruncated: truncated,
        };
      } catch (err) {
        const durationMs = Math.max(0, Date.now() - startedAt);
        const errorMessage = err instanceof Error ? err.message : String(err);
        cdpNetwork.recordSyntheticEntry?.({
          requestId: `replay-${crypto.randomBytes(4).toString('hex')}`,
          viewportId,
          profileId,
          url: input.url,
          method: input.method,
          resourceType: 'Fetch',
          startedAt,
          durationMs,
          failed: true,
          errorText: errorMessage,
          requestHeaders: recordedReqHeaders,
          responseHeaders: [],
          requestPostData: input.body,
          mocked: false,
          jwts: [],
        });
        return {
          ok: false,
          durationMs,
          responseHeaders: [],
          error: errorMessage,
        };
      }
    },
  );

  handle(
    IPC_CHANNELS.NETWORK_EXPORT_HAR,
    async (rawViewportId?: unknown): Promise<ExportResult> => {
      if (!cdpNetwork || !mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, error: 'Window unavailable' };
      }
      const viewportId =
        rawViewportId !== undefined && rawViewportId !== null
          ? unwrapValidation(validateId(rawViewportId, 'viewportId'))
          : undefined;
      const entries = cdpNetwork.listEntries(viewportId);
      const har = toHarArchive(entries, app.getVersion());
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const saveRes = await dialog.showSaveDialog(mainWindow, {
        title: 'Exportar histórico de rede (HAR 1.2) — NavEasy',
        defaultPath: `naveasy-network-${stamp}.har`,
        filters: [
          { name: 'HTTP Archive (HAR)', extensions: ['har', 'json'] },
        ],
      });
      if (saveRes.canceled || !saveRes.filePath) {
        return { ok: false, canceled: true };
      }
      await fsp.writeFile(saveRes.filePath, JSON.stringify(har, null, 2), 'utf8');
      return { ok: true, savedPath: saveRes.filePath };
    },
  );

  handle(IPC_CHANNELS.JWT_DECODE, (rawToken: unknown) => {
    const token = unwrapValidation(validateJwtInput(rawToken));
    return decodeJwtSafe(token, 'manual');
  });

  // Security Audit
  handle(IPC_CHANNELS.SECURITY_GET_REPORT, (rawViewportId: unknown) => {
    if (!cdpNetwork) throw new Error('CdpNetworkManager not initialized');
    const viewportId = unwrapValidation(validateId(rawViewportId, 'viewportId'));
    return cdpNetwork.getSecurityReport(viewportId);
  });

  handle(IPC_CHANNELS.SECURITY_REAUDIT, async (rawViewportId: unknown) => {
    if (!cdpNetwork) throw new Error('CdpNetworkManager not initialized');
    const viewportId = unwrapValidation(validateId(rawViewportId, 'viewportId'));
    return cdpNetwork.reauditViewport(viewportId);
  });

  handle(
    IPC_CHANNELS.SECURITY_EXPORT_REPORT,
    async (rawPayload: unknown): Promise<ExportResult> => {
      if (!cdpNetwork || !mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, error: 'Window unavailable' };
      }
      const { viewportId, format } = unwrapValidation(
        validateSecurityExportInput(rawPayload),
      );
      const report = cdpNetwork.getSecurityReport(viewportId);
      if (!report) {
        return { ok: false, error: 'Nenhum relatório de segurança disponível para esta tela' };
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const ext = format === 'markdown' ? 'md' : 'json';
      const content =
        format === 'markdown'
          ? exportSecurityReportMarkdown(report)
          : JSON.stringify(report, null, 2);

      const saveRes = await dialog.showSaveDialog(mainWindow, {
        title: 'Exportar relatório de segurança — NavEasy',
        defaultPath: `naveasy-security-${stamp}.${ext}`,
        filters: [
          format === 'markdown'
            ? { name: 'Markdown', extensions: ['md'] }
            : { name: 'JSON', extensions: ['json'] },
        ],
      });

      if (saveRes.canceled || !saveRes.filePath) {
        return { ok: false, canceled: true };
      }
      await fsp.writeFile(saveRes.filePath, content, 'utf8');
      return { ok: true, savedPath: saveRes.filePath };
    },
  );

  // Mock Engine
  handle(IPC_CHANNELS.MOCK_LIST, () => {
    if (!mockEngine) throw new Error('MockEngine not initialized');
    return mockEngine.listRules();
  });

  handle(IPC_CHANNELS.MOCK_ADD, async (rawInput: unknown) => {
    if (!mockEngine || !cdpNetwork) throw new Error('Managers not initialized');
    const input = unwrapValidation(validateMockRuleInput(rawInput));
    const created = mockEngine.addRule(input);
    await cdpNetwork.syncFetchInterception();
    return created;
  });

  handle(IPC_CHANNELS.MOCK_UPDATE, async (rawPayload: unknown) => {
    if (!mockEngine || !cdpNetwork) throw new Error('Managers not initialized');
    const { id, patch } = unwrapValidation(validateMockRulePatch(rawPayload));
    const updated = mockEngine.updateRule(id, patch);
    await cdpNetwork.syncFetchInterception();
    return updated;
  });

  handle(IPC_CHANNELS.MOCK_REMOVE, async (rawRuleId: unknown) => {
    if (!mockEngine || !cdpNetwork) throw new Error('Managers not initialized');
    const ruleId = unwrapValidation(validateId(rawRuleId, 'ruleId'));
    const removed = mockEngine.removeRule(ruleId);
    await cdpNetwork.syncFetchInterception();
    return { ok: removed };
  });

  handle(IPC_CHANNELS.MOCK_TOGGLE, async (rawPayload: unknown) => {
    if (!mockEngine || !cdpNetwork) throw new Error('Managers not initialized');
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid toggleMockRule payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const ruleId = unwrapValidation(validateId(rec.ruleId, 'ruleId'));
    if (typeof rec.enabled !== 'boolean') {
      throw new Error('enabled must be a boolean');
    }
    const updated = mockEngine.toggleRule(ruleId, rec.enabled);
    await cdpNetwork.syncFetchInterception();
    return updated;
  });

  handle(IPC_CHANNELS.MOCK_MOVE, async (rawPayload: unknown) => {
    if (!mockEngine || !cdpNetwork) throw new Error('Managers not initialized');
    const { id, direction } = unwrapValidation(validateMockMoveInput(rawPayload));
    const rules = mockEngine.moveRule(id, direction);
    await cdpNetwork.syncFetchInterception();
    return rules;
  });

  handle(IPC_CHANNELS.MOCK_EXPORT_JSON, async () => {
    if (!mockEngine || !mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, error: 'Window unavailable' };
    }
    const json = mockEngine.exportRulesJson();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const saveRes = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar regras de Mock (JSON) — NavEasy',
      defaultPath: `naveasy-mocks-${stamp}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: false, canceled: true, json };
    }
    await fsp.writeFile(saveRes.filePath, json, 'utf8');
    return { ok: true, savedPath: saveRes.filePath, json };
  });

  handle(IPC_CHANNELS.MOCK_IMPORT_JSON, async (rawPayload: unknown) => {
    if (!mockEngine || !cdpNetwork) throw new Error('Managers not initialized');
    const { rawJson, mode } = unwrapValidation(
      validateMockImportInput(rawPayload),
    );
    const rules = mockEngine.importRulesJson(rawJson, mode);
    await cdpNetwork.syncFetchInterception();
    return rules;
  });

  handle(IPC_CHANNELS.MOCK_CLEAR_HITS, () => {
    if (!mockEngine) throw new Error('MockEngine not initialized');
    mockEngine.clearHits();
    return { ok: true };
  });

  // Unified Console
  handle(IPC_CHANNELS.CONSOLE_LIST, (rawViewportId?: unknown) => {
    if (!cdpNetwork) throw new Error('CdpNetworkManager not initialized');
    const viewportId =
      rawViewportId !== undefined && rawViewportId !== null
        ? unwrapValidation(validateId(rawViewportId, 'viewportId'))
        : undefined;
    return cdpNetwork.listConsoleEntries?.(viewportId) ?? [];
  });

  handle(IPC_CHANNELS.CONSOLE_CLEAR, (rawViewportId?: unknown) => {
    if (!cdpNetwork) throw new Error('CdpNetworkManager not initialized');
    const viewportId =
      rawViewportId !== undefined && rawViewportId !== null
        ? unwrapValidation(validateId(rawViewportId, 'viewportId'))
        : undefined;
    cdpNetwork.clearConsoleEntries?.(viewportId);
    return { ok: true };
  });

  // Cookies & Web Storage
  handle(IPC_CHANNELS.COOKIES_LIST, async (rawPayload: unknown) => {
    if (!sessionManager) throw new Error('SessionManager not initialized');
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid listCookies payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const profileId = unwrapValidation(validateId(rec.profileId, 'profileId'));
    const filterUrl =
      typeof rec.filterUrl === 'string' && rec.filterUrl.trim().length > 0
        ? rec.filterUrl.trim()
        : undefined;
    return sessionManager.listCookies(profileId, filterUrl);
  });

  handle(IPC_CHANNELS.COOKIES_SET, async (rawPayload: unknown) => {
    if (!sessionManager) throw new Error('SessionManager not initialized');
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid setCookie payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const profileId = unwrapValidation(validateId(rec.profileId, 'profileId'));
    const cookie = unwrapValidation(validateSetCookieInput(rec.cookie));
    await sessionManager.setCookie(profileId, cookie);
    return { ok: true };
  });

  handle(IPC_CHANNELS.COOKIES_REMOVE, async (rawPayload: unknown) => {
    if (!sessionManager) throw new Error('SessionManager not initialized');
    const { profileId, url, name } = unwrapValidation(
      validateRemoveCookieInput(rawPayload),
    );
    await sessionManager.removeCookie(profileId, url, name);
    return { ok: true };
  });

  handle(IPC_CHANNELS.STORAGE_GET, async (rawPayload: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid getWebStorage payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const viewportId = unwrapValidation(validateId(rec.viewportId, 'viewportId'));
    const kind = unwrapValidation(validateWebStorageKind(rec.kind));
    return viewportManager.getWebStorage(viewportId, kind);
  });

  handle(IPC_CHANNELS.STORAGE_SET, async (rawPayload: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const { viewportId, kind, key, value } = unwrapValidation(
      validateWebStorageSetInput(rawPayload),
    );
    await viewportManager.setWebStorage(viewportId, kind, key, value);
    return { ok: true };
  });

  handle(IPC_CHANNELS.STORAGE_REMOVE, async (rawPayload: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    const { viewportId, kind, key } = unwrapValidation(
      validateWebStorageRemoveInput(rawPayload),
    );
    await viewportManager.removeWebStorage(viewportId, kind, key);
    return { ok: true };
  });

  handle(IPC_CHANNELS.STORAGE_CLEAR, async (rawPayload: unknown) => {
    if (!viewportManager) throw new Error('ViewportManager not initialized');
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid clearWebStorage payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const viewportId = unwrapValidation(validateId(rec.viewportId, 'viewportId'));
    const kind = unwrapValidation(validateWebStorageKind(rec.kind));
    await viewportManager.clearWebStorage(viewportId, kind);
    return { ok: true };
  });

  // Bookmarks
  handle(IPC_CHANNELS.BOOKMARKS_LIST, () => {
    return bookmarksStore?.list() ?? [];
  });

  handle(IPC_CHANNELS.BOOKMARKS_ADD, (rawInput: unknown) => {
    if (!bookmarksStore) throw new Error('BookmarkStore not initialized');
    const input = unwrapValidation(validateBookmarkInput(rawInput));
    const created = bookmarksStore.add(input);
    sendToRenderer(IPC_CHANNELS.EVENT_BOOKMARKS_CHANGED, bookmarksStore.list());

    // Enrich favicon & live page preview asynchronously so IPC stays instant
    void bookmarksStore
      .enrichBookmarkFavicon(created.id, {
        preferredFaviconUrl: input.faviconUrl,
      })
      .catch(() => {});

    if (input.sourceViewportId && viewportManager) {
      void viewportManager
        .captureViewportThumbnail(input.sourceViewportId)
        .then((jpeg) => {
          if (jpeg && bookmarksStore) {
            bookmarksStore.setThumbnailJpeg(created.id, jpeg);
          }
        })
        .catch(() => {});
    }

    return created;
  });

  handle(IPC_CHANNELS.BOOKMARKS_REMOVE, (rawId: unknown) => {
    if (!bookmarksStore) throw new Error('BookmarkStore not initialized');
    const id = unwrapValidation(validateId(rawId, 'id'));
    const pendingThumb = bookmarkThumbTimers.get(id);
    if (pendingThumb) {
      clearTimeout(pendingThumb);
      bookmarkThumbTimers.delete(id);
    }
    const removed = bookmarksStore.remove(id);
    if (removed) {
      sendToRenderer(
        IPC_CHANNELS.EVENT_BOOKMARKS_CHANGED,
        bookmarksStore.list(),
      );
    }
    return { ok: removed };
  });

  // Search Engine Settings
  handle(IPC_CHANNELS.SETTINGS_SET_SEARCH_ENGINE, (rawEngine: unknown) => {
    if (!settingsStore || !viewportManager) {
      throw new Error('SettingsStore not initialized');
    }
    const engine = unwrapValidation(validateSearchEngineId(rawEngine));
    const updated = settingsStore.setSearchEngine(engine);
    viewportManager.setSearchEngine(engine);
    sendToRenderer(IPC_CHANNELS.EVENT_SETTINGS_CHANGED, updated);
    return { searchEngine: updated.searchEngine };
  });

  // Live Omnibox Autocomplete (Bookmarks + Active Profile History + Remote Search Suggestions)
  handle(
    IPC_CHANNELS.OMNIBOX_SUGGEST,
    async (rawPayload: unknown): Promise<OmniboxSuggestion[]> => {
      if (!sessionManager || !bookmarksStore || !historyStore || !settingsStore) {
        return [];
      }
      const { query, profileId } = unwrapValidation(
        validateOmniboxQuery(rawPayload),
      );
      const targetProfileId =
        profileId ?? sessionManager.getActiveProfileId();
      const engine = settingsStore.getSearchEngine();
      const engineLabel = SEARCH_ENGINES[engine].label;
      const lower = query.toLowerCase();

      const suggestions: OmniboxSuggestion[] = [];
      const seenKeys = new Set<string>();
      const pushUnique = (item: OmniboxSuggestion): void => {
        const key = `${item.kind}:${item.url.toLowerCase()}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        suggestions.push(item);
      };

      if (query.length === 0) {
        for (const bm of bookmarksStore.list().slice(0, 4)) {
          pushUnique({
            id: `omnibox-bm-${bm.id}`,
            kind: 'bookmark',
            label: bm.label,
            url: bm.url,
            sublabel: bm.desc ?? bm.url,
          });
        }
        for (const h of historyStore.list({
          profileId: targetProfileId,
          limit: 4,
        })) {
          pushUnique({
            id: `omnibox-hist-${h.id}`,
            kind: 'history',
            label: h.title,
            url: h.url,
            sublabel: h.url,
          });
        }
        return suggestions;
      }

      // Check if query is a direct URL/domain vs search term (never suggesting blocked schemes!)
      const directUrlCheck = validateNavigationUrl(query, {
        allowBareLocalhost: true,
        allowBareDomains: true,
        allowSearchFallback: false,
      });
      const fallbackCheck = validateNavigationUrl(query, {
        allowBareLocalhost: true,
        allowBareDomains: true,
        allowSearchFallback: true,
        searchEngine: engine,
      });
      if (!fallbackCheck.ok) {
        // Forbidden scheme (file://, javascript:, etc.) -> return zero suggestions
        return [];
      }

      if (directUrlCheck.ok) {
        pushUnique({
          id: 'omnibox-direct-url',
          kind: 'url',
          label: query,
          url: directUrlCheck.value,
          sublabel: `Abrir ${directUrlCheck.value}`,
        });
      } else {
        pushUnique({
          id: 'omnibox-direct-search',
          kind: 'search',
          label: query,
          url: buildSearchUrl(query, engine),
          sublabel: `Pesquisar no ${engineLabel}`,
          engine,
        });
      }

      // Local bookmark matches
      let bmMatches = 0;
      for (const bm of bookmarksStore.list()) {
        if (
          bm.label.toLowerCase().includes(lower) ||
          bm.url.toLowerCase().includes(lower) ||
          (bm.desc && bm.desc.toLowerCase().includes(lower))
        ) {
          pushUnique({
            id: `omnibox-bm-${bm.id}`,
            kind: 'bookmark',
            label: bm.label,
            url: bm.url,
            sublabel: bm.url,
          });
          bmMatches += 1;
          if (bmMatches >= 3) break;
        }
      }

      // Isolated active-profile history matches (never leaks another profile's history!)
      const historyMatches = historyStore.list({
        profileId: targetProfileId,
        query,
        limit: 4,
      });
      for (const h of historyMatches) {
        pushUnique({
          id: `omnibox-hist-${h.id}`,
          kind: 'history',
          label: h.title,
          url: h.url,
          sublabel: h.url,
        });
      }

      // Remote web autocomplete via isolated session fetch (skip for explicit URLs/localhost)
      const looksLikeExplicitUrl =
        /^https?:\/\//i.test(query) ||
        /^(localhost|127\.0\.0\.1|\[::1\])/i.test(query);
      if (!looksLikeExplicitUrl && query.length >= 2) {
        try {
          const ses = await sessionManager.ensureSessionReady(targetProfileId);
          const remoteTerms = await fetchRemoteSearchSuggestions(
            query,
            engine,
            ses,
          );
          let added = 0;
          for (const term of remoteTerms) {
            if (term.toLowerCase() === lower) continue;
            pushUnique({
              id: `omnibox-remote-${added}-${term}`,
              kind: 'search',
              label: term,
              url: buildSearchUrl(term, engine),
              sublabel: `Pesquisar no ${engineLabel}`,
              engine,
            });
            added += 1;
            if (added >= 5) break;
          }
        } catch {
          // Offline / timeout -> graceful fallback to local + primary suggestions
        }
      }

      return suggestions.slice(0, 10);
    },
  );

  // Isolated Browsing History
  handle(IPC_CHANNELS.HISTORY_LIST, (rawFilter?: unknown) => {
    if (!historyStore || !sessionManager) return [];
    const filter = unwrapValidation(validateHistoryQuery(rawFilter));
    const profileId = filter.profileId ?? sessionManager.getActiveProfileId();
    return historyStore.list({
      profileId,
      query: filter.query,
      limit: filter.limit,
    });
  });

  handle(IPC_CHANNELS.HISTORY_CLEAR, (rawProfileId?: unknown) => {
    if (!historyStore || !sessionManager) {
      throw new Error('HistoryStore not initialized');
    }
    const profileId =
      rawProfileId !== undefined && rawProfileId !== null && rawProfileId !== ''
        ? unwrapValidation(validateId(rawProfileId, 'profileId'))
        : sessionManager.getActiveProfileId();
    historyStore.clearProfile(profileId);
    if (profileId === sessionManager.getActiveProfileId()) {
      sendToRenderer(IPC_CHANNELS.EVENT_HISTORY_CHANGED, []);
    }
    return { ok: true };
  });

  handle(IPC_CHANNELS.HISTORY_REMOVE, (rawId: unknown) => {
    if (!historyStore || !sessionManager) {
      throw new Error('HistoryStore not initialized');
    }
    const id = unwrapValidation(validateId(rawId, 'id'));
    const res = historyStore.remove(id);
    if (res.removed && res.profileId === sessionManager.getActiveProfileId()) {
      sendToRenderer(
        IPC_CHANNELS.EVENT_HISTORY_CHANGED,
        historyStore.list({ profileId: res.profileId, limit: 200 }),
      );
    }
    return { ok: res.removed };
  });

  // Download Manager
  handle(IPC_CHANNELS.DOWNLOAD_LIST, () => {
    return downloadManager?.list() ?? [];
  });

  handle(IPC_CHANNELS.DOWNLOAD_CANCEL, (rawId: unknown) => {
    if (!downloadManager) throw new Error('DownloadManager not initialized');
    const id = unwrapValidation(validateId(rawId, 'id'));
    return { ok: downloadManager.cancel(id) };
  });

  handle(IPC_CHANNELS.DOWNLOAD_SHOW_IN_FOLDER, (rawId: unknown) => {
    if (!downloadManager) throw new Error('DownloadManager not initialized');
    const id = unwrapValidation(validateId(rawId, 'id'));
    return { ok: downloadManager.showInFolder(id) };
  });

  handle(IPC_CHANNELS.DOWNLOAD_CLEAR, () => {
    if (!downloadManager) throw new Error('DownloadManager not initialized');
    downloadManager.clearFinished();
    return { ok: true };
  });

  // Installed Web Apps (Site as App)
  handle(IPC_CHANNELS.WEBAPPS_LIST, () => {
    return ensureWebAppManager().list();
  });

  handle(IPC_CHANNELS.WEBAPPS_INSTALL, async (rawInput: unknown) => {
    const input = unwrapValidation(validateInstallWebAppInput(rawInput));
    const sm = ensureSessionManager();
    const targetProfileId =
      input.profileId && sm.getProfile(input.profileId)
        ? input.profileId
        : sm.getActiveProfileId();
    const installed = await ensureWebAppManager().install({
      ...input,
      profileId: targetProfileId,
    });
    if (input.openAfterInstall !== false) {
      void openWebAppWindow(installed).catch((err) => {
        console.error('[NavEasy] Failed to launch newly installed web app:', err);
      });
    }
    return installed;
  });

  handle(IPC_CHANNELS.WEBAPPS_LAUNCH, async (rawAppId: unknown) => {
    const appId = unwrapValidation(validateId(rawAppId, 'appId'));
    const found = ensureWebAppManager().get(appId);
    if (!found) {
      return { ok: false };
    }
    await openWebAppWindow(found);
    return { ok: true };
  });

  handle(IPC_CHANNELS.WEBAPPS_UNINSTALL, (rawAppId: unknown) => {
    const appId = unwrapValidation(validateId(rawAppId, 'appId'));
    const openWin = openWebAppWindows.get(appId);
    if (openWin && !openWin.isDestroyed()) {
      openWin.close();
    }
    return { ok: ensureWebAppManager().uninstall(appId) };
  });

  // NavEasy Remote (Full-PC AnyDesk Parity + Parallel Mode)
  handle(IPC_CHANNELS.REMOTE_GET_STATE, () => {
    return ensureRemoteManager().getPublicState();
  });

  handle(IPC_CHANNELS.REMOTE_UPDATE_CONFIG, (rawPatch: unknown) => {
    const patch = unwrapValidation(validateRemoteConfigUpdate(rawPatch));
    const next = ensureRemoteManager().updateConfig(patch);
    if (!next.hostEnabled) {
      win32InputController?.dispose();
      remoteCursorOverlay?.hide();
      remotePrivacyOverlay?.hideAll();
      remoteWhiteboardOverlay?.clear();
      remoteFileTransfer?.dispose();
      remoteParallelSurface?.dispose();
      remoteParallelSurface = null;
      syncHostClipboardWatcher();
    } else if (!next.independentCursor) {
      remoteCursorOverlay?.hide();
    }
    return next;
  });

  handle(IPC_CHANNELS.REMOTE_LIST_DISPLAYS, async () => {
    return listRemoteDisplays();
  });

  handle(IPC_CHANNELS.REMOTE_CREATE_CHALLENGE, (rawPayload: unknown) => {
    if (typeof rawPayload === 'string') {
      const sessionId = unwrapValidation(validateId(rawPayload, 'sessionId'));
      return ensureRemoteManager().createChallenge(sessionId);
    }
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid challenge payload');
    }
    const rec = rawPayload as { sessionId?: unknown; controllerLabel?: unknown };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    const label =
      typeof rec.controllerLabel === 'string'
        ? rec.controllerLabel.slice(0, 48)
        : undefined;
    return ensureRemoteManager().createChallenge(sessionId, label);
  });

  handle(IPC_CHANNELS.REMOTE_VERIFY_CHALLENGE, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid challenge verify payload');
    }
    const rec = rawPayload as {
      sessionId?: unknown;
      proofHex?: unknown;
      controllerLabel?: unknown;
    };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    if (typeof rec.proofHex !== 'string') {
      return { ok: false, error: 'Prova criptográfica inválida.' };
    }
    const label =
      typeof rec.controllerLabel === 'string'
        ? rec.controllerLabel.slice(0, 48)
        : undefined;
    const res = ensureRemoteManager().verifyChallenge(
      sessionId,
      rec.proofHex,
      label,
    );
    if (res.ok) {
      ensureWin32Input().ensureStarted();
      syncHostClipboardWatcher();
    }
    return res;
  });

  handle(IPC_CHANNELS.REMOTE_SET_SESSION_FLAGS, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid session flags payload');
    }
    const rec = rawPayload as {
      sessionId?: unknown;
      flags?: { lockOnDisconnect?: unknown };
    };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    const rm = ensureRemoteManager();
    if (!rm.isSessionAuthorized(sessionId)) {
      return { ok: false };
    }
    const lockOnDisconnect =
      typeof rec.flags?.lockOnDisconnect === 'boolean'
        ? rec.flags.lockOnDisconnect
        : undefined;
    rm.setSessionFlags(sessionId, { lockOnDisconnect });
    return { ok: true };
  });

  handle(IPC_CHANNELS.REMOTE_END_SESSION, (rawSessionId?: unknown) => {
    const rm = ensureRemoteManager();
    let shouldLockOnDisconnect = false;
    if (
      rawSessionId !== undefined &&
      rawSessionId !== null &&
      rawSessionId !== ''
    ) {
      const sessionId = unwrapValidation(validateId(rawSessionId, 'sessionId'));
      const ended = rm.endSession(sessionId);
      if (ended?.lockOnDisconnect) {
        shouldLockOnDisconnect = true;
      }
      remoteParallelSurface?.stopSessionStream(sessionId);
      remoteFileTransfer?.cleanupSession(sessionId);
    } else {
      const endedList = rm.endAllSessions();
      shouldLockOnDisconnect = endedList.some((s) => s.lockOnDisconnect);
      remoteParallelSurface?.dispose();
      remoteParallelSurface = null;
      remoteFileTransfer?.dispose();
    }

    syncHostSecurityOverlays();
    syncHostClipboardWatcher();

    if (shouldLockOnDisconnect) {
      executeRemoteSystemAction('lock-workstation', win32InputController);
    }

    if (!rm.hasAnyAuthorizedSession()) {
      win32InputController?.dispose();
      remoteCursorOverlay?.hide();
      remotePrivacyOverlay?.hideAll();
      remoteWhiteboardOverlay?.clear();
    }
    return { ok: true };
  });

  const dispatchRemoteInput = async (
    rawPayload: unknown,
  ): Promise<{ ok: boolean }> => {
    const validated = validateRemoteInputPayload(rawPayload);
    if (!validated.ok) return { ok: false };
    const { sessionId, sourceId, event } = validated.value;
    const rm = ensureRemoteManager();
    if (!rm.isSessionAuthorized(sessionId)) {
      return { ok: false };
    }
    if (isParallelSourceId(sourceId)) {
      remoteCursorOverlay?.hide();
      const ok = await ensureRemoteParallelSurface().injectInput(sourceId, event);
      return { ok };
    }
    if (cachedRemoteDisplays.length === 0) {
      await listRemoteDisplays();
    }
    const display =
      cachedRemoteDisplays.find((d) => d.sourceId === sourceId) ??
      cachedRemoteDisplays.find((d) => (d.kind ?? 'screen') === 'screen') ??
      cachedRemoteDisplays[0];
    if (!display) return { ok: false };
    const independent = rm.isIndependentCursorEnabled();
    return {
      ok: ensureWin32Input().inject(event, display, {
        independentCursor: independent,
        onGhostMove: (px, py) => ensureRemoteCursorOverlay().moveToPhysical(px, py),
        onGhostClick: () => ensureRemoteCursorOverlay().pulseClick(),
      }),
    };
  };

  handle(IPC_CHANNELS.REMOTE_INJECT_INPUT, async (rawPayload: unknown) => {
    // Keep strict throw behavior for invalid payloads on invoke channel
    unwrapValidation(validateRemoteInputPayload(rawPayload));
    return dispatchRemoteInput(rawPayload);
  });

  // Zero-round-trip fire-and-forget fast path for high-frequency mouse & keyboard injection
  const onFastRemoteInput = (
    event: Electron.IpcMainEvent,
    rawPayload: unknown,
  ): void => {
    try {
      assertTrustedSender(event);
    } catch {
      return;
    }
    void dispatchRemoteInput(rawPayload).catch(() => {});
  };
  ipcMain.removeAllListeners(IPC_CHANNELS.REMOTE_INJECT_INPUT_FAST);
  ipcMain.on(IPC_CHANNELS.REMOTE_INJECT_INPUT_FAST, onFastRemoteInput);

  handle(
    IPC_CHANNELS.REMOTE_START_PARALLEL_STREAM,
    async (rawPayload: unknown) => {
      if (!rawPayload || typeof rawPayload !== 'object') {
        throw new Error('Invalid parallel stream payload');
      }
      const rec = rawPayload as { sessionId?: unknown; sourceId?: unknown };
      const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
      if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
        return { ok: false };
      }
      if (typeof rec.sourceId !== 'string' || !isParallelSourceId(rec.sourceId)) {
        return { ok: false };
      }
      remoteCursorOverlay?.hide();
      return ensureRemoteParallelSurface().startStream(sessionId, rec.sourceId);
    },
  );

  handle(
    IPC_CHANNELS.REMOTE_STOP_PARALLEL_STREAM,
    (rawSessionId: unknown) => {
      const sessionId = unwrapValidation(validateId(rawSessionId, 'sessionId'));
      remoteParallelSurface?.stopSessionStream(sessionId);
      return { ok: true };
    },
  );

  handle(
    IPC_CHANNELS.REMOTE_PARALLEL_NAVIGATE,
    async (rawPayload: unknown) => {
      if (!rawPayload || typeof rawPayload !== 'object') {
        throw new Error('Invalid parallel navigate payload');
      }
      const rec = rawPayload as {
        sessionId?: unknown;
        sourceId?: unknown;
        action?: unknown;
      };
      const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
      if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
        return { ok: false };
      }
      if (typeof rec.sourceId !== 'string' || !isParallelSourceId(rec.sourceId)) {
        return { ok: false };
      }
      const act = rec.action as
        | { type?: unknown; url?: unknown }
        | undefined;
      if (!act || typeof act !== 'object') return { ok: false };
      if (act.type === 'back' || act.type === 'forward' || act.type === 'reload') {
        return ensureRemoteParallelSurface().navigate(rec.sourceId, {
          type: act.type,
        });
      }
      if (act.type === 'url' && typeof act.url === 'string' && act.url.trim()) {
        return ensureRemoteParallelSurface().navigate(rec.sourceId, {
          type: 'url',
          url: act.url.trim().slice(0, 2048),
        });
      }
      return { ok: false };
    },
  );

  handle(IPC_CHANNELS.REMOTE_CLIPBOARD_WRITE, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid clipboard payload');
    }
    const rec = rawPayload as { sessionId?: unknown; text?: unknown };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
      return { ok: false };
    }
    if (typeof rec.text !== 'string' || rec.text.length > 64 * 1024) {
      return { ok: false };
    }
    lastHostClipboardText = rec.text;
    clipboard.writeText(rec.text);
    return { ok: true };
  });

  handle(IPC_CHANNELS.REMOTE_CLIPBOARD_READ, async (rawSessionId: unknown) => {
    const sessionId = unwrapValidation(validateId(rawSessionId, 'sessionId'));
    if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
      return { ok: false };
    }
    try {
      const raw = await Promise.resolve(clipboard.readText());
      const text = typeof raw === 'string' ? raw : '';
      return { ok: true, text: text.slice(0, 64 * 1024) };
    } catch {
      return { ok: false };
    }
  });

  handle(IPC_CHANNELS.REMOTE_LOCAL_CLIPBOARD_READ, async () => {
    try {
      const raw = await Promise.resolve(clipboard.readText());
      const text = typeof raw === 'string' ? raw : '';
      return { ok: true, text: text.slice(0, 64 * 1024) };
    } catch {
      return { ok: false, text: '' };
    }
  });

  handle(IPC_CHANNELS.REMOTE_LOCAL_CLIPBOARD_WRITE, (rawText: unknown) => {
    if (typeof rawText !== 'string' || rawText.length > 64 * 1024) {
      return { ok: false };
    }
    try {
      clipboard.writeText(rawText);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  handle(IPC_CHANNELS.REMOTE_SYSTEM_ACTION, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid system action payload');
    }
    const rec = rawPayload as { sessionId?: unknown; action?: unknown };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    const action = unwrapValidation(validateRemoteSystemAction(rec.action));
    if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
      return {
        ok: false,
        error: 'Sessão remota não autorizada.',
      };
    }
    return executeRemoteSystemAction(action, win32InputController);
  });

  handle(IPC_CHANNELS.REMOTE_GET_SYSTEM_INFO, (rawSessionId: unknown) => {
    const sessionId = unwrapValidation(validateId(rawSessionId, 'sessionId'));
    if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
      return { ok: false, error: 'Sessão não autorizada.' };
    }
    const physicalCount = screen.getAllDisplays().length;
    return { ok: true, info: collectRemoteSystemInfo(physicalCount) };
  });

  handle(IPC_CHANNELS.REMOTE_SET_PRIVACY_SCREEN, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid privacy screen payload');
    }
    const rec = rawPayload as { sessionId?: unknown; enabled?: unknown };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    const enabled = Boolean(rec.enabled);
    const rm = ensureRemoteManager();
    if (!rm.isSessionAuthorized(sessionId)) {
      return { ok: false, enabled: false, error: 'Sessão não autorizada.' };
    }
    rm.setSessionFlags(sessionId, { privacyActive: enabled });
    syncHostSecurityOverlays();
    return { ok: true, enabled: ensureRemotePrivacyOverlay().isActive() };
  });

  handle(IPC_CHANNELS.REMOTE_SET_BLOCK_HOST_INPUT, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid block host input payload');
    }
    const rec = rawPayload as { sessionId?: unknown; blocked?: unknown };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    const blocked = Boolean(rec.blocked);
    const rm = ensureRemoteManager();
    if (!rm.isSessionAuthorized(sessionId)) {
      return { ok: false, blocked: false, error: 'Sessão não autorizada.' };
    }
    rm.setSessionFlags(sessionId, { hostInputBlocked: blocked });
    syncHostSecurityOverlays();
    return { ok: true, blocked: ensureWin32Input().isLocalInputBlocked() };
  });

  handle(IPC_CHANNELS.REMOTE_WHITEBOARD_OP, async (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid whiteboard payload');
    }
    const rec = rawPayload as {
      sessionId?: unknown;
      sourceId?: unknown;
      op?: { type?: unknown; stroke?: unknown };
    };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
      return { ok: false };
    }
    if (!rec.op || typeof rec.op !== 'object') return { ok: false };
    if (rec.op.type === 'clear') {
      remoteWhiteboardOverlay?.clear();
      return { ok: true };
    }
    if (rec.op.type === 'stroke') {
      const stroke = unwrapValidation(
        validateRemoteWhiteboardStroke(rec.op.stroke),
      );
      if (cachedRemoteDisplays.length === 0) {
        await listRemoteDisplays();
      }
      const sourceId = typeof rec.sourceId === 'string' ? rec.sourceId : '';
      const display = cachedRemoteDisplays.find((d) => d.sourceId === sourceId);
      ensureRemoteWhiteboardOverlay().addStroke(stroke, display);
      return { ok: true };
    }
    return { ok: false };
  });

  handle(IPC_CHANNELS.REMOTE_FS_LIST, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid fs list payload');
    }
    const rec = rawPayload as { sessionId?: unknown; dirPath?: unknown };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
      return {
        ok: false,
        path: '',
        parentPath: null,
        entries: [],
        roots: [],
        shortcuts: [],
        error: 'Sessão remota não autorizada.',
      };
    }
    const dirPath =
      typeof rec.dirPath === 'string' ? rec.dirPath.slice(0, 1024) : undefined;
    return ensureRemoteFileTransfer().listDirectory(dirPath);
  });

  handle(IPC_CHANNELS.REMOTE_FS_MKDIR, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid fs mkdir payload');
    }
    const rec = rawPayload as {
      sessionId?: unknown;
      parentPath?: unknown;
      name?: unknown;
    };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
      return { ok: false, error: 'Sessão remota não autorizada.' };
    }
    if (typeof rec.parentPath !== 'string' || typeof rec.name !== 'string') {
      return { ok: false, error: 'Parâmetros inválidos.' };
    }
    return ensureRemoteFileTransfer().createDirectory(
      rec.parentPath.slice(0, 1024),
      rec.name.slice(0, 200),
    );
  });

  handle(IPC_CHANNELS.REMOTE_FS_READ_CHUNK, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid fs read chunk payload');
    }
    const rec = rawPayload as {
      sessionId?: unknown;
      filePath?: unknown;
      offset?: unknown;
      length?: unknown;
    };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
      return { ok: false, error: 'Sessão remota não autorizada.' };
    }
    if (
      typeof rec.filePath !== 'string' ||
      typeof rec.offset !== 'number' ||
      typeof rec.length !== 'number'
    ) {
      return { ok: false, error: 'Parâmetros de leitura inválidos.' };
    }
    return ensureRemoteFileTransfer().readFileChunk(
      rec.filePath.slice(0, 1024),
      rec.offset,
      rec.length,
    );
  });

  handle(IPC_CHANNELS.REMOTE_FS_WRITE_CHUNK, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid fs write chunk payload');
    }
    const rec = rawPayload as {
      sessionId?: unknown;
      transferId?: unknown;
      targetDir?: unknown;
      fileName?: unknown;
      offset?: unknown;
      dataBase64?: unknown;
      totalSize?: unknown;
      done?: unknown;
    };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    const transferId = unwrapValidation(validateId(rec.transferId, 'transferId'));
    if (!ensureRemoteManager().isSessionAuthorized(sessionId)) {
      return { ok: false, error: 'Sessão remota não autorizada.' };
    }
    if (
      typeof rec.targetDir !== 'string' ||
      typeof rec.fileName !== 'string' ||
      typeof rec.offset !== 'number' ||
      typeof rec.dataBase64 !== 'string' ||
      typeof rec.totalSize !== 'number'
    ) {
      return { ok: false, error: 'Parâmetros de envio inválidos.' };
    }
    return ensureRemoteFileTransfer().writeUploadChunk({
      sessionId,
      transferId,
      targetDir: rec.targetDir.slice(0, 1024),
      fileName: rec.fileName.slice(0, 200),
      offset: rec.offset,
      dataBase64: rec.dataBase64,
      totalSize: rec.totalSize,
      done: Boolean(rec.done),
    });
  });

  handle(IPC_CHANNELS.REMOTE_FS_CANCEL_UPLOAD, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid fs cancel payload');
    }
    const rec = rawPayload as { sessionId?: unknown; transferId?: unknown };
    const sessionId = unwrapValidation(validateId(rec.sessionId, 'sessionId'));
    const transferId = unwrapValidation(validateId(rec.transferId, 'transferId'));
    return {
      ok: ensureRemoteFileTransfer().cancelUpload(sessionId, transferId),
    };
  });

  handle(IPC_CHANNELS.REMOTE_SAVE_PEER, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid peer payload');
    }
    const rec = rawPayload as {
      deviceId?: unknown;
      label?: unknown;
      relayUrl?: unknown;
      favorite?: unknown;
      group?: unknown;
      notes?: unknown;
    };
    if (typeof rec.deviceId !== 'string' || rec.deviceId.trim().length < 6) {
      throw new Error('Invalid remote device ID');
    }
    const label =
      typeof rec.label === 'string' ? rec.label.slice(0, 48) : rec.deviceId;
    const relayUrl =
      typeof rec.relayUrl === 'string' && rec.relayUrl.trim()
        ? rec.relayUrl.trim()
        : undefined;
    return ensureRemoteManager().savePeer({
      deviceId: rec.deviceId,
      label,
      relayUrl,
      ...(typeof rec.favorite === 'boolean' ? { favorite: rec.favorite } : {}),
      ...(typeof rec.group === 'string' ? { group: rec.group.slice(0, 32) } : {}),
      ...(typeof rec.notes === 'string' ? { notes: rec.notes.slice(0, 200) } : {}),
    });
  });

  handle(IPC_CHANNELS.REMOTE_REMOVE_PEER, (rawPeerId: unknown) => {
    const peerId = unwrapValidation(validateId(rawPeerId, 'peerId'));
    return ensureRemoteManager().removePeer(peerId);
  });

  handle(IPC_CHANNELS.REMOTE_TOGGLE_FAVORITE_PEER, (rawPeerId: unknown) => {
    const peerId = unwrapValidation(validateId(rawPeerId, 'peerId'));
    return ensureRemoteManager().toggleFavoritePeer(peerId);
  });

  handle(IPC_CHANNELS.REMOTE_RECORD_RECENT_SESSION, (rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Invalid recent session payload');
    }
    const rec = rawPayload as {
      deviceId?: unknown;
      label?: unknown;
      relayUrl?: unknown;
      direction?: unknown;
      durationSec?: unknown;
    };
    if (
      typeof rec.deviceId !== 'string' ||
      (rec.direction !== 'outgoing' && rec.direction !== 'incoming')
    ) {
      throw new Error('Invalid recent session fields');
    }
    return ensureRemoteManager().recordRecentSession({
      deviceId: rec.deviceId.slice(0, 32),
      label:
        typeof rec.label === 'string' ? rec.label.slice(0, 48) : rec.deviceId,
      relayUrl:
        typeof rec.relayUrl === 'string' && rec.relayUrl.trim()
          ? rec.relayUrl.trim()
          : undefined,
      direction: rec.direction,
      durationSec:
        typeof rec.durationSec === 'number' && Number.isFinite(rec.durationSec)
          ? rec.durationSec
          : 0,
    });
  });

  handle(IPC_CHANNELS.REMOTE_NOTIFY_HOST_ATTENTION, () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.flashFrame(true);
      } catch {}
    }
    return { ok: true };
  });

  handle(IPC_CHANNELS.REMOTE_START_LOCAL_RELAY, async () => {
    if (!localLanRelay) {
      localLanRelay = new LocalLanRelayServer();
    }
    const url = await localLanRelay.start(8787);
    ensureRemoteManager().setLocalRelayUrl(url);
    return { ok: true, url };
  });

  handle(IPC_CHANNELS.REMOTE_STOP_LOCAL_RELAY, async () => {
    if (localLanRelay) {
      await localLanRelay.stop();
      localLanRelay = null;
    }
    ensureRemoteManager().setLocalRelayUrl(null);
    return { ok: true };
  });

  // Auto-Updater (GitHub Releases via electron-updater)
  handle(IPC_CHANNELS.UPDATE_GET_STATE, () => {
    return ensureAppUpdateManager().getState();
  });

  handle(IPC_CHANNELS.UPDATE_CHECK, async () => {
    return ensureAppUpdateManager().checkForUpdates({ manual: true });
  });

  handle(IPC_CHANNELS.UPDATE_DOWNLOAD, async () => {
    return ensureAppUpdateManager().downloadUpdate();
  });

  handle(IPC_CHANNELS.UPDATE_INSTALL, () => {
    return ensureAppUpdateManager().installAndRestart();
  });

  // TelTech Tower (Embedded Hub + Local Bridge + Antigravity Hooks)
  handle(IPC_CHANNELS.TOWER_GET_RUNTIME_CONFIG, () => {
    return ensureTowerServiceManager().getRuntimeConfig();
  });

  handle(IPC_CHANNELS.TOWER_INSTALL_HOOKS, async () => {
    return ensureTowerServiceManager().installHooks();
  });

  handle(IPC_CHANNELS.TOWER_UNINSTALL_HOOKS, async () => {
    return ensureTowerServiceManager().uninstallHooks();
  });

  // Password Manager (Encrypted Vault, Auto-Save Prompt & Autofill)
  handle(IPC_CHANNELS.PASSWORDS_GET_VAULT, (rawProfileId?: unknown) => {
    const pid =
      rawProfileId !== undefined && rawProfileId !== null && rawProfileId !== ''
        ? unwrapValidation(validateId(rawProfileId, 'profileId'))
        : undefined;
    return ensurePasswordManager().getVaultSnapshot(pid);
  });

  handle(IPC_CHANNELS.PASSWORDS_ADD, (rawInput: unknown) => {
    const input = unwrapValidation(validateCreatePasswordInput(rawInput));
    const profileId =
      input.profileId ?? ensureSessionManager().getActiveProfileId();
    return ensurePasswordManager().addOrUpdateCredential({
      ...input,
      profileId,
    });
  });

  handle(IPC_CHANNELS.PASSWORDS_UPDATE, (rawInput: unknown) => {
    const input = unwrapValidation(validateUpdatePasswordInput(rawInput));
    return ensurePasswordManager().updateCredential(input);
  });

  handle(IPC_CHANNELS.PASSWORDS_REMOVE, (rawId: unknown) => {
    const id = unwrapValidation(validateId(rawId, 'id'));
    return { ok: ensurePasswordManager().removeCredential(id) };
  });

  handle(IPC_CHANNELS.PASSWORDS_REVEAL, (rawId: unknown) => {
    const id = unwrapValidation(validateId(rawId, 'id'));
    return ensurePasswordManager().revealCredential(id);
  });

  handle(IPC_CHANNELS.PASSWORDS_COPY, (rawId: unknown) => {
    const id = unwrapValidation(validateId(rawId, 'id'));
    const secret = ensurePasswordManager().revealCredential(id);
    if (!secret) return { ok: false };
    clipboard.writeText(secret.password);
    return { ok: true };
  });

  handle(IPC_CHANNELS.PASSWORDS_FILL_IN_VIEWPORT, (rawPayload: unknown) => {
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid fillPasswordInViewport payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const credentialId = unwrapValidation(
      validateId(rec.credentialId, 'credentialId'),
    );
    const targetVpId =
      rec.viewportId !== undefined && rec.viewportId !== null
        ? unwrapValidation(validateId(rec.viewportId, 'viewportId'))
        : viewportManager?.getActiveViewportId();
    if (!targetVpId || !viewportManager) {
      return { ok: false, error: 'Nenhuma tela ativa disponível.' };
    }
    const vp = viewportManager.getViewport(targetVpId);
    if (!vp || !vp.url) {
      return { ok: false, error: 'Abra o site de login antes de preencher.' };
    }
    const secret = ensurePasswordManager().getCredentialForAutofill(
      credentialId,
      vp.profileId,
      vp.url,
    );
    if (!secret) {
      return {
        ok: false,
        error:
          'Esta senha pertence a outro domínio ou perfil. Abra o site correspondente para preencher.',
      };
    }
    const filled = viewportManager.fillCredentialInViewport(
      targetVpId,
      secret.username,
      secret.password,
    );
    return filled
      ? { ok: true }
      : { ok: false, error: 'Não foi possível enviar o preenchimento para a aba.' };
  });

  handle(IPC_CHANNELS.PASSWORDS_ADD_NEVER_SAVE, (rawPayload: unknown) => {
    if (
      typeof rawPayload !== 'object' ||
      rawPayload === null ||
      Array.isArray(rawPayload)
    ) {
      throw new Error('Invalid addNeverSaveSite payload');
    }
    const rec = rawPayload as Record<string, unknown>;
    const url = unwrapValidation(
      validateNavigationUrl(rec.url, {
        allowBareLocalhost: true,
        allowBareDomains: true,
      }),
    );
    const profileId =
      rec.profileId !== undefined && rec.profileId !== null
        ? unwrapValidation(validateId(rec.profileId, 'profileId'))
        : ensureSessionManager().getActiveProfileId();
    const added = ensurePasswordManager().addNeverSaveOrigin(profileId, url);
    return { ok: Boolean(added) };
  });

  handle(IPC_CHANNELS.PASSWORDS_REMOVE_NEVER_SAVE, (rawId: unknown) => {
    const id = unwrapValidation(validateId(rawId, 'id'));
    return { ok: ensurePasswordManager().removeNeverSaveSite(id) };
  });

  handle(IPC_CHANNELS.PASSWORDS_UPDATE_SETTINGS, (rawPatch: unknown) => {
    const patch = unwrapValidation(validatePasswordSettingsPatch(rawPatch));
    return ensurePasswordManager().updateSettings(patch);
  });

  handle(IPC_CHANNELS.PASSWORDS_PROMPT_RESOLVE, (rawPayload: unknown) => {
    const payload = unwrapValidation(
      validatePasswordPromptResolution(rawPayload),
    );
    return ensurePasswordManager().resolvePrompt(payload);
  });

  handle(IPC_CHANNELS.PASSWORDS_IMPORT_CSV, (rawPayload: unknown) => {
    const payload = unwrapValidation(validatePasswordImportCsvInput(rawPayload));
    const profileId =
      payload.profileId ?? ensureSessionManager().getActiveProfileId();
    return ensurePasswordManager().importChromeCsv(payload.csvText, profileId);
  });

  handle(
    IPC_CHANNELS.PASSWORDS_EXPORT_CSV,
    async (rawProfileId?: unknown): Promise<ExportResult> => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, error: 'Main window unavailable' };
      }
      const profileId =
        rawProfileId !== undefined && rawProfileId !== null && rawProfileId !== ''
          ? unwrapValidation(validateId(rawProfileId, 'profileId'))
          : undefined;
      const csv = ensurePasswordManager().exportChromeCsv(profileId);
      const stamp = new Date().toISOString().slice(0, 10);
      const dialogRes = await dialog.showSaveDialog(mainWindow, {
        title: 'Exportar senhas salvas (CSV) — NavEasy',
        defaultPath: `naveasy-senhas-${stamp}.csv`,
        filters: [{ name: 'CSV (Chrome Compatible)', extensions: ['csv'] }],
      });
      if (dialogRes.canceled || !dialogRes.filePath) {
        return { ok: false, canceled: true };
      }
      try {
        await fsp.writeFile(dialogRes.filePath, csv, 'utf8');
        return { ok: true, savedPath: dialogRes.filePath };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  handle(IPC_CHANNELS.PASSWORDS_GENERATE, (rawLength?: unknown) => {
    const len =
      typeof rawLength === 'number' && Number.isFinite(rawLength)
        ? rawLength
        : 16;
    return generateStrongPassword(len);
  });

  // Internal Sandboxed Viewport Autofill Handlers (strictly verified against managed WebContentsView/WebApp)
  ipcMain.removeHandler(IPC_CHANNELS.PASSWORD_INTERNAL_QUERY);
  ipcMain.handle(IPC_CHANNELS.PASSWORD_INTERNAL_QUERY, (event) => {
    const ctx = resolveAutofillSenderContext(event.sender);
    if (!ctx) return [];
    const frameUrl = event.senderFrame?.url || event.sender.getURL() || '';
    if (!isAllowedNavigationUrl(frameUrl)) return [];
    return ensurePasswordManager().querySuggestionsForOrigin(
      ctx.profileId,
      frameUrl,
    );
  });

  ipcMain.removeHandler(IPC_CHANNELS.PASSWORD_INTERNAL_FILL);
  ipcMain.handle(
    IPC_CHANNELS.PASSWORD_INTERNAL_FILL,
    (event, rawPayload: unknown) => {
      const ctx = resolveAutofillSenderContext(event.sender);
      if (!ctx) return null;
      if (!rawPayload || typeof rawPayload !== 'object') return null;
      const cidCheck = validateId(
        (rawPayload as Record<string, unknown>).credentialId,
        'credentialId',
      );
      if (!cidCheck.ok) return null;
      const frameUrl = event.senderFrame?.url || event.sender.getURL() || '';
      if (!isAllowedNavigationUrl(frameUrl)) return null;
      const secret = ensurePasswordManager().getCredentialForAutofill(
        cidCheck.value,
        ctx.profileId,
        frameUrl,
      );
      if (!secret) return null;
      return { username: secret.username, password: secret.password };
    },
  );

  const onInternalUsernameHint = (
    event: Electron.IpcMainEvent,
    rawPayload: unknown,
  ): void => {
    const ctx = resolveAutofillSenderContext(event.sender);
    if (!ctx || !rawPayload || typeof rawPayload !== 'object') return;
    const rawUser = (rawPayload as Record<string, unknown>).username;
    if (typeof rawUser !== 'string' || !rawUser.trim()) return;
    const frameUrl = event.senderFrame?.url || event.sender.getURL() || '';
    if (!isAllowedNavigationUrl(frameUrl)) return;
    ensurePasswordManager().recordUsernameHint(
      ctx.viewportId,
      frameUrl,
      rawUser,
    );
  };

  const onInternalCapture = (
    event: Electron.IpcMainEvent,
    rawPayload: unknown,
  ): void => {
    const ctx = resolveAutofillSenderContext(event.sender);
    if (!ctx || !rawPayload || typeof rawPayload !== 'object') return;
    const rec = rawPayload as Record<string, unknown>;
    const rawPass = rec.password;
    const rawUser = typeof rec.username === 'string' ? rec.username : '';
    const rawTitle = typeof rec.title === 'string' ? rec.title : '';
    if (typeof rawPass !== 'string' || !rawPass || rawPass.length > 1024) {
      return;
    }
    const frameUrl = event.senderFrame?.url || event.sender.getURL() || '';
    if (!isAllowedNavigationUrl(frameUrl)) return;
    ensurePasswordManager().handleCapturedSubmission({
      viewportId: ctx.viewportId,
      profileId: ctx.profileId,
      url: frameUrl,
      title: rawTitle,
      username: rawUser,
      password: rawPass,
    });
  };

  ipcMain.on(
    IPC_CHANNELS.PASSWORD_INTERNAL_USERNAME_HINT,
    onInternalUsernameHint,
  );
  ipcMain.on(IPC_CHANNELS.PASSWORD_INTERNAL_CAPTURE, onInternalCapture);

  cleanupListeners.push(() => {
    ipcMain.removeListener(
      IPC_CHANNELS.REMOTE_INJECT_INPUT_FAST,
      onFastRemoteInput,
    );
    ipcMain.removeListener(
      IPC_CHANNELS.PASSWORD_INTERNAL_USERNAME_HINT,
      onInternalUsernameHint,
    );
    ipcMain.removeListener(
      IPC_CHANNELS.PASSWORD_INTERNAL_CAPTURE,
      onInternalCapture,
    );
    ipcMain.removeHandler(IPC_CHANNELS.PASSWORD_INTERNAL_QUERY);
    ipcMain.removeHandler(IPC_CHANNELS.PASSWORD_INTERNAL_FILL);
    for (const ch of registeredChannels) {
      ipcMain.removeHandler(ch);
    }
  });
}

function disposeManagers(): void {
  for (const unsubscribe of cleanupListeners) {
    try {
      unsubscribe();
    } catch {
      // Ignore cleanup errors
    }
  }
  cleanupListeners = [];

  viewportManager?.dispose();
  viewportManager = null;

  cdpNetwork?.dispose();
  cdpNetwork = null;

  downloadManager?.dispose();
  downloadManager = null;

  if (hostClipboardPollTimer) {
    clearInterval(hostClipboardPollTimer);
    hostClipboardPollTimer = null;
  }

  win32InputController?.dispose();
  win32InputController = null;

  remoteCursorOverlay?.dispose();
  remoteCursorOverlay = null;

  remotePrivacyOverlay?.dispose();
  remotePrivacyOverlay = null;

  remoteWhiteboardOverlay?.dispose();
  remoteWhiteboardOverlay = null;

  remoteFileTransfer?.dispose();
  remoteFileTransfer = null;

  remoteParallelSurface?.dispose();
  remoteParallelSurface = null;

  if (localLanRelay) {
    void localLanRelay.stop();
    localLanRelay = null;
  }
  remoteManager?.endAllSessions();
  appUpdateManager?.stopScheduledChecks();
  void disposeTowerServiceManager();

  initialViewportReady = null;
  clearBookmarkPreviewTimers();
  mockEngine = null;
  sessionManager = null;
  bookmarksStore = null;
  settingsStore = null;
  historyStore = null;
  passwordManager = null;
}

async function createMainWindow(options?: {
  showImmediately?: boolean;
}): Promise<void> {
  mainWindowBooting = true;
  try {
    const showImmediately = options?.showImmediately ?? true;
    const hasActiveSplash = Boolean(splashWindow && !splashWindow.isDestroyed());
    const shouldShowNow =
      showImmediately || splashPendingReveal || !hasActiveSplash;
    const preloadPath = path.join(__dirname, '../preload/index.js');
    const initialTheme = ensurePreferencesStore().get().theme;
    const appIcon = resolveAppIcon();

    mainWindow = new BrowserWindow({
      width: 1480,
      height: 940,
      minWidth: 1024,
      minHeight: 680,
      backgroundColor: getThemeBackgroundColor(initialTheme),
      title: 'NavEasy',
      ...(appIcon ? { icon: appIcon } : {}),
      titleBarStyle: 'hidden',
      autoHideMenuBar: true,
      show: shouldShowNow,
      paintWhenInitiallyHidden: true,
      webPreferences: {
        preload: preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
      },
    });

    if (shouldShowNow) {
      splashRevealed = true;
      splashPendingReveal = false;
      closeSplashWindow();
      mainWindow.once('ready-to-show', () => {
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
          mainWindow.show();
          mainWindow.focus();
        }
      });
    } else {
      mainWindow.once('ready-to-show', () => {
        markMainReadyForSplash();
      });
      mainWindow.webContents.once('did-finish-load', () => {
        markMainReadyForSplash();
      });
      mainWindow.once('show', () => {
        clearMainWindowRevealFallback();
      });
      // Unconditional safety guarantee: mainWindow can never remain permanently hidden
      // even if the splash lifecycle fails unexpectedly.
      clearMainWindowRevealFallback();
      mainWindowRevealFallbackTimer = setTimeout(() => {
        mainWindowRevealFallbackTimer = null;
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
          revealMainWindow();
          closeSplashWindow();
        }
      }, SPLASH_WATCHDOG_MS + 1000);
      mainWindowRevealFallbackTimer.unref();
    }

  const emitWindowState = (): void => {
    sendToRenderer(IPC_CHANNELS.EVENT_WINDOW_STATE, getCurrentWindowState());
  };
  mainWindow.on('maximize', emitWindowState);
  mainWindow.on('unmaximize', emitWindowState);
  mainWindow.on('enter-full-screen', emitWindowState);
  mainWindow.on('leave-full-screen', emitWindowState);

  // Lock down main renderer window navigation
  const rendererDevUrl = process.env.ELECTRON_RENDERER_URL;
  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!app.isPackaged && rendererDevUrl) {
      try {
        const targetOrigin = new URL(targetUrl).origin;
        const devOrigin = new URL(rendererDevUrl).origin;
        if (targetOrigin === devOrigin) {
          return;
        }
      } catch {
        // Invalid URL — fall through and block navigation
      }
    }
    event.preventDefault();
  });

  // Global keyboard shortcuts while focus is in the renderer shell
  // Bypass when an overlay (such as full-screen Remote Viewer) suspends views so Ctrl+1..9/T/W/L/R/F5 reach the remote PC!
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (!viewportManager || viewportManager.isViewsSuspended()) return;
    const action = matchShortcutInput(input);
    if (!action) return;

    event.preventDefault();
    viewportManager.handleShortcutAction(action);
  });

  const userDataDir = app.getPath('userData');
  const profilesStoragePath = path.join(userDataDir, 'naveasy-profiles.json');
  const mocksStoragePath = path.join(userDataDir, 'naveasy-mocks.json');
  const bookmarksStoragePath = path.join(userDataDir, 'naveasy-bookmarks.json');
  const settingsStoragePath = path.join(userDataDir, 'naveasy-settings.json');
  const historyStoragePath = path.join(userDataDir, 'naveasy-history.json');

  // Clean native Chromium desktop User-Agent (zero Electron/ token, live Chrome version)
  const nativeDesktopUa = buildNativeDesktopUserAgent(
    app.userAgentFallback,
    process.versions.chrome,
  );
  app.userAgentFallback = nativeDesktopUa;

  sessionManager = ensureSessionManager();
  mockEngine = new MockEngine({ storagePath: mocksStoragePath });
  cdpNetwork = new CdpNetworkManager({ mockEngine });
  bookmarksStore = new BookmarkStore({
    filePath: bookmarksStoragePath,
    previewDir: path.join(userDataDir, 'bookmark-previews'),
    hooks: {
      fetchUrl: fetchBookmarkAssetWithLimit,
      normalizeFaviconToPng: normalizeBookmarkFaviconToPng,
      onChange: (list) => {
        sendToRenderer(IPC_CHANNELS.EVENT_BOOKMARKS_CHANGED, list);
      },
    },
  });
  settingsStore = new SettingsStore(settingsStoragePath);
  historyStore = new HistoryStore(
    historyStoragePath,
    (profileId) => sessionManager?.getProfile(profileId)?.kind === 'persist',
  );
  downloadManager = new DownloadManager((downloads) => {
    sendToRenderer(IPC_CHANNELS.EVENT_DOWNLOADS_CHANGED, downloads);
  });
  const activeWebAppManager = ensureWebAppManager();
  const activeRemoteManager = ensureRemoteManager();
  const activeUpdateManager = ensureAppUpdateManager();
  const activeTowerManager = ensureTowerServiceManager();
  const activePasswordManager = ensurePasswordManager();

  viewportManager = new ViewportManager({
    hostWindow: mainWindow,
    sessionManager,
    cdpNetwork,
    nativeDesktopUserAgent: nativeDesktopUa,
    autofillPreloadPath: resolveAutofillPreloadPath(),
    searchEngine: settingsStore.getSearchEngine(),
  });

  const networkUnsub =
    typeof cdpNetwork.onNetworkBatch === 'function'
      ? cdpNetwork.onNetworkBatch((entries) => {
          sendToRenderer(IPC_CHANNELS.EVENT_NETWORK_BATCH, entries);
        })
      : cdpNetwork.onNetworkEntry((entry) => {
          sendToRenderer(IPC_CHANNELS.EVENT_NETWORK_ENTRY, entry);
        });

  cleanupListeners.push(
    sessionManager.onSessionCreated((ses, profile) => {
      configureSessionAuthCompatibility(ses, nativeDesktopUa);
      downloadManager?.attachSession(ses, profile.id);
    }),
    viewportManager.onStateChange((payload) => {
      sendToRenderer(IPC_CHANNELS.EVENT_VIEWPORTS_CHANGED, payload);
    }),
    viewportManager.onPageVisited((evt) => {
      if (!historyStore || !sessionManager) return;
      const changed = historyStore.recordVisit(evt);
      if (changed && evt.profileId === sessionManager.getActiveProfileId()) {
        sendToRenderer(
          IPC_CHANNELS.EVENT_HISTORY_CHANGED,
          historyStore.list({ profileId: evt.profileId, limit: 200 }),
        );
      }
      if (
        bookmarksStore &&
        evt.favicon &&
        sessionManager.getProfile(evt.profileId)?.kind === 'persist'
      ) {
        const matchedIds = bookmarksStore.findMatchingIdsByUrl(evt.url);
        for (const bmId of matchedIds) {
          const bm = bookmarksStore.get(bmId);
          if (bm && (!bm.faviconDataUrl || bm.faviconUrl !== evt.favicon)) {
            void bookmarksStore
              .enrichBookmarkFavicon(bmId, { preferredFaviconUrl: evt.favicon })
              .catch(() => {});
          }
        }
      }
    }),
    viewportManager.onPageReady((evt) => {
      if (!bookmarksStore || !sessionManager) return;
      if (sessionManager.getProfile(evt.profileId)?.kind !== 'persist') return;
      const matchedIds = bookmarksStore.findMatchingIdsByUrl(evt.url);
      for (const bmId of matchedIds) {
        const bm = bookmarksStore.get(bmId);
        if (!bm) continue;
        if (!bm.faviconDataUrl || (evt.favicon && bm.faviconUrl !== evt.favicon)) {
          void bookmarksStore
            .enrichBookmarkFavicon(bmId, { preferredFaviconUrl: evt.favicon })
            .catch(() => {});
        }
        if (bookmarksStore.shouldRefreshThumbnail(bmId)) {
          scheduleBookmarkThumbnailCapture(bmId, evt.viewportId, evt.url);
        }
      }
    }),
    viewportManager.onNavigationBlocked((payload) => {
      sendToRenderer(IPC_CHANNELS.EVENT_NAVIGATION_BLOCKED, payload);
    }),
    viewportManager.onShortcut((payload) => {
      sendToRenderer(IPC_CHANNELS.EVENT_SHORTCUT, payload);
    }),
    sessionManager.onChange((payload) => {
      sendToRenderer(IPC_CHANNELS.EVENT_PROFILES_CHANGED, payload);
    }),
    networkUnsub,
    cdpNetwork.onNetworkCleared((payload) => {
      sendToRenderer(IPC_CHANNELS.EVENT_NETWORK_CLEARED, payload);
    }),
    cdpNetwork.onSecurityReport((report) => {
      sendToRenderer(IPC_CHANNELS.EVENT_SECURITY_REPORT, report);
    }),
    mockEngine.onRulesChanged((rules) => {
      sendToRenderer(IPC_CHANNELS.EVENT_MOCK_RULES_CHANGED, rules);
    }),
    mockEngine.onHit((hit) => {
      sendToRenderer(IPC_CHANNELS.EVENT_MOCK_HIT, hit);
    }),
    activeWebAppManager.onChange((apps) => {
      sendToRenderer(IPC_CHANNELS.EVENT_WEBAPPS_CHANGED, apps);
    }),
    activeRemoteManager.onChange((state) => {
      sendToRenderer(IPC_CHANNELS.EVENT_REMOTE_STATE_CHANGED, state);
    }),
    activeUpdateManager.onChange((state) => {
      sendToRenderer(IPC_CHANNELS.EVENT_UPDATE_STATE, state);
    }),
    activeTowerManager.onChange((config) => {
      sendToRenderer(IPC_CHANNELS.EVENT_TOWER_STATUS, config);
    }),
    activePasswordManager.onChange((vault) => {
      sendToRenderer(IPC_CHANNELS.EVENT_PASSWORDS_CHANGED, vault);
    }),
    activePasswordManager.onPrompt((prompt) => {
      sendToRenderer(IPC_CHANNELS.EVENT_PASSWORD_PROMPT, prompt);
    }),
  );

  if (typeof cdpNetwork.onConsoleEntry === 'function') {
    cleanupListeners.push(
      cdpNetwork.onConsoleEntry((entry) => {
        sendToRenderer(IPC_CHANNELS.EVENT_CONSOLE_ENTRY, entry);
      }),
    );
  }
  if (typeof cdpNetwork.onConsoleCleared === 'function') {
    cleanupListeners.push(
      cdpNetwork.onConsoleCleared((payload) => {
        sendToRenderer(IPC_CHANNELS.EVENT_CONSOLE_CLEARED, payload);
      }),
    );
  }

  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL) => {
      console.error(
        `[NavEasy] Renderer failed to load (${errorCode}): ${errorDescription} — ${validatedURL}`,
      );
    },
  );
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[NavEasy] Renderer process exited unexpectedly:', details);
  });

  registerIpcHandlers();

  // Boot embedded TelTech Tower Hub + Local Bridge asynchronously (non-blocking for window/splash)
  void activeTowerManager.start();

  // Initialize default Tab 1 (Fluid Desktop viewport) concurrently so mainWindow.loadURL/loadFile
  // is NEVER blocked by viewport or CDP initialization.
  initialViewportReady = viewportManager
    .createTab({ preset: 'desktop' })
    .then(() => undefined)
    .catch((err) => {
      console.error('[NavEasy] Initial tab/viewport creation failed:', err);
    });

  mainWindow.on('closed', () => {
    clearMainWindowRevealFallback();
    closeSplashWindow();
    disposeManagers();
    mainWindow = null;
  });

  if (!app.isPackaged && rendererDevUrl) {
    await mainWindow.loadURL(rendererDevUrl);
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  activeUpdateManager.startScheduledChecks();

  // Warm up missing bookmark favicons asynchronously after window load (zero startup delay)
  clearBookmarkPreviewTimers();
  bookmarkWarmupTimer = setTimeout(() => {
    bookmarkWarmupTimer = null;
    if (!bookmarksStore) return;
    const defaultPersistId =
      sessionManager?.listProfiles().find((p) => p.isDefault && p.kind === 'persist')
        ?.id ?? 'default';
    const persistedHistory =
      historyStore?.list({ profileId: defaultPersistId, limit: 250 }) ?? [];
    const lookupKnownFavicon = (bookmarkUrl: string): string | null => {
      try {
        const targetOrigin = new URL(bookmarkUrl).origin;
        const exact = persistedHistory.find(
          (h) => h.favicon && h.url.replace(/\/$/, '') === bookmarkUrl.replace(/\/$/, ''),
        );
        if (exact?.favicon) return exact.favicon;
        const sameOrigin = persistedHistory.find((h) => {
          if (!h.favicon) return false;
          try {
            return new URL(h.url).origin === targetOrigin;
          } catch {
            return false;
          }
        });
        return sameOrigin?.favicon ?? null;
      } catch {
        return null;
      }
    };
    void bookmarksStore.warmupMissingFavicons(lookupKnownFavicon).catch(() => {});
  }, BOOKMARK_WARMUP_DELAY_MS);
  bookmarkWarmupTimer.unref();
  } finally {
    mainWindowBooting = false;
  }
}

// Prevent Chromium from advertising AutomationControlled to auth providers
try {
  app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
} catch {
  // Ignore if app already initialized
}

const startupStandaloneAppId = parseAppIdArg(process.argv);
const hasSingleInstanceLock = startupStandaloneAppId
  ? true
  : app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  if (!startupStandaloneAppId) {
    app.on('second-instance', () => {
      if (splashWindow && !splashWindow.isDestroyed()) {
        finishSplash();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) {
          mainWindow.restore();
        }
        if (!mainWindow.isVisible()) {
          mainWindow.show();
        }
        mainWindow.focus();
        return;
      }
      if (mainWindowBooting) {
        splashPendingReveal = true;
        return;
      }
      if (app.isReady()) {
        void createMainWindow({ showImmediately: true }).catch((err) => {
          console.error(
            '[NavEasy] Failed to recreate main window on second-instance:',
            err,
          );
        });
      }
    });
  }

  app
    .whenReady()
    .then(async () => {
      // Dedicated standalone Web App launch mode (--app-id=app-xxxx from Desktop/Start Menu shortcut)
      const standaloneAppId = parseAppIdArg(process.argv);
      if (standaloneAppId) {
        const targetWebApp = ensureWebAppManager().get(standaloneAppId);
        if (targetWebApp) {
          if (process.platform === 'win32') {
            app.setAppUserModelId(targetWebApp.appUserModelId);
          }
          await openWebAppWindow(targetWebApp);
          return;
        }
      }

      const prefs = ensurePreferencesStore().get();
      registerSplashIpcHandlers();

      const useSplash = shouldShowStartupSplash(prefs);
      if (useSplash) {
        // Show lightweight splash first so it appears in ~150-300ms without competing against main React boot
        await openSplashWindow('startup');
      }

      await createMainWindow({ showImmediately: !useSplash });

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          void createMainWindow({ showImmediately: true }).catch((err) => {
            console.error('[NavEasy] Failed to recreate main window:', err);
          });
        }
      });
    })
    .catch((err) => {
      console.error('[NavEasy] Fatal startup error:', err);
      clearMainWindowRevealFallback();
      closeSplashWindow();
      disposeManagers();
      if (BrowserWindow.getAllWindows().length === 0) {
        app.quit();
      }
    });
}

let beforeQuitCleanupHandled = false;
app.on('before-quit', (event) => {
  if (quittingForUpdateInstall || beforeQuitCleanupHandled) return;
  const hasTower = Boolean(towerServiceManager || towerDisposePromise);
  const hasSessions = Boolean(sessionManager);
  if (!hasTower && !hasSessions) return;
  beforeQuitCleanupHandled = true;
  event.preventDefault();
  const cleanupTasks: Array<Promise<void>> = [];
  if (hasSessions && sessionManager) {
    cleanupTasks.push(sessionManager.flushPersistentSessions().catch(() => {}));
  }
  if (hasTower) {
    cleanupTasks.push(disposeTowerServiceManager().catch(() => {}));
  }
  void Promise.race([
    Promise.all(cleanupTasks),
    new Promise<void>((resolve) => setTimeout(resolve, 1500)),
  ]).finally(() => {
    app.quit();
  });
});

app.on('window-all-closed', () => {
  closeSplashWindow();
  disposeManagers();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
