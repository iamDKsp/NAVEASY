import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  Globe,
  Grid2x2,
  LayoutGrid,
  Lock,
  Plus,
  Star,
  Terminal,
  X,
} from 'lucide-react';
import type { BookmarkItem, CreateBookmarkInput } from '@shared/types';
import {
  getBookmarkDisplayMeta,
  resolveBookmarkFaviconSrc,
  resolveBookmarkThumbnailSrc,
} from '../utils/bookmarkVisuals';

export type BookmarksViewMode = 'preview' | 'icons';

const VIEW_MODE_STORAGE_KEY = 'naveasy:start-bookmarks-view:v1';

function loadSavedViewMode(): BookmarksViewMode {
  try {
    const raw = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return raw === 'icons' ? 'icons' : 'preview';
  } catch {
    return 'preview';
  }
}

export interface StartBookmarksDrawerProps {
  bookmarks: BookmarkItem[];
  expanded: boolean;
  isCleanStartPage: boolean;
  theme: 'dark' | 'light';
  onToggleExpanded: () => void;
  onNavigate: (url: string) => void;
  onAddBookmark: (input: CreateBookmarkInput) => Promise<BookmarkItem | null>;
  onRemoveBookmark: (id: string) => void;
}

interface SiteFaviconBadgeProps {
  item: BookmarkItem;
  size: 'xs' | 'sm' | 'md' | 'lg';
  theme: 'dark' | 'light';
  broken: boolean;
  onError: () => void;
}

const SiteFaviconGlyph: React.FC<SiteFaviconBadgeProps> = ({
  item,
  size,
  theme,
  broken,
  onError,
}) => {
  const faviconSrc = broken ? null : resolveBookmarkFaviconSrc(item);
  const meta = useMemo(() => getBookmarkDisplayMeta(item), [item]);

  const imgDim =
    size === 'xs'
      ? 'h-3.5 w-3.5'
      : size === 'sm'
        ? 'h-4 w-4'
        : size === 'md'
          ? 'h-5 w-5'
          : 'h-6 w-6';

  if (faviconSrc) {
    return (
      <img
        src={faviconSrc}
        alt=""
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={onError}
        className={`${imgDim} bookmark-favicon-img shrink-0 rounded-[4px] object-contain transition-opacity duration-200`}
      />
    );
  }

  if (meta.isLocalhost) {
    if (size === 'lg' && meta.port) {
      return (
        <span className="flex flex-col items-center justify-center leading-none">
          <Terminal className="h-3.5 w-3.5 text-ok" />
          <span className="mt-0.5 font-mono text-[8.5px] font-semibold tracking-tight text-ink-secondary">
            :{meta.port}
          </span>
        </span>
      );
    }
    return (
      <Terminal
        className={`${
          size === 'xs'
            ? 'h-3 w-3'
            : size === 'sm'
              ? 'h-3.5 w-3.5'
              : 'h-4 w-4'
        } shrink-0 text-ok`}
      />
    );
  }

  const monoText =
    size === 'xs'
      ? 'text-[9px]'
      : size === 'sm'
        ? 'text-[10px]'
        : size === 'md'
          ? 'text-[11px]'
          : 'text-[13px]';

  const tintColor =
    theme === 'light'
      ? `hsl(${meta.accentHue}, 46%, 34%)`
      : `hsl(${meta.accentHue}, 64%, 76%)`;

  return (
    <span
      style={{ color: tintColor }}
      className={`font-brand font-bold tracking-tight select-none ${monoText}`}
    >
      {meta.monogram}
    </span>
  );
};

export const StartBookmarksDrawer: React.FC<StartBookmarksDrawerProps> = ({
  bookmarks,
  expanded,
  isCleanStartPage,
  theme,
  onToggleExpanded,
  onNavigate,
  onAddBookmark,
  onRemoveBookmark,
}) => {
  const [viewMode, setViewMode] = useState<BookmarksViewMode>(loadSavedViewMode);
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [brokenIcons, setBrokenIcons] = useState<Set<string>>(() => new Set());
  const [brokenThumbs, setBrokenThumbs] = useState<Set<string>>(() => new Set());
  const [revealCycle, setRevealCycle] = useState(0);
  const labelInputRef = useRef<HTMLInputElement>(null);

  // Trigger a fresh staggered card animation each time the drawer expands
  useEffect(() => {
    if (expanded) {
      setRevealCycle((c) => c + 1);
    } else {
      setAdding(false);
    }
  }, [expanded]);

  useEffect(() => {
    if (adding) {
      window.requestAnimationFrame(() => {
        labelInputRef.current?.focus();
      });
    }
  }, [adding]);

  // Clear broken-image cache whenever a bookmark receives an updated icon/thumbnail
  useEffect(() => {
    setBrokenIcons((prev) => (prev.size > 0 ? new Set() : prev));
    setBrokenThumbs((prev) => (prev.size > 0 ? new Set() : prev));
  }, [bookmarks]);

  const handleChangeViewMode = (mode: BookmarksViewMode) => {
    setViewMode(mode);
    setRevealCycle((c) => c + 1);
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleSaveBookmark = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim();
    const url = newUrl.trim();
    if (!label || !url || saving) return;
    setSaving(true);
    try {
      const created = await onAddBookmark({ label, url });
      if (created) {
        setNewLabel('');
        setNewUrl('');
        setAdding(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const maxMiniIcons = isCleanStartPage ? 6 : 5;
  const visibleMiniBookmarks = bookmarks.slice(0, maxMiniIcons);
  const hiddenMiniCount = Math.max(0, bookmarks.length - maxMiniIcons);

  return (
    <div
      data-start-bookmarks="true"
      data-bookmarks-expanded={expanded ? 'true' : 'false'}
      className={`w-full border-t border-line/75 transition-all duration-300 ${
        isCleanStartPage ? 'mt-3.5 pt-3' : 'mt-5 pt-3.5'
      }`}
    >
      {/* Top Bar: Minimized Dock Strip (collapsed) OR Rich Header Controls (expanded) */}
      <div className="flex items-center justify-between gap-2">
        {!expanded ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {visibleMiniBookmarks.length > 0 ? (
              <>
                <div
                  data-bookmarks-mini-dock="true"
                  className="flex min-w-0 items-center gap-1.5"
                >
                  {visibleMiniBookmarks.map((item, idx) => {
                    const iconKey = `${item.id}:${resolveBookmarkFaviconSrc(item) ?? ''}`;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-bookmark-mini-item={item.id}
                        onClick={() => onNavigate(item.url)}
                        title={`${item.label}\n${item.url}`}
                        aria-label={`Abrir ${item.label}`}
                        className="bookmark-mini-chip group/mini relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line/90 bg-surface/85 transition-all duration-200 hover:-translate-y-0.5 hover:scale-105 hover:border-line-strong hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                      >
                        <SiteFaviconGlyph
                          item={item}
                          size="sm"
                          theme={theme}
                          broken={brokenIcons.has(iconKey)}
                          onError={() =>
                            setBrokenIcons((prev) => {
                              const next = new Set(prev);
                              next.add(iconKey);
                              return next;
                            })
                          }
                        />
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute bottom-[calc(100%+7px)] z-30 max-w-[160px] truncate rounded-md border border-line-strong bg-surface px-2 py-0.5 text-[10px] font-medium text-ink opacity-0 shadow-md transition-all duration-150 translate-y-1 group-hover/mini:translate-y-0 group-hover/mini:opacity-100 ${
                            idx === 0 ? 'left-0' : 'left-1/2 -translate-x-1/2'
                          }`}
                        >
                          {item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {hiddenMiniCount > 0 && (
                  <button
                    type="button"
                    onClick={onToggleExpanded}
                    title={`Ver mais ${hiddenMiniCount} favorito(s)`}
                    className="flex h-7 shrink-0 items-center justify-center rounded-lg border border-line/80 bg-surface/65 px-2 font-mono text-[10px] font-medium text-ink-muted transition hover:border-line-strong hover:bg-elevated hover:text-ink"
                  >
                    +{hiddenMiniCount}
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={onToggleExpanded}
                className="flex items-center gap-1.5 text-[11px] text-ink-muted transition hover:text-ink"
              >
                <Star className="h-3.5 w-3.5 text-ink-subtle" />
                <span>Adicionar favoritos</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold tracking-tight text-ink">
              <Star className="h-3.5 w-3.5 text-warn" fill="currentColor" />
              Favoritos
            </span>
            <span className="rounded-full border border-line bg-surface/80 px-1.5 py-[1px] font-mono text-[10px] font-medium text-ink-muted">
              {bookmarks.length}
            </span>
          </div>
        )}

        {/* Right Controls: View Switcher + Add (when expanded) + Expand/Collapse Arrow */}
        <div className="flex shrink-0 items-center gap-1">
          {expanded && (
            <>
              {/* Segmented Preview / Icons Mode Switcher */}
              <div
                role="tablist"
                aria-label="Modo de visualização dos favoritos"
                className="flex items-center rounded-lg border border-line/85 bg-canvas/75 p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'preview'}
                  data-bookmarks-view="preview"
                  onClick={() => handleChangeViewMode('preview')}
                  title="Visualizar com prévia da tela + logo (estilo Chrome)"
                  className={`flex h-6 items-center gap-1 rounded-md px-2 text-[10.5px] font-medium transition ${
                    viewMode === 'preview'
                      ? 'bg-accent-soft text-accent-text'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <LayoutGrid className="h-3 w-3" />
                  <span className="hidden sm:inline">Tela</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'icons'}
                  data-bookmarks-view="icons"
                  onClick={() => handleChangeViewMode('icons')}
                  title="Visualizar grade compacta de logos"
                  className={`flex h-6 items-center gap-1 rounded-md px-2 text-[10.5px] font-medium transition ${
                    viewMode === 'icons'
                      ? 'bg-accent-soft text-accent-text'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Grid2x2 className="h-3 w-3" />
                  <span className="hidden sm:inline">Ícones</span>
                </button>
              </div>

              <button
                type="button"
                data-bookmarks-add-btn="true"
                onClick={() => setAdding((v) => !v)}
                className={`flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition ${
                  adding
                    ? 'border-accent-border bg-accent-soft text-accent-text'
                    : 'border-line/80 bg-surface/75 text-ink-secondary hover:border-line-strong hover:bg-elevated hover:text-ink'
                }`}
              >
                <Plus
                  className={`h-3 w-3 transition-transform duration-200 ${
                    adding ? 'rotate-45' : ''
                  }`}
                />
                <span>Adicionar</span>
              </button>
            </>
          )}

          {/* Unmistakable Expand / Collapse Arrow Trigger */}
          <button
            type="button"
            data-bookmarks-toggle="true"
            aria-expanded={expanded}
            aria-label={
              expanded ? 'Minimizar sites favoritados' : 'Expandir sites favoritados'
            }
            title={
              expanded
                ? 'Minimizar sites favoritados'
                : 'Expandir sites favoritados'
            }
            onClick={onToggleExpanded}
            className={`group/toggle flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
              expanded
                ? 'border-line-strong bg-elevated/90 text-ink hover:bg-elevated'
                : 'border-line bg-surface/85 text-ink-secondary hover:border-line-strong hover:bg-elevated hover:text-ink'
            }`}
          >
            {!expanded && (
              <>
                <span className={isCleanStartPage ? '' : 'hidden sm:inline'}>
                  Favoritos
                </span>
                {bookmarks.length > 0 && (
                  <span className="rounded bg-accent-soft px-1 py-[0.5px] font-mono text-[9.5px] font-semibold text-accent-text">
                    {bookmarks.length}
                  </span>
                )}
              </>
            )}
            <ChevronDown
              className={`h-3.5 w-3.5 text-ink-muted transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/toggle:text-ink ${
                expanded
                  ? 'rotate-180 group-hover/toggle:-translate-y-[1px]'
                  : 'rotate-0 group-hover/toggle:translate-y-[1.5px]'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Smooth Accordion Drawer (CSS Grid 0fr -> 1fr) */}
      <div
        className={`bookmarks-drawer-shell ${expanded ? 'is-expanded' : ''}`}
        aria-hidden={!expanded}
      >
        <div className="bookmarks-drawer-inner">
          <div className="pt-3">
            {/* Animated Inline Add Bookmark Form */}
            <div
              className={`bookmarks-form-shell ${adding ? 'is-open' : ''}`}
              aria-hidden={!adding}
            >
              <div className="bookmarks-drawer-inner">
                <form
                  onSubmit={handleSaveBookmark}
                  className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-line-strong/85 bg-surface/95 p-2.5 text-left"
                >
                  <input
                    ref={labelInputRef}
                    type="text"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="Nome (ex: Teltech Ledger)"
                    tabIndex={adding ? 0 : -1}
                    className="min-w-[120px] flex-1 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newUrl}
                    onChange={(e) => setNewUrl(e.target.value)}
                    placeholder="https://site.com ou localhost:3000"
                    tabIndex={adding ? 0 : -1}
                    className="min-w-[155px] flex-1 rounded-lg border border-line bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={saving || !newLabel.trim() || !newUrl.trim()}
                    tabIndex={adding ? 0 : -1}
                    className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-fg transition hover:bg-accent-hover disabled:opacity-45"
                  >
                    Salvar
                  </button>
                </form>
              </div>
            </div>

            {bookmarks.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-surface/50 px-4 py-6 text-center">
                <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-ink-muted">
                  <Globe className="h-4 w-4" />
                </div>
                <p className="text-xs font-medium text-ink">
                  Nenhum site favoritado ainda
                </p>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  Clique em &ldquo;+ Adicionar&rdquo; ou use a estrela na barra de endereço.
                </p>
              </div>
            ) : viewMode === 'preview' ? (
              /* Chrome-Style Visual Screen + Site Logo Cards */
              <div
                key={`preview-${revealCycle}`}
                data-bookmarks-grid="preview"
                className="grid max-h-[404px] grid-cols-1 gap-2.5 overflow-y-auto px-0.5 py-0.5 pr-1 sm:grid-cols-2"
              >
                {bookmarks.map((item, idx) => {
                  const meta = getBookmarkDisplayMeta(item);
                  const thumbSrc = resolveBookmarkThumbnailSrc(item);
                  const thumbKey = `${item.id}:${thumbSrc ?? ''}`;
                  const showThumb = Boolean(thumbSrc) && !brokenThumbs.has(thumbKey);
                  const iconKey = `${item.id}:${resolveBookmarkFaviconSrc(item) ?? ''}`;

                  const ambientGlow =
                    theme === 'light'
                      ? `radial-gradient(ellipse 85% 75% at 50% 42%, hsla(${meta.accentHue}, 52%, 52%, 0.13) 0%, transparent 74%)`
                      : `radial-gradient(ellipse 85% 75% at 50% 42%, hsla(${meta.accentHue}, 64%, 56%, 0.17) 0%, transparent 74%)`;

                  return (
                    <div
                      key={item.id}
                      data-bookmark-card={item.id}
                      style={
                        {
                          '--bm-idx': Math.min(idx, 10),
                        } as React.CSSProperties
                      }
                      className={`bookmark-card-enter surface-card group relative flex flex-col overflow-hidden rounded-xl border border-line/90 transition-all duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-lg ${
                        isCleanStartPage ? 'bg-surface/90' : 'bg-surface'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onNavigate(item.url)}
                        tabIndex={expanded ? 0 : -1}
                        className="flex min-w-0 flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40"
                      >
                        {/* Preview Screen Area (Live Screenshot OR Chrome Mini-Browser Window with Site Logo) */}
                        <div className="relative h-[84px] w-full overflow-hidden border-b border-line/70 bg-canvas">
                          {showThumb && thumbSrc ? (
                            <>
                              <img
                                src={thumbSrc}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                onError={() =>
                                  setBrokenThumbs((prev) => {
                                    const next = new Set(prev);
                                    next.add(thumbKey);
                                    return next;
                                  })
                                }
                                className="h-full w-full object-cover object-top transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.05]"
                              />
                              {/* Soft vignette & top glass hairline */}
                              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-transparent" />
                              <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-white/15" />

                              {/* Floating Site Logo Badge over the page preview */}
                              <div className="absolute bottom-2 left-2.5 flex h-7 w-7 items-center justify-center rounded-lg border border-line-strong/80 bg-surface/90 shadow-md backdrop-blur-md transition-transform duration-200 group-hover:scale-105">
                                <SiteFaviconGlyph
                                  item={item}
                                  size="sm"
                                  theme={theme}
                                  broken={brokenIcons.has(iconKey)}
                                  onError={() =>
                                    setBrokenIcons((prev) => {
                                      const next = new Set(prev);
                                      next.add(iconKey);
                                      return next;
                                    })
                                  }
                                />
                              </div>

                              {/* Clean host pill revealed gently on hover */}
                              <span className="pointer-events-none absolute left-2 top-2 max-w-[74%] truncate rounded-md border border-white/15 bg-black/55 px-1.5 py-0.5 font-mono text-[9px] text-white/90 opacity-0 backdrop-blur-md transition-opacity duration-200 group-hover:opacity-100">
                                {meta.host}
                              </span>
                            </>
                          ) : (
                            /* Styled Chrome-Like Mini Window Fallback showcasing the real Site Logo */
                            <div
                              style={{ backgroundImage: ambientGlow }}
                              className="bookmark-preview-fallback flex h-full w-full flex-col"
                            >
                              {/* Mini Browser Chrome Bar */}
                              <div className="flex h-5 shrink-0 items-center gap-1.5 border-b border-line/55 bg-surface/60 px-2">
                                <div className="flex shrink-0 items-center gap-1">
                                  <span className="h-1.5 w-1.5 rounded-full bg-ink-subtle/45" />
                                  <span className="h-1.5 w-1.5 rounded-full bg-ink-subtle/35" />
                                  <span className="h-1.5 w-1.5 rounded-full bg-ink-subtle/25" />
                                </div>
                                <div className="flex min-w-0 flex-1 items-center gap-1 rounded bg-canvas/65 px-1.5 py-[1px]">
                                  {meta.isHttps && (
                                    <Lock className="h-2 w-2 shrink-0 text-ok/85" />
                                  )}
                                  <span className="truncate font-mono text-[8.5px] text-ink-muted">
                                    {meta.host}
                                    {meta.pathSummary}
                                  </span>
                                </div>
                              </div>

                              {/* Centered Elevated Site Logo Pedestal */}
                              <div className="relative flex flex-1 items-center justify-center">
                                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-line-strong/85 bg-elevated/95 shadow-md backdrop-blur-md transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-0.5 group-hover:scale-110">
                                  <SiteFaviconGlyph
                                    item={item}
                                    size="lg"
                                    theme={theme}
                                    broken={brokenIcons.has(iconKey)}
                                    onError={() =>
                                      setBrokenIcons((prev) => {
                                        const next = new Set(prev);
                                        next.add(iconKey);
                                        return next;
                                      })
                                    }
                                  />
                                </div>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Card Footer Info */}
                        <div className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            {!showThumb && (
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  meta.isLocalhost
                                    ? 'bg-ok-solid'
                                    : meta.isHttps
                                      ? 'bg-ink-muted/70'
                                      : 'bg-warn-solid'
                                }`}
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[12px] font-semibold leading-tight text-ink">
                                {item.label}
                              </div>
                              <div className="mt-0.5 truncate font-mono text-[10px] leading-tight text-ink-muted">
                                {item.desc || `${meta.host}${meta.pathSummary}`}
                              </div>
                            </div>
                          </div>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-ink-subtle transition-all duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink" />
                        </div>
                      </button>

                      {/* Floating Hover Remove Action */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveBookmark(item.id);
                        }}
                        tabIndex={expanded ? 0 : -1}
                        title={`Remover ${item.label}`}
                        aria-label={`Remover ${item.label}`}
                        className="absolute right-1.5 top-1.5 z-20 flex h-6 w-6 items-center justify-center rounded-full border border-line/80 bg-canvas/85 text-ink-muted opacity-0 backdrop-blur-md transition-all duration-150 scale-90 group-hover:scale-100 group-hover:opacity-100 focus-visible:scale-100 focus-visible:opacity-100 hover:border-err-border hover:bg-err-bg hover:text-err"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Chrome Speed-Dial Compact Icon Tiles */
              <div
                key={`icons-${revealCycle}`}
                data-bookmarks-grid="icons"
                className="grid max-h-[320px] grid-cols-3 gap-2 overflow-y-auto px-0.5 py-0.5 pr-1 sm:grid-cols-4"
              >
                {bookmarks.map((item, idx) => {
                  const meta = getBookmarkDisplayMeta(item);
                  const iconKey = `${item.id}:${resolveBookmarkFaviconSrc(item) ?? ''}`;
                  return (
                    <div
                      key={item.id}
                      data-bookmark-card={item.id}
                      style={
                        {
                          '--bm-idx': Math.min(idx, 12),
                        } as React.CSSProperties
                      }
                      className="bookmark-card-enter group relative flex flex-col items-center rounded-xl border border-line/70 bg-surface/75 transition-all duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:bg-surface-alt/90"
                    >
                      <button
                        type="button"
                        onClick={() => onNavigate(item.url)}
                        tabIndex={expanded ? 0 : -1}
                        title={`${item.label}\n${item.url}`}
                        className="flex w-full flex-col items-center px-2 py-3 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 rounded-xl"
                      >
                        <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line-strong/80 bg-elevated/90 shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-110">
                          <SiteFaviconGlyph
                            item={item}
                            size="lg"
                            theme={theme}
                            broken={brokenIcons.has(iconKey)}
                            onError={() =>
                              setBrokenIcons((prev) => {
                                const next = new Set(prev);
                                next.add(iconKey);
                                return next;
                              })
                            }
                          />
                        </div>
                        <span className="mt-2 w-full truncate text-[11px] font-medium text-ink">
                          {item.label}
                        </span>
                        <span className="mt-0.5 w-full truncate font-mono text-[9.5px] text-ink-muted">
                          {meta.host}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveBookmark(item.id);
                        }}
                        tabIndex={expanded ? 0 : -1}
                        title={`Remover ${item.label}`}
                        aria-label={`Remover ${item.label}`}
                        className="absolute right-1 top-1 z-20 flex h-5 w-5 items-center justify-center rounded-full border border-line/75 bg-canvas/85 text-ink-muted opacity-0 transition-all duration-150 scale-90 group-hover:scale-100 group-hover:opacity-100 focus-visible:scale-100 focus-visible:opacity-100 hover:border-err-border hover:bg-err-bg hover:text-err"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
