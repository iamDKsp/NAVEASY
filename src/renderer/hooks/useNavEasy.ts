import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SEARCH_ENGINES,
  VIEWPORT_PRESETS,
  type AppPreferences,
  type AppStateSnapshot,
  type AppUpdateState,
  type BookmarkItem,
  type BrowserTab,
  type ConsoleEntry,
  type CreateBookmarkInput,
  type CreateMockRuleInput,
  type CreatePasswordInput,
  type CreateProfileInput,
  type CreateTabInput,
  type CreateViewportInput,
  type DownloadItem,
  type ExportResult,
  type HistoryItem,
  type InstalledWebApp,
  type InstallWebAppInput,
  type JwtDecodeResult,
  type MockHitEvent,
  type MockRule,
  type NavigationBlockedEvent,
  type NavigationResult,
  type NetworkConditionPresetId,
  type NetworkEntry,
  type OmniboxSuggestion,
  type PasswordImportResult,
  type PasswordManagerSettings,
  type PasswordVaultSnapshot,
  type PendingPasswordPrompt,
  type Profile,
  type ProxyConfig,
  type ReplayRequestInput,
  type ReplayRequestResult,
  type SavedPasswordItem,
  type SavedPasswordSecret,
  type ScreenshotMode,
  type ScreenshotResult,
  type SearchEngineId,
  type SecurityAuditReport,
  type SessionCookieItem,
  type SetSessionCookieInput,
  type ShortcutAction,
  type StorageItem,
  type UpdateMockRuleInput,
  type UpdatePasswordInput,
  type ViewportBoundsRect,
  type ViewportState,
  type WebStorageKind,
  type WindowState,
} from '@shared/types';
import {
  buildSearchUrl,
  validateNavigationUrl,
  type TabStateUpdate,
} from '@shared/ipc';
import {
  exportSecurityReportMarkdown,
  toHarArchive,
} from '@shared/networkExport';
import { decodeJwtFallback } from '../utils/format';

const MAX_RENDERER_NETWORK_ENTRIES = 500;
const MAX_RENDERER_CONSOLE_ENTRIES = 500;

export interface BannerNotice {
  id: number;
  kind: 'error' | 'warn' | 'info' | 'success';
  title: string;
  detail?: string;
}

const DEFAULT_PREVIEW_BOOKMARKS: BookmarkItem[] = [
  { id: 'bm-1', label: 'example.com', url: 'https://example.com/', desc: 'Teste HTTPS simples' },
  { id: 'bm-2', label: 'httpbin.org/headers', url: 'https://httpbin.org/headers', desc: 'Headers & API JSON' },
  { id: 'bm-3', label: 'localhost:3000', url: 'http://localhost:3000/', desc: 'Dev Server padrão' },
  { id: 'bm-4', label: 'localhost:5173', url: 'http://localhost:5173/', desc: 'Vite Dev Server' },
];

const PREVIEW_TAB_ID = 'tab-preview-1';

const PREVIEW_SNAPSHOT: AppStateSnapshot = {
  profiles: [
    {
      id: 'default',
      name: 'Padrão (Preview)',
      kind: 'persist',
      partition: 'persist:default',
      proxy: { mode: 'direct' },
      isDefault: true,
      createdAt: Date.now(),
    },
  ],
  activeProfileId: 'default',
  tabs: [
    {
      id: PREVIEW_TAB_ID,
      title: 'Nova Aba',
      url: '',
      favicon: null,
      isLoading: false,
      profileId: 'default',
      viewportIds: ['vp-preview-desktop'],
      activeViewportId: 'vp-preview-desktop',
      viewportCount: 1,
      createdAt: Date.now(),
    },
  ],
  activeTabId: PREVIEW_TAB_ID,
  viewports: [
    {
      id: 'vp-preview-desktop',
      tabId: PREVIEW_TAB_ID,
      preset: 'desktop',
      label: VIEWPORT_PRESETS.desktop.label,
      width: VIEWPORT_PRESETS.desktop.width,
      height: VIEWPORT_PRESETS.desktop.height,
      deviceScaleFactor: VIEWPORT_PRESETS.desktop.deviceScaleFactor,
      mobile: false,
      hasTouch: false,
      userAgent: VIEWPORT_PRESETS.desktop.userAgent,
      url: '',
      title: 'Modo Preview (sem bridge Electron)',
      favicon: null,
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      profileId: 'default',
      partition: 'persist:default',
      devtoolsOpen: false,
      lastError: null,
      loadFailed: false,
      fluidMode: true,
    },
  ],
  activeViewportId: 'vp-preview-desktop',
  syncNavigation: false,
  syncScroll: false,
  mockRules: [],
  networkEntries: [],
  consoleEntries: [],
  networkCondition: 'online',
  cacheDisabled: false,
  securityReports: {},
  bookmarks: DEFAULT_PREVIEW_BOOKMARKS,
  searchEngine: 'google',
  history: [],
  downloads: [],
  appVersions: {
    app: '0.2.0',
    electron: 'preview',
    chrome: 'preview',
    node: 'preview',
  },
};

const DEFAULT_UPDATE_STATE: AppUpdateState = {
  status: 'unsupported',
  currentVersion: PREVIEW_SNAPSHOT.appVersions.app,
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
  isPackaged: false,
};

function mergeNetworkEntries(
  prev: NetworkEntry[],
  incoming: NetworkEntry[],
): NetworkEntry[] {
  if (incoming.length === 0) return prev;
  const next = prev.slice();
  const idxMap = new Map<string, number>();
  for (let i = 0; i < next.length; i += 1) {
    idxMap.set(next[i].id, i);
  }
  for (const entry of incoming) {
    const existingIdx = idxMap.get(entry.id);
    if (existingIdx !== undefined) {
      next[existingIdx] = entry;
    } else {
      idxMap.set(entry.id, next.length);
      next.push(entry);
    }
  }
  if (next.length > MAX_RENDERER_NETWORK_ENTRIES) {
    return next.slice(next.length - MAX_RENDERER_NETWORK_ENTRIES);
  }
  return next;
}

function triggerBrowserDownload(filename: string, content: string, mime: string): void {
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch {
    // Ignore fallback download failures
  }
}

export interface ShortcutEventPayload {
  action: ShortcutAction;
  viewportId?: string;
  nonce: number;
}

export function useNavEasy() {
  const isElectronBridge =
    typeof window !== 'undefined' && Boolean(window.naveasy);

  const [initialized, setInitialized] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>(PREVIEW_SNAPSHOT.profiles);
  const [activeProfileId, setActiveProfileId] = useState<string>(
    PREVIEW_SNAPSHOT.activeProfileId,
  );
  const [tabs, setTabs] = useState<BrowserTab[]>(PREVIEW_SNAPSHOT.tabs);
  const [activeTabId, setActiveTabIdState] = useState<string | null>(
    PREVIEW_SNAPSHOT.activeTabId,
  );
  const [viewports, setViewports] = useState<ViewportState[]>(
    PREVIEW_SNAPSHOT.viewports,
  );
  const [activeViewportId, setActiveViewportIdState] = useState<string | null>(
    PREVIEW_SNAPSHOT.activeViewportId,
  );
  const [syncNavigation, setSyncNavigationState] = useState<boolean>(false);
  const [syncScroll, setSyncScrollState] = useState<boolean>(false);
  const [mockRules, setMockRules] = useState<MockRule[]>([]);
  const [networkEntries, setNetworkEntries] = useState<NetworkEntry[]>([]);
  const [consoleEntries, setConsoleEntries] = useState<ConsoleEntry[]>([]);
  const [networkCondition, setNetworkConditionState] =
    useState<NetworkConditionPresetId>('online');
  const [cacheDisabled, setCacheDisabledState] = useState<boolean>(false);
  const [securityReports, setSecurityReports] = useState<
    Record<string, SecurityAuditReport>
  >({});
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>(
    PREVIEW_SNAPSHOT.bookmarks,
  );
  const [installedApps, setInstalledApps] = useState<InstalledWebApp[]>([]);
  const [searchEngine, setSearchEngineState] = useState<SearchEngineId>(
    PREVIEW_SNAPSHOT.searchEngine,
  );
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [appVersions, setAppVersions] = useState(PREVIEW_SNAPSHOT.appVersions);
  const [updateState, setUpdateState] =
    useState<AppUpdateState>(DEFAULT_UPDATE_STATE);
  const [passwordVault, setPasswordVault] = useState<PasswordVaultSnapshot>({
    items: [],
    neverSave: [],
    settings: { offerToSave: true, autoFillEnabled: true },
    encryptionMode: 'os-safe-storage',
  });
  const [pendingPasswordPrompt, setPendingPasswordPrompt] =
    useState<PendingPasswordPrompt | null>(null);
  const [windowState, setWindowState] = useState<WindowState>({
    isMaximized: false,
    isFullScreen: false,
  });
  const [preferences, setPreferences] = useState<AppPreferences>({
    splashEnabled: true,
    splashSound: true,
    theme: 'dark',
  });
  const [lastMockHit, setLastMockHit] = useState<MockHitEvent | null>(null);
  const [notice, setNotice] = useState<BannerNotice | null>(null);
  const [lastShortcut, setLastShortcut] = useState<ShortcutEventPayload | null>(
    null,
  );

  // Refs to avoid stale closures on async callbacks
  const profilesRef = useRef<Profile[]>(profiles);
  profilesRef.current = profiles;
  const searchEngineRef = useRef<SearchEngineId>(searchEngine);
  searchEngineRef.current = searchEngine;
  const bookmarksRef = useRef<BookmarkItem[]>(bookmarks);
  bookmarksRef.current = bookmarks;

  // Coalesced fallback queue for single-entry events
  const singleEntryQueueRef = useRef<NetworkEntry[]>([]);
  const singleEntryTimerRef = useRef<number | null>(null);

  // Sync active theme ('dark' = Theme B Ardósia & Cobalto, 'light' = Theme D Papel & Tinta) to DOM root
  useEffect(() => {
    const activeTheme = preferences.theme === 'light' ? 'light' : 'dark';
    const root = document.documentElement;
    root.dataset.theme = activeTheme;
    root.classList.toggle('dark', activeTheme === 'dark');
    root.classList.toggle('light', activeTheme === 'light');
  }, [preferences.theme]);

  // Overlay/modal/resize protection: suspend native WebContentsViews whenever count > 0
  const openOverlaysRef = useRef<Set<string>>(new Set());
  const [overlayCount, setOverlayCount] = useState(0);
  const viewsSuspended = overlayCount > 0;

  const applyTabStateUpdate = useCallback((payload: Partial<TabStateUpdate>) => {
    if (Array.isArray(payload.tabs)) {
      setTabs(payload.tabs);
    }
    if (payload.activeTabId !== undefined) {
      setActiveTabIdState(payload.activeTabId);
    }
    if (Array.isArray(payload.viewports)) {
      setViewports(payload.viewports);
    }
    if (payload.activeViewportId !== undefined) {
      setActiveViewportIdState(payload.activeViewportId);
    }
  }, []);

  const pushNotice = useCallback(
    (kind: BannerNotice['kind'], title: string, detail?: string) => {
      setNotice({ id: Date.now(), kind, title, detail });
    },
    [],
  );

  const dismissNotice = useCallback(() => {
    setNotice(null);
  }, []);

  const setOverlayOpen = useCallback((overlayId: string, open: boolean) => {
    const current = openOverlaysRef.current;
    const prevSize = current.size;
    if (open) {
      current.add(overlayId);
    } else {
      current.delete(overlayId);
    }
    const nextSize = current.size;

    if ((prevSize === 0 && nextSize > 0) || (prevSize > 0 && nextSize === 0)) {
      void window.naveasy?.setViewsSuspended(nextSize > 0).catch(() => {
        // Ignore suspend errors during teardown
      });
    }
    if (prevSize !== nextSize) {
      setOverlayCount(nextSize);
    }
  }, []);

  // Ensure views are restored if component unmounts with overlays open
  useEffect(() => {
    return () => {
      if (openOverlaysRef.current.size > 0) {
        openOverlaysRef.current.clear();
        void window.naveasy?.setViewsSuspended(false).catch(() => {});
      }
      if (singleEntryTimerRef.current !== null) {
        window.clearTimeout(singleEntryTimerRef.current);
        singleEntryTimerRef.current = null;
      }
    };
  }, []);

  // Bootstrap state & wire IPC event listeners
  useEffect(() => {
    const api = window.naveasy;
    if (!api) {
      setInitialized(true);
      return;
    }

    let cancelled = false;

    const hydrate = async () => {
      try {
        const snapshot = await api.getInitialState();
        if (cancelled) return;
        setProfiles(snapshot.profiles);
        setActiveProfileId(snapshot.activeProfileId);
        applyTabStateUpdate({
          tabs: snapshot.tabs ?? [],
          activeTabId: snapshot.activeTabId ?? null,
          viewports: snapshot.viewports,
          activeViewportId: snapshot.activeViewportId,
        });
        setSyncNavigationState(snapshot.syncNavigation);
        setSyncScrollState(Boolean(snapshot.syncScroll));
        setMockRules(snapshot.mockRules);
        setNetworkEntries(
          snapshot.networkEntries.slice(-MAX_RENDERER_NETWORK_ENTRIES),
        );
        setConsoleEntries(
          (snapshot.consoleEntries ?? []).slice(-MAX_RENDERER_CONSOLE_ENTRIES),
        );
        setNetworkConditionState(snapshot.networkCondition ?? 'online');
        setCacheDisabledState(Boolean(snapshot.cacheDisabled));
        setSecurityReports(snapshot.securityReports ?? {});
        setBookmarks(
          snapshot.bookmarks?.length
            ? snapshot.bookmarks
            : DEFAULT_PREVIEW_BOOKMARKS,
        );
        setInstalledApps(snapshot.installedApps ?? []);
        if (snapshot.searchEngine) {
          setSearchEngineState(snapshot.searchEngine);
        }
        setHistory(snapshot.history ?? []);
        setDownloads(snapshot.downloads ?? []);
        if (snapshot.windowState) {
          setWindowState(snapshot.windowState);
        }
        if (snapshot.preferences) {
          setPreferences(snapshot.preferences);
        }
        setAppVersions(snapshot.appVersions);
        if (snapshot.updateState) {
          setUpdateState(snapshot.updateState);
        } else {
          setUpdateState((prev) => ({
            ...prev,
            currentVersion: snapshot.appVersions.app,
          }));
        }
        if (snapshot.passwords) {
          setPasswordVault(snapshot.passwords);
        }
      } catch (err) {
        if (!cancelled) {
          pushNotice(
            'error',
            'Falha ao carregar estado inicial do NavEasy',
            err instanceof Error ? err.message : String(err),
          );
        }
      } finally {
        if (!cancelled) {
          setInitialized(true);
        }
      }
    };

    void hydrate();

    const flushSingleQueue = () => {
      singleEntryTimerRef.current = null;
      const batch = singleEntryQueueRef.current;
      if (batch.length === 0) return;
      singleEntryQueueRef.current = [];
      setNetworkEntries((prev) => mergeNetworkEntries(prev, batch));
    };

    const unsubs: Array<() => void> = [
      api.onViewportsChanged((payload) => {
        applyTabStateUpdate(payload);
      }),
      api.onProfilesChanged((payload) => {
        setProfiles(payload.profiles);
        setActiveProfileId(payload.activeProfileId);
      }),
      api.onNetworkCleared(({ viewportId }) => {
        singleEntryQueueRef.current = viewportId
          ? singleEntryQueueRef.current.filter((e) => e.viewportId !== viewportId)
          : [];
        setNetworkEntries((prev) =>
          viewportId ? prev.filter((e) => e.viewportId !== viewportId) : [],
        );
      }),
      api.onSecurityReport((report) => {
        setSecurityReports((prev) => ({
          ...prev,
          [report.viewportId]: report,
        }));
      }),
      api.onMockRulesChanged((rules) => {
        setMockRules(rules);
      }),
      api.onMockHit((hit) => {
        setLastMockHit(hit);
      }),
      api.onNavigationBlocked((evt: NavigationBlockedEvent) => {
        pushNotice(
          'error',
          'Navegação bloqueada por política de segurança',
          `${evt.reason} (${evt.url})`,
        );
      }),
    ];

    if (typeof api.onNetworkBatch === 'function') {
      unsubs.push(
        api.onNetworkBatch((entries) => {
          if (!Array.isArray(entries) || entries.length === 0) return;
          setNetworkEntries((prev) => mergeNetworkEntries(prev, entries));
        }),
      );
    } else {
      unsubs.push(
        api.onNetworkEntry((entry) => {
          singleEntryQueueRef.current.push(entry);
          if (singleEntryTimerRef.current === null) {
            singleEntryTimerRef.current = window.setTimeout(flushSingleQueue, 50);
          }
        }),
      );
    }

    if (typeof api.onConsoleEntry === 'function') {
      unsubs.push(
        api.onConsoleEntry((entry) => {
          setConsoleEntries((prev) => {
            const next = [...prev, entry];
            if (next.length > MAX_RENDERER_CONSOLE_ENTRIES) {
              return next.slice(next.length - MAX_RENDERER_CONSOLE_ENTRIES);
            }
            return next;
          });
        }),
      );
    }

    if (typeof api.onConsoleCleared === 'function') {
      unsubs.push(
        api.onConsoleCleared(({ viewportId }) => {
          setConsoleEntries((prev) =>
            viewportId ? prev.filter((e) => e.viewportId !== viewportId) : [],
          );
        }),
      );
    }

    if (typeof api.onShortcut === 'function') {
      unsubs.push(
        api.onShortcut((payload) => {
          setLastShortcut({
            action: payload.action,
            viewportId: payload.viewportId,
            nonce: Date.now() + Math.random(),
          });
        }),
      );
    }

    if (typeof api.onBookmarksChanged === 'function') {
      unsubs.push(
        api.onBookmarksChanged((items) => {
          setBookmarks(items);
        }),
      );
    }

    if (typeof api.onWindowState === 'function') {
      unsubs.push(
        api.onWindowState((nextState) => {
          setWindowState(nextState);
        }),
      );
    }

    if (typeof api.onSettingsChanged === 'function') {
      unsubs.push(
        api.onSettingsChanged((settings) => {
          if (settings?.searchEngine) {
            setSearchEngineState(settings.searchEngine);
          }
        }),
      );
    }

    if (typeof api.onHistoryChanged === 'function') {
      unsubs.push(
        api.onHistoryChanged((items) => {
          setHistory(items);
        }),
      );
    }

    if (typeof api.onDownloadsChanged === 'function') {
      unsubs.push(
        api.onDownloadsChanged((items) => {
          setDownloads(items);
        }),
      );
    }

    if (typeof api.onWebAppsChanged === 'function') {
      unsubs.push(
        api.onWebAppsChanged((apps) => {
          setInstalledApps(apps);
        }),
      );
    }

    if (typeof api.onPreferencesChanged === 'function') {
      unsubs.push(
        api.onPreferencesChanged((nextPrefs) => {
          setPreferences(nextPrefs);
        }),
      );
    }

    if (typeof api.onUpdateStateChanged === 'function') {
      unsubs.push(
        api.onUpdateStateChanged((nextUpdateState) => {
          setUpdateState(nextUpdateState);
        }),
      );
    }

    if (typeof api.onPasswordsChanged === 'function') {
      unsubs.push(
        api.onPasswordsChanged((nextVault) => {
          setPasswordVault(nextVault);
        }),
      );
    }

    if (typeof api.onPasswordPrompt === 'function') {
      unsubs.push(
        api.onPasswordPrompt((prompt) => {
          setPendingPasswordPrompt(prompt);
        }),
      );
    }

    return () => {
      cancelled = true;
      for (const unsub of unsubs) {
        try {
          unsub();
        } catch {
          // Ignore unsubscribe errors
        }
      }
    };
  }, [pushNotice, applyTabStateUpdate]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null,
    [profiles, activeProfileId],
  );

  const activeViewport = useMemo(
    () =>
      viewports.find((v) => v.id === activeViewportId) ?? viewports[0] ?? null,
    [viewports, activeViewportId],
  );

  // ============================================================================
  // Frameless Window Controls
  // ============================================================================

  const minimizeWindow = useCallback(() => {
    void window.naveasy?.minimizeWindow?.().catch(() => {});
  }, []);

  const toggleMaximizeWindow = useCallback(() => {
    void window.naveasy
      ?.toggleMaximizeWindow?.()
      .then((nextState) => {
        if (nextState) setWindowState(nextState);
      })
      .catch(() => {});
  }, []);

  const closeWindow = useCallback(() => {
    void window.naveasy?.closeWindow?.().catch(() => {});
  }, []);

  const updatePreferences = useCallback(
    async (patch: Partial<AppPreferences>) => {
      const api = window.naveasy;
      if (!api?.updatePreferences) {
        setPreferences((prev) => ({ ...prev, ...patch }));
        return null;
      }
      try {
        const updated = await api.updatePreferences(patch);
        setPreferences(updated);
        return updated;
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao salvar preferência',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [pushNotice],
  );

  const replaySplash = useCallback(async () => {
    const api = window.naveasy;
    if (!api?.replaySplash) {
      pushNotice('warn', 'Animação de abertura requer execução no Electron');
      return;
    }
    try {
      await api.replaySplash();
    } catch (err) {
      pushNotice(
        'error',
        'Erro ao reproduzir animação de abertura',
        err instanceof Error ? err.message : String(err),
      );
    }
  }, [pushNotice]);

  // ============================================================================
  // Auto-Updater Actions
  // ============================================================================

  const checkForUpdates = useCallback(async (): Promise<AppUpdateState | null> => {
    const api = window.naveasy;
    if (!api?.checkForUpdates) {
      pushNotice(
        'info',
        'Atualização automática indisponível no modo preview',
        'Use a versão instalada (.exe) para receber atualizações do GitHub Releases.',
      );
      return null;
    }
    try {
      const next = await api.checkForUpdates();
      setUpdateState(next);
      return next;
    } catch (err) {
      pushNotice(
        'error',
        'Erro ao verificar atualizações',
        err instanceof Error ? err.message : String(err),
      );
      return null;
    }
  }, [pushNotice]);

  const downloadUpdate = useCallback(async (): Promise<boolean> => {
    const api = window.naveasy;
    if (!api?.downloadUpdate) return false;
    try {
      const res = await api.downloadUpdate();
      if (!res?.ok && res?.error) {
        pushNotice('error', 'Falha ao baixar atualização', res.error);
      }
      return Boolean(res?.ok);
    } catch (err) {
      pushNotice(
        'error',
        'Falha ao baixar atualização',
        err instanceof Error ? err.message : String(err),
      );
      return false;
    }
  }, [pushNotice]);

  const installUpdateAndRestart = useCallback(async (): Promise<boolean> => {
    const api = window.naveasy;
    if (!api?.installUpdateAndRestart) return false;
    try {
      const res = await api.installUpdateAndRestart();
      return Boolean(res?.ok);
    } catch (err) {
      pushNotice(
        'error',
        'Falha ao reiniciar para atualizar',
        err instanceof Error ? err.message : String(err),
      );
      return false;
    }
  }, [pushNotice]);

  // ============================================================================
  // Browser Tab Actions
  // ============================================================================

  const createTab = useCallback(
    async (input?: CreateTabInput) => {
      const api = window.naveasy;
      if (!api?.createTab) {
        pushNotice('warn', 'Múltiplas abas requerem execução dentro do Electron');
        return null;
      }
      try {
        const res = await api.createTab(input);
        applyTabStateUpdate(res);
        return res.tab;
      } catch (err) {
        pushNotice(
          'error',
          'Não foi possível abrir nova aba',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [applyTabStateUpdate, pushNotice],
  );

  const switchTab = useCallback(
    async (tabId: string) => {
      const api = window.naveasy;
      if (!api?.switchTab) return;
      try {
        const res = await api.switchTab(tabId);
        applyTabStateUpdate(res);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao alternar aba',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [applyTabStateUpdate, pushNotice],
  );

  const closeTab = useCallback(
    async (tabId: string) => {
      const api = window.naveasy;
      if (!api?.closeTab) return;
      try {
        const res = await api.closeTab(tabId);
        applyTabStateUpdate(res);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao fechar aba',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [applyTabStateUpdate, pushNotice],
  );

  const duplicateTab = useCallback(
    async (tabId: string) => {
      const api = window.naveasy;
      if (!api?.duplicateTab) return null;
      try {
        const res = await api.duplicateTab(tabId);
        applyTabStateUpdate(res);
        return res.tab;
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao duplicar aba',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [applyTabStateUpdate, pushNotice],
  );

  // ============================================================================
  // Viewport & Navigation Actions
  // ============================================================================

  const navigate = useCallback(
    async (
      rawUrl: string,
      viewportId?: string,
      sync?: boolean,
    ): Promise<NavigationResult> => {
      const check = validateNavigationUrl(rawUrl, {
        allowBareLocalhost: true,
        allowBareDomains: true,
        allowSearchFallback: true,
        searchEngine: searchEngineRef.current,
      });
      if (!check.ok) {
        pushNotice(
          'error',
          'URL bloqueada — apenas http://, https://, domínios válidos, IPs e localhost são permitidos',
          check.error,
        );
        return { ok: false, error: check.error };
      }

      const api = window.naveasy;
      if (!api) {
        pushNotice(
          'warn',
          'Modo preview isolado ativo',
          `Navegação nativa para ${check.value} requer execução dentro do Electron.`,
        );
        return { ok: false, error: 'Electron bridge indisponível' };
      }

      try {
        const res = await api.navigate({
          url: check.value,
          viewportId,
          sync,
        });
        if (!res.ok) {
          pushNotice(
            'error',
            'Falha ao navegar',
            res.error ?? 'URL não permitida ou viewport indisponível.',
          );
        } else {
          setNotice(null);
        }
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushNotice('error', 'Erro na navegação', msg);
        return { ok: false, error: msg };
      }
    },
    [pushNotice],
  );

  const createViewport = useCallback(
    async (input: CreateViewportInput) => {
      const api = window.naveasy;
      if (!api) {
        pushNotice('warn', 'Criação de tela nativa requer execução no Electron');
        return null;
      }
      try {
        return await api.createViewport(input);
      } catch (err) {
        pushNotice(
          'error',
          'Não foi possível abrir nova tela',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [pushNotice],
  );

  const updateViewportPreset = useCallback(
    async (viewportId: string, input: CreateViewportInput) => {
      const api = window.naveasy;
      if (!api) return null;
      try {
        return await api.updateViewportPreset(viewportId, input);
      } catch (err) {
        pushNotice(
          'error',
          'Não foi possível atualizar a tela',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [pushNotice],
  );

  const rotateViewport = useCallback(
    async (viewportId: string) => {
      const api = window.naveasy;
      if (!api?.rotateViewport) return null;
      try {
        return await api.rotateViewport(viewportId);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao girar tela',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [pushNotice],
  );

  const setViewportProfile = useCallback(
    async (viewportId: string, profileId: string) => {
      const api = window.naveasy;
      if (!api?.setViewportProfile) return null;
      try {
        const updated = await api.setViewportProfile(viewportId, profileId);
        const found = profilesRef.current.find((p) => p.id === profileId);
        if (found) {
          pushNotice(
            'info',
            `Tela "${updated.label}" agora usa o perfil "${found.name}"`,
            `Partition isolada: ${found.partition}`,
          );
        }
        return updated;
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao trocar perfil da tela',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [pushNotice],
  );

  const setViewportFluidMode = useCallback(
    async (viewportId: string, fluidMode: boolean) => {
      const api = window.naveasy;
      if (!api?.setViewportFluidMode) {
        setViewports((prev) =>
          prev.map((v) => (v.id === viewportId ? { ...v, fluidMode } : v)),
        );
        return null;
      }
      try {
        return await api.setViewportFluidMode(viewportId, fluidMode);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao alternar modo fluido',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [pushNotice],
  );

  const closeViewport = useCallback(
    async (viewportId: string) => {
      const api = window.naveasy;
      if (!api) return;
      try {
        await api.closeViewport(viewportId);
      } catch (err) {
        pushNotice(
          'error',
          'Não foi possível fechar a tela',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const setActiveViewport = useCallback(async (viewportId: string) => {
    setActiveViewportIdState(viewportId);
    try {
      await window.naveasy?.setActiveViewport(viewportId);
    } catch {
      // Ignore if viewport closed concurrently
    }
  }, []);

  const updateViewportBounds = useCallback((bounds: ViewportBoundsRect[]) => {
    void window.naveasy?.updateViewportBounds(bounds).catch(() => {});
  }, []);

  const goBack = useCallback(async (viewportId?: string) => {
    await window.naveasy?.goBack(viewportId).catch(() => {});
  }, []);

  const goForward = useCallback(async (viewportId?: string) => {
    await window.naveasy?.goForward(viewportId).catch(() => {});
  }, []);

  const reload = useCallback(async (viewportId?: string) => {
    await window.naveasy?.reload(viewportId).catch(() => {});
  }, []);

  const stop = useCallback(async (viewportId?: string) => {
    await window.naveasy?.stop(viewportId).catch(() => {});
  }, []);

  const toggleSyncNavigation = useCallback(async () => {
    const next = !syncNavigation;
    setSyncNavigationState(next);
    try {
      const res = await window.naveasy?.setSyncNavigation(next);
      if (res) setSyncNavigationState(res.syncNavigation);
    } catch (err) {
      setSyncNavigationState(!next);
      pushNotice(
        'error',
        'Erro ao alterar Sync URL',
        err instanceof Error ? err.message : String(err),
      );
    }
  }, [syncNavigation, pushNotice]);

  const toggleSyncScroll = useCallback(async () => {
    const next = !syncScroll;
    setSyncScrollState(next);
    try {
      const res = await window.naveasy?.setSyncScroll(next);
      if (res) setSyncScrollState(res.syncScroll);
    } catch (err) {
      setSyncScrollState(!next);
      pushNotice(
        'error',
        'Erro ao alterar Sync Scroll',
        err instanceof Error ? err.message : String(err),
      );
    }
  }, [syncScroll, pushNotice]);

  const toggleDevTools = useCallback(
    async (viewport: ViewportState) => {
      const api = window.naveasy;
      if (!api) return;
      try {
        if (viewport.devtoolsOpen) {
          await api.closeDevTools(viewport.id);
        } else {
          await api.openDevTools(viewport.id);
        }
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao abrir DevTools',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const captureScreenshot = useCallback(
    async (
      viewportId: string,
      mode: ScreenshotMode,
    ): Promise<ScreenshotResult> => {
      const api = window.naveasy;
      if (!api?.captureScreenshot) {
        pushNotice('warn', 'Captura de tela requer execução no Electron');
        return { ok: false, error: 'Indisponível no preview' };
      }
      try {
        const res = await api.captureScreenshot(viewportId, mode);
        if (res.ok && !res.canceled) {
          if (res.copiedToClipboard) {
            pushNotice('success', 'Screenshot copiado para a área de transferência');
          } else if (res.savedPath) {
            pushNotice('success', 'Screenshot salvo com sucesso', res.savedPath);
          }
        } else if (!res.ok && !res.canceled && res.error) {
          pushNotice('error', 'Erro ao capturar screenshot', res.error);
        }
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushNotice('error', 'Erro ao capturar screenshot', msg);
        return { ok: false, error: msg };
      }
    },
    [pushNotice],
  );

  // ============================================================================
  // Profiles & Proxy Actions
  // ============================================================================

  const createProfile = useCallback(
    async (input: CreateProfileInput): Promise<Profile | null> => {
      const api = window.naveasy;
      if (!api) {
        pushNotice('warn', 'Gerenciamento de perfis requer Electron');
        return null;
      }
      try {
        const created = await api.createProfile(input);
        if (!profilesRef.current.some((p) => p.id === created.id)) {
          profilesRef.current = [...profilesRef.current, created];
        }
        pushNotice(
          'success',
          `Perfil "${created.name}" criado`,
          `Partition isolada: ${created.partition}`,
        );
        return created;
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao criar perfil',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [pushNotice],
  );

  const switchProfile = useCallback(
    async (profileId: string) => {
      const api = window.naveasy;
      if (!api) return;
      try {
        const res = await api.switchProfile(profileId);
        setActiveProfileId(res.activeProfileId);
        setViewports(res.viewports);
        setSecurityReports({});
        const found = profilesRef.current.find((p) => p.id === profileId);
        if (found) {
          pushNotice(
            'info',
            `Perfil global ativo: ${found.name}`,
            `Sessão isolada (${found.partition}) recarregada nas telas.`,
          );
        }
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao trocar de perfil',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const deleteProfile = useCallback(
    async (profileId: string) => {
      const api = window.naveasy;
      if (!api) return;
      try {
        await api.deleteProfile(profileId);
        pushNotice('info', 'Perfil removido com sucesso');
      } catch (err) {
        pushNotice(
          'error',
          'Não foi possível remover o perfil',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const clearProfileData = useCallback(
    async (profileId: string): Promise<boolean> => {
      const api = window.naveasy;
      if (!api) return false;
      try {
        await api.clearProfileData(profileId);
        pushNotice(
          'success',
          'Dados da sessão limpos',
          'Cookies, localStorage, cache e storages da partition isolada foram limpos.',
        );
        return true;
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao limpar dados do perfil',
          err instanceof Error ? err.message : String(err),
        );
        return false;
      }
    },
    [pushNotice],
  );

  const setProfileProxy = useCallback(
    async (profileId: string, proxy: ProxyConfig): Promise<Profile | null> => {
      const api = window.naveasy;
      if (!api) {
        pushNotice('warn', 'Configuração de proxy requer Electron');
        return null;
      }
      try {
        return await api.setProfileProxy(profileId, proxy);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao aplicar proxy no perfil',
          err instanceof Error ? err.message : String(err),
        );
        throw err;
      }
    },
    [pushNotice],
  );

  // ============================================================================
  // Network, Throttling, Replay, HAR & JWT
  // ============================================================================

  const clearNetworkEntries = useCallback(async (viewportId?: string) => {
    const api = window.naveasy;
    if (!api) {
      setNetworkEntries([]);
      return;
    }
    await api.clearNetworkEntries(viewportId).catch(() => {});
  }, []);

  const setNetworkConditions = useCallback(
    async (preset: NetworkConditionPresetId, viewportId?: string | 'all') => {
      setNetworkConditionState(preset);
      const api = window.naveasy;
      if (!api?.setNetworkConditions) return;
      try {
        const res = await api.setNetworkConditions(preset, viewportId ?? 'all');
        setNetworkConditionState(res.preset);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao aplicar throttling de rede',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const setCacheDisabled = useCallback(
    async (disabled: boolean, viewportId?: string | 'all') => {
      setCacheDisabledState(disabled);
      const api = window.naveasy;
      if (!api?.setCacheDisabled) return;
      try {
        const res = await api.setCacheDisabled(disabled, viewportId ?? 'all');
        setCacheDisabledState(res.cacheDisabled);
      } catch (err) {
        setCacheDisabledState(!disabled);
        pushNotice(
          'error',
          'Erro ao alterar Disable Cache',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const replayRequest = useCallback(
    async (input: ReplayRequestInput): Promise<ReplayRequestResult> => {
      const api = window.naveasy;
      if (!api?.replayRequest) {
        return {
          ok: false,
          durationMs: 0,
          responseHeaders: [],
          error: 'Replay isolado requer execução dentro do Electron.',
        };
      }
      return api.replayRequest(input);
    },
    [],
  );

  const exportHar = useCallback(
    async (viewportId?: string): Promise<ExportResult> => {
      const api = window.naveasy;
      if (!api?.exportHar) {
        const filtered = viewportId
          ? networkEntries.filter((e) => e.viewportId === viewportId)
          : networkEntries;
        const har = toHarArchive(filtered, appVersions.app);
        triggerBrowserDownload(
          `naveasy-network-${Date.now()}.har`,
          JSON.stringify(har, null, 2),
          'application/json',
        );
        pushNotice('success', 'HAR exportado (download local)');
        return { ok: true };
      }
      try {
        const res = await api.exportHar(viewportId);
        if (res.ok && !res.canceled) {
          pushNotice('success', 'Arquivo HAR 1.2 exportado', res.savedPath);
        } else if (!res.ok && !res.canceled && res.error) {
          pushNotice('error', 'Erro ao exportar HAR', res.error);
        }
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushNotice('error', 'Erro ao exportar HAR', msg);
        return { ok: false, error: msg };
      }
    },
    [networkEntries, appVersions.app, pushNotice],
  );

  const decodeJwt = useCallback(
    async (token: string): Promise<JwtDecodeResult> => {
      const api = window.naveasy;
      if (!api) {
        return decodeJwtFallback(token);
      }
      return api.decodeJwt(token);
    },
    [],
  );

  // ============================================================================
  // Security Audit & Export
  // ============================================================================

  const reauditViewport = useCallback(
    async (viewportId: string): Promise<SecurityAuditReport | null> => {
      const api = window.naveasy;
      if (!api) return null;
      try {
        const report = await api.reauditViewport(viewportId);
        if (report) {
          setSecurityReports((prev) => ({
            ...prev,
            [report.viewportId]: report,
          }));
        }
        return report;
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao re-auditar segurança',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [pushNotice],
  );

  const exportSecurityReport = useCallback(
    async (
      viewportId: string,
      format: 'markdown' | 'json',
    ): Promise<ExportResult> => {
      const api = window.naveasy;
      if (!api?.exportSecurityReport) {
        const report = securityReports[viewportId];
        if (!report) {
          return { ok: false, error: 'Nenhum relatório disponível' };
        }
        const content =
          format === 'markdown'
            ? exportSecurityReportMarkdown(report)
            : JSON.stringify(report, null, 2);
        triggerBrowserDownload(
          `naveasy-security.${format === 'markdown' ? 'md' : 'json'}`,
          content,
          format === 'markdown' ? 'text/markdown' : 'application/json',
        );
        pushNotice('success', `Relatório exportado em ${format.toUpperCase()}`);
        return { ok: true };
      }
      try {
        const res = await api.exportSecurityReport(viewportId, format);
        if (res.ok && !res.canceled) {
          pushNotice(
            'success',
            `Relatório de segurança (${format.toUpperCase()}) salvo`,
            res.savedPath,
          );
        } else if (!res.ok && !res.canceled && res.error) {
          pushNotice('error', 'Erro ao exportar relatório', res.error);
        }
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushNotice('error', 'Erro ao exportar relatório', msg);
        return { ok: false, error: msg };
      }
    },
    [securityReports, pushNotice],
  );

  // ============================================================================
  // Mock Rules (CRUD, Priority, Import/Export)
  // ============================================================================

  const addMockRule = useCallback(
    async (input: CreateMockRuleInput): Promise<MockRule | null> => {
      const api = window.naveasy;
      if (!api) {
        pushNotice('warn', 'CDP Fetch Mock requer execução no Electron');
        return null;
      }
      const created = await api.addMockRule(input);
      pushNotice('success', `Regra de mock "${created.name}" criada`);
      return created;
    },
    [pushNotice],
  );

  const updateMockRule = useCallback(
    async (input: UpdateMockRuleInput): Promise<MockRule | null> => {
      const api = window.naveasy;
      if (!api) return null;
      const updated = await api.updateMockRule(input);
      pushNotice('success', `Regra "${updated.name}" atualizada`);
      return updated;
    },
    [pushNotice],
  );

  const removeMockRule = useCallback(
    async (ruleId: string) => {
      const api = window.naveasy;
      if (!api) return;
      try {
        await api.removeMockRule(ruleId);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao remover regra de mock',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const toggleMockRule = useCallback(
    async (ruleId: string, enabled: boolean) => {
      const api = window.naveasy;
      if (!api) return;
      try {
        await api.toggleMockRule(ruleId, enabled);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao alternar regra de mock',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const moveMockRule = useCallback(
    async (id: string, direction: 'up' | 'down') => {
      const api = window.naveasy;
      if (!api?.moveMockRule) return;
      try {
        const updated = await api.moveMockRule(id, direction);
        setMockRules(updated);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao reordenar regra',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const exportMockRulesJson = useCallback(async () => {
    const api = window.naveasy;
    if (!api?.exportMockRulesJson) {
      triggerBrowserDownload(
        'naveasy-mocks.json',
        JSON.stringify(mockRules, null, 2),
        'application/json',
      );
      pushNotice('success', 'Regras de mock exportadas');
      return;
    }
    try {
      const res = await api.exportMockRulesJson();
      if (res.ok && !res.canceled) {
        pushNotice('success', 'Regras de mock exportadas', res.savedPath);
      } else if (!res.ok && !res.canceled && res.error) {
        pushNotice('error', 'Erro ao exportar mocks', res.error);
      }
    } catch (err) {
      pushNotice(
        'error',
        'Erro ao exportar mocks',
        err instanceof Error ? err.message : String(err),
      );
    }
  }, [mockRules, pushNotice]);

  const importMockRulesJson = useCallback(
    async (rawJson: string, mode: 'merge' | 'replace'): Promise<MockRule[]> => {
      const api = window.naveasy;
      if (!api?.importMockRulesJson) {
        throw new Error('Importação de mocks requer execução no Electron');
      }
      const rules = await api.importMockRulesJson(rawJson, mode);
      setMockRules(rules);
      pushNotice(
        'success',
        `Mocks importados (${mode === 'replace' ? 'substituídos' : 'mesclados'})`,
        `${rules.length} regra(s) configurada(s).`,
      );
      return rules;
    },
    [pushNotice],
  );

  const clearMockHits = useCallback(async () => {
    await window.naveasy?.clearMockHits().catch(() => {});
  }, []);

  // ============================================================================
  // Console, Cookies, Web Storage & Bookmarks
  // ============================================================================

  const clearConsoleEntries = useCallback(async (viewportId?: string) => {
    const api = window.naveasy;
    if (!api?.clearConsoleEntries) {
      setConsoleEntries((prev) =>
        viewportId ? prev.filter((e) => e.viewportId !== viewportId) : [],
      );
      return;
    }
    await api.clearConsoleEntries(viewportId).catch(() => {});
  }, []);

  const listCookies = useCallback(
    async (profileId: string, filterUrl?: string): Promise<SessionCookieItem[]> => {
      const api = window.naveasy;
      if (!api?.listCookies) return [];
      return api.listCookies(profileId, filterUrl);
    },
    [],
  );

  const setCookie = useCallback(
    async (profileId: string, cookie: SetSessionCookieInput): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.setCookie) return false;
      const res = await api.setCookie(profileId, cookie);
      return res.ok;
    },
    [],
  );

  const removeCookie = useCallback(
    async (profileId: string, url: string, name: string): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.removeCookie) return false;
      const res = await api.removeCookie(profileId, url, name);
      return res.ok;
    },
    [],
  );

  const getWebStorage = useCallback(
    async (viewportId: string, kind: WebStorageKind): Promise<StorageItem[]> => {
      const api = window.naveasy;
      if (!api?.getWebStorage) return [];
      return api.getWebStorage(viewportId, kind);
    },
    [],
  );

  const setWebStorage = useCallback(
    async (
      viewportId: string,
      kind: WebStorageKind,
      key: string,
      value: string,
    ): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.setWebStorage) return false;
      const res = await api.setWebStorage(viewportId, kind, key, value);
      return res.ok;
    },
    [],
  );

  const removeWebStorage = useCallback(
    async (
      viewportId: string,
      kind: WebStorageKind,
      key: string,
    ): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.removeWebStorage) return false;
      const res = await api.removeWebStorage(viewportId, kind, key);
      return res.ok;
    },
    [],
  );

  const clearWebStorage = useCallback(
    async (viewportId: string, kind: WebStorageKind): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.clearWebStorage) return false;
      const res = await api.clearWebStorage(viewportId, kind);
      return res.ok;
    },
    [],
  );

  const addBookmark = useCallback(
    async (input: CreateBookmarkInput): Promise<BookmarkItem | null> => {
      const api = window.naveasy;
      if (!api?.addBookmark) {
        const localBm: BookmarkItem = {
          id: `bm-${Date.now()}`,
          label: input.label,
          url: input.url,
          desc: input.desc,
          ...(input.faviconUrl ? { faviconUrl: input.faviconUrl } : {}),
        };
        setBookmarks((prev) => [...prev, localBm]);
        return localBm;
      }
      try {
        const created = await api.addBookmark(input);
        pushNotice('success', `Atalho "${created.label}" salvo`);
        return created;
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao salvar atalho',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [pushNotice],
  );

  const removeBookmark = useCallback(
    async (id: string) => {
      const api = window.naveasy;
      if (!api?.removeBookmark) {
        setBookmarks((prev) => prev.filter((b) => b.id !== id));
        return;
      }
      try {
        await api.removeBookmark(id);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao remover atalho',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  // ============================================================================
  // Search Engine, Omnibox, History & Downloads (v2.3)
  // ============================================================================

  const setSearchEngine = useCallback(
    async (engine: SearchEngineId) => {
      setSearchEngineState(engine);
      const api = window.naveasy;
      if (!api?.setSearchEngine) return;
      try {
        const res = await api.setSearchEngine(engine);
        if (res?.searchEngine) {
          setSearchEngineState(res.searchEngine);
        }
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao alterar mecanismo de busca',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const getOmniboxSuggestions = useCallback(
    async (query: string, profileId?: string): Promise<OmniboxSuggestion[]> => {
      const trimmed = query.trim();
      if (!trimmed) return [];
      const api = window.naveasy;
      if (api?.getOmniboxSuggestions) {
        try {
          return await api.getOmniboxSuggestions(trimmed, profileId);
        } catch {
          // Graceful fallback below
        }
      }
      const lower = trimmed.toLowerCase();
      const engine = searchEngineRef.current;
      const items: OmniboxSuggestion[] = [];
      for (const bm of bookmarksRef.current) {
        if (
          bm.label.toLowerCase().includes(lower) ||
          bm.url.toLowerCase().includes(lower)
        ) {
          items.push({
            id: `bm-${bm.id}`,
            kind: 'bookmark',
            label: bm.label,
            url: bm.url,
            sublabel: bm.url,
          });
        }
      }
      items.push({
        id: `search-${trimmed}`,
        kind: 'search',
        label: trimmed,
        url: buildSearchUrl(trimmed, engine),
        sublabel: `Pesquisar no ${SEARCH_ENGINES[engine].label}`,
        engine,
      });
      return items.slice(0, 8);
    },
    [],
  );

  const refreshHistory = useCallback(async (profileId?: string) => {
    const api = window.naveasy;
    if (!api?.listHistory) return;
    try {
      const items = await api.listHistory(
        profileId ? { profileId } : undefined,
      );
      setHistory(items);
    } catch {
      // Ignore transient refresh failures
    }
  }, []);

  const clearHistory = useCallback(
    async (profileId?: string) => {
      const api = window.naveasy;
      if (!api?.clearHistory) {
        setHistory([]);
        return;
      }
      try {
        await api.clearHistory(profileId);
        setHistory((prev) =>
          profileId ? prev.filter((h) => h.profileId !== profileId) : [],
        );
        pushNotice('success', 'Histórico limpo com sucesso');
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao limpar histórico',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const removeHistoryItem = useCallback(
    async (id: string) => {
      const api = window.naveasy;
      setHistory((prev) => prev.filter((h) => h.id !== id));
      if (!api?.removeHistoryItem) return;
      try {
        await api.removeHistoryItem(id);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao remover item do histórico',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const cancelDownload = useCallback(async (id: string) => {
    await window.naveasy?.cancelDownload?.(id).catch(() => {});
  }, []);

  const showDownloadInFolder = useCallback(
    async (id: string) => {
      try {
        await window.naveasy?.showDownloadInFolder?.(id);
      } catch (err) {
        pushNotice(
          'error',
          'Não foi possível abrir a pasta do download',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const clearDownloads = useCallback(async () => {
    const api = window.naveasy;
    if (!api?.clearDownloads) {
      setDownloads((prev) => prev.filter((d) => d.state === 'progressing'));
      return;
    }
    await api.clearDownloads().catch(() => {});
  }, []);

  const installWebApp = useCallback(
    async (input: InstallWebAppInput): Promise<InstalledWebApp | null> => {
      const api = window.naveasy;
      if (!api?.installWebApp) {
        const fake: InstalledWebApp = {
          id: `app-preview-${Date.now()}`,
          name: input.name,
          url: input.url,
          profileId: input.profileId ?? activeProfileId,
          iconUrl: input.iconUrl ?? null,
          appUserModelId: `com.naveasy.webapp.preview`,
          createdAt: Date.now(),
        };
        setInstalledApps((prev) => [fake, ...prev]);
        return fake;
      }
      try {
        const installed = await api.installWebApp(input);
        pushNotice(
          'success',
          `App "${installed.name}" instalado`,
          installed.desktopShortcutPath
            ? 'Atalho criado na Área de Trabalho e pronto para abrir em janela dedicada.'
            : 'Salvo em Meus Apps.',
        );
        return installed;
      } catch (err) {
        pushNotice(
          'error',
          'Não foi possível instalar o site como app',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [activeProfileId, pushNotice],
  );

  const launchWebApp = useCallback(
    async (appId: string): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.launchWebApp) return false;
      try {
        const res = await api.launchWebApp(appId);
        return Boolean(res?.ok);
      } catch (err) {
        pushNotice(
          'error',
          'Falha ao abrir app',
          err instanceof Error ? err.message : String(err),
        );
        return false;
      }
    },
    [pushNotice],
  );

  const uninstallWebApp = useCallback(
    async (appId: string): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.uninstallWebApp) {
        setInstalledApps((prev) => prev.filter((a) => a.id !== appId));
        return true;
      }
      try {
        const res = await api.uninstallWebApp(appId);
        if (res?.ok) {
          pushNotice('info', 'App removido', 'Atalhos e registro do aplicativo foram removidos.');
        }
        return Boolean(res?.ok);
      } catch (err) {
        pushNotice(
          'error',
          'Falha ao remover app',
          err instanceof Error ? err.message : String(err),
        );
        return false;
      }
    },
    [pushNotice],
  );

  // ============================================================================
  // Password Manager Actions
  // ============================================================================

  const refreshPasswordVault = useCallback(async () => {
    const api = window.naveasy;
    if (!api?.getPasswordVault) return;
    try {
      const vault = await api.getPasswordVault();
      setPasswordVault(vault);
    } catch {
      // Ignore transient refresh failures
    }
  }, []);

  const addPassword = useCallback(
    async (input: CreatePasswordInput): Promise<SavedPasswordItem | null> => {
      const api = window.naveasy;
      if (!api?.addPassword) {
        pushNotice('warn', 'Gerenciador de Senhas requer execução no Electron');
        return null;
      }
      const created = await api.addPassword(input);
      pushNotice('success', `Senha salva para ${created.siteName}`);
      return created;
    },
    [pushNotice],
  );

  const updatePassword = useCallback(
    async (input: UpdatePasswordInput): Promise<SavedPasswordItem | null> => {
      const api = window.naveasy;
      if (!api?.updatePassword) return null;
      const updated = await api.updatePassword(input);
      pushNotice('success', `Senha atualizada para ${updated.siteName}`);
      return updated;
    },
    [pushNotice],
  );

  const removePassword = useCallback(
    async (id: string): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.removePassword) return false;
      try {
        const res = await api.removePassword(id);
        return Boolean(res?.ok);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao excluir senha',
          err instanceof Error ? err.message : String(err),
        );
        return false;
      }
    },
    [pushNotice],
  );

  const revealPassword = useCallback(
    async (id: string): Promise<SavedPasswordSecret | null> => {
      const api = window.naveasy;
      if (!api?.revealPassword) return null;
      try {
        return await api.revealPassword(id);
      } catch {
        return null;
      }
    },
    [],
  );

  const copyPassword = useCallback(
    async (id: string): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.copyPassword) return false;
      try {
        const res = await api.copyPassword(id);
        return Boolean(res?.ok);
      } catch {
        return false;
      }
    },
    [],
  );

  const fillPasswordInViewport = useCallback(
    async (credentialId: string, viewportId?: string): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.fillPasswordInViewport) return false;
      try {
        const res = await api.fillPasswordInViewport(credentialId, viewportId);
        if (!res?.ok && res?.error) {
          pushNotice('warn', 'Não foi possível preencher senha', res.error);
        }
        return Boolean(res?.ok);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao preencher senha',
          err instanceof Error ? err.message : String(err),
        );
        return false;
      }
    },
    [pushNotice],
  );

  const addNeverSaveSite = useCallback(
    async (url: string, profileId?: string): Promise<boolean> => {
      const api = window.naveasy;
      if (!api?.addNeverSaveSite) return false;
      try {
        const res = await api.addNeverSaveSite(url, profileId);
        return Boolean(res?.ok);
      } catch {
        return false;
      }
    },
    [],
  );

  const removeNeverSaveSite = useCallback(async (id: string): Promise<boolean> => {
    const api = window.naveasy;
    if (!api?.removeNeverSaveSite) return false;
    try {
      const res = await api.removeNeverSaveSite(id);
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }, []);

  const updatePasswordSettings = useCallback(
    async (patch: Partial<PasswordManagerSettings>) => {
      const api = window.naveasy;
      if (!api?.updatePasswordSettings) {
        setPasswordVault((prev) => ({
          ...prev,
          settings: { ...prev.settings, ...patch },
        }));
        return;
      }
      try {
        const updated = await api.updatePasswordSettings(patch);
        setPasswordVault((prev) => ({ ...prev, settings: updated }));
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao atualizar configurações de senha',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const resolvePasswordPrompt = useCallback(
    async (input: {
      promptId: string;
      action: 'save' | 'never' | 'dismiss';
      username?: string;
      password?: string;
      siteName?: string;
    }): Promise<boolean> => {
      setPendingPasswordPrompt(null);
      const api = window.naveasy;
      if (!api?.resolvePasswordPrompt) return false;
      try {
        const res = await api.resolvePasswordPrompt(input);
        if (res?.ok && input.action === 'save' && res.item) {
          pushNotice('success', `Senha salva para ${res.item.siteName}`);
        } else if (res?.ok && input.action === 'never') {
          pushNotice('info', 'Site adicionado à lista "Nunca salvar"');
        }
        return Boolean(res?.ok);
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao salvar senha',
          err instanceof Error ? err.message : String(err),
        );
        return false;
      }
    },
    [pushNotice],
  );

  const importPasswordsCsv = useCallback(
    async (
      csvText: string,
      profileId?: string,
    ): Promise<PasswordImportResult> => {
      const api = window.naveasy;
      if (!api?.importPasswordsCsv) {
        return {
          ok: false,
          imported: 0,
          updated: 0,
          skipped: 0,
          error: 'Importação requer execução no Electron.',
        };
      }
      const res = await api.importPasswordsCsv(csvText, profileId);
      if (res.ok) {
        pushNotice(
          'success',
          'Senhas importadas',
          `${res.imported} nova(s), ${res.updated} atualizada(s)${res.skipped ? `, ${res.skipped} ignorada(s)` : ''}.`,
        );
      }
      return res;
    },
    [pushNotice],
  );

  const exportPasswordsCsv = useCallback(
    async (profileId?: string) => {
      const api = window.naveasy;
      if (!api?.exportPasswordsCsv) return;
      try {
        const res = await api.exportPasswordsCsv(profileId);
        if (res.ok && !res.canceled) {
          pushNotice('success', 'Senhas exportadas em CSV', res.savedPath);
        } else if (!res.ok && !res.canceled && res.error) {
          pushNotice('error', 'Erro ao exportar senhas', res.error);
        }
      } catch (err) {
        pushNotice(
          'error',
          'Erro ao exportar senhas',
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [pushNotice],
  );

  const generateStrongPassword = useCallback(
    async (length = 16): Promise<string> => {
      const api = window.naveasy;
      if (api?.generateStrongPassword) {
        return api.generateStrongPassword(length);
      }
      return 'NavEasy#2026!Secure';
    },
    [],
  );

  useEffect(() => {
    if (!initialized || !isElectronBridge) return;
    void refreshHistory(activeProfileId);
  }, [activeProfileId, initialized, isElectronBridge, refreshHistory]);

  return {
    isElectronBridge,
    initialized,
    profiles,
    activeProfileId,
    activeProfile,
    tabs,
    activeTabId,
    viewports,
    activeViewportId,
    activeViewport,
    syncNavigation,
    syncScroll,
    mockRules,
    networkEntries,
    consoleEntries,
    networkCondition,
    cacheDisabled,
    securityReports,
    bookmarks,
    installedApps,
    searchEngine,
    history,
    downloads,
    appVersions,
    updateState,
    passwordVault,
    pendingPasswordPrompt,
    windowState,
    preferences,
    lastMockHit,
    lastShortcut,
    notice,
    viewsSuspended,
    overlayCount,
    setOverlayOpen,
    pushNotice,
    dismissNotice,
    minimizeWindow,
    toggleMaximizeWindow,
    closeWindow,
    updatePreferences,
    replaySplash,
    checkForUpdates,
    downloadUpdate,
    installUpdateAndRestart,
    setSearchEngine,
    getOmniboxSuggestions,
    refreshHistory,
    clearHistory,
    removeHistoryItem,
    cancelDownload,
    showDownloadInFolder,
    clearDownloads,
    createTab,
    switchTab,
    closeTab,
    duplicateTab,
    navigate,
    createViewport,
    updateViewportPreset,
    rotateViewport,
    setViewportProfile,
    setViewportFluidMode,
    closeViewport,
    setActiveViewport,
    updateViewportBounds,
    goBack,
    goForward,
    reload,
    stop,
    toggleSyncNavigation,
    toggleSyncScroll,
    toggleDevTools,
    captureScreenshot,
    createProfile,
    switchProfile,
    deleteProfile,
    clearProfileData,
    setProfileProxy,
    clearNetworkEntries,
    setNetworkConditions,
    setCacheDisabled,
    replayRequest,
    exportHar,
    decodeJwt,
    reauditViewport,
    exportSecurityReport,
    addMockRule,
    updateMockRule,
    removeMockRule,
    toggleMockRule,
    moveMockRule,
    exportMockRulesJson,
    importMockRulesJson,
    clearMockHits,
    clearConsoleEntries,
    listCookies,
    setCookie,
    removeCookie,
    getWebStorage,
    setWebStorage,
    removeWebStorage,
    clearWebStorage,
    addBookmark,
    removeBookmark,
    installWebApp,
    launchWebApp,
    uninstallWebApp,
    refreshPasswordVault,
    addPassword,
    updatePassword,
    removePassword,
    revealPassword,
    copyPassword,
    fillPasswordInViewport,
    addNeverSaveSite,
    removeNeverSaveSite,
    updatePasswordSettings,
    resolvePasswordPrompt,
    importPasswordsCsv,
    exportPasswordsCsv,
    generateStrongPassword,
  };
}
