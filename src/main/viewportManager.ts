import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import {
  clipboard,
  ClipboardItem as ElectronClipboardItem,
  dialog,
  WebContentsView,
  type BrowserWindow,
  type Input,
  type Session,
} from 'electron';
import {
  VIEWPORT_PRESETS,
  type BrowserTab,
  type CdpDebuggerLike,
  type CreateTabInput,
  type CreateViewportInput,
  type ICdpNetworkManager,
  type NavigationBlockedEvent,
  type NavigationResult,
  type Profile,
  type ScreenshotMode,
  type ScreenshotResult,
  type SearchEngineId,
  type ShortcutAction,
  type StorageItem,
  type ViewportBoundsRect,
  type ViewportState,
  type WebStorageKind,
} from '../shared/types';
import {
  buildNativeDesktopUserAgent,
  buildReducedChromeUserAgent,
  IPC_CHANNELS,
  isAllowedNavigationUrl,
  isOAuthPopupUrl,
  isProtectedAuthUrl,
  type TabStateUpdate,
  validateCreateTabInput,
  validateCreateViewportInput,
  validateNavigationUrl,
} from '../shared/ipc';
import type { SessionManager } from './sessionManager';

interface ManagedTab {
  id: string;
  viewportIds: string[];
  activeViewportId: string | null;
  createdAt: number;
}

interface ManagedViewport {
  id: string;
  state: ViewportState;
  /** Lazily created on first navigation / DevTools / screenshot so opening new tabs takes < 5ms */
  view: WebContentsView | null;
  initPromise: Promise<WebContentsView | null> | null;
  bounds: ViewportBoundsRect | null;
  attachedToHost: boolean;
  disposed: boolean;
  hasNavigatedToRealUrl: boolean;
  emulationApplied: boolean;
  cdpSuspendedForAuth: boolean;
  usesNativeDesktopUa: boolean;
  lastZoomFactor: number;
}

export interface PageVisitEvent {
  url: string;
  title: string;
  favicon: string | null;
  profileId: string;
  viewportId: string;
  /** True when updating title/favicon on an existing visit rather than recording a new navigation */
  isMetadataUpdate: boolean;
}

export interface PageReadyEvent {
  url: string;
  title: string;
  favicon: string | null;
  profileId: string;
  viewportId: string;
}

export interface ViewportManagerOptions {
  hostWindow: BrowserWindow;
  sessionManager: SessionManager;
  cdpNetwork: ICdpNetworkManager;
  /** Clean native Chromium desktop User-Agent without Electron/ app tokens */
  nativeDesktopUserAgent?: string;
  /** Optional isolated-world autofill preload (exposes zero APIs to web pages) */
  autofillPreloadPath?: string;
  /** Initial default search engine for address-bar searches */
  searchEngine?: SearchEngineId;
}

const MAX_VIEWPORTS_PER_TAB = 8;
const MAX_TABS = 24;
const BOOTSTRAP_BLANK_URL = 'about:blank';
const BOOTSTRAP_TIMEOUT_MS = 1500;
const EMULATION_CMD_TIMEOUT_MS = 1500;
const SCROLL_SYNC_POLL_MS = 120;

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Timed out after ${timeoutMs}ms: ${label}`));
    }, timeoutMs);
    promise.then(
      (value) => {
        if (timer) clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function matchShortcutInput(input: Input): ShortcutAction | null {
  if (input.type !== 'keyDown') return null;
  // On Windows, `input.meta` is the Windows OS key (Win+R, Win+1..9, Win+L, Win+T) — never hijack it as browser Cmd!
  const mod =
    process.platform === 'darwin'
      ? Boolean(input.control || input.meta)
      : Boolean(input.control);
  const key = (input.key || '').toLowerCase();

  // Tab shortcuts
  if (mod && !input.shift && !input.alt && key === 't') {
    return 'new-tab';
  }
  if (mod && !input.shift && !input.alt && key === 'w') {
    return 'close-tab';
  }
  if (input.control && !input.alt && key === 'tab') {
    return input.shift ? 'prev-tab' : 'next-tab';
  }
  if (mod && !input.shift && !input.alt && /^[1-9]$/.test(key)) {
    return `select-tab-${key}` as ShortcutAction;
  }

  // Browser & inspector shortcuts
  if (mod && !input.shift && !input.alt && key === 'l') {
    return 'focus-url';
  }
  if ((mod && !input.shift && !input.alt && key === 'r') || key === 'f5') {
    return 'reload';
  }
  if (input.alt && !mod && !input.shift && key === 'arrowleft') {
    return 'back';
  }
  if (input.alt && !mod && !input.shift && key === 'arrowright') {
    return 'forward';
  }
  if (key === 'f12' || (mod && input.shift && !input.alt && key === 'i')) {
    return 'toggle-devtools';
  }
  if (mod && input.shift && !input.alt && key === 'd') {
    return 'toggle-inspector';
  }
  if (mod && input.shift && !input.alt && key === 'h') {
    return 'toggle-chrome';
  }
  if (mod && !input.alt && (key === '=' || key === '+')) {
    return 'zoom-in';
  }
  if (mod && !input.alt && key === '-') {
    return 'zoom-out';
  }
  if (mod && !input.shift && !input.alt && key === '0') {
    return 'zoom-reset';
  }
  return null;
}

function resolvePresetSpec(
  input: CreateViewportInput,
  nativeDesktopUa: string,
): {
  preset: CreateViewportInput['preset'];
  label: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
  mobile: boolean;
  hasTouch: boolean;
  userAgent: string;
  usesNativeDesktopUa: boolean;
  fluidMode: boolean;
} {
  if (input.preset === 'custom') {
    const width = input.width ?? 1024;
    const height = input.height ?? 768;
    const explicitUa = input.userAgent?.trim() || undefined;
    return {
      preset: 'custom',
      label: input.label ?? `Custom (${width}×${height})`,
      width,
      height,
      deviceScaleFactor: input.deviceScaleFactor ?? 1,
      mobile: input.mobile ?? false,
      hasTouch: input.hasTouch ?? Boolean(input.mobile),
      userAgent: explicitUa ?? nativeDesktopUa,
      usesNativeDesktopUa: !explicitUa,
      fluidMode: input.fluidMode ?? false,
    };
  }

  const base = VIEWPORT_PRESETS[input.preset];
  const explicitUa = input.userAgent?.trim() || undefined;
  const isNativeDesktop = base.id === 'desktop' && !explicitUa;
  return {
    preset: base.id,
    label: input.label ?? base.label,
    width: input.width ?? base.width,
    height: input.height ?? base.height,
    deviceScaleFactor: input.deviceScaleFactor ?? base.deviceScaleFactor,
    mobile: input.mobile ?? base.mobile,
    hasTouch: input.hasTouch ?? base.hasTouch,
    userAgent: explicitUa ?? (base.id === 'desktop' ? nativeDesktopUa : base.userAgent),
    usesNativeDesktopUa: isNativeDesktop,
    fluidMode: input.fluidMode ?? base.id === 'desktop',
  };
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export class ViewportManager {
  private readonly hostWindow: BrowserWindow;
  private readonly sessionManager: SessionManager;
  private readonly cdpNetwork: ICdpNetworkManager;
  private readonly nativeDesktopUserAgent: string;
  private readonly reducedAuthUserAgent: string;
  private readonly autofillPreloadPath: string | null;
  private searchEngine: SearchEngineId;
  private readonly tabs = new Map<string, ManagedTab>();
  private readonly viewports = new Map<string, ManagedViewport>();
  private readonly webContentsContext = new WeakMap<
    Electron.WebContents,
    { viewportId: string; profileId: string }
  >();
  private activeTabId: string | null = null;
  private syncNavigation = false;
  private syncScroll = false;
  private viewsSuspended = false;
  private isSyncingNav = false;

  private scrollSyncInterval: ReturnType<typeof setInterval> | null = null;
  private scrollSyncBusy = false;
  private readonly lastScrollRatios = new Map<
    string,
    { rx: number; ry: number }
  >();

  private readonly stateListeners = new Set<(payload: TabStateUpdate) => void>();
  private readonly blockedListeners = new Set<
    (event: NavigationBlockedEvent) => void
  >();
  private readonly shortcutListeners = new Set<
    (payload: { action: ShortcutAction; viewportId?: string }) => void
  >();
  private readonly pageVisitListeners = new Set<
    (event: PageVisitEvent) => void
  >();
  private readonly pageReadyListeners = new Set<
    (event: PageReadyEvent) => void
  >();

  constructor(options: ViewportManagerOptions) {
    this.hostWindow = options.hostWindow;
    this.sessionManager = options.sessionManager;
    this.cdpNetwork = options.cdpNetwork;
    this.nativeDesktopUserAgent =
      options.nativeDesktopUserAgent ??
      buildNativeDesktopUserAgent(undefined, process.versions.chrome);
    this.reducedAuthUserAgent = buildReducedChromeUserAgent(
      process.versions.chrome,
      process.platform,
    );
    this.autofillPreloadPath =
      options.autofillPreloadPath && fsSync.existsSync(options.autofillPreloadPath)
        ? options.autofillPreloadPath
        : null;
    this.searchEngine = options.searchEngine ?? 'google';
  }

  /**
   * Resolves the owning `{ viewportId, profileId }` for any managed WebContentsView
   * or OAuth popup BrowserWindow — used by Main IPC to enforce strict sender verification.
   */
  resolveWebContentsContext(
    wc: Electron.WebContents,
  ): { viewportId: string; profileId: string } | null {
    const direct = this.webContentsContext.get(wc);
    if (direct) {
      const vp = this.viewports.get(direct.viewportId);
      if (vp && !vp.disposed) {
        return { viewportId: vp.id, profileId: vp.state.profileId };
      }
      return direct;
    }
    for (const vp of this.viewports.values()) {
      if (!vp.disposed && vp.view && vp.view.webContents === wc) {
        return { viewportId: vp.id, profileId: vp.state.profileId };
      }
    }
    return null;
  }

  /**
   * Sends a single user-approved credential to the viewport's isolated-world autofill
   * script to populate the active login form.
   */
  fillCredentialInViewport(
    viewportId: string,
    username: string,
    password: string,
  ): boolean {
    const managed = this.viewports.get(viewportId);
    const wc = managed?.view?.webContents;
    if (!managed || managed.disposed || !wc || wc.isDestroyed()) {
      return false;
    }
    try {
      wc.send(IPC_CHANNELS.PASSWORD_INTERNAL_APPLY_FILL, {
        username,
        password,
      });
      wc.focus();
      return true;
    } catch {
      return false;
    }
  }

  setSearchEngine(engine: SearchEngineId): void {
    this.searchEngine = engine;
  }

  getSearchEngine(): SearchEngineId {
    return this.searchEngine;
  }

  onPageVisited(listener: (event: PageVisitEvent) => void): () => void {
    this.pageVisitListeners.add(listener);
    return () => {
      this.pageVisitListeners.delete(listener);
    };
  }

  onPageReady(listener: (event: PageReadyEvent) => void): () => void {
    this.pageReadyListeners.add(listener);
    return () => {
      this.pageReadyListeners.delete(listener);
    };
  }

  private emitPageReady(managed: ManagedViewport): void {
    const url = managed.state.url;
    if (
      !managed.hasNavigatedToRealUrl ||
      managed.state.loadFailed ||
      !url ||
      !isAllowedNavigationUrl(url)
    ) {
      return;
    }
    const evt: PageReadyEvent = {
      url,
      title: managed.state.title || url,
      favicon: managed.state.favicon ?? null,
      profileId: managed.state.profileId,
      viewportId: managed.id,
    };
    for (const listener of this.pageReadyListeners) {
      try {
        listener(evt);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private emitPageVisited(
    managed: ManagedViewport,
    isMetadataUpdate: boolean,
  ): void {
    const url = managed.state.url;
    if (!url || !isAllowedNavigationUrl(url)) return;
    const evt: PageVisitEvent = {
      url,
      title: managed.state.title || url,
      favicon: managed.state.favicon ?? null,
      profileId: managed.state.profileId,
      viewportId: managed.id,
      isMetadataUpdate,
    };
    for (const listener of this.pageVisitListeners) {
      try {
        listener(evt);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  onStateChange(listener: (payload: TabStateUpdate) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  onNavigationBlocked(
    listener: (event: NavigationBlockedEvent) => void,
  ): () => void {
    this.blockedListeners.add(listener);
    return () => {
      this.blockedListeners.delete(listener);
    };
  }

  onShortcut(
    listener: (payload: {
      action: ShortcutAction;
      viewportId?: string;
    }) => void,
  ): () => void {
    this.shortcutListeners.add(listener);
    return () => {
      this.shortcutListeners.delete(listener);
    };
  }

  private toBrowserTab(tab: ManagedTab): BrowserTab {
    const primary =
      (tab.activeViewportId ? this.viewports.get(tab.activeViewportId) : undefined) ??
      (tab.viewportIds.length > 0
        ? this.viewports.get(tab.viewportIds[0])
        : undefined);

    let isLoading = false;
    for (const vid of tab.viewportIds) {
      if (this.viewports.get(vid)?.state.isLoading) {
        isLoading = true;
        break;
      }
    }

    return {
      id: tab.id,
      title: primary?.state.title || 'Nova Aba',
      url: primary?.state.url || '',
      favicon: primary?.state.favicon ?? null,
      isLoading,
      profileId:
        primary?.state.profileId ?? this.sessionManager.getActiveProfileId(),
      viewportIds: [...tab.viewportIds],
      activeViewportId: tab.activeViewportId,
      viewportCount: tab.viewportIds.length,
      createdAt: tab.createdAt,
    };
  }

  getTabStateUpdate(): TabStateUpdate {
    return {
      tabs: this.listTabs(),
      activeTabId: this.activeTabId,
      viewports: this.listViewports(),
      activeViewportId: this.getActiveViewportId(),
    };
  }

  private emitState(): void {
    const payload = this.getTabStateUpdate();
    for (const listener of this.stateListeners) {
      listener(payload);
    }
  }

  private emitBlocked(viewportId: string, url: string, reason: string): void {
    const evt: NavigationBlockedEvent = {
      viewportId,
      url,
      reason,
      timestamp: Date.now(),
    };
    for (const listener of this.blockedListeners) {
      listener(evt);
    }
  }

  private emitShortcut(action: ShortcutAction, viewportId?: string): void {
    for (const listener of this.shortcutListeners) {
      listener({ action, viewportId });
    }
  }

  listTabs(): BrowserTab[] {
    return Array.from(this.tabs.values()).map((tab) => this.toBrowserTab(tab));
  }

  getActiveTabId(): string | null {
    return this.activeTabId;
  }

  /**
   * Returns ONLY the viewports belonging to the currently active browser tab.
   */
  listViewports(): ViewportState[] {
    const activeTab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (!activeTab) return [];
    const result: ViewportState[] = [];
    for (const vid of activeTab.viewportIds) {
      const vp = this.viewports.get(vid);
      if (vp && !vp.disposed) {
        result.push({ ...vp.state });
      }
    }
    return result;
  }

  /**
   * Returns all viewports across all open tabs.
   */
  listAllViewports(): ViewportState[] {
    return Array.from(this.viewports.values())
      .filter((vp) => !vp.disposed)
      .map((vp) => ({ ...vp.state }));
  }

  getViewport(viewportId: string): ViewportState | undefined {
    const vp = this.viewports.get(viewportId);
    return vp ? { ...vp.state } : undefined;
  }

  getViewportWebContents(viewportId: string): Electron.WebContents | null {
    const vp = this.viewports.get(viewportId);
    if (!vp || vp.disposed || !vp.view || vp.view.webContents.isDestroyed()) {
      return null;
    }
    return vp.view.webContents;
  }

  getActiveViewportId(): string | null {
    const activeTab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (!activeTab) return null;
    if (
      activeTab.activeViewportId &&
      this.viewports.has(activeTab.activeViewportId)
    ) {
      return activeTab.activeViewportId;
    }
    return activeTab.viewportIds[0] ?? null;
  }

  isSyncNavigationEnabled(): boolean {
    return this.syncNavigation;
  }

  setSyncNavigation(enabled: boolean): boolean {
    this.syncNavigation = Boolean(enabled);
    return this.syncNavigation;
  }

  isSyncScrollEnabled(): boolean {
    return this.syncScroll;
  }

  setSyncScroll(enabled: boolean): boolean {
    this.syncScroll = Boolean(enabled);
    this.lastScrollRatios.clear();

    if (this.scrollSyncInterval) {
      clearInterval(this.scrollSyncInterval);
      this.scrollSyncInterval = null;
    }

    if (this.syncScroll) {
      this.scrollSyncInterval = setInterval(() => {
        void this.pollAndSyncScroll();
      }, SCROLL_SYNC_POLL_MS);
      this.scrollSyncInterval.unref();
    }

    return this.syncScroll;
  }

  private getActiveTabManagedViewports(): ManagedViewport[] {
    const activeTab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (!activeTab) return [];
    const list: ManagedViewport[] = [];
    for (const vid of activeTab.viewportIds) {
      const vp = this.viewports.get(vid);
      if (vp && !vp.disposed) {
        list.push(vp);
      }
    }
    return list;
  }

  private async pollAndSyncScroll(): Promise<void> {
    if (!this.syncScroll || this.scrollSyncBusy) {
      return;
    }
    const activeViewports = this.getActiveTabManagedViewports();
    if (activeViewports.length < 2) return;

    this.scrollSyncBusy = true;
    try {
      const candidates = activeViewports.filter(
        (v) =>
          !v.disposed &&
          !v.state.loadFailed &&
          v.state.url.length > 0 &&
          v.view !== null &&
          !v.view.webContents.isDestroyed(),
      );
      if (candidates.length < 2) return;

      const readings = await Promise.all(
        candidates.map(async (vp) => {
          const view = vp.view;
          if (!view || view.webContents.isDestroyed()) return null;
          try {
            const pos = (await view.webContents.executeJavaScript(
              `(() => {
                const de = document.documentElement;
                const mx = Math.max(0, de.scrollWidth - window.innerWidth);
                const my = Math.max(0, de.scrollHeight - window.innerHeight);
                return {
                  rx: mx > 0 ? window.scrollX / mx : 0,
                  ry: my > 0 ? window.scrollY / my : 0,
                  mx,
                  my,
                };
              })()`,
            )) as { rx: number; ry: number; mx: number; my: number } | null;
            return pos ? { vp, pos } : null;
          } catch {
            return null;
          }
        }),
      );

      let leader: {
        vp: ManagedViewport;
        pos: { rx: number; ry: number; mx: number; my: number };
      } | null = null;
      let maxDelta = 0.005;

      for (const item of readings) {
        if (!item) continue;
        const prev = this.lastScrollRatios.get(item.vp.id);
        if (!prev) {
          this.lastScrollRatios.set(item.vp.id, {
            rx: item.pos.rx,
            ry: item.pos.ry,
          });
          continue;
        }
        const delta =
          Math.abs(item.pos.rx - prev.rx) + Math.abs(item.pos.ry - prev.ry);
        if (delta > maxDelta) {
          maxDelta = delta;
          leader = item;
        }
      }

      if (!leader) return;

      const targetRx = Math.max(0, Math.min(1, leader.pos.rx));
      const targetRy = Math.max(0, Math.min(1, leader.pos.ry));
      this.lastScrollRatios.set(leader.vp.id, { rx: targetRx, ry: targetRy });

      await Promise.all(
        readings.map(async (item) => {
          if (!item || item.vp.id === leader!.vp.id) return;
          const view = item.vp.view;
          if (!view || view.webContents.isDestroyed()) return;
          const x = Math.round(targetRx * item.pos.mx);
          const y = Math.round(targetRy * item.pos.my);
          this.lastScrollRatios.set(item.vp.id, { rx: targetRx, ry: targetRy });
          try {
            await view.webContents.executeJavaScript(
              `window.scrollTo(${x}, ${y})`,
            );
          } catch {
            // Ignore scroll sync errors on navigating/closed viewports
          }
        }),
      );
    } finally {
      this.scrollSyncBusy = false;
    }
  }

  /**
   * Unified global keyboard shortcut dispatcher invoked from BOTH `mainWindow`
   * and every child `WebContentsView` `before-input-event`.
   */
  handleShortcutAction(action: ShortcutAction, viewportId?: string): void {
    const targetViewportId = viewportId ?? this.getActiveViewportId() ?? undefined;

    switch (action) {
      case 'new-tab': {
        void this.createTab().then(() => {
          if (!this.hostWindow.isDestroyed()) {
            this.hostWindow.webContents.focus();
          }
          const newVpId = this.getActiveViewportId() ?? undefined;
          this.emitShortcut('new-tab', newVpId);
          this.emitShortcut('focus-url', newVpId);
        });
        break;
      }
      case 'close-tab': {
        if (this.activeTabId) {
          void this.closeTab(this.activeTabId);
        }
        this.emitShortcut(action, targetViewportId);
        break;
      }
      case 'next-tab': {
        this.cycleTab(1);
        this.emitShortcut(action, this.getActiveViewportId() ?? undefined);
        break;
      }
      case 'prev-tab': {
        this.cycleTab(-1);
        this.emitShortcut(action, this.getActiveViewportId() ?? undefined);
        break;
      }
      case 'select-tab-1':
      case 'select-tab-2':
      case 'select-tab-3':
      case 'select-tab-4':
      case 'select-tab-5':
      case 'select-tab-6':
      case 'select-tab-7':
      case 'select-tab-8':
      case 'select-tab-9': {
        const idx = Number(action.slice('select-tab-'.length));
        this.selectTabByIndex(idx);
        this.emitShortcut(action, this.getActiveViewportId() ?? undefined);
        break;
      }
      case 'focus-url': {
        if (!this.hostWindow.isDestroyed()) {
          this.hostWindow.webContents.focus();
        }
        this.emitShortcut(action, targetViewportId);
        break;
      }
      case 'reload': {
        this.reload(targetViewportId);
        this.emitShortcut(action, targetViewportId);
        break;
      }
      case 'back': {
        this.goBack(targetViewportId);
        this.emitShortcut(action, targetViewportId);
        break;
      }
      case 'forward': {
        this.goForward(targetViewportId);
        this.emitShortcut(action, targetViewportId);
        break;
      }
      case 'toggle-devtools': {
        if (targetViewportId) {
          const vp = this.viewports.get(targetViewportId);
          if (vp?.state.devtoolsOpen) {
            this.closeDevTools(targetViewportId);
          } else if (vp) {
            void this.openDevTools(targetViewportId);
          }
        }
        this.emitShortcut(action, targetViewportId);
        break;
      }
      default: {
        this.emitShortcut(action, targetViewportId);
        break;
      }
    }
  }

  private cycleTab(delta: 1 | -1): TabStateUpdate | null {
    const tabIds = Array.from(this.tabs.keys());
    if (tabIds.length < 2 || !this.activeTabId) return null;
    const currentIdx = tabIds.indexOf(this.activeTabId);
    if (currentIdx === -1) return null;
    const nextIdx = (currentIdx + delta + tabIds.length) % tabIds.length;
    return this.switchTab(tabIds[nextIdx]);
  }

  private selectTabByIndex(oneBasedIndex: number): TabStateUpdate | null {
    const tabIds = Array.from(this.tabs.keys());
    if (tabIds.length === 0) return null;
    // Just like Chrome, Ctrl+9 always jumps to the last tab
    const targetIdx =
      oneBasedIndex === 9
        ? tabIds.length - 1
        : Math.min(Math.max(0, oneBasedIndex - 1), tabIds.length - 1);
    return this.switchTab(tabIds[targetIdx]);
  }

  private bringViewportToFront(managed: ManagedViewport): void {
    if (
      managed.disposed ||
      !managed.attachedToHost ||
      !managed.view ||
      managed.view.webContents.isDestroyed() ||
      this.hostWindow.isDestroyed()
    ) {
      return;
    }
    try {
      // Re-adding an attached child view raises it cleanly to the top of the z-order stack
      this.hostWindow.contentView.addChildView(managed.view);
    } catch {
      // Ignore if window is tearing down
    }
  }

  setActiveViewport(viewportId: string): boolean {
    const managed = this.viewports.get(viewportId);
    if (!managed) {
      throw new Error(`Viewport "${viewportId}" not found`);
    }
    const tab = this.tabs.get(managed.state.tabId);
    if (tab) {
      tab.activeViewportId = viewportId;
      if (this.activeTabId !== tab.id) {
        this.activeTabId = tab.id;
        this.syncAllViewsVisibility();
      }
    }
    this.bringViewportToFront(managed);
    this.emitState();
    return true;
  }

  private syncAllViewsVisibility(): void {
    for (const managed of this.viewports.values()) {
      this.applyVisibilityAndBounds(managed);
    }
  }

  /**
   * Instant zero-latency tab creation (< 5ms): registers tab + lazy viewport
   * immediately, detaches inactive views, emits state right away, and spawns
   * WebContentsView lazily on first navigation (or in background when url is given).
   */
  async createTab(
    rawInput?: CreateTabInput,
  ): Promise<TabStateUpdate & { tab: BrowserTab }> {
    if (this.tabs.size >= MAX_TABS) {
      throw new Error(`Maximum number of open tabs (${MAX_TABS}) reached`);
    }

    const validation = validateCreateTabInput(rawInput);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    const tabId = `tab-${crypto.randomBytes(4).toString('hex')}`;
    const tab: ManagedTab = {
      id: tabId,
      viewportIds: [],
      activeViewportId: null,
      createdAt: Date.now(),
    };

    this.tabs.set(tabId, tab);
    this.activeTabId = tabId;
    // Detach & hide previous active tab's native WebContentsViews immediately (keeping them alive)
    this.syncAllViewsVisibility();

    const preset = validation.value.preset ?? 'desktop';
    this.createLazyViewportInTab(tab, {
      preset,
      profileId: validation.value.profileId,
      initialUrl: validation.value.url,
      fluidMode: preset === 'desktop',
    });

    const snapshot = this.getTabStateUpdate();
    this.emitState();
    return {
      tab: this.toBrowserTab(tab),
      ...snapshot,
    };
  }

  switchTab(tabId: string): TabStateUpdate {
    if (!this.tabs.has(tabId)) {
      throw new Error(`Tab "${tabId}" not found`);
    }
    if (this.activeTabId !== tabId) {
      this.activeTabId = tabId;
      this.lastScrollRatios.clear();
      this.syncAllViewsVisibility();
      this.emitState();
    }
    return this.getTabStateUpdate();
  }

  /**
   * Instant tab close (< 5ms): detaches views from contentView, switches active tab,
   * emits state FIRST so the UI animates without stutter, and tears down CDP/WebContents
   * asynchronously via setImmediate.
   */
  async closeTab(tabId: string): Promise<TabStateUpdate & { ok: boolean }> {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      return { ok: false, ...this.getTabStateUpdate() };
    }

    const tabIdsBefore = Array.from(this.tabs.keys());
    const closedIndex = tabIdsBefore.indexOf(tabId);

    const toTeardown: ManagedViewport[] = [];
    for (const vid of [...tab.viewportIds]) {
      const managed = this.viewports.get(vid);
      if (managed) {
        this.detachViewportFromHostImmediate(managed);
        this.viewports.delete(vid);
        this.lastScrollRatios.delete(vid);
        toTeardown.push(managed);
      }
    }

    this.tabs.delete(tabId);

    if (this.tabs.size === 0) {
      // Never leave the browser with 0 tabs — open a fresh empty tab synchronously (< 2ms)
      const newTabId = `tab-${crypto.randomBytes(4).toString('hex')}`;
      const freshTab: ManagedTab = {
        id: newTabId,
        viewportIds: [],
        activeViewportId: null,
        createdAt: Date.now(),
      };
      this.tabs.set(newTabId, freshTab);
      this.activeTabId = newTabId;
      this.createLazyViewportInTab(freshTab, {
        preset: 'desktop',
        fluidMode: true,
      });
    } else if (this.activeTabId === tabId) {
      const remainingIds = Array.from(this.tabs.keys());
      const nextIdx = Math.min(
        Math.max(0, closedIndex),
        remainingIds.length - 1,
      );
      this.activeTabId = remainingIds[nextIdx];
      this.lastScrollRatios.clear();
      this.syncAllViewsVisibility();
    }

    const snapshot = this.getTabStateUpdate();
    this.emitState();

    // Release CDP debugger & Chromium renderer processes asynchronously after UI state update
    if (toTeardown.length > 0) {
      setImmediate(() => {
        for (const managed of toTeardown) {
          this.teardownManagedViewportResources(managed);
        }
      });
    }

    return { ok: true, ...snapshot };
  }

  async duplicateTab(
    tabId: string,
  ): Promise<TabStateUpdate & { tab: BrowserTab }> {
    const sourceTab = this.tabs.get(tabId);
    if (!sourceTab) {
      throw new Error(`Tab "${tabId}" not found`);
    }
    if (this.tabs.size >= MAX_TABS) {
      throw new Error(`Maximum number of open tabs (${MAX_TABS}) reached`);
    }

    const sourceViewports = sourceTab.viewportIds
      .map((vid) => this.viewports.get(vid))
      .filter((vp): vp is ManagedViewport => Boolean(vp && !vp.disposed));

    const newTabId = `tab-${crypto.randomBytes(4).toString('hex')}`;
    const newTab: ManagedTab = {
      id: newTabId,
      viewportIds: [],
      activeViewportId: null,
      createdAt: Date.now(),
    };

    this.tabs.set(newTabId, newTab);
    this.activeTabId = newTabId;
    this.syncAllViewsVisibility();

    if (sourceViewports.length === 0) {
      this.createLazyViewportInTab(newTab, { preset: 'desktop', fluidMode: true });
    } else {
      for (const src of sourceViewports) {
        const s = src.state;
        this.createLazyViewportInTab(newTab, {
          preset: s.preset,
          label: s.label,
          width: s.width,
          height: s.height,
          deviceScaleFactor: s.deviceScaleFactor,
          mobile: s.mobile,
          hasTouch: s.hasTouch,
          userAgent: s.userAgent,
          profileId: s.profileId,
          fluidMode: s.fluidMode,
          initialUrl:
            s.url && isAllowedNavigationUrl(s.url) ? s.url : undefined,
        });
      }
      newTab.activeViewportId = newTab.viewportIds[0] ?? null;
    }

    const snapshot = this.getTabStateUpdate();
    this.emitState();
    return {
      tab: this.toBrowserTab(newTab),
      ...snapshot,
    };
  }

  private async createIsolatedWebContentsView(
    profile: Profile,
  ): Promise<WebContentsView> {
    // Await initial proxy setup before creating the view so the very first request
    // never bypasses the profile's configured proxy.
    const isolatedSession = (await this.sessionManager.ensureSessionReady(
      profile.id,
    )) as unknown as Session;

    // SECURITY INVARIANT:
    // - Uses strictly WebContentsView (never BrowserView or <webview>)
    // - sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true
    // - Optional autofill preload runs strictly in Chromium's isolated world and exposes ZERO globals to web pages
    return new WebContentsView({
      webPreferences: {
        session: isolatedSession,
        ...(this.autofillPreloadPath
          ? { preload: this.autofillPreloadPath }
          : {}),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        navigateOnDragDrop: false,
        spellcheck: false,
      },
    });
  }

  /**
   * Initializes an empty Chromium RenderFrameHost on a fresh WebContentsView so
   * CDP 1.3 commands (`Network.enable`, `Fetch.enable`, `Emulation.*`, `Runtime.enable`)
   * resolve immediately instead of hanging in Electron 45+ before the first navigation.
   * Called strictly internally before wiring user-facing navigation events.
   */
  private async bootstrapEmptyRendererTarget(
    view: WebContentsView,
  ): Promise<void> {
    const wc = view.webContents;
    if (wc.isDestroyed()) return;
    try {
      await withTimeout(
        wc.loadURL(BOOTSTRAP_BLANK_URL),
        BOOTSTRAP_TIMEOUT_MS,
        'bootstrap about:blank',
      );
    } catch {
      // Non-fatal: deferred CDP enablement on first real navigation still applies
    }
  }

  /**
   * Idempotently spawns and initializes the native `WebContentsView` + CDP debugger
   * for a lazy viewport when first needed (first navigation, DevTools, or screenshot).
   */
  private ensureViewInitialized(
    managed: ManagedViewport,
  ): Promise<WebContentsView | null> {
    if (managed.disposed) {
      return Promise.resolve(null);
    }
    if (managed.view && !managed.view.webContents.isDestroyed()) {
      return Promise.resolve(managed.view);
    }
    if (managed.initPromise) {
      return managed.initPromise;
    }

    managed.initPromise = (async (): Promise<WebContentsView | null> => {
      let createdView: WebContentsView | null = null;
      try {
        const profile =
          this.sessionManager.getProfile(managed.state.profileId) ??
          this.sessionManager.getActiveProfile();
        createdView = await this.createIsolatedWebContentsView(profile);

        if (managed.disposed) {
          this.closeWebContentsSafe(createdView.webContents);
          return null;
        }

        managed.view = createdView;
        this.webContentsContext.set(createdView.webContents, {
          viewportId: managed.id,
          profileId: managed.state.profileId,
        });
        await this.bootstrapEmptyRendererTarget(createdView);

        if (managed.disposed) {
          managed.view = null;
          this.closeWebContentsSafe(createdView.webContents);
          return null;
        }

        this.wireViewEvents(managed, createdView);
        if (isProtectedAuthUrl(managed.state.url)) {
          this.suspendCdpForProtectedAuth(managed);
        } else {
          await this.attachAndEmulate(managed, createdView);
        }

        if (managed.disposed) {
          managed.view = null;
          this.cdpNetwork.detachViewport(managed.id);
          this.closeWebContentsSafe(createdView.webContents);
          return null;
        }

        this.applyVisibilityAndBounds(managed);
        return createdView;
      } catch (err) {
        console.error(
          `[NavEasy] Failed to initialize WebContentsView for viewport "${managed.id}":`,
          err,
        );
        if (createdView && managed.disposed) {
          this.closeWebContentsSafe(createdView.webContents);
        }
        return null;
      } finally {
        managed.initPromise = null;
      }
    })();

    return managed.initPromise;
  }

  private applyZoomFactor(
    managed: ManagedViewport,
    zoomOverride?: number,
  ): void {
    if (zoomOverride !== undefined && Number.isFinite(zoomOverride)) {
      managed.lastZoomFactor = Math.max(0.25, Math.min(3, zoomOverride));
    }
    if (
      managed.disposed ||
      !managed.view ||
      managed.view.webContents.isDestroyed()
    ) {
      return;
    }
    try {
      managed.view.webContents.setZoomFactor(managed.lastZoomFactor);
    } catch {
      // Ignore if webContents closing
    }
  }

  private wireViewEvents(
    managed: ManagedViewport,
    view: WebContentsView,
  ): void {
    const { id } = managed;
    const wc = view.webContents;

    // Defense-in-depth: never allow nested <webview> attachment
    wc.on('will-attach-webview', (event) => {
      event.preventDefault();
    });

    // Automatic active viewport sync when the user clicks directly inside a page
    wc.on('focus', () => {
      if (managed.disposed) return;
      const tab = this.tabs.get(managed.state.tabId);
      if (tab && tab.activeViewportId !== id) {
        tab.activeViewportId = id;
        this.bringViewportToFront(managed);
        this.emitState();
      }
    });

    // Global browser & tab shortcuts even while focus is inside a WebContentsView
    wc.on('before-input-event', (event, input) => {
      if (managed.disposed) return;
      const action = matchShortcutInput(input);
      if (!action) return;

      event.preventDefault();
      const tab = this.tabs.get(managed.state.tabId);
      if (tab && tab.activeViewportId !== id) {
        tab.activeViewportId = id;
        this.emitState();
      }
      this.handleShortcutAction(action, id);
    });

    // Strict URL allowlist on navigation & redirects + automatic CDP detach on protected auth hosts
    wc.on('will-navigate', (event, url) => {
      if (!isAllowedNavigationUrl(url)) {
        event.preventDefault();
        const reason = `Navegação bloqueada para esquema não permitido: ${url}`;
        managed.state.lastError = reason;
        this.emitBlocked(id, url, reason);
        this.emitState();
        return;
      }
      if (isProtectedAuthUrl(url)) {
        this.suspendCdpForProtectedAuth(managed);
      }
    });

    wc.on('will-redirect', (event, url) => {
      if (!isAllowedNavigationUrl(url)) {
        event.preventDefault();
        const reason = `Redirecionamento bloqueado para esquema não permitido: ${url}`;
        managed.state.lastError = reason;
        this.emitBlocked(id, url, reason);
        this.emitState();
        return;
      }
      if (isProtectedAuthUrl(url)) {
        this.suspendCdpForProtectedAuth(managed);
      }
    });

    // Preserve real OAuth/SSO popups (`window.opener` + shared isolated profile session)
    // while routing normal `<a target="_blank">` links to a new NavEasy tab!
    wc.setWindowOpenHandler(({ url, disposition, features }) => {
      const hasPopupGeometry = /\b(width|height|popup)\b/i.test(features || '');
      const isBlankPopupInit =
        url === 'about:blank' &&
        (disposition === 'new-window' || hasPopupGeometry);

      if (!isBlankPopupInit && !isAllowedNavigationUrl(url)) {
        const reason = `Popup bloqueado para esquema não permitido: ${url}`;
        this.emitBlocked(id, url, reason);
        return { action: 'deny' };
      }

      const shouldAllowRealPopup =
        isBlankPopupInit ||
        disposition === 'new-window' ||
        hasPopupGeometry ||
        isOAuthPopupUrl(url);

      if (shouldAllowRealPopup) {
        const wMatch = /\bwidth\s*=\s*(\d+)/i.exec(features || '');
        const hMatch = /\bheight\s*=\s*(\d+)/i.exec(features || '');
        const popupW = wMatch
          ? Math.max(380, Math.min(1200, Number(wMatch[1])))
          : 540;
        const popupH = hMatch
          ? Math.max(460, Math.min(960, Number(hMatch[1])))
          : 680;
        const profileSession = this.sessionManager.getSessionForProfile(
          managed.state.profileId,
        ) as unknown as Session;

        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: this.hostWindow,
            width: popupW,
            height: popupH,
            autoHideMenuBar: true,
            backgroundColor: '#0A0A0D',
            webPreferences: {
              session: profileSession,
              ...(this.autofillPreloadPath
                ? { preload: this.autofillPreloadPath }
                : {}),
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
              webSecurity: true,
              allowRunningInsecureContent: false,
              webviewTag: false,
            },
          },
        };
      }

      void this.createTab({ url, profileId: managed.state.profileId }).catch(
        (err) => {
          console.error('[NavEasy] Failed to open new tab from link:', err);
        },
      );
      return { action: 'deny' };
    });

    // Lock down newly created OAuth/SSO popup windows (no CDP attached, clean UA, URL allowlist)
    wc.on('did-create-window', (childWin, details) => {
      const childWc = childWin.webContents;
      this.webContentsContext.set(childWc, {
        viewportId: managed.id,
        profileId: managed.state.profileId,
      });
      childWin.setMenuBarVisibility(false);
      childWc.setUserAgent(
        isProtectedAuthUrl(details.url)
          ? this.reducedAuthUserAgent
          : this.nativeDesktopUserAgent,
      );
      childWc.on('will-attach-webview', (ev) => {
        ev.preventDefault();
      });
      childWc.on('will-navigate', (ev, targetUrl) => {
        if (!isAllowedNavigationUrl(targetUrl)) {
          ev.preventDefault();
          return;
        }
        if (isProtectedAuthUrl(targetUrl)) {
          childWc.setUserAgent(this.reducedAuthUserAgent);
        }
      });
      childWc.on('will-redirect', (ev, targetUrl) => {
        if (!isAllowedNavigationUrl(targetUrl)) {
          ev.preventDefault();
          return;
        }
        if (isProtectedAuthUrl(targetUrl)) {
          childWc.setUserAgent(this.reducedAuthUserAgent);
        }
      });
      childWc.setWindowOpenHandler(({ url: nestedUrl }) => {
        if (!isAllowedNavigationUrl(nestedUrl)) {
          return { action: 'deny' };
        }
        void this.createTab({
          url: nestedUrl,
          profileId: managed.state.profileId,
        }).catch(() => {});
        return { action: 'deny' };
      });
    });

    // Re-apply zoomFactor across cross-origin navigations (Chromium resets zoom per origin!)
    wc.on('did-start-navigation', (_event, url, _isInPlace, isMainFrame) => {
      if (managed.disposed || !isMainFrame) return;
      if (isProtectedAuthUrl(url)) {
        this.suspendCdpForProtectedAuth(managed);
      }
      this.applyZoomFactor(managed);
    });

    wc.on('dom-ready', () => {
      if (managed.disposed) return;
      this.applyZoomFactor(managed);
    });

    wc.on('did-finish-load', () => {
      if (managed.disposed) return;
      this.applyZoomFactor(managed);
    });

    wc.on('did-start-loading', () => {
      if (managed.disposed) return;
      managed.state.isLoading = true;
      managed.state.loadFailed = false;
      managed.state.lastError = null;
      this.applyVisibilityAndBounds(managed);
      this.emitState();
    });

    wc.on('did-stop-loading', () => {
      if (managed.disposed) return;
      managed.state.isLoading = false;
      this.refreshNavCapabilities(managed);
      this.emitState();
      this.emitPageReady(managed);
    });

    wc.on('page-title-updated', (_event, title) => {
      if (managed.disposed || title === BOOTSTRAP_BLANK_URL) return;
      managed.state.title = title;
      this.emitState();
      this.emitPageVisited(managed, true);
    });

    // Strictly keep only safe http:// or https:// favicons
    wc.on('page-favicon-updated', (_event, favicons) => {
      if (managed.disposed || !Array.isArray(favicons)) return;
      const safeFavicon =
        favicons.find((f) => typeof f === 'string' && isAllowedNavigationUrl(f)) ??
        null;
      if (managed.state.favicon !== safeFavicon) {
        managed.state.favicon = safeFavicon;
        this.emitState();
        this.emitPageVisited(managed, true);
      }
    });

    wc.on('did-navigate', (_event, url) => {
      if (managed.disposed || url === BOOTSTRAP_BLANK_URL) return;
      if (!managed.hasNavigatedToRealUrl) {
        managed.hasNavigatedToRealUrl = true;
        // Purge the internal bootstrap about:blank history entry so Back never visits it
        try {
          wc.navigationHistory.clear();
        } catch {
          // Ignore if history API unavailable
        }
      }
      if (safeOrigin(managed.state.url) !== safeOrigin(url)) {
        managed.state.favicon = null;
      }
      managed.state.url = url;
      managed.state.loadFailed = false;
      managed.state.lastError = null;
      if (isProtectedAuthUrl(url)) {
        this.suspendCdpForProtectedAuth(managed);
      } else if (managed.cdpSuspendedForAuth && managed.view) {
        this.resumeCdpAfterProtectedAuth(managed);
      }
      this.applyZoomFactor(managed);
      this.refreshNavCapabilities(managed);
      this.applyVisibilityAndBounds(managed);
      this.emitState();
      this.emitPageVisited(managed, false);
      this.propagateSyncedNavigation(id, url);
    });

    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (managed.disposed || !isMainFrame || url === BOOTSTRAP_BLANK_URL) return;
      managed.state.url = url;
      this.refreshNavCapabilities(managed);
      this.emitState();
      this.emitPageVisited(managed, false);
      this.propagateSyncedNavigation(id, url);
    });

    wc.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (managed.disposed || !isMainFrame) return;
        // Ignore ERR_ABORTED (-3) caused by intentional navigation replacement or stop()
        if (errorCode === -3) return;
        managed.state.isLoading = false;
        managed.state.loadFailed = true;
        managed.state.lastError = `${errorDescription} (${errorCode}) — ${validatedURL}`;
        // Hide the native white Chromium error view so the dark renderer error card shows cleanly
        this.applyVisibilityAndBounds(managed);
        this.emitState();
      },
    );

    wc.on('devtools-opened', () => {
      if (managed.disposed) return;
      managed.state.devtoolsOpen = true;
      this.emitState();
    });

    wc.on('devtools-closed', () => {
      if (managed.disposed) return;
      managed.state.devtoolsOpen = false;
      this.emitState();
    });
  }

  private hasRealBackEntry(wc: Electron.WebContents): boolean {
    if (!wc.navigationHistory.canGoBack()) return false;
    const activeIdx = wc.navigationHistory.getActiveIndex();
    if (activeIdx <= 0) return false;
    const prevEntry = wc.navigationHistory.getEntryAtIndex(activeIdx - 1);
    return Boolean(prevEntry && prevEntry.url !== BOOTSTRAP_BLANK_URL);
  }

  private refreshNavCapabilities(managed: ManagedViewport): void {
    const wc = managed.view?.webContents;
    if (!wc || wc.isDestroyed()) return;
    managed.state.canGoBack = this.hasRealBackEntry(wc);
    managed.state.canGoForward = wc.navigationHistory.canGoForward();
  }

  private propagateSyncedNavigation(sourceViewportId: string, url: string): void {
    if (!this.syncNavigation || this.isSyncingNav) return;
    if (!isAllowedNavigationUrl(url)) return;
    const source = this.viewports.get(sourceViewportId);
    if (!source) return;
    const tab = this.tabs.get(source.state.tabId);
    if (!tab) return;

    this.isSyncingNav = true;
    try {
      for (const otherId of tab.viewportIds) {
        if (otherId === sourceViewportId) continue;
        const other = this.viewports.get(otherId);
        if (!other || other.disposed) continue;
        if (other.state.url === url) continue;
        void this.loadSafeUrl(other, url);
      }
    } finally {
      setTimeout(() => {
        this.isSyncingNav = false;
      }, 150);
    }
  }

  /**
   * Detaches CDP debugger (`wc.debugger`) while visiting sensitive identity providers
   * (Google, Microsoft, Apple) so `Runtime.enable` never triggers `/v3/signin/rejected`
   * anti-automation checks or captures credentials in DevTools network logs.
   */
  private suspendCdpForProtectedAuth(managed: ManagedViewport): void {
    const view = managed.view;
    managed.cdpSuspendedForAuth = true;
    managed.emulationApplied = false;
    this.cdpNetwork.detachViewport(managed.id);
    if (view && !view.webContents.isDestroyed() && managed.usesNativeDesktopUa) {
      try {
        view.webContents.setUserAgent(this.reducedAuthUserAgent);
      } catch {
        // Ignore if webContents tearing down
      }
    }
  }

  private resumeCdpAfterProtectedAuth(managed: ManagedViewport): void {
    if (!managed.cdpSuspendedForAuth || managed.disposed) return;
    const view = managed.view;
    managed.cdpSuspendedForAuth = false;
    if (!view || view.webContents.isDestroyed()) return;
    try {
      view.webContents.setUserAgent(managed.state.userAgent);
    } catch {
      // Ignore
    }
    void this.attachAndEmulate(managed, view);
  }

  private async attachAndEmulate(
    managed: ManagedViewport,
    view: WebContentsView,
  ): Promise<void> {
    const wc = view.webContents;
    if (managed.disposed || wc.isDestroyed() || managed.cdpSuspendedForAuth) return;

    wc.setUserAgent(managed.state.userAgent);

    try {
      const debuggerClient = wc.debugger as unknown as CdpDebuggerLike;
      await this.cdpNetwork.attachViewport(
        managed.id,
        managed.state.profileId,
        debuggerClient,
      );
    } catch (err) {
      console.error(
        `[NavEasy] CDP attach failed for viewport "${managed.id}":`,
        err,
      );
      return;
    }

    // Inherit current global network throttling / cache flags if configured
    const extraTasks: Array<Promise<unknown>> = [];
    if (typeof this.cdpNetwork.getNetworkCondition === 'function') {
      const cond = this.cdpNetwork.getNetworkCondition();
      managed.state.networkCondition = cond;
      if (
        cond !== 'online' &&
        typeof this.cdpNetwork.setNetworkConditions === 'function'
      ) {
        extraTasks.push(
          this.cdpNetwork.setNetworkConditions(managed.id, cond).catch(() => {}),
        );
      }
    }
    if (typeof this.cdpNetwork.isCacheDisabled === 'function') {
      const cacheOff = this.cdpNetwork.isCacheDisabled();
      managed.state.cacheDisabled = cacheOff;
      if (cacheOff && typeof this.cdpNetwork.setCacheDisabled === 'function') {
        extraTasks.push(
          this.cdpNetwork.setCacheDisabled(managed.id, true).catch(() => {}),
        );
      }
    }

    await Promise.all([this.applyEmulation(managed), ...extraTasks]);
  }

  /**
   * Configures User-Agent & Touch emulation via CDP IN PARALLEL while keeping
   * Chromium's DeviceMetricsOverride CLEARED so sizing relies strictly on
   * WebContentsView physical bounds + webContents.setZoomFactor(scale).
   * For native Desktop viewports, relies on Chromium's native UA (with Electron
   * token stripped via app.userAgentFallback/session.setUserAgent/wc.setUserAgent)
   * without sending Emulation.setUserAgentOverride so Sec-CH-UA Client Hints stay coherent.
   */
  private async applyEmulation(managed: ManagedViewport): Promise<void> {
    const view = managed.view;
    if (managed.disposed || !view || view.webContents.isDestroyed()) return;

    const { hasTouch, userAgent } = managed.state;
    view.webContents.setUserAgent(userAgent);

    const commands: Array<Promise<unknown>> = [
      withTimeout(
        this.cdpNetwork.sendCommand(
          managed.id,
          'Emulation.clearDeviceMetricsOverride',
        ),
        EMULATION_CMD_TIMEOUT_MS,
        'Emulation.clearDeviceMetricsOverride',
      ),
      withTimeout(
        this.cdpNetwork.sendCommand(
          managed.id,
          'Emulation.setTouchEmulationEnabled',
          {
            enabled: hasTouch,
            maxTouchPoints: hasTouch ? 5 : 1,
          },
        ),
        EMULATION_CMD_TIMEOUT_MS,
        'Emulation.setTouchEmulationEnabled',
      ),
    ];

    if (!managed.usesNativeDesktopUa) {
      commands.push(
        withTimeout(
          this.cdpNetwork.sendCommand(
            managed.id,
            'Emulation.setUserAgentOverride',
            { userAgent },
          ),
          EMULATION_CMD_TIMEOUT_MS,
          'Emulation.setUserAgentOverride',
        ),
      );
    }

    try {
      await Promise.all(commands);
      managed.emulationApplied = true;
    } catch {
      managed.emulationApplied = false;
      // Debugger may be temporarily unavailable if view is closing or initializing
    }

    this.applyZoomFactor(managed);
  }

  private applyVisibilityAndBounds(managed: ManagedViewport): void {
    if (managed.disposed || this.hostWindow.isDestroyed()) return;

    const rect = managed.bounds;
    if (rect && typeof rect.zoomFactor === 'number' && Number.isFinite(rect.zoomFactor)) {
      managed.lastZoomFactor = Math.max(0.25, Math.min(3, rect.zoomFactor));
    }

    const view = managed.view;
    if (!view || view.webContents.isDestroyed()) return;

    const contentView = this.hostWindow.contentView;
    const isInActiveTab = managed.state.tabId === this.activeTabId;
    const shouldShow =
      isInActiveTab &&
      !this.viewsSuspended &&
      !managed.state.loadFailed &&
      rect !== null &&
      rect.visible &&
      rect.width > 0 &&
      rect.height > 0;

    if (!shouldShow) {
      view.setVisible(false);
      if (managed.attachedToHost) {
        try {
          contentView.removeChildView(view);
        } catch {
          // Ignore if already removed
        }
        managed.attachedToHost = false;
      }
      return;
    }

    if (!managed.attachedToHost) {
      contentView.addChildView(view);
      managed.attachedToHost = true;
    }

    const boundWidth = Math.max(1, Math.round(rect.width));
    const boundHeight = Math.max(1, Math.round(rect.height));

    view.setBounds({
      x: Math.max(0, Math.round(rect.x)),
      y: Math.max(0, Math.round(rect.y)),
      width: boundWidth,
      height: boundHeight,
    });
    view.setVisible(true);

    // Apply exact visual scale factor (`boxW = vp.width * scale`, `zoomFactor = scale`)
    // so `window.innerWidth === vp.width` and `window.innerHeight === vp.height` with 0px cutoff.
    const desiredZoom =
      typeof rect.zoomFactor === 'number' && Number.isFinite(rect.zoomFactor)
        ? Math.max(0.25, Math.min(3, rect.zoomFactor))
        : 1;
    this.applyZoomFactor(managed, desiredZoom);
  }

  /**
   * Synchronously creates a lazy ManagedViewport in `tab` without blocking on
   * Chromium process spawn or remote network requests. If `initialUrl` is set,
   * sets `url` + `isLoading: true` immediately and boots + loads in background.
   */
  private createLazyViewportInTab(
    tab: ManagedTab,
    rawInput: CreateViewportInput,
  ): ViewportState {
    if (tab.viewportIds.length >= MAX_VIEWPORTS_PER_TAB) {
      throw new Error(
        `Maximum number of simultaneous viewports per tab (${MAX_VIEWPORTS_PER_TAB}) reached`,
      );
    }

    const validation = validateCreateViewportInput(rawInput);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    const spec = resolvePresetSpec(
      validation.value,
      this.nativeDesktopUserAgent,
    );
    const profile = validation.value.profileId
      ? this.sessionManager.getProfile(validation.value.profileId)
      : this.sessionManager.getActiveProfile();
    if (!profile) {
      throw new Error(`Profile "${validation.value.profileId}" not found`);
    }

    const id = `vp-${crypto.randomBytes(4).toString('hex')}`;
    const initialUrl =
      validation.value.initialUrl ??
      (this.syncNavigation ? this.getPrimaryUrlInTab(tab) : undefined);

    const state: ViewportState = {
      id,
      tabId: tab.id,
      preset: spec.preset,
      label: spec.label,
      width: spec.width,
      height: spec.height,
      deviceScaleFactor: spec.deviceScaleFactor,
      mobile: spec.mobile,
      hasTouch: spec.hasTouch,
      userAgent: spec.userAgent,
      url: initialUrl ?? '',
      title: initialUrl ? initialUrl : 'Nova Aba',
      favicon: null,
      isLoading: Boolean(initialUrl),
      canGoBack: false,
      canGoForward: false,
      profileId: profile.id,
      partition: profile.partition,
      devtoolsOpen: false,
      lastError: null,
      loadFailed: false,
      fluidMode: spec.fluidMode,
      networkCondition: this.cdpNetwork.getNetworkCondition?.() ?? 'online',
      cacheDisabled: this.cdpNetwork.isCacheDisabled?.() ?? false,
    };

    const managed: ManagedViewport = {
      id,
      state,
      view: null,
      initPromise: null,
      bounds: null,
      attachedToHost: false,
      disposed: false,
      hasNavigatedToRealUrl: false,
      emulationApplied: false,
      cdpSuspendedForAuth: false,
      usesNativeDesktopUa: spec.usesNativeDesktopUa,
      lastZoomFactor: 1,
    };

    this.viewports.set(id, managed);
    tab.viewportIds.push(id);
    tab.activeViewportId = id;

    // If an initialUrl was requested (target="_blank", duplicateTab, syncNavigation),
    // initialize the WebContentsView and start loading in the background immediately
    // without blocking the tab/viewport creation IPC response!
    if (initialUrl) {
      setImmediate(() => {
        if (!managed.disposed) {
          void this.loadSafeUrl(managed, initialUrl);
        }
      });
    }

    return { ...managed.state };
  }

  /**
   * Adds a new side-by-side viewport inside the currently active tab (< 5ms)
   * (creating Tab 1 automatically if no tab exists yet).
   */
  async createViewport(rawInput: CreateViewportInput): Promise<ViewportState> {
    let tab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (!tab) {
      const tabId = `tab-${crypto.randomBytes(4).toString('hex')}`;
      tab = {
        id: tabId,
        viewportIds: [],
        activeViewportId: null,
        createdAt: Date.now(),
      };
      this.tabs.set(tabId, tab);
      this.activeTabId = tabId;
    }

    const created = this.createLazyViewportInTab(tab, rawInput);
    this.emitState();
    return created;
  }

  private getPrimaryUrlInTab(tab: ManagedTab): string | undefined {
    if (tab.activeViewportId) {
      const active = this.viewports.get(tab.activeViewportId);
      if (active?.state.url) return active.state.url;
    }
    for (const vid of tab.viewportIds) {
      const vp = this.viewports.get(vid);
      if (vp?.state.url) return vp.state.url;
    }
    return undefined;
  }

  async updateViewportPreset(
    viewportId: string,
    rawInput: CreateViewportInput,
  ): Promise<ViewportState> {
    const managed = this.viewports.get(viewportId);
    if (!managed) {
      throw new Error(`Viewport "${viewportId}" not found`);
    }

    const validation = validateCreateViewportInput(rawInput);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    const spec = resolvePresetSpec(
      validation.value,
      this.nativeDesktopUserAgent,
    );
    managed.state.preset = spec.preset;
    managed.state.label = spec.label;
    managed.state.width = spec.width;
    managed.state.height = spec.height;
    managed.state.deviceScaleFactor = spec.deviceScaleFactor;
    managed.state.mobile = spec.mobile;
    managed.state.hasTouch = spec.hasTouch;
    managed.state.userAgent = spec.userAgent;
    managed.usesNativeDesktopUa = spec.usesNativeDesktopUa;
    if (validation.value.fluidMode !== undefined) {
      managed.state.fluidMode = validation.value.fluidMode;
    } else if (spec.preset !== 'desktop') {
      managed.state.fluidMode = false;
    }

    if (managed.view) {
      await this.applyEmulation(managed);
      this.applyVisibilityAndBounds(managed);
    }
    this.emitState();
    return { ...managed.state };
  }

  /**
   * Swaps viewport width <-> height (Portrait <-> Landscape) while preserving URL & session.
   */
  async rotateViewport(viewportId: string): Promise<ViewportState> {
    const managed = this.viewports.get(viewportId);
    if (!managed) {
      throw new Error(`Viewport "${viewportId}" not found`);
    }

    const prevW = managed.state.width;
    const prevH = managed.state.height;
    managed.state.width = prevH;
    managed.state.height = prevW;
    managed.state.fluidMode = false;

    if (managed.view) {
      await this.applyEmulation(managed);
      this.applyVisibilityAndBounds(managed);
    }
    this.emitState();
    return { ...managed.state };
  }

  async setViewportFluidMode(
    viewportId: string,
    fluidMode: boolean,
  ): Promise<ViewportState> {
    const managed = this.viewports.get(viewportId);
    if (!managed) {
      throw new Error(`Viewport "${viewportId}" not found`);
    }

    managed.state.fluidMode = Boolean(fluidMode);
    this.applyVisibilityAndBounds(managed);
    this.emitState();
    return { ...managed.state };
  }

  /**
   * Rebuilds a SINGLE viewport bound to an independent isolated profile session,
   * enabling true side-by-side multi-account / RBAC testing without altering other viewports.
   */
  async setViewportProfile(
    viewportId: string,
    profile: Profile,
  ): Promise<ViewportState> {
    const oldManaged = this.viewports.get(viewportId);
    if (!oldManaged) {
      throw new Error(`Viewport "${viewportId}" not found`);
    }

    const rebuilt = await this.rebuildSingleViewportForProfile(
      oldManaged,
      profile,
    );
    this.emitState();
    return { ...rebuilt.state };
  }

  private async rebuildSingleViewportForProfile(
    oldManaged: ManagedViewport,
    profile: Profile,
  ): Promise<ManagedViewport> {
    const preservedUrl = oldManaged.state.url;
    const preservedBounds = oldManaged.bounds;
    const preservedZoom = oldManaged.lastZoomFactor;

    // Fast path for lazy blank viewports (no WebContentsView spawned yet)
    if (!oldManaged.view && !oldManaged.initPromise && !preservedUrl) {
      oldManaged.state.profileId = profile.id;
      oldManaged.state.partition = profile.partition;
      return oldManaged;
    }

    const preservedState: ViewportState = {
      ...oldManaged.state,
      profileId: profile.id,
      partition: profile.partition,
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      devtoolsOpen: false,
      lastError: null,
      loadFailed: false,
    };

    this.detachViewportFromHostImmediate(oldManaged);
    this.teardownManagedViewportResources(oldManaged);

    const rebuilt: ManagedViewport = {
      id: oldManaged.id,
      state: preservedState,
      view: null,
      initPromise: null,
      bounds: preservedBounds,
      attachedToHost: false,
      disposed: false,
      hasNavigatedToRealUrl: false,
      emulationApplied: false,
      cdpSuspendedForAuth: false,
      usesNativeDesktopUa: oldManaged.usesNativeDesktopUa,
      lastZoomFactor: preservedZoom,
    };

    this.viewports.set(rebuilt.id, rebuilt);

    if (preservedUrl && isAllowedNavigationUrl(preservedUrl)) {
      await this.loadSafeUrl(rebuilt, preservedUrl);
    }

    return rebuilt;
  }

  closeViewport(viewportId: string): boolean {
    const managed = this.viewports.get(viewportId);
    if (!managed) return false;
    const tab = this.tabs.get(managed.state.tabId);
    if (!tab) return false;
    if (tab.viewportIds.length <= 1) {
      throw new Error('At least one viewport must remain open in the tab');
    }

    this.detachViewportFromHostImmediate(managed);
    this.viewports.delete(viewportId);
    this.lastScrollRatios.delete(viewportId);
    tab.viewportIds = tab.viewportIds.filter((vid) => vid !== viewportId);

    if (tab.activeViewportId === viewportId) {
      tab.activeViewportId = tab.viewportIds[0] ?? null;
    }

    this.emitState();

    setImmediate(() => {
      this.teardownManagedViewportResources(managed);
    });
    return true;
  }

  private detachViewportFromHostImmediate(managed: ManagedViewport): void {
    managed.disposed = true;
    const view = managed.view;
    if (!view) return;
    try {
      view.setVisible(false);
    } catch {
      // Ignore
    }
    if (managed.attachedToHost && !this.hostWindow.isDestroyed()) {
      try {
        this.hostWindow.contentView.removeChildView(view);
      } catch {
        // Ignore if already removed
      }
      managed.attachedToHost = false;
    }
  }

  private closeWebContentsSafe(wc: Electron.WebContents): void {
    if (wc.isDestroyed()) return;
    try {
      if (wc.isDevToolsOpened()) {
        wc.closeDevTools();
      }
      wc.close();
    } catch {
      // Ignore teardown errors
    }
  }

  private teardownManagedViewportResources(managed: ManagedViewport): void {
    managed.disposed = true;
    this.cdpNetwork.detachViewport(managed.id);
    const view = managed.view;
    managed.view = null;
    if (view) {
      this.closeWebContentsSafe(view.webContents);
    }
  }

  private async loadSafeUrl(
    managed: ManagedViewport,
    normalizedUrl: string,
  ): Promise<void> {
    if (managed.disposed) return;
    managed.state.lastError = null;
    managed.state.loadFailed = false;
    managed.state.isLoading = true;
    managed.state.url = normalizedUrl;
    this.applyVisibilityAndBounds(managed);
    this.emitState();

    const view = await this.ensureViewInitialized(managed);
    if (!view || managed.disposed || view.webContents.isDestroyed()) return;

    // Detach CDP on sensitive identity providers (e.g. Google Sign-In); re-attach on regular sites
    if (isProtectedAuthUrl(normalizedUrl)) {
      this.suspendCdpForProtectedAuth(managed);
    } else {
      if (managed.cdpSuspendedForAuth) {
        managed.cdpSuspendedForAuth = false;
        await this.attachAndEmulate(managed, view);
      }
      // Ensure CDP domains & emulation are active before firing the navigation
      if (typeof this.cdpNetwork.ensureDomainsEnabled === 'function') {
        try {
          await this.cdpNetwork.ensureDomainsEnabled(managed.id);
        } catch {
          // Non-fatal: proceed with navigation
        }
      }
      if (!managed.emulationApplied) {
        await this.applyEmulation(managed);
      }
    }

    try {
      await view.webContents.loadURL(normalizedUrl);
      this.applyZoomFactor(managed);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Ignore ERR_ABORTED when superseded by a newer navigation
      if (!message.includes('ERR_ABORTED')) {
        managed.state.lastError = message;
        managed.state.loadFailed = true;
        managed.state.isLoading = false;
        this.applyVisibilityAndBounds(managed);
        this.emitState();
      }
    }
  }

  private resolveTargetViewports(
    viewportId?: string,
    forceSync?: boolean,
  ): ManagedViewport[] {
    const shouldSync = forceSync ?? this.syncNavigation;
    if (shouldSync) {
      // Only sync viewports belonging to the current active tab
      return this.getActiveTabManagedViewports();
    }
    const targetId = viewportId ?? this.getActiveViewportId();
    if (!targetId) return [];
    const target = this.viewports.get(targetId);
    return target && !target.disposed ? [target] : [];
  }

  async navigate(
    rawUrl: string,
    viewportId?: string,
    forceSync?: boolean,
  ): Promise<NavigationResult> {
    const validation = validateNavigationUrl(rawUrl, {
      allowBareLocalhost: true,
      allowBareDomains: true,
      allowSearchFallback: true,
      searchEngine: this.searchEngine,
    });
    if (!validation.ok) {
      const targetId = viewportId ?? this.getActiveViewportId() ?? 'unknown';
      this.emitBlocked(targetId, String(rawUrl), validation.error);
      return { ok: false, error: validation.error };
    }

    const targets = this.resolveTargetViewports(viewportId, forceSync);
    if (targets.length === 0) {
      return { ok: false, error: 'No active viewport available' };
    }

    this.isSyncingNav = true;
    try {
      await Promise.all(
        targets.map((target) => this.loadSafeUrl(target, validation.value)),
      );
    } finally {
      setTimeout(() => {
        this.isSyncingNav = false;
      }, 150);
    }

    return { ok: true, normalizedUrl: validation.value };
  }

  goBack(viewportId?: string): boolean {
    const targets = this.resolveTargetViewports(viewportId);
    for (const target of targets) {
      const wc = target.view?.webContents;
      if (wc && !wc.isDestroyed() && this.hasRealBackEntry(wc)) {
        wc.navigationHistory.goBack();
      }
    }
    return true;
  }

  goForward(viewportId?: string): boolean {
    const targets = this.resolveTargetViewports(viewportId);
    for (const target of targets) {
      const wc = target.view?.webContents;
      if (wc && !wc.isDestroyed() && wc.navigationHistory.canGoForward()) {
        wc.navigationHistory.goForward();
      }
    }
    return true;
  }

  reload(viewportId?: string): boolean {
    const targets = this.resolveTargetViewports(viewportId);
    for (const target of targets) {
      target.state.loadFailed = false;
      target.state.lastError = null;
      this.applyVisibilityAndBounds(target);
      if (target.state.url && isAllowedNavigationUrl(target.state.url)) {
        void this.loadSafeUrl(target, target.state.url);
      } else if (target.view && !target.view.webContents.isDestroyed()) {
        target.view.webContents.reload();
      }
    }
    return true;
  }

  stop(viewportId?: string): boolean {
    const targets = this.resolveTargetViewports(viewportId);
    for (const target of targets) {
      const wc = target.view?.webContents;
      if (wc && !wc.isDestroyed()) {
        wc.stop();
      }
    }
    return true;
  }

  updateBounds(boundsList: ViewportBoundsRect[]): void {
    const seenIds = new Set<string>();
    for (const rect of boundsList) {
      const managed = this.viewports.get(rect.viewportId);
      if (!managed) continue;
      seenIds.add(rect.viewportId);
      managed.bounds = rect;
      this.applyVisibilityAndBounds(managed);
    }

    // Hide any viewport omitted from the layout update (including inactive tabs)
    for (const [id, managed] of this.viewports.entries()) {
      if (!seenIds.has(id)) {
        if (managed.state.tabId === this.activeTabId) {
          managed.bounds = managed.bounds
            ? { ...managed.bounds, visible: false }
            : null;
        }
        this.applyVisibilityAndBounds(managed);
      }
    }
  }

  /**
   * Suspends (detaches & hides) all native WebContentsViews while HTML modals/dropdowns
   * or Inspector resizers are active so native OS surfaces never swallow events or overlap UI.
   */
  setViewsSuspended(suspended: boolean): boolean {
    this.viewsSuspended = Boolean(suspended);
    this.syncAllViewsVisibility();
    return this.viewsSuspended;
  }

  isViewsSuspended(): boolean {
    return this.viewsSuspended;
  }

  async openDevTools(viewportId: string): Promise<boolean> {
    const managed = this.viewports.get(viewportId);
    if (!managed) {
      throw new Error(`Viewport "${viewportId}" not found`);
    }
    const view = await this.ensureViewInitialized(managed);
    if (!view || view.webContents.isDestroyed()) {
      throw new Error(`Viewport "${viewportId}" is unavailable`);
    }
    view.webContents.openDevTools({ mode: 'detach' });
    managed.state.devtoolsOpen = true;
    this.emitState();
    return true;
  }

  closeDevTools(viewportId: string): boolean {
    const managed = this.viewports.get(viewportId);
    if (!managed) {
      throw new Error(`Viewport "${viewportId}" not found`);
    }
    const wc = managed.view?.webContents;
    if (wc && !wc.isDestroyed() && wc.isDevToolsOpened()) {
      wc.closeDevTools();
    }
    managed.state.devtoolsOpen = false;
    this.emitState();
    return true;
  }

  async captureScreenshot(
    viewportId: string,
    mode: ScreenshotMode,
  ): Promise<ScreenshotResult> {
    const managed = this.viewports.get(viewportId);
    if (!managed) {
      return { ok: false, error: `Viewport "${viewportId}" not found` };
    }
    const view = await this.ensureViewInitialized(managed);
    if (!view || view.webContents.isDestroyed()) {
      return { ok: false, error: `Viewport "${viewportId}" is unavailable` };
    }

    try {
      const image = await view.webContents.capturePage();
      const pngBuffer = image.toPNG();
      if (mode === 'clipboard') {
        const pngBlob = new Blob([new Uint8Array(pngBuffer)], {
          type: 'image/png',
        });
        await clipboard.write([
          new ElectronClipboardItem({ 'image/png': pngBlob }),
        ]);
        return { ok: true, copiedToClipboard: true };
      }

      const safePreset = managed.state.preset.replace(/[^a-z0-9-]/gi, '');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const dialogRes = await dialog.showSaveDialog(this.hostWindow, {
        title: 'Salvar captura de tela — NavEasy',
        defaultPath: `naveasy-${safePreset}-${managed.state.width}x${managed.state.height}-${stamp}.png`,
        filters: [{ name: 'PNG Image', extensions: ['png'] }],
      });

      if (dialogRes.canceled || !dialogRes.filePath) {
        return { ok: false, canceled: true };
      }

      await fs.writeFile(dialogRes.filePath, pngBuffer);
      return { ok: true, savedPath: dialogRes.filePath };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Silently captures a compact 16:10 JPEG thumbnail (360×225) of a live visible viewport
   * for Chrome-style bookmark preview cards on the Start Page.
   */
  async captureViewportThumbnail(
    viewportId: string,
    expectedUrl?: string,
  ): Promise<Buffer | null> {
    const managed = this.viewports.get(viewportId);
    const wc = managed?.view?.webContents;
    if (
      !managed ||
      managed.disposed ||
      !wc ||
      wc.isDestroyed() ||
      !managed.hasNavigatedToRealUrl ||
      managed.state.loadFailed ||
      managed.state.isLoading ||
      !managed.attachedToHost ||
      !managed.bounds?.visible ||
      managed.bounds.width < 120 ||
      managed.bounds.height < 80
    ) {
      return null;
    }

    const currentUrl = managed.state.url;
    if (!currentUrl || !isAllowedNavigationUrl(currentUrl)) {
      return null;
    }
    if (expectedUrl && currentUrl !== expectedUrl) {
      return null;
    }

    try {
      const captured = await wc.capturePage();
      if (!captured || captured.isEmpty()) return null;
      const size = captured.getSize();
      if (size.width < 40 || size.height < 40) return null;

      // Crop cleanly to 16:10 anchored at top (y=0) so hero/header content stays crisp without stretching
      const targetRatio = 16 / 10;
      const srcRatio = size.width / size.height;
      let cropped = captured;
      if (srcRatio < targetRatio - 0.04) {
        const cropH = Math.max(1, Math.min(size.height, Math.round(size.width / targetRatio)));
        cropped = captured.crop({ x: 0, y: 0, width: size.width, height: cropH });
      } else if (srcRatio > targetRatio + 0.04) {
        const cropW = Math.max(1, Math.min(size.width, Math.round(size.height * targetRatio)));
        const cropX = Math.max(0, Math.round((size.width - cropW) / 2));
        cropped = captured.crop({ x: cropX, y: 0, width: cropW, height: size.height });
      }

      const resized = cropped.resize({
        width: 360,
        height: 225,
        quality: 'good',
      });
      if (resized.isEmpty()) return null;
      const jpeg = resized.toJPEG(76);
      return jpeg.length >= 32 ? jpeg : null;
    } catch {
      return null;
    }
  }

  async getWebStorage(
    viewportId: string,
    kind: WebStorageKind,
  ): Promise<StorageItem[]> {
    const managed = this.viewports.get(viewportId);
    const wc = managed?.view?.webContents;
    if (
      !managed ||
      !wc ||
      wc.isDestroyed() ||
      !managed.state.url ||
      !isAllowedNavigationUrl(managed.state.url)
    ) {
      return [];
    }

    const storageProp = kind === 'local' ? 'localStorage' : 'sessionStorage';
    try {
      const items = (await wc.executeJavaScript(
        `(() => {
          const s = window[${JSON.stringify(storageProp)}];
          const out = [];
          for (let i = 0; i < s.length; i += 1) {
            const k = s.key(i);
            if (k !== null) {
              out.push({ key: k, value: s.getItem(k) ?? '' });
            }
          }
          return out.sort((a, b) => a.key.localeCompare(b.key));
        })()`,
      )) as StorageItem[];
      return Array.isArray(items) ? items : [];
    } catch {
      return [];
    }
  }

  async setWebStorage(
    viewportId: string,
    kind: WebStorageKind,
    key: string,
    value: string,
  ): Promise<void> {
    const managed = this.viewports.get(viewportId);
    const wc = managed?.view?.webContents;
    if (!managed || !wc || wc.isDestroyed()) {
      throw new Error(`Viewport "${viewportId}" not found`);
    }
    if (!managed.state.url || !isAllowedNavigationUrl(managed.state.url)) {
      throw new Error('Navigate to an HTTP(S) page before editing Web Storage');
    }

    const storageProp = kind === 'local' ? 'localStorage' : 'sessionStorage';
    await wc.executeJavaScript(
      `window[${JSON.stringify(storageProp)}].setItem(${JSON.stringify(key)}, ${JSON.stringify(value)})`,
    );
  }

  async removeWebStorage(
    viewportId: string,
    kind: WebStorageKind,
    key: string,
  ): Promise<void> {
    const managed = this.viewports.get(viewportId);
    const wc = managed?.view?.webContents;
    if (!managed || !wc || wc.isDestroyed()) {
      throw new Error(`Viewport "${viewportId}" not found`);
    }
    if (!managed.state.url || !isAllowedNavigationUrl(managed.state.url)) {
      return;
    }

    const storageProp = kind === 'local' ? 'localStorage' : 'sessionStorage';
    await wc.executeJavaScript(
      `window[${JSON.stringify(storageProp)}].removeItem(${JSON.stringify(key)})`,
    );
  }

  async clearWebStorage(
    viewportId: string,
    kind: WebStorageKind,
  ): Promise<void> {
    const managed = this.viewports.get(viewportId);
    const wc = managed?.view?.webContents;
    if (!managed || !wc || wc.isDestroyed()) {
      throw new Error(`Viewport "${viewportId}" not found`);
    }
    if (!managed.state.url || !isAllowedNavigationUrl(managed.state.url)) {
      return;
    }

    const storageProp = kind === 'local' ? 'localStorage' : 'sessionStorage';
    await wc.executeJavaScript(
      `window[${JSON.stringify(storageProp)}].clear()`,
    );
  }

  updateNetworkFlags(
    viewportId: string | 'all',
    patch: {
      networkCondition?: ViewportState['networkCondition'];
      cacheDisabled?: boolean;
    },
  ): void {
    let changed = false;
    for (const managed of this.viewports.values()) {
      if (viewportId !== 'all' && managed.id !== viewportId) continue;
      if (patch.networkCondition !== undefined) {
        managed.state.networkCondition = patch.networkCondition;
        changed = true;
      }
      if (patch.cacheDisabled !== undefined) {
        managed.state.cacheDisabled = patch.cacheDisabled;
        changed = true;
      }
    }
    if (changed) {
      this.emitState();
    }
  }

  /**
   * Recreates all open WebContentsViews across all tabs bound to the newly activated
   * isolated profile session (`persist:<id>` or `temp:<id>`), preserving layout & URLs.
   */
  async rebuildForProfile(profile: Profile): Promise<ViewportState[]> {
    const entries = Array.from(this.viewports.values());

    for (const oldManaged of entries) {
      await this.rebuildSingleViewportForProfile(oldManaged, profile);
    }

    this.emitState();
    return this.listViewports();
  }

  /**
   * Rebuilds only viewports (across any tab) that were bound to `deletedProfileId` onto `fallbackProfile`.
   */
  async migrateViewportsFromProfile(
    deletedProfileId: string,
    fallbackProfile: Profile,
  ): Promise<ViewportState[]> {
    const affected = Array.from(this.viewports.values()).filter(
      (vp) => vp.state.profileId === deletedProfileId,
    );
    for (const oldManaged of affected) {
      await this.rebuildSingleViewportForProfile(oldManaged, fallbackProfile);
    }
    if (affected.length > 0) {
      this.emitState();
    }
    return this.listViewports();
  }

  dispose(): void {
    if (this.scrollSyncInterval) {
      clearInterval(this.scrollSyncInterval);
      this.scrollSyncInterval = null;
    }
    this.lastScrollRatios.clear();
    for (const managed of this.viewports.values()) {
      this.detachViewportFromHostImmediate(managed);
      this.teardownManagedViewportResources(managed);
    }
    this.viewports.clear();
    this.tabs.clear();
    this.activeTabId = null;
  }
}
