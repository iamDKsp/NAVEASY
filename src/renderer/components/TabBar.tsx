import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AppWindow,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  CopyPlus,
  Download,
  Globe,
  KeyRound,
  Loader2,
  Minus,
  Moon,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCw,
  SlidersHorizontal,
  Square,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AppPreferences,
  AppUpdateState,
  BrowserTab,
  Profile,
  WindowState,
} from '@shared/types';
import { parseUrlSummary } from '../utils/format';
import { BrandMark } from './BrandMark';

export interface TabBarProps {
  tabs: BrowserTab[];
  activeTabId: string | null;
  profiles: Profile[];
  windowState: WindowState;
  preferences: AppPreferences;
  installedAppsCount: number;
  savedPasswordsCount: number;
  remoteOnline: boolean;
  remoteActiveSessions: number;
  appVersion: string;
  updateState: AppUpdateState;
  isTowerInteractive: boolean;
  onTowerLogoClick: () => void;
  onSelectTab: (tabId: string) => void;
  onCreateTab: () => void;
  onCloseTab: (tabId: string) => void;
  onDuplicateTab: (tabId: string) => void;
  onMinimizeWindow: () => void;
  onToggleMaximizeWindow: () => void;
  onCloseWindow: () => void;
  onUpdatePreferences: (patch: Partial<AppPreferences>) => void;
  onReplaySplash: () => void;
  onOpenWebApps: () => void;
  onOpenPasswords: () => void;
  onOpenRemoteAccess: () => void;
  onCheckForUpdates: () => void;
  onInstallUpdate: () => void;
  onOverlayChange: (overlayId: string, open: boolean) => void;
}

function isSafeHttpFavicon(favicon?: string | null): favicon is string {
  if (!favicon) return false;
  return /^https?:\/\//i.test(favicon.trim());
}

function deriveTabDisplayTitle(tab: BrowserTab): string {
  const rawTitle = tab.title?.trim();
  if (rawTitle && rawTitle !== 'Nova Aba') {
    return rawTitle;
  }
  if (tab.url) {
    const summary = parseUrlSummary(tab.url);
    if (summary.host) return summary.host;
    return tab.url;
  }
  return 'Nova Aba';
}

export const TabBar: React.FC<TabBarProps> = ({
  tabs,
  activeTabId,
  profiles,
  windowState,
  preferences,
  installedAppsCount,
  savedPasswordsCount,
  remoteOnline,
  remoteActiveSessions,
  appVersion,
  updateState,
  isTowerInteractive,
  onTowerLogoClick,
  onSelectTab,
  onCreateTab,
  onCloseTab,
  onDuplicateTab,
  onMinimizeWindow,
  onToggleMaximizeWindow,
  onCloseWindow,
  onUpdatePreferences,
  onReplaySplash,
  onOpenWebApps,
  onOpenPasswords,
  onOpenRemoteAccess,
  onCheckForUpdates,
  onInstallUpdate,
  onOverlayChange,
}) => {
  const [brokenFavicons, setBrokenFavicons] = useState<Set<string>>(new Set());
  const [closingTabIds, setClosingTabIds] = useState<Set<string>>(new Set());
  const [brandMenuOpen, setBrandMenuOpen] = useState(false);
  const [tabsMenuOpen, setTabsMenuOpen] = useState(false);
  const [tabScrollState, setTabScrollState] = useState({
    isOverflowing: false,
    canScrollLeft: false,
    canScrollRight: false,
  });
  const closeTimersRef = useRef<Map<string, number>>(new Map());
  const tabsScrollRef = useRef<HTMLDivElement>(null);

  const isLight = preferences.theme === 'light';

  const setMenuOpen = useCallback(
    (next: boolean) => {
      if (next) {
        setTabsMenuOpen(false);
        onOverlayChange('tabs-menu', false);
      }
      setBrandMenuOpen(next);
      onOverlayChange('brand-menu', next);
    },
    [onOverlayChange],
  );

  const setAllTabsMenuOpen = useCallback(
    (next: boolean) => {
      if (next) {
        setBrandMenuOpen(false);
        onOverlayChange('brand-menu', false);
      }
      setTabsMenuOpen(next);
      onOverlayChange('tabs-menu', next);
    },
    [onOverlayChange],
  );

  useEffect(() => {
    if (!brandMenuOpen && !tabsMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (brandMenuOpen) setMenuOpen(false);
        if (tabsMenuOpen) setAllTabsMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [brandMenuOpen, tabsMenuOpen, setMenuOpen, setAllTabsMenuOpen]);

  useEffect(() => {
    return () => {
      onOverlayChange('brand-menu', false);
      onOverlayChange('tabs-menu', false);
    };
  }, [onOverlayChange]);

  const syncTabScrollState = useCallback(() => {
    const container = tabsScrollRef.current;
    if (!container) return;
    const maxScrollLeft = Math.max(
      0,
      container.scrollWidth - container.clientWidth,
    );
    const isOverflowing = maxScrollLeft > 1;
    const canScrollLeft = isOverflowing && container.scrollLeft > 1;
    const canScrollRight =
      isOverflowing && container.scrollLeft < maxScrollLeft - 1;
    setTabScrollState((prev) =>
      prev.isOverflowing === isOverflowing &&
      prev.canScrollLeft === canScrollLeft &&
      prev.canScrollRight === canScrollRight
        ? prev
        : { isOverflowing, canScrollLeft, canScrollRight },
    );
  }, []);

  useEffect(() => {
    const container = tabsScrollRef.current;
    if (!container) return;

    const rafId = window.requestAnimationFrame(syncTabScrollState);
    container.addEventListener('scroll', syncTabScrollState, { passive: true });
    window.addEventListener('resize', syncTabScrollState);

    const onWheel = (e: WheelEvent) => {
      if (container.scrollWidth <= container.clientWidth + 1) return;
      const delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (delta !== 0) {
        e.preventDefault();
        container.scrollLeft += delta;
        syncTabScrollState();
      }
    };
    container.addEventListener('wheel', onWheel, { passive: false });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        syncTabScrollState();
      });
      ro.observe(container);
      if (container.parentElement) {
        ro.observe(container.parentElement);
      }
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      container.removeEventListener('scroll', syncTabScrollState);
      container.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', syncTabScrollState);
      ro?.disconnect();
    };
  }, [syncTabScrollState]);

  const scrollTabsBy = useCallback(
    (direction: 'left' | 'right') => {
      const container = tabsScrollRef.current;
      if (!container) return;
      const step = Math.max(160, Math.round(container.clientWidth * 0.6));
      container.scrollBy({
        left: direction === 'left' ? -step : step,
        behavior: 'smooth',
      });
    },
    [],
  );

  const profileMap = useMemo(() => {
    const map = new Map<string, Profile>();
    for (const p of profiles) {
      map.set(p.id, p);
    }
    return map;
  }, [profiles]);

  useEffect(() => {
    const liveIds = new Set(tabs.map((t) => t.id));
    setClosingTabIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (liveIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [tabs]);

  useEffect(() => {
    return () => {
      for (const timer of closeTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      closeTimersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const container = tabsScrollRef.current;
    if (!container) return;
    if (activeTabId) {
      const activeEl = container.querySelector(
        `[data-tab-id="${CSS.escape(activeTabId)}"]`,
      );
      if (activeEl instanceof HTMLElement) {
        activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
    const rafId = window.requestAnimationFrame(syncTabScrollState);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeTabId, tabs.length, closingTabIds.size, syncTabScrollState]);

  const markFaviconBroken = (url: string) => {
    setBrokenFavicons((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const requestAnimatedClose = useCallback(
    (tabId: string) => {
      if (closingTabIds.has(tabId)) return;

      if (tabs.length <= 1) {
        onCloseTab(tabId);
        return;
      }

      setClosingTabIds((prev) => {
        const next = new Set(prev);
        next.add(tabId);
        return next;
      });

      const timer = window.setTimeout(() => {
        closeTimersRef.current.delete(tabId);
        onCloseTab(tabId);
      }, 130);
      closeTimersRef.current.set(tabId, timer);
    },
    [closingTabIds, tabs.length, onCloseTab],
  );

  return (
    <nav
      aria-label="Barra integrada de abas e janela"
      className="app-drag-region relative z-40 flex h-10 w-full min-w-0 shrink-0 items-center border-b border-line bg-canvas pl-2.5 pr-0 select-none"
    >
      {/* Left: Opera-style Teltech Tower Logo + Full-Width Adaptive Tabs Strip + Drag Filler */}
      <div className="flex h-full min-w-0 flex-1 items-center">
        {/* Top-left Opera-style Tower Logo button */}
        <button
          type="button"
          onClick={onTowerLogoClick}
          aria-pressed={isTowerInteractive}
          aria-label={
            isTowerInteractive
              ? 'Voltar para Pesquisa / Home (Teltech Tower)'
              : 'Abrir Teltech Company (Tower)'
          }
          data-tower-logo-trigger="true"
          title={
            isTowerInteractive
              ? 'Voltar para Pesquisa / Home (Teltech Tower)'
              : 'Abrir Teltech Company (Tower)'
          }
          className={`app-no-drag relative mr-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition active:scale-95 ${
            isTowerInteractive
              ? 'bg-elevated ring-1 ring-ink/35'
              : 'hover:opacity-90'
          }`}
        >
          <BrandMark size="md" />
        </button>

        {/* Left tab-strip scroll button (shown only when tabs overflow) */}
        {tabScrollState.isOverflowing && (
          <button
            type="button"
            data-tab-scroll="left"
            disabled={!tabScrollState.canScrollLeft}
            onClick={() => scrollTabsBy('left')}
            title="Rolar abas para a esquerda"
            aria-label="Rolar abas para a esquerda"
            className="app-no-drag mr-0.5 flex h-7 w-6 shrink-0 items-center justify-center rounded-md text-ink-muted transition hover:bg-elevated hover:text-ink disabled:cursor-default disabled:opacity-30"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Adaptive Tabs Strip — uses the full titlebar width and compresses cleanly before scrolling */}
        <div
          ref={tabsScrollRef}
          style={
            tabScrollState.canScrollLeft || tabScrollState.canScrollRight
              ? {
                  maskImage: `linear-gradient(to right, ${
                    tabScrollState.canScrollLeft
                      ? 'transparent 0px, black 16px'
                      : 'black 0px'
                  }, ${
                    tabScrollState.canScrollRight
                      ? 'black calc(100% - 16px), transparent 100%'
                      : 'black 100%'
                  })`,
                  WebkitMaskImage: `linear-gradient(to right, ${
                    tabScrollState.canScrollLeft
                      ? 'transparent 0px, black 16px'
                      : 'black 0px'
                  }, ${
                    tabScrollState.canScrollRight
                      ? 'black calc(100% - 16px), transparent 100%'
                      : 'black 100%'
                  })`,
                }
              : undefined
          }
          className="tab-strip-scroll app-no-drag flex min-w-0 items-center gap-1 overflow-x-auto py-1"
        >
          {tabs.map((tab, index) => {
            const isActive = tab.id === activeTabId;
            const isClosing = closingTabIds.has(tab.id);
            const profile = profileMap.get(tab.profileId);
            const displayTitle = deriveTabDisplayTitle(tab);
            const showFavicon =
              !tab.isLoading &&
              isSafeHttpFavicon(tab.favicon) &&
              !brokenFavicons.has(tab.favicon);

            return (
              <div
                key={tab.id}
                data-tab-id={tab.id}
                role="tab"
                aria-selected={isActive}
                tabIndex={0}
                title={`${displayTitle}${tab.url ? `\n${tab.url}` : ''}${
                  profile ? `\nPerfil: ${profile.name} (${profile.partition})` : ''
                }${index < 9 ? `\nAtalho: Ctrl+${index + 1}` : ''}`}
                onClick={() => {
                  if (!isActive && !isClosing) onSelectTab(tab.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!isActive && !isClosing) onSelectTab(tab.id);
                  }
                }}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    requestAnimatedClose(tab.id);
                  }
                }}
                className={`app-no-drag group relative flex h-[30px] max-w-[216px] min-w-[104px] shrink grow-0 basis-[188px] cursor-pointer items-center gap-1.5 overflow-hidden rounded-lg border px-2 text-xs transition-colors duration-150 ${
                  isClosing ? 'tab-pill-closing' : 'tab-pill-enter'
                } ${
                  isActive
                    ? 'border-line-strong bg-surface text-ink teltech-tab-active'
                    : 'border-transparent bg-transparent text-ink-muted hover:bg-elevated/75 hover:text-ink'
                }`}
              >
                {/* Favicon / Loading / Globe */}
                <div className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                  {tab.isLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                  ) : showFavicon && tab.favicon ? (
                    <img
                      src={tab.favicon}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={() => markFaviconBroken(tab.favicon!)}
                      className="h-3.5 w-3.5 rounded-sm object-contain"
                    />
                  ) : (
                    <Globe className="h-3.5 w-3.5 text-ink-muted" />
                  )}
                </div>

                {/* Isolated profile indicator dot */}
                {profile && (profile.kind === 'temp' || !profile.isDefault) && (
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      profile.kind === 'temp' ? 'bg-warn-solid' : 'bg-ok-solid'
                    }`}
                    title={`Perfil: ${profile.name} (${profile.partition})`}
                  />
                )}

                {/* Title */}
                <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium">
                  {displayTitle}
                </span>

                {/* Multi-viewport badge */}
                {tab.viewportCount > 1 && (
                  <span
                    className="shrink-0 rounded bg-accent-soft px-1 py-[1px] font-mono text-[9px] font-semibold text-accent-text"
                    title={`${tab.viewportCount} telas abertas nesta aba`}
                  >
                    {tab.viewportCount}×
                  </span>
                )}

                {/* Duplicate & Close */}
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicateTab(tab.id);
                    }}
                    title="Duplicar aba"
                    className="hidden h-5 w-5 items-center justify-center rounded text-ink-muted transition hover:bg-elevated hover:text-ink group-hover:flex"
                  >
                    <CopyPlus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      requestAnimatedClose(tab.id);
                    }}
                    title="Fechar aba (Ctrl+W)"
                    className={`flex h-5 w-5 items-center justify-center rounded transition hover:bg-err-bg hover:text-err ${
                      isActive
                        ? 'text-ink-muted'
                        : 'text-ink-subtle opacity-70 group-hover:opacity-100'
                    }`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Right tab-strip scroll button (shown only when tabs overflow) */}
        {tabScrollState.isOverflowing && (
          <button
            type="button"
            data-tab-scroll="right"
            disabled={!tabScrollState.canScrollRight}
            onClick={() => scrollTabsBy('right')}
            title="Rolar abas para a direita"
            aria-label="Rolar abas para a direita"
            className="app-no-drag ml-0.5 flex h-7 w-6 shrink-0 items-center justify-center rounded-md text-ink-muted transition hover:bg-elevated hover:text-ink disabled:cursor-default disabled:opacity-30"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        )}

        {/* New Tab (+) button — pinned immediately after the tab strip */}
        <button
          type="button"
          onClick={onCreateTab}
          title="Nova aba (Ctrl+T)"
          aria-label="Nova aba"
          data-tab-action="create"
          className="app-no-drag ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-muted transition hover:bg-elevated hover:text-ink active:scale-95"
        >
          <Plus className="h-4 w-4" />
        </button>

        {/* All Open Tabs dropdown — appears automatically when tabs overflow so every tab is 1 click away */}
        {(tabScrollState.isOverflowing || tabsMenuOpen) && (
          <div className="app-no-drag relative ml-0.5 shrink-0">
            <button
              type="button"
              data-tabs-menu-trigger="true"
              aria-expanded={tabsMenuOpen}
              aria-label={`Listar todas as ${tabs.length} abas abertas`}
              title={`Todas as abas (${tabs.length})`}
              onClick={() => setAllTabsMenuOpen(!tabsMenuOpen)}
              className={`flex h-7 items-center gap-1 rounded-lg border px-1.5 font-mono text-[10.5px] font-semibold transition active:scale-95 ${
                tabsMenuOpen
                  ? 'border-accent-border bg-elevated text-ink ring-1 ring-accent/25'
                  : 'border-line bg-surface/80 text-ink-muted hover:border-line-strong hover:bg-elevated hover:text-ink'
              }`}
            >
              <span>{tabs.length}</span>
              <ChevronDown
                className={`h-3 w-3 transition-transform duration-150 ${
                  tabsMenuOpen ? 'rotate-180 text-ink' : ''
                }`}
              />
            </button>

            {tabsMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setAllTabsMenuOpen(false)}
                />
                <div
                  data-tabs-menu-popover="true"
                  className="surface-popover absolute right-0 top-9 z-50 w-72 overflow-hidden rounded-xl border border-line-strong bg-surface"
                >
                  <div className="flex items-center justify-between border-b border-line px-3 py-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
                      Abas abertas ({tabs.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAllTabsMenuOpen(false);
                        onCreateTab();
                      }}
                      className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-ink-secondary transition hover:bg-elevated hover:text-ink"
                    >
                      <Plus className="h-3 w-3" />
                      Nova
                    </button>
                  </div>
                  <div className="max-h-80 space-y-0.5 overflow-y-auto p-1.5">
                    {tabs.map((tab, index) => {
                      const isActive = tab.id === activeTabId;
                      const isClosing = closingTabIds.has(tab.id);
                      const displayTitle = deriveTabDisplayTitle(tab);
                      const urlHost = tab.url
                        ? parseUrlSummary(tab.url).host
                        : '';
                      const showFavicon =
                        !tab.isLoading &&
                        isSafeHttpFavicon(tab.favicon) &&
                        !brokenFavicons.has(tab.favicon);

                      return (
                        <div
                          key={tab.id}
                          onClick={() => {
                            if (!isClosing) {
                              onSelectTab(tab.id);
                              setAllTabsMenuOpen(false);
                            }
                          }}
                          className={`group flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                            isActive
                              ? 'bg-accent-soft text-ink'
                              : 'text-ink-secondary hover:bg-elevated hover:text-ink'
                          }`}
                        >
                          <div className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                            {tab.isLoading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                            ) : showFavicon && tab.favicon ? (
                              <img
                                src={tab.favicon}
                                alt=""
                                referrerPolicy="no-referrer"
                                onError={() => markFaviconBroken(tab.favicon!)}
                                className="h-3.5 w-3.5 rounded-sm object-contain"
                              />
                            ) : (
                              <Globe className="h-3.5 w-3.5 text-ink-muted" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-ink">
                              {displayTitle}
                            </div>
                            {urlHost && urlHost !== displayTitle && (
                              <div className="truncate font-mono text-[10px] text-ink-muted">
                                {urlHost}
                              </div>
                            )}
                          </div>
                          {index < 9 && (
                            <span className="hidden shrink-0 font-mono text-[9.5px] text-ink-subtle group-hover:hidden sm:inline">
                              ^{index + 1}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              requestAnimatedClose(tab.id);
                            }}
                            title="Fechar aba"
                            aria-label={`Fechar aba ${displayTitle}`}
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted transition hover:bg-err-bg hover:text-err"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Flexible window drag filler — shrinks to 28px when tabs grow so dragging always works */}
        <div
          onDoubleClick={onToggleMaximizeWindow}
          className="app-drag-region h-full min-w-[28px] flex-1"
        />
      </div>

      {/* Right Utility Cluster: NavEasy Brand Menu + Quick Theme Toggle + Window Controls */}
      <div className="flex h-full shrink-0 items-center">
        {/* NavEasy Brand Menu Trigger & Popover (right-aligned so it never blocks tabs) */}
        <div className="app-no-drag relative mr-1.5 flex shrink-0 items-center">
          <button
            type="button"
            onClick={() => setMenuOpen(!brandMenuOpen)}
            aria-expanded={brandMenuOpen}
            aria-label="Menu NavEasy — Aparência, atualizações e preferências"
            data-brand-menu-trigger="true"
            title={
              updateState.status === 'downloaded' ||
              updateState.status === 'available'
                ? `Menu NavEasy — Nova versão v${updateState.availableVersion ?? ''} disponível`
                : updateState.status === 'downloading'
                  ? `Menu NavEasy — Baixando v${updateState.availableVersion ?? ''} (${updateState.downloadPercent ?? 0}%)`
                  : 'Menu NavEasy — Tema, atualizações e inicialização'
            }
            className={`relative flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition active:scale-95 ${
              brandMenuOpen
                ? 'border-accent-border bg-elevated text-ink ring-1 ring-accent/25'
                : 'border-line bg-surface/80 text-ink-secondary hover:border-line-strong hover:bg-elevated hover:text-ink'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3 shrink-0 text-ink-muted" />
            <span className="font-brand text-[11px] font-bold tracking-tight">
              NavEasy
            </span>
            <ChevronDown
              className={`h-3 w-3 shrink-0 text-ink-muted transition-transform duration-150 ${
                brandMenuOpen ? 'rotate-180 text-ink' : ''
              }`}
            />
            {(updateState.status === 'available' ||
              updateState.status === 'downloading' ||
              updateState.status === 'downloaded') && (
              <span
                data-update-dot="true"
                className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-ok-solid ring-2 ring-canvas"
                aria-hidden="true"
              />
            )}
          </button>

          {brandMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setMenuOpen(false)}
              />
              <div className="surface-popover absolute right-0 top-9 z-50 w-72 overflow-hidden rounded-xl border border-line-strong bg-surface">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
                <div className="flex items-center gap-2.5">
                  <BrandMark size="sm" />
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-brand text-xs font-bold tracking-tight text-ink">
                        NavEasy
                      </span>
                      <span className="rounded border border-line bg-canvas px-1 py-[1px] font-mono text-[8.5px] font-medium uppercase tracking-[0.14em] text-ink-muted">
                        by Teltech
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-ink-muted">
                      v{appVersion}
                    </div>
                  </div>
                </div>
                {(updateState.status === 'downloaded' ||
                  updateState.status === 'available') && (
                  <span className="rounded-md border border-ok-border bg-ok-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ok">
                    v{updateState.availableVersion} nova
                  </span>
                )}
              </div>

              {/* Auto-Update Status & Action */}
              <div
                data-update-section="true"
                className="border-b border-line px-2.5 py-2"
              >
                {updateState.status === 'downloaded' ||
                updateState.status === 'available' ? (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      data-update-action="install"
                      onClick={() => {
                        setMenuOpen(false);
                        onInstallUpdate();
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-fg transition hover:bg-accent-hover active:scale-[0.99]"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      {updateState.status === 'downloaded'
                        ? `Reiniciar e atualizar para v${updateState.availableVersion}`
                        : `Atualizar para v${updateState.availableVersion}`}
                    </button>
                    <p className="px-0.5 text-center text-[10px] text-ink-muted">
                      Download diferencial validado via SHA-512.
                    </p>
                  </div>
                ) : updateState.status === 'downloading' ? (
                  <button
                    type="button"
                    data-update-action="resume-animation"
                    onClick={() => {
                      setMenuOpen(false);
                      onInstallUpdate();
                    }}
                    className="w-full space-y-1.5 rounded-lg bg-canvas px-2.5 py-2 text-left transition hover:bg-elevated"
                  >
                    <div className="flex items-center justify-between text-[11px] font-medium text-ink">
                      <span className="flex items-center gap-1.5">
                        <Download className="h-3.5 w-3.5 animate-pulse text-ok" />
                        Baixando v{updateState.availableVersion ?? 'nova'}...
                      </span>
                      <span className="font-mono text-[10px] text-ink-muted">
                        {updateState.downloadPercent ?? 0}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-elevated">
                      <div
                        className="h-full rounded-full bg-accent transition-all duration-200"
                        style={{
                          width: `${Math.max(4, updateState.downloadPercent ?? 0)}%`,
                        }}
                      />
                    </div>
                  </button>
                ) : updateState.status === 'checking' ? (
                  <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] text-ink-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                    <span>Verificando atualizações...</span>
                  </div>
                ) : updateState.status === 'unsupported' ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[10px] text-ink-muted">
                    <span>Atualizações automáticas</span>
                    <span className="font-mono text-[9.5px] opacity-80">
                      Ativo no .exe
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {updateState.status === 'not-available' && (
                      <div className="flex items-center gap-1.5 px-2 text-[10.5px] text-ok">
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                        <span>Você já está na versão mais recente.</span>
                      </div>
                    )}
                    {updateState.status === 'error' && updateState.error && (
                      <div className="flex items-start gap-1.5 px-2 text-[10.5px] text-err">
                        <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                        <span className="line-clamp-2">{updateState.error}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      data-update-action="check"
                      onClick={() => onCheckForUpdates()}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-ink-secondary transition hover:bg-elevated hover:text-ink"
                    >
                      <span className="flex items-center gap-2">
                        <RefreshCw className="h-3.5 w-3.5 text-ink-muted" />
                        {updateState.status === 'error'
                          ? 'Tentar verificar novamente'
                          : 'Verificar atualizações'}
                      </span>
                      <span className="font-mono text-[10px] text-ink-subtle">
                        GitHub
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {/* Quick Tools (Site as App + NavEasy Remote) */}
              <div className="space-y-0.5 border-b border-line p-2">
                <button
                  type="button"
                  data-brand-menu-action="webapps"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenWebApps();
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-elevated"
                >
                  <div className="flex items-center gap-2">
                    <AppWindow className="h-3.5 w-3.5 text-accent-text" />
                    <div>
                      <div className="text-xs font-medium text-ink">
                        Aplicativos Web
                      </div>
                      <div className="text-[10px] text-ink-muted">
                        Instalar site como app &amp; Meus Apps
                      </div>
                    </div>
                  </div>
                  {installedAppsCount > 0 && (
                    <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-text">
                      {installedAppsCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  data-brand-menu-action="passwords"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenPasswords();
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-elevated"
                >
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-3.5 w-3.5 text-accent-text" />
                    <div>
                      <div className="text-xs font-medium text-ink">
                        Senhas Salvas
                      </div>
                      <div className="text-[10px] text-ink-muted">
                        Cofre criptografado &amp; preenchimento automático
                      </div>
                    </div>
                  </div>
                  {savedPasswordsCount > 0 && (
                    <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-text">
                      {savedPasswordsCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  data-brand-menu-action="remote"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenRemoteAccess();
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-elevated"
                >
                  <div className="flex items-center gap-2">
                    <Radio
                      className={`h-3.5 w-3.5 ${
                        remoteActiveSessions > 0
                          ? 'text-warn'
                          : remoteOnline
                            ? 'text-ok'
                            : 'text-ink-muted'
                      }`}
                    />
                    <div>
                      <div className="text-xs font-medium text-ink">
                        Acesso Remoto
                      </div>
                      <div className="text-[10px] text-ink-muted">
                        Controlar PC inteiro (sem supervisão)
                      </div>
                    </div>
                  </div>
                  {remoteActiveSessions > 0 ? (
                    <span className="rounded bg-warn-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-warn">
                      {remoteActiveSessions} ativo
                    </span>
                  ) : remoteOnline ? (
                    <span className="h-2 w-2 rounded-full bg-ok" title="Online" />
                  ) : null}
                </button>
              </div>

              {/* Theme Switcher (Teltech Obsidiana Dark / Teltech Alabastro Light) */}
              <div className="border-b border-line p-2.5">
                <div className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Aparência
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-canvas p-1">
                  <button
                    type="button"
                    data-theme-option="dark"
                    onClick={() => onUpdatePreferences({ theme: 'dark' })}
                    className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                      !isLight
                        ? 'bg-surface text-ink surface-card border border-line'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5" />
                    Escuro
                  </button>
                  <button
                    type="button"
                    data-theme-option="light"
                    onClick={() => onUpdatePreferences({ theme: 'light' })}
                    className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                      isLight
                        ? 'bg-surface text-ink surface-card border border-line'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <Sun className="h-3.5 w-3.5" />
                    Claro
                  </button>
                </div>
              </div>

              {/* Startup Splash Settings */}
              <div className="space-y-0.5 p-2">
                <div className="mb-1 px-1.5 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Inicialização
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onUpdatePreferences({
                      splashEnabled: !preferences.splashEnabled,
                    })
                  }
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-elevated"
                >
                  <div>
                    <div className="text-xs font-medium text-ink">
                      Animação ao abrir
                    </div>
                    <div className="text-[10px] text-ink-muted">
                      Exibir abertura do NavEasy
                    </div>
                  </div>
                  <span
                    className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition ${
                      preferences.splashEnabled ? 'bg-accent' : 'bg-line-strong'
                    }`}
                  >
                    <span
                      className={`h-3 w-3 rounded-full transition-transform ${
                        preferences.splashEnabled
                          ? 'translate-x-3 bg-accent-fg'
                          : 'translate-x-0 bg-white'
                      }`}
                    />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onUpdatePreferences({
                      splashSound: !preferences.splashSound,
                    })
                  }
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-elevated"
                >
                  <div className="flex items-center gap-2">
                    {preferences.splashSound ? (
                      <Volume2 className="h-3.5 w-3.5 text-ink-secondary" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5 text-ink-subtle" />
                    )}
                    <div>
                      <div className="text-xs font-medium text-ink">
                        Som de abertura
                      </div>
                      <div className="text-[10px] text-ink-muted">
                        Acorde sutil ao iniciar
                      </div>
                    </div>
                  </div>
                  <span
                    className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition ${
                      preferences.splashSound ? 'bg-accent' : 'bg-line-strong'
                    }`}
                  >
                    <span
                      className={`h-3 w-3 rounded-full transition-transform ${
                        preferences.splashSound
                          ? 'translate-x-3 bg-accent-fg'
                          : 'translate-x-0 bg-white'
                      }`}
                    />
                  </span>
                </button>
              </div>

              <div className="border-t border-line p-2">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onReplaySplash();
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:bg-elevated hover:text-ink"
                >
                  <Play className="h-3 w-3 fill-current" />
                  Rever animação agora
                </button>
              </div>
              </div>
            </>
          )}
        </div>

        {/* Quick 1-click Dark / Light theme toggle */}
        <button
          type="button"
          data-theme-toggle="true"
          onClick={() =>
            onUpdatePreferences({ theme: isLight ? 'dark' : 'light' })
          }
          title={
            isLight
              ? 'Mudar para tema escuro (Teltech Obsidiana)'
              : 'Mudar para tema claro (Teltech Alabastro)'
          }
          aria-label={isLight ? 'Ativar tema escuro' : 'Ativar tema claro'}
          className="app-no-drag mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-muted transition hover:bg-elevated hover:text-ink"
        >
          {isLight ? (
            <Moon className="h-3.5 w-3.5" />
          ) : (
            <Sun className="h-3.5 w-3.5" />
          )}
        </button>

        {/* Frameless Window Controls */}
        <div className="app-no-drag flex h-full shrink-0 items-stretch">
          <button
            type="button"
            onClick={onMinimizeWindow}
            title="Minimizar"
            aria-label="Minimizar janela"
            data-window-control="minimize"
            className="flex h-full w-11 items-center justify-center text-ink-muted transition hover:bg-elevated hover:text-ink"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleMaximizeWindow}
            title={windowState.isMaximized ? 'Restaurar' : 'Maximizar'}
            aria-label={
              windowState.isMaximized ? 'Restaurar janela' : 'Maximizar janela'
            }
            data-window-control="maximize"
            className="flex h-full w-11 items-center justify-center text-ink-muted transition hover:bg-elevated hover:text-ink"
          >
            {windowState.isMaximized ? (
              <Copy className="h-3 w-3 rotate-90" />
            ) : (
              <Square className="h-3 w-3" />
            )}
          </button>

          <button
            type="button"
            onClick={onCloseWindow}
            title="Fechar"
            aria-label="Fechar janela"
            data-window-control="close"
            className="flex h-full w-11 items-center justify-center text-ink-muted transition hover:bg-err-solid hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </nav>
  );
};
