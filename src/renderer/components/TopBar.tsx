import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Clock,
  Copy,
  CornerDownLeft,
  Database,
  Download,
  FolderOpen,
  Globe,
  History,
  KeyRound,
  LayoutGrid,
  Link2,
  Loader2,
  Lock,
  Monitor,
  MoveVertical,
  Network,
  PanelBottom,
  PanelRight,
  Plus,
  RotateCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Star,
  Tablet,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  SEARCH_ENGINES,
  VIEWPORT_PRESETS,
  type BookmarkItem,
  type DownloadItem,
  type HistoryItem,
  type InstalledWebApp,
  type OmniboxSuggestion,
  type Profile,
  type SavedPasswordItem,
  type SearchEngineId,
  type ViewportPresetId,
  type ViewportState,
} from '@shared/types';
import {
  formatBytes,
  formatTimeShort,
  parseUrlSummary,
} from '../utils/format';

export interface TopBarProps {
  activeViewport: ViewportState | null;
  viewports: ViewportState[];
  profiles: Profile[];
  activeProfile: Profile | null;
  bookmarks: BookmarkItem[];
  installedApps: InstalledWebApp[];
  savedPasswords: SavedPasswordItem[];
  hasPendingPasswordPrompt: boolean;
  searchEngine: SearchEngineId;
  history: HistoryItem[];
  downloads: DownloadItem[];
  syncNavigation: boolean;
  syncScroll: boolean;
  inspectorOpen: boolean;
  inspectorDock: 'bottom' | 'right';
  networkCount: number;
  activeMockCount: number;
  consoleErrorCount: number;
  focusUrlTrigger: number;
  onNavigate: (url: string) => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onReload: () => void;
  onStop: () => void;
  onAddPresetViewport: (preset: Exclude<ViewportPresetId, 'custom'>) => void;
  onOpenCustomViewport: () => void;
  onToggleSync: () => void;
  onToggleSyncScroll: () => void;
  onToggleBookmark: (
    url: string,
    title?: string,
    meta?: { faviconUrl?: string | null; sourceViewportId?: string },
  ) => void;
  onOpenInstallApp: (initialTab: 'install' | 'list') => void;
  onLaunchWebApp: (appId: string) => void;
  onOpenPasswordsManager: (prefillUrl?: string) => void;
  onFillPasswordInViewport: (
    credentialId: string,
    viewportId?: string,
  ) => Promise<boolean>;
  onCopyPassword: (id: string) => Promise<boolean>;
  onChangeSearchEngine: (engine: SearchEngineId) => void;
  onGetOmniboxSuggestions: (
    query: string,
    profileId?: string,
  ) => Promise<OmniboxSuggestion[]>;
  onRefreshHistory: (profileId?: string) => void;
  onClearHistory: (profileId?: string) => void;
  onRemoveHistoryItem: (id: string) => void;
  onCancelDownload: (id: string) => void;
  onShowDownloadInFolder: (id: string) => void;
  onClearDownloads: () => void;
  onSwitchProfile: (profileId: string) => void;
  onOpenNewProfile: () => void;
  onToggleInspector: () => void;
  onToggleInspectorDock: () => void;
  onOverlayChange: (overlayId: string, open: boolean) => void;
}

const SEARCH_ENGINE_ORDER: SearchEngineId[] = [
  'google',
  'duckduckgo',
  'bing',
  'brave',
];

function SuggestionIcon({ kind }: { kind: OmniboxSuggestion['kind'] }) {
  switch (kind) {
    case 'bookmark':
      return <Star className="h-3.5 w-3.5 shrink-0 text-warn" />;
    case 'history':
      return <Clock className="h-3.5 w-3.5 shrink-0 text-ink-muted" />;
    case 'url':
      return <Globe className="h-3.5 w-3.5 shrink-0 text-accent-text" />;
    case 'search':
    default:
      return <Search className="h-3.5 w-3.5 shrink-0 text-ink-muted" />;
  }
}

export const TopBar: React.FC<TopBarProps> = ({
  activeViewport,
  viewports,
  profiles,
  activeProfile,
  bookmarks,
  installedApps,
  savedPasswords,
  hasPendingPasswordPrompt,
  searchEngine,
  history,
  downloads,
  syncNavigation,
  syncScroll,
  inspectorOpen,
  inspectorDock,
  networkCount,
  activeMockCount,
  consoleErrorCount,
  focusUrlTrigger,
  onNavigate,
  onGoBack,
  onGoForward,
  onReload,
  onStop,
  onAddPresetViewport,
  onOpenCustomViewport,
  onToggleSync,
  onToggleSyncScroll,
  onToggleBookmark,
  onOpenInstallApp,
  onLaunchWebApp,
  onOpenPasswordsManager,
  onFillPasswordInViewport,
  onCopyPassword,
  onChangeSearchEngine,
  onGetOmniboxSuggestions,
  onRefreshHistory,
  onClearHistory,
  onRemoveHistoryItem,
  onCancelDownload,
  onShowDownloadInFolder,
  onClearDownloads,
  onSwitchProfile,
  onOpenNewProfile,
  onToggleInspector,
  onToggleInspectorDock,
  onOverlayChange,
}) => {
  const [urlValue, setUrlValue] = useState(activeViewport?.url ?? '');
  const [urlFocused, setUrlFocused] = useState(false);

  // Mutually exclusive popovers wired to onOverlayChange so WebContentsViews suspend cleanly
  const [screensMenuOpen, setScreensMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [sitePasswordsOpen, setSitePasswordsOpen] = useState(false);
  const [copiedPwKey, setCopiedPwKey] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState('');

  // Smart Omnibox Autocomplete
  const [suggestions, setSuggestions] = useState<OmniboxSuggestion[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const [omniboxDismissed, setOmniboxDismissed] = useState(false);
  const suggestReqSeqRef = useRef(0);

  const inputRef = useRef<HTMLInputElement>(null);

  const omniboxOpen =
    urlFocused && !omniboxDismissed && urlValue.trim().length > 0;

  useEffect(() => {
    if (!urlFocused) {
      setUrlValue(activeViewport?.url ?? '');
    }
  }, [activeViewport?.id, activeViewport?.url, urlFocused]);

  useEffect(() => {
    if (focusUrlTrigger > 0) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [focusUrlTrigger]);

  useEffect(() => {
    onOverlayChange('omnibox-dropdown', omniboxOpen);
    return () => {
      onOverlayChange('omnibox-dropdown', false);
    };
  }, [omniboxOpen, onOverlayChange]);

  useEffect(() => {
    return () => {
      onOverlayChange('screens-menu', false);
      onOverlayChange('profile-dropdown', false);
      onOverlayChange('history-popover', false);
      onOverlayChange('downloads-popover', false);
      onOverlayChange('site-passwords-popover', false);
    };
  }, [onOverlayChange]);

  // Debounced live Omnibox suggestions
  useEffect(() => {
    const query = urlValue.trim();
    if (!urlFocused || omniboxDismissed || !query) {
      setSuggestions([]);
      setHighlightedIdx(-1);
      setLoadingSuggestions(false);
      return;
    }

    const reqId = ++suggestReqSeqRef.current;
    setLoadingSuggestions(true);

    const timer = window.setTimeout(() => {
      void onGetOmniboxSuggestions(query, activeViewport?.profileId)
        .then((items) => {
          if (reqId !== suggestReqSeqRef.current) return;
          setSuggestions(items);
          setHighlightedIdx(-1);
        })
        .catch(() => {
          if (reqId !== suggestReqSeqRef.current) return;
          setSuggestions([]);
        })
        .finally(() => {
          if (reqId === suggestReqSeqRef.current) {
            setLoadingSuggestions(false);
          }
        });
    }, 160);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    urlValue,
    urlFocused,
    omniboxDismissed,
    searchEngine,
    activeViewport?.profileId,
    onGetOmniboxSuggestions,
  ]);

  const closeAllPopovers = useCallback(() => {
    if (screensMenuOpen) {
      setScreensMenuOpen(false);
      onOverlayChange('screens-menu', false);
    }
    if (profileMenuOpen) {
      setProfileMenuOpen(false);
      onOverlayChange('profile-dropdown', false);
    }
    if (historyOpen) {
      setHistoryOpen(false);
      onOverlayChange('history-popover', false);
    }
    if (downloadsOpen) {
      setDownloadsOpen(false);
      onOverlayChange('downloads-popover', false);
    }
    if (sitePasswordsOpen) {
      setSitePasswordsOpen(false);
      onOverlayChange('site-passwords-popover', false);
    }
  }, [
    screensMenuOpen,
    profileMenuOpen,
    historyOpen,
    downloadsOpen,
    sitePasswordsOpen,
    onOverlayChange,
  ]);

  const setScreensOpen = (next: boolean) => {
    if (next) closeAllPopovers();
    setScreensMenuOpen(next);
    onOverlayChange('screens-menu', next);
  };

  const setProfileOpen = (next: boolean) => {
    if (next) closeAllPopovers();
    setProfileMenuOpen(next);
    onOverlayChange('profile-dropdown', next);
  };

  const setHistoryMenuOpen = (next: boolean) => {
    if (next) {
      closeAllPopovers();
      setHistoryFilter('');
      onRefreshHistory(activeViewport?.profileId ?? activeProfile?.id);
    }
    setHistoryOpen(next);
    onOverlayChange('history-popover', next);
  };

  const setDownloadsMenuOpen = (next: boolean) => {
    if (next) closeAllPopovers();
    setDownloadsOpen(next);
    onOverlayChange('downloads-popover', next);
  };

  const setSitePasswordsMenuOpen = (next: boolean) => {
    if (next) closeAllPopovers();
    setSitePasswordsOpen(next);
    onOverlayChange('site-passwords-popover', next);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        closeAllPopovers();
        setOmniboxDismissed(false);
        inputRef.current?.focus();
        inputRef.current?.select();
      } else if (e.key === 'Escape') {
        if (
          screensMenuOpen ||
          profileMenuOpen ||
          historyOpen ||
          downloadsOpen ||
          sitePasswordsOpen
        ) {
          closeAllPopovers();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    screensMenuOpen,
    profileMenuOpen,
    historyOpen,
    downloadsOpen,
    sitePasswordsOpen,
    closeAllPopovers,
  ]);

  const urlSummary = useMemo(
    () => parseUrlSummary(activeViewport?.url ?? urlValue),
    [activeViewport?.url, urlValue],
  );

  const isBookmarked = useMemo(() => {
    const currentUrl = activeViewport?.url?.trim();
    if (!currentUrl) return false;
    return bookmarks.some(
      (b) => b.url.replace(/\/$/, '') === currentUrl.replace(/\/$/, ''),
    );
  }, [bookmarks, activeViewport?.url]);

  const presetCounts = useMemo(() => {
    const counts = { mobile: 0, tablet: 0, desktop: 0, custom: 0 };
    for (const vp of viewports) {
      counts[vp.preset] = (counts[vp.preset] ?? 0) + 1;
    }
    return counts;
  }, [viewports]);

  const activeProfileForHistory =
    profiles.find((p) => p.id === activeViewport?.profileId) ?? activeProfile;

  const filteredHistory = useMemo(() => {
    const pid = activeProfileForHistory?.id;
    const q = historyFilter.trim().toLowerCase();
    return history.filter((item) => {
      if (pid && item.profileId !== pid) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q)
      );
    });
  }, [history, activeProfileForHistory?.id, historyFilter]);

  const progressingDownloadCount = useMemo(
    () => downloads.filter((d) => d.state === 'progressing').length,
    [downloads],
  );

  const matchingSitePasswords = useMemo(() => {
    const currentUrl = activeViewport?.url?.trim();
    const pid = activeViewport?.profileId ?? activeProfile?.id;
    if (!currentUrl || !pid) return [];
    try {
      const parsed = new URL(currentUrl);
      const originLower = parsed.origin.toLowerCase();
      const bareHost = parsed.hostname.toLowerCase().replace(/^www\./, '');
      return savedPasswords.filter((pw) => {
        if (pw.profileId !== pid) return false;
        if (pw.origin.toLowerCase() === originLower) return true;
        if (parsed.protocol === 'https:') {
          try {
            const s = new URL(pw.origin);
            return (
              s.protocol === 'https:' &&
              s.port === parsed.port &&
              s.hostname.toLowerCase().replace(/^www\./, '') === bareHost
            );
          } catch {
            return false;
          }
        }
        return false;
      });
    } catch {
      return [];
    }
  }, [activeViewport?.url, activeViewport?.profileId, activeProfile?.id, savedPasswords]);

  const activeProfilePasswordCount = useMemo(() => {
    const pid = activeProfile?.id;
    if (!pid) return savedPasswords.length;
    return savedPasswords.filter((p) => p.profileId === pid).length;
  }, [savedPasswords, activeProfile?.id]);

  const canGoBack = syncNavigation
    ? viewports.some((v) => v.canGoBack)
    : Boolean(activeViewport?.canGoBack);
  const canGoForward = syncNavigation
    ? viewports.some((v) => v.canGoForward)
    : Boolean(activeViewport?.canGoForward);
  const isLoading = syncNavigation
    ? viewports.some((v) => v.isLoading)
    : Boolean(activeViewport?.isLoading);

  const selectSuggestion = (item: OmniboxSuggestion) => {
    setUrlValue(item.url);
    setOmniboxDismissed(true);
    setSuggestions([]);
    onNavigate(item.url);
    inputRef.current?.blur();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (highlightedIdx >= 0 && suggestions[highlightedIdx]) {
      selectSuggestion(suggestions[highlightedIdx]);
      return;
    }
    const target = urlValue.trim();
    if (!target) return;
    setOmniboxDismissed(true);
    onNavigate(target);
    inputRef.current?.blur();
  };

  const handleAddressKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (omniboxOpen) {
        e.preventDefault();
        setOmniboxDismissed(true);
        setHighlightedIdx(-1);
      } else {
        inputRef.current?.blur();
      }
      return;
    }
    if (!omniboxOpen || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        prev < suggestions.length - 1 ? prev + 1 : 0,
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        prev > 0 ? prev - 1 : suggestions.length - 1,
      );
    }
  };

  const canAddMoreViewports = viewports.length < 8;
  const activeEngineLabel = SEARCH_ENGINES[searchEngine]?.label ?? 'Google';
  const anySyncActive = syncNavigation || syncScroll;

  return (
    <header className="relative z-30 flex h-11 shrink-0 items-center gap-2 border-b border-line bg-surface px-2.5 select-none">
      {/* Block 1: Navigation controls (clean ghost buttons) */}
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={onGoBack}
          disabled={!canGoBack}
          title={
            syncNavigation
              ? 'Voltar (todas as telas — Alt+←)'
              : 'Voltar (Alt+←)'
          }
          className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary transition hover:bg-elevated hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onGoForward}
          disabled={!canGoForward}
          title={
            syncNavigation
              ? 'Avançar (todas as telas — Alt+→)'
              : 'Avançar (Alt+→)'
          }
          className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary transition hover:bg-elevated hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
        >
          <ArrowRight className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={isLoading ? onStop : onReload}
          title={
            isLoading
              ? 'Parar carregamento'
              : syncNavigation
                ? 'Recarregar todas as telas (Ctrl+R)'
                : 'Recarregar tela ativa (Ctrl+R)'
          }
          className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary transition hover:bg-elevated hover:text-ink"
        >
          {isLoading ? (
            <X className="h-4 w-4 text-err" />
          ) : (
            <RotateCw className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Block 2: Clean Address Bar / Smart Omnibox */}
      <form
        onSubmit={handleSubmit}
        className="relative flex min-w-[200px] flex-1 items-center"
      >
        <div
          className={`flex h-8 w-full items-center gap-2 rounded-lg border bg-canvas px-2.5 transition ${
            urlFocused
              ? 'border-accent ring-2 ring-accent/20'
              : 'border-line hover:border-line-strong'
          }`}
        >
          {/* Quiet security / search indicator */}
          {urlSummary.isEmpty ? (
            <span
              className="flex shrink-0 items-center text-ink-muted"
              title={`Pesquisar com ${activeEngineLabel} ou digitar URL`}
            >
              <Search className="h-3.5 w-3.5" />
            </span>
          ) : urlSummary.isHttps ? (
            <span
              className="flex shrink-0 items-center text-ok"
              title="Conexão segura HTTPS"
            >
              <Lock className="h-3.5 w-3.5" />
            </span>
          ) : urlSummary.isLocalhost ? (
            <span
              className="flex shrink-0 items-center gap-1 rounded bg-warn-bg px-1.5 py-0.5 text-[10px] font-medium text-warn"
              title="Ambiente local (HTTP localhost)"
            >
              <Terminal className="h-3 w-3" />
              Local
            </span>
          ) : (
            <span
              className="flex shrink-0 items-center gap-1 rounded bg-warn-bg px-1.5 py-0.5 text-[10px] font-medium text-warn"
              title="Conexão não criptografada (HTTP)"
            >
              <ShieldAlert className="h-3 w-3" />
              HTTP
            </span>
          )}

          <input
            ref={inputRef}
            type="text"
            value={urlValue}
            onChange={(e) => {
              setUrlValue(e.target.value);
              setOmniboxDismissed(false);
            }}
            onFocus={(e) => {
              closeAllPopovers();
              setUrlFocused(true);
              setOmniboxDismissed(false);
              e.currentTarget.select();
            }}
            onBlur={() => {
              setUrlFocused(false);
              setHighlightedIdx(-1);
            }}
            onKeyDown={handleAddressKeyDown}
            placeholder={`Pesquisar com ${activeEngineLabel} ou digitar URL...`}
            spellCheck={false}
            autoComplete="off"
            data-omnibox-input="true"
            className="w-full bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
          />

          {urlValue && urlFocused && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setUrlValue('');
                setSuggestions([]);
              }}
              className="rounded p-0.5 text-ink-muted transition hover:bg-elevated hover:text-ink"
              title="Limpar endereço"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}

          {activeViewport?.url && !urlFocused && (
            <div className="relative flex shrink-0 items-center gap-0.5">
              {/* Site Saved Passwords Key Icon (Chrome-style) */}
              <button
                type="button"
                data-topbar-action="site-passwords"
                onClick={() => setSitePasswordsMenuOpen(!sitePasswordsOpen)}
                title={
                  matchingSitePasswords.length > 0
                    ? `${matchingSitePasswords.length} senha(s) salva(s) para este site — clique para preencher`
                    : 'Senhas salvas para este site'
                }
                className={`relative flex items-center gap-0.5 rounded p-1 transition ${
                  sitePasswordsOpen ||
                  matchingSitePasswords.length > 0 ||
                  hasPendingPasswordPrompt
                    ? 'text-accent-text hover:bg-accent-soft'
                    : 'text-ink-muted hover:bg-elevated hover:text-ink'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                {matchingSitePasswords.length > 0 && (
                  <span className="font-mono text-[9.5px] font-semibold">
                    {matchingSitePasswords.length}
                  </span>
                )}
                {hasPendingPasswordPrompt && (
                  <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-ok-solid" />
                )}
              </button>

              {sitePasswordsOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setSitePasswordsMenuOpen(false)}
                  />
                  <div
                    data-site-passwords-popover="true"
                    className="surface-popover absolute right-0 top-8 z-50 w-80 overflow-hidden rounded-xl border border-line-strong bg-surface"
                  >
                    <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <KeyRound className="h-3.5 w-3.5 text-accent-text" />
                        <span>Senhas deste site</span>
                      </div>
                      <span className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                        {matchingSitePasswords.length}
                      </span>
                    </div>

                    <div className="max-h-60 overflow-y-auto p-1.5">
                      {matchingSitePasswords.length === 0 ? (
                        <div className="p-4 text-center text-xs text-ink-muted">
                          Nenhuma senha salva para este site ainda.
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {matchingSitePasswords.map((pw) => (
                            <div
                              key={pw.id}
                              className="flex items-center justify-between gap-2 rounded-lg border border-line bg-canvas px-2.5 py-2"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-xs font-medium text-ink">
                                  {pw.username || '(sem usuário)'}
                                </div>
                                <div className="truncate font-mono text-[10px] text-ink-muted">
                                  {pw.host} · ••••••••
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setSitePasswordsMenuOpen(false);
                                    await onFillPasswordInViewport(
                                      pw.id,
                                      activeViewport?.id,
                                    );
                                  }}
                                  title="Preencher no formulário"
                                  className="flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-[10.5px] font-semibold text-accent-fg transition hover:bg-accent-hover"
                                >
                                  <Sparkles className="h-3 w-3" />
                                  Preencher
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const ok = await onCopyPassword(pw.id);
                                    if (ok) {
                                      setCopiedPwKey(pw.id);
                                      window.setTimeout(() => {
                                        setCopiedPwKey((prev) =>
                                          prev === pw.id ? null : prev,
                                        );
                                      }, 1500);
                                    }
                                  }}
                                  title="Copiar senha"
                                  className="rounded-md border border-line bg-surface p-1 text-ink-muted transition hover:border-line-strong hover:text-ink"
                                >
                                  {copiedPwKey === pw.id ? (
                                    <Check className="h-3 w-3 text-ok" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-line bg-surface-alt p-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSitePasswordsMenuOpen(false);
                          onOpenPasswordsManager(activeViewport?.url);
                        }}
                        className="flex items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
                      >
                        <Plus className="h-3 w-3" />
                        Salvar senha
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSitePasswordsMenuOpen(false);
                          onOpenPasswordsManager();
                        }}
                        className="rounded-md px-2 py-1 text-[11px] font-medium text-accent-text transition hover:bg-accent-soft"
                      >
                        Gerenciar todas...
                      </button>
                    </div>
                  </div>
                </>
              )}

              {(() => {
                let matchedApp: InstalledWebApp | undefined;
                try {
                  const activeOrigin = new URL(activeViewport.url).origin;
                  matchedApp = installedApps.find((a) => {
                    try {
                      return (
                        new URL(a.url).origin === activeOrigin &&
                        a.profileId === activeViewport.profileId
                      );
                    } catch {
                      return false;
                    }
                  });
                } catch {
                  matchedApp = undefined;
                }
                return (
                  <button
                    type="button"
                    data-topbar-action="install-app"
                    onClick={() => {
                      if (matchedApp) {
                        onLaunchWebApp(matchedApp.id);
                      } else {
                        onOpenInstallApp('install');
                      }
                    }}
                    title={
                      matchedApp
                        ? `Abrir "${matchedApp.name}" como app`
                        : 'Instalar este site como app'
                    }
                    className={`rounded p-1 transition ${
                      matchedApp
                        ? 'text-accent-text hover:bg-accent-soft'
                        : 'text-ink-muted hover:bg-elevated hover:text-ink'
                    }`}
                  >
                    <AppWindow className="h-3.5 w-3.5" />
                  </button>
                );
              })()}

              <button
                type="button"
                onClick={() =>
                  onToggleBookmark(activeViewport.url, activeViewport.title, {
                    faviconUrl: activeViewport.favicon,
                    sourceViewportId: activeViewport.id,
                  })
                }
                title={
                  isBookmarked
                    ? 'Remover dos favoritos'
                    : 'Salvar nos favoritos'
                }
                className={`rounded p-1 transition ${
                  isBookmarked
                    ? 'text-warn hover:bg-warn-bg'
                    : 'text-ink-muted hover:bg-elevated hover:text-ink'
                }`}
              >
                <Star
                  className="h-3.5 w-3.5"
                  fill={isBookmarked ? 'currentColor' : 'none'}
                />
              </button>
            </div>
          )}

          {urlFocused && (
            <button
              type="submit"
              className="flex h-5 w-6 shrink-0 items-center justify-center rounded bg-elevated text-ink-secondary transition hover:bg-accent hover:text-accent-fg"
              title="Ir (Enter)"
            >
              <CornerDownLeft className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Smart Omnibox Autocomplete Dropdown */}
        {omniboxOpen && (
          <div
            data-omnibox-dropdown="true"
            className="surface-popover absolute left-0 right-0 top-10 z-50 overflow-hidden rounded-xl border border-line-strong bg-surface"
          >
            <div className="max-h-72 overflow-y-auto p-1">
              {loadingSuggestions && suggestions.length === 0 ? (
                <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-ink-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                  <span>Buscando sugestões...</span>
                </div>
              ) : suggestions.length === 0 ? (
                <div className="px-3 py-2 text-xs text-ink-muted">
                  Pressione{' '}
                  <kbd className="rounded border border-line bg-canvas px-1 py-0.5 font-mono text-[10px] text-ink-secondary">
                    Enter
                  </kbd>{' '}
                  para abrir ou pesquisar{' '}
                  <span className="font-medium text-ink">{urlValue.trim()}</span>
                </div>
              ) : (
                suggestions.map((item, idx) => {
                  const isHighlighted = idx === highlightedIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setHighlightedIdx(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        selectSuggestion(item);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition ${
                        isHighlighted
                          ? 'bg-accent-soft text-ink'
                          : 'text-ink-secondary hover:bg-elevated'
                      }`}
                    >
                      <SuggestionIcon kind={item.kind} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-ink">
                          {item.label}
                        </div>
                        {item.sublabel && (
                          <div className="truncate font-mono text-[10px] text-ink-muted">
                            {item.sublabel}
                          </div>
                        )}
                      </div>
                      <span className="shrink-0 rounded bg-canvas px-1.5 py-[1px] text-[9px] font-medium text-ink-muted">
                        {item.kind === 'bookmark'
                          ? 'Atalho'
                          : item.kind === 'history'
                            ? 'Histórico'
                            : item.kind === 'url'
                              ? 'URL'
                              : 'Busca'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-alt px-3 py-1.5 text-[10px]">
              <div className="flex items-center gap-1">
                <span className="mr-1 text-ink-muted">Buscador:</span>
                {SEARCH_ENGINE_ORDER.map((engId) => {
                  const eng = SEARCH_ENGINES[engId];
                  const active = engId === searchEngine;
                  return (
                    <button
                      key={engId}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onChangeSearchEngine(engId);
                      }}
                      className={`rounded px-2 py-0.5 font-medium transition ${
                        active
                          ? 'bg-accent-soft text-accent-text'
                          : 'text-ink-muted hover:bg-elevated hover:text-ink'
                      }`}
                    >
                      {eng.label}
                    </button>
                  );
                })}
              </div>
              <span className="hidden font-mono text-ink-subtle sm:inline">
                ↑↓ · Enter · Esc
              </span>
            </div>
          </div>
        )}
      </form>

      {/* Block 3: Grouped Screens & Sync Menu (replaces 6 separate buttons) */}
      <div className="relative shrink-0">
        <button
          type="button"
          data-topbar-action="screens"
          onClick={() => setScreensOpen(!screensMenuOpen)}
          title="Telas responsivas e sincronização"
          className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
            screensMenuOpen || viewports.length > 1 || anySyncActive
              ? 'border-accent-border bg-accent-soft text-accent-text'
              : 'border-line bg-canvas text-ink-secondary hover:border-line-strong hover:text-ink'
          }`}
        >
          <LayoutGrid className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Telas</span>
          {viewports.length > 1 && (
            <span className="rounded bg-surface px-1 font-mono text-[10px] text-ink">
              {viewports.length}
            </span>
          )}
          {anySyncActive && (
            <span
              className="h-1.5 w-1.5 rounded-full bg-accent"
              title="Sincronização ativa"
            />
          )}
          <ChevronDown className="h-3 w-3 opacity-70" />
        </button>

        {screensMenuOpen && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setScreensOpen(false)}
            />
            <div
              data-screens-popover="true"
              className="surface-popover absolute right-0 top-10 z-50 w-64 overflow-hidden rounded-xl border border-line-strong bg-surface"
            >
              <div className="p-2">
                <div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Adicionar tela
                </div>
                <button
                  type="button"
                  disabled={!canAddMoreViewports}
                  onClick={() => {
                    setScreensOpen(false);
                    onAddPresetViewport('mobile');
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-ink transition hover:bg-elevated disabled:opacity-40"
                >
                  <span className="flex items-center gap-2">
                    <Smartphone className="h-3.5 w-3.5 text-ink-muted" />
                    Mobile
                  </span>
                  <span className="flex items-center gap-1.5 font-mono text-[10px] text-ink-muted">
                    {VIEWPORT_PRESETS.mobile.width}×{VIEWPORT_PRESETS.mobile.height}
                    {presetCounts.mobile > 0 && (
                      <span className="rounded bg-accent-soft px-1 text-accent-text">
                        {presetCounts.mobile}
                      </span>
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!canAddMoreViewports}
                  onClick={() => {
                    setScreensOpen(false);
                    onAddPresetViewport('tablet');
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-ink transition hover:bg-elevated disabled:opacity-40"
                >
                  <span className="flex items-center gap-2">
                    <Tablet className="h-3.5 w-3.5 text-ink-muted" />
                    Tablet
                  </span>
                  <span className="flex items-center gap-1.5 font-mono text-[10px] text-ink-muted">
                    {VIEWPORT_PRESETS.tablet.width}×{VIEWPORT_PRESETS.tablet.height}
                    {presetCounts.tablet > 0 && (
                      <span className="rounded bg-accent-soft px-1 text-accent-text">
                        {presetCounts.tablet}
                      </span>
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!canAddMoreViewports}
                  onClick={() => {
                    setScreensOpen(false);
                    onAddPresetViewport('desktop');
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-ink transition hover:bg-elevated disabled:opacity-40"
                >
                  <span className="flex items-center gap-2">
                    <Monitor className="h-3.5 w-3.5 text-ink-muted" />
                    Desktop
                  </span>
                  <span className="flex items-center gap-1.5 font-mono text-[10px] text-ink-muted">
                    {VIEWPORT_PRESETS.desktop.width}×{VIEWPORT_PRESETS.desktop.height}
                    {presetCounts.desktop > 0 && (
                      <span className="rounded bg-accent-soft px-1 text-accent-text">
                        {presetCounts.desktop}
                      </span>
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!canAddMoreViewports}
                  onClick={() => {
                    setScreensOpen(false);
                    onOpenCustomViewport();
                  }}
                  className="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-accent-text transition hover:bg-accent-soft disabled:opacity-40"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Tela personalizada...
                </button>
              </div>

              <div className="border-t border-line p-2">
                <div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Sincronização
                </div>
                <button
                  type="button"
                  onClick={onToggleSync}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink transition hover:bg-elevated"
                >
                  <span className="flex items-center gap-2">
                    <Link2 className="h-3.5 w-3.5 text-ink-muted" />
                    Sincronizar URL
                  </span>
                  <span
                    className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition ${
                      syncNavigation ? 'bg-accent' : 'bg-line-strong'
                    }`}
                  >
                    <span
                      className={`h-3 w-3 rounded-full transition-transform ${
                        syncNavigation
                          ? 'translate-x-3 bg-accent-fg'
                          : 'translate-x-0 bg-white'
                      }`}
                    />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onToggleSyncScroll}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink transition hover:bg-elevated"
                >
                  <span className="flex items-center gap-2">
                    <MoveVertical className="h-3.5 w-3.5 text-ink-muted" />
                    Sincronizar rolagem
                  </span>
                  <span
                    className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition ${
                      syncScroll ? 'bg-accent' : 'bg-line-strong'
                    }`}
                  >
                    <span
                      className={`h-3 w-3 rounded-full transition-transform ${
                        syncScroll
                          ? 'translate-x-3 bg-accent-fg'
                          : 'translate-x-0 bg-white'
                      }`}
                    />
                  </span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Block 4: Passwords, History, Downloads, Profile & Inspector */}
      <div className="flex shrink-0 items-center gap-1.5">
        {/* Saved Passwords Manager Button */}
        <button
          type="button"
          data-topbar-action="passwords"
          onClick={() => {
            closeAllPopovers();
            onOpenPasswordsManager();
          }}
          title="Gerenciador de Senhas salvas"
          className={`flex h-8 items-center justify-center gap-1 rounded-lg border px-2 transition ${
            hasPendingPasswordPrompt
              ? 'border-accent-border bg-accent-soft text-accent-text'
              : 'border-line bg-canvas text-ink-secondary hover:border-line-strong hover:text-ink'
          }`}
        >
          <KeyRound className="h-3.5 w-3.5" />
          {activeProfilePasswordCount > 0 && (
            <span className="rounded bg-elevated px-1 font-mono text-[10px] text-ink">
              {activeProfilePasswordCount}
            </span>
          )}
        </button>

        {/* History Popover */}
        <div className="relative">
          <button
            type="button"
            data-topbar-action="history"
            onClick={() => setHistoryMenuOpen(!historyOpen)}
            title="Histórico do perfil ativo"
            className={`flex h-8 w-8 items-center justify-center rounded-lg border transition ${
              historyOpen
                ? 'border-accent-border bg-accent-soft text-accent-text'
                : 'border-line bg-canvas text-ink-secondary hover:border-line-strong hover:text-ink'
            }`}
          >
            <History className="h-3.5 w-3.5" />
          </button>

          {historyOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setHistoryMenuOpen(false)}
              />
              <div
                data-history-popover="true"
                className="surface-popover absolute right-0 top-10 z-50 flex max-h-[440px] w-96 flex-col overflow-hidden rounded-xl border border-line-strong bg-surface"
              >
                <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <History className="h-3.5 w-3.5 text-ink-muted" />
                      <span className="truncate">
                        Histórico — {activeProfileForHistory?.name ?? 'Perfil'}
                      </span>
                    </div>
                    <div className="text-[10px] text-ink-muted">
                      {activeProfileForHistory?.kind === 'temp'
                        ? 'Perfil efêmero (descartado ao sair)'
                        : 'Isolado por perfil'}
                    </div>
                  </div>
                  {filteredHistory.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onClearHistory(activeProfileForHistory?.id)}
                      className="flex shrink-0 items-center gap-1 rounded-md border border-line bg-canvas px-2 py-1 text-[10px] text-ink-secondary transition hover:border-err-border hover:text-err"
                    >
                      <Trash2 className="h-3 w-3" />
                      Limpar
                    </button>
                  )}
                </div>

                <div className="border-b border-line p-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                    <input
                      type="text"
                      autoFocus
                      value={historyFilter}
                      onChange={(e) => setHistoryFilter(e.target.value)}
                      placeholder="Filtrar por título ou URL..."
                      className="h-7 w-full rounded-md border border-line bg-canvas pl-8 pr-2.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                  {filteredHistory.length === 0 ? (
                    <div className="p-6 text-center text-xs text-ink-muted">
                      Nenhuma página visitada neste perfil ainda.
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {filteredHistory.map((item) => (
                        <div
                          key={item.id}
                          className="group flex items-center gap-2 rounded-lg px-2 py-1.5 transition hover:bg-elevated"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setHistoryMenuOpen(false);
                              onNavigate(item.url);
                            }}
                            className="flex min-w-0 flex-1 items-start gap-2 text-left"
                          >
                            <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle group-hover:text-accent-text" />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium text-ink">
                                {item.title || item.url}
                              </div>
                              <div className="flex items-center gap-1.5 font-mono text-[10px] text-ink-muted">
                                <span className="truncate">{item.url}</span>
                                <span className="shrink-0">·</span>
                                <span className="shrink-0">
                                  {formatTimeShort(item.visitedAt)}
                                </span>
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveHistoryItem(item.id)}
                            title="Remover do histórico"
                            className="rounded p-1 text-ink-subtle opacity-0 transition hover:bg-err-bg hover:text-err group-hover:opacity-100"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Downloads Popover */}
        <div className="relative">
          <button
            type="button"
            data-topbar-action="downloads"
            onClick={() => setDownloadsMenuOpen(!downloadsOpen)}
            title="Downloads"
            className={`relative flex h-8 items-center justify-center gap-1 rounded-lg border px-2 transition ${
              downloadsOpen || progressingDownloadCount > 0
                ? 'border-accent-border bg-accent-soft text-accent-text'
                : 'border-line bg-canvas text-ink-secondary hover:border-line-strong hover:text-ink'
            }`}
          >
            {progressingDownloadCount > 0 ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {downloads.length > 0 && (
              <span className="rounded bg-elevated px-1 font-mono text-[10px] text-ink">
                {downloads.length}
              </span>
            )}
          </button>

          {downloadsOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setDownloadsMenuOpen(false)}
              />
              <div
                data-downloads-popover="true"
                className="surface-popover absolute right-0 top-10 z-50 flex max-h-[420px] w-96 flex-col overflow-hidden rounded-xl border border-line-strong bg-surface"
              >
                <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Download className="h-3.5 w-3.5 text-ink-muted" />
                    Downloads ({downloads.length})
                  </div>
                  {downloads.some((d) => d.state !== 'progressing') && (
                    <button
                      type="button"
                      onClick={onClearDownloads}
                      className="flex items-center gap-1 rounded-md border border-line bg-canvas px-2 py-1 text-[10px] text-ink-secondary transition hover:border-line-strong hover:text-ink"
                    >
                      <Trash2 className="h-3 w-3" />
                      Limpar concluídos
                    </button>
                  )}
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto p-2">
                  {downloads.length === 0 ? (
                    <div className="p-6 text-center text-xs text-ink-muted">
                      Nenhum download realizado nesta sessão.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {downloads.map((item) => {
                        const pct =
                          item.totalBytes > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  (item.receivedBytes / item.totalBytes) * 100,
                                ),
                              )
                            : item.state === 'completed'
                              ? 100
                              : 0;
                        return (
                          <div
                            key={item.id}
                            className="rounded-lg border border-line bg-canvas p-2.5 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div
                                  className="truncate font-medium text-ink"
                                  title={item.filename}
                                >
                                  {item.filename}
                                </div>
                                <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-ink-muted">
                                  <span
                                    className={
                                      item.state === 'completed'
                                        ? 'text-ok'
                                        : item.state === 'progressing'
                                          ? 'text-accent-text'
                                          : 'text-err'
                                    }
                                  >
                                    {item.state === 'progressing'
                                      ? `Baixando ${pct}%`
                                      : item.state === 'completed'
                                        ? 'Concluído'
                                        : item.state === 'cancelled'
                                          ? 'Cancelado'
                                          : 'Interrompido'}
                                  </span>
                                  <span>·</span>
                                  <span>
                                    {formatBytes(item.receivedBytes)}
                                    {item.totalBytes > 0
                                      ? ` / ${formatBytes(item.totalBytes)}`
                                      : ''}
                                  </span>
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-1">
                                {item.state === 'progressing' && (
                                  <button
                                    type="button"
                                    onClick={() => onCancelDownload(item.id)}
                                    title="Cancelar download"
                                    className="rounded border border-err-border bg-err-bg px-1.5 py-0.5 text-[10px] text-err transition hover:opacity-85"
                                  >
                                    Cancelar
                                  </button>
                                )}
                                {item.state === 'completed' && (
                                  <button
                                    type="button"
                                    onClick={() => onShowDownloadInFolder(item.id)}
                                    title="Mostrar arquivo na pasta"
                                    className="flex items-center gap-1 rounded border border-line bg-surface px-2 py-0.5 text-[10px] text-ink-secondary transition hover:border-line-strong hover:text-ink"
                                  >
                                    <FolderOpen className="h-3 w-3" />
                                    Pasta
                                  </button>
                                )}
                              </div>
                            </div>

                            {item.state === 'progressing' && (
                              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-elevated">
                                <div
                                  className="h-full bg-accent transition-all"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Profile Selector Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setProfileOpen(!profileMenuOpen)}
            title={
              activeProfile
                ? `Perfil ativo: ${activeProfile.name} (${activeProfile.partition})`
                : 'Selecionar perfil'
            }
            className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition ${
              profileMenuOpen
                ? 'border-accent-border bg-accent-soft text-accent-text'
                : 'border-line bg-canvas text-ink-secondary hover:border-line-strong hover:text-ink'
            }`}
          >
            {activeProfile?.kind === 'temp' ? (
              <Clock className="h-3.5 w-3.5 text-warn" />
            ) : (
              <Database className="h-3.5 w-3.5 text-ink-muted" />
            )}

            <span className="max-w-[84px] truncate font-medium">
              {activeProfile?.name ?? 'Perfil'}
            </span>

            {activeProfile && activeProfile.proxy.mode !== 'direct' && (
              <span
                className="h-1.5 w-1.5 rounded-full bg-accent"
                title={`Proxy ativo: ${activeProfile.proxy.mode}`}
              />
            )}

            <ChevronDown className="h-3 w-3 opacity-70" />
          </button>

          {profileMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setProfileOpen(false)}
              />
              <div className="surface-popover absolute right-0 top-10 z-50 w-80 overflow-hidden rounded-xl border border-line-strong bg-surface">
                <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
                  <div>
                    <div className="text-xs font-semibold text-ink">
                      Perfis Isolados
                    </div>
                    <div className="text-[10px] text-ink-muted">
                      Cookies, histórico e proxy independentes
                    </div>
                  </div>
                  <span className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                    {profiles.length}
                  </span>
                </div>

                <div className="max-h-72 overflow-y-auto p-1.5">
                  {profiles.map((profile) => {
                    const isActive = profile.id === activeProfile?.id;
                    const isTemp = profile.kind === 'temp';
                    return (
                      <button
                        key={profile.id}
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          if (!isActive) {
                            onSwitchProfile(profile.id);
                          }
                        }}
                        className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                          isActive
                            ? 'bg-accent-soft text-ink'
                            : 'text-ink-secondary hover:bg-elevated'
                        }`}
                      >
                        <div className="mt-0.5 shrink-0">
                          {isTemp ? (
                            <Clock className="h-3.5 w-3.5 text-warn" />
                          ) : (
                            <Database className="h-3.5 w-3.5 text-ink-muted" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-ink">
                              {profile.name}
                            </span>
                            <span
                              className={`shrink-0 rounded border px-1 py-[1px] text-[9px] font-medium ${
                                isTemp
                                  ? 'border-warn-border bg-warn-bg text-warn'
                                  : 'border-line bg-canvas text-ink-muted'
                              }`}
                            >
                              {isTemp ? 'RAM' : 'Disco'}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-ink-muted">
                            <span className="truncate">{profile.partition}</span>
                            {profile.proxy.mode !== 'direct' && (
                              <span className="flex shrink-0 items-center gap-0.5 text-accent-text">
                                <Network className="h-2.5 w-2.5" />
                                {profile.proxy.mode}
                              </span>
                            )}
                          </div>
                        </div>
                        {isActive && (
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="border-t border-line p-2">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onOpenNewProfile();
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs font-medium text-ink transition hover:border-line-strong hover:bg-elevated"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Novo Perfil Isolado
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Inspector Panel Toggle */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleInspector}
            title={
              inspectorOpen
                ? 'Ocultar Inspector (Ctrl+Shift+D)'
                : 'Abrir Inspector Dev & Segurança (Ctrl+Shift+D)'
            }
            className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
              inspectorOpen
                ? 'border-accent-border bg-accent text-accent-fg'
                : 'border-line bg-canvas text-ink-secondary hover:border-line-strong hover:text-ink'
            }`}
          >
            {inspectorDock === 'bottom' ? (
              <PanelBottom className="h-3.5 w-3.5" />
            ) : (
              <PanelRight className="h-3.5 w-3.5" />
            )}
            <span className="hidden md:inline">Dev</span>
            {!inspectorOpen && consoleErrorCount > 0 && (
              <span
                className="rounded bg-err-bg px-1 font-mono text-[10px] text-err"
                title={`${consoleErrorCount} erro(s) no console`}
              >
                {consoleErrorCount}
              </span>
            )}
            {!inspectorOpen && activeMockCount > 0 && (
              <span
                className="rounded bg-warn-bg px-1 font-mono text-[10px] text-warn"
                title={`${activeMockCount} mock(s) ativo(s)`}
              >
                M{activeMockCount}
              </span>
            )}
            {inspectorOpen && networkCount > 0 && (
              <span className="rounded bg-accent-fg/15 px-1 font-mono text-[10px] text-accent-fg">
                {networkCount}
              </span>
            )}
          </button>

          {inspectorOpen && (
            <button
              type="button"
              onClick={onToggleInspectorDock}
              title={
                inspectorDock === 'bottom'
                  ? 'Acoplar à direita'
                  : 'Acoplar na base'
              }
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-canvas text-ink-muted transition hover:border-line-strong hover:text-ink"
            >
              {inspectorDock === 'bottom' ? (
                <PanelRight className="h-3.5 w-3.5" />
              ) : (
                <PanelBottom className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
