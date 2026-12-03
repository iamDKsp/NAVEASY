import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  ClipboardCopy,
  Code2,
  Columns2,
  Download,
  ExternalLink,
  GripVertical,
  Hand,
  LayoutGrid,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  Move,
  PauseCircle,
  Plus,
  RotateCcw,
  RotateCw,
  Rows2,
  Search,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Tablet,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  NETWORK_CONDITION_PRESETS,
  SEARCH_ENGINES,
  type BookmarkItem,
  type CreateBookmarkInput,
  type NetworkConditionPresetId,
  type Profile,
  type ScreenshotMode,
  type SearchEngineId,
  type SecurityAuditReport,
  type TowerViewMode,
  type ViewportBoundsRect,
  type ViewportState,
} from '@shared/types';
import { getGradeStyles, parseUrlSummary } from '../utils/format';
import {
  DOCK_GAP,
  MAX_VIEWPORT_LOGICAL_SIZE,
  MIN_VIEWPORT_LOGICAL_SIZE,
  ROW_GAP,
  STAGE_PAD,
  clampLogicalDimension,
  computeArrangeLayout,
  computeMagneticMove,
  computeMagneticResize,
  placeNewBox,
  type DockRelation,
  type LayoutBox,
  type Point,
  type QuickArrangePreset,
  type SnapGuide,
} from '../utils/viewportLayout';
import { BrandMark } from './BrandMark';
import { DarkSelect } from './DarkSelect';
import { TeltechTowerView } from '../tower/TeltechTowerView';

export type StageZoomMode = 'auto' | number;

const CARD_BEZEL_W = 18; // p-2 (16px) + border-x (2px)
const CARD_HEADER_H = 36; // h-9
const CARD_BEZEL_H = 18; // p-2 (16px) + border-y (2px)
const CARD_CHROME_H = CARD_HEADER_H + CARD_BEZEL_H; // 54px
const MIN_CARD_W = 200;

interface LiveDragState {
  id: string;
  x: number;
  y: number;
  dockedTo: DockRelation | null;
  altBypass: boolean;
}

interface LiveResizeState {
  id: string;
  cardWidth: number;
  cardHeight: number;
  logicalWidth: number;
  logicalHeight: number;
  altBypass: boolean;
}

export interface ViewportStageProps {
  activeTabId: string | null;
  viewports: ViewportState[];
  activeViewportId: string | null;
  profiles: Profile[];
  bookmarks: BookmarkItem[];
  searchEngine: SearchEngineId;
  viewsSuspended: boolean;
  isElectronBridge: boolean;
  securityReports: Record<string, SecurityAuditReport>;
  stageZoom: StageZoomMode;
  networkCondition: NetworkConditionPresetId;
  cacheDisabled: boolean;
  chromeCollapsed: boolean;
  layoutVersion: string;
  towerMode: TowerViewMode;
  theme: 'dark' | 'light';
  onTowerModeChange: (mode: TowerViewMode) => void;
  onChangeStageZoom: (zoom: StageZoomMode) => void;
  onSelectViewport: (viewportId: string) => void;
  onReloadViewport: (viewportId: string) => void;
  onStopViewport: (viewportId: string) => void;
  onGoBackViewport: (viewportId: string) => void;
  onRotateViewport: (viewportId: string) => void;
  onEditViewport: (viewport: ViewportState) => void;
  onResizeViewport: (
    viewport: ViewportState,
    width: number,
    height: number,
  ) => void;
  onSetViewportProfile: (viewportId: string, profileId: string) => void;
  onSetViewportFluidMode: (viewportId: string, fluidMode: boolean) => void;
  onCaptureScreenshot: (viewportId: string, mode: ScreenshotMode) => void;
  onToggleDevTools: (viewport: ViewportState) => void;
  onCloseViewport: (viewportId: string) => void;
  onNavigateViewport: (url: string, viewportId: string) => void;
  onChangeSearchEngine: (engine: SearchEngineId) => void;
  onAddBookmark: (input: CreateBookmarkInput) => Promise<BookmarkItem | null>;
  onRemoveBookmark: (id: string) => void;
  onInspectSecurity: (viewportId: string) => void;
  onBoundsChange: (bounds: ViewportBoundsRect[]) => void;
  onOverlayChange: (overlayId: string, open: boolean) => void;
}

function PresetIcon({ preset }: { preset: ViewportState['preset'] }) {
  switch (preset) {
    case 'mobile':
      return <Smartphone className="h-3.5 w-3.5 text-ink-muted" />;
    case 'tablet':
      return <Tablet className="h-3.5 w-3.5 text-ink-muted" />;
    case 'desktop':
      return <Monitor className="h-3.5 w-3.5 text-ink-muted" />;
    default:
      return <SlidersHorizontal className="h-3.5 w-3.5 text-ink-muted" />;
  }
}

function getCardMetrics(logicalW: number, logicalH: number, scale: number) {
  const slotW = Math.round(logicalW * scale);
  const slotH = Math.round(logicalH * scale);
  const cardW = Math.max(slotW + CARD_BEZEL_W, MIN_CARD_W);
  const cardH = slotH + CARD_CHROME_H;
  return { slotW, slotH, cardW, cardH };
}

export const ViewportStage: React.FC<ViewportStageProps> = ({
  activeTabId,
  viewports,
  activeViewportId,
  profiles,
  bookmarks,
  searchEngine,
  viewsSuspended,
  isElectronBridge,
  securityReports,
  stageZoom,
  networkCondition,
  cacheDisabled,
  chromeCollapsed,
  layoutVersion,
  towerMode,
  theme,
  onTowerModeChange,
  onChangeStageZoom,
  onSelectViewport,
  onReloadViewport,
  onStopViewport,
  onGoBackViewport,
  onRotateViewport,
  onEditViewport,
  onResizeViewport,
  onSetViewportProfile,
  onSetViewportFluidMode,
  onCaptureScreenshot,
  onToggleDevTools,
  onCloseViewport,
  onNavigateViewport,
  onChangeSearchEngine,
  onAddBookmark,
  onRemoveBookmark,
  onInspectSecurity,
  onBoundsChange,
  onOverlayChange,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const slotRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const rafIdRef = useRef<number | null>(null);
  const lastSerializedRef = useRef<string>('');
  const activeInteractionCleanupRef = useRef<(() => void) | null>(null);

  const [stageSize, setStageSize] = useState({ width: 1200, height: 640 });
  const [screenshotMenuVpId, setScreenshotMenuVpId] = useState<string | null>(
    null,
  );
  const [addingBookmarkVpId, setAddingBookmarkVpId] = useState<string | null>(
    null,
  );
  const [newBmLabel, setNewBmLabel] = useState('');
  const [newBmUrl, setNewBmUrl] = useState('');
  const [startSearchInputs, setStartSearchInputs] = useState<
    Record<string, string>
  >({});

  // Per-tab container positioning, quick-arrange preset, and scale lock
  const tabKey = activeTabId ?? 'default';
  const [positionsByTab, setPositionsByTab] = useState<
    Record<string, Record<string, Point>>
  >({});
  const [presetByTab, setPresetByTab] = useState<
    Record<string, QuickArrangePreset>
  >({});
  const [lockedScaleByTab, setLockedScaleByTab] = useState<
    Record<string, number | null>
  >({});

  // Live interactive drag / mold state + magnetic precision guides
  const [liveDrag, setLiveDrag] = useState<LiveDragState | null>(null);
  const [liveResize, setLiveResize] = useState<LiveResizeState | null>(null);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);

  const isInteracting = liveDrag !== null || liveResize !== null;
  const customPositions = positionsByTab[tabKey] ?? {};
  const hasCustomPositions = Object.keys(customPositions).length > 0;
  const arrangePreset: QuickArrangePreset = presetByTab[tabKey] ?? 'row';
  const lockedScale = lockedScaleByTab[tabKey] ?? null;

  const openScreenshotMenu = useCallback(
    (vpId: string | null) => {
      setScreenshotMenuVpId(vpId);
      onOverlayChange('screenshot-menu', vpId !== null);
    },
    [onOverlayChange],
  );

  useEffect(() => {
    return () => {
      activeInteractionCleanupRef.current?.();
      activeInteractionCleanupRef.current = null;
      onOverlayChange('screenshot-menu', false);
      onOverlayChange('viewport-arrange', false);
    };
  }, [onOverlayChange]);

  useEffect(() => {
    lastSerializedRef.current = '';
  }, [activeTabId]);

  const isSingleDesktop =
    viewports.length === 1 && viewports[0].preset === 'desktop';
  const singleDesktopFluid =
    isSingleDesktop && viewports[0].fluidMode !== false;

  const singleHasLoadedPage = Boolean(
    viewports[0]?.url && viewports[0].url.trim().length > 0,
  );
  const singleHasError = Boolean(viewports[0]?.loadFailed);

  // Keep the Start Page clean & calm when in normal single-screen fluid browsing
  const isCleanStartPage =
    singleDesktopFluid &&
    !singleHasLoadedPage &&
    !singleHasError &&
    networkCondition === 'online' &&
    !cacheDisabled &&
    stageZoom === 'auto';

  // Edge-to-edge site focus when top chrome is collapsed on a single loaded fluid page
  const isFocusSingleFluid =
    chromeCollapsed &&
    singleDesktopFluid &&
    singleHasLoadedPage &&
    !singleHasError &&
    !isInteracting;

  // Clean up stale viewport positions when viewports close or return to fluid mode
  useEffect(() => {
    if (singleDesktopFluid) {
      setPositionsByTab((prev) => {
        if (!prev[tabKey] || Object.keys(prev[tabKey]).length === 0) {
          return prev;
        }
        const next = { ...prev };
        delete next[tabKey];
        return next;
      });
      setLockedScaleByTab((prev) => {
        if (prev[tabKey] == null) return prev;
        return { ...prev, [tabKey]: null };
      });
      return;
    }

    const validIds = new Set(viewports.map((v) => v.id));
    setPositionsByTab((prev) => {
      const tabPos = prev[tabKey];
      if (!tabPos) return prev;
      let changed = false;
      const cleaned: Record<string, Point> = {};
      for (const [id, pt] of Object.entries(tabPos)) {
        if (validIds.has(id)) {
          cleaned[id] = pt;
        } else {
          changed = true;
        }
      }
      if (!changed) return prev;
      return { ...prev, [tabKey]: cleaned };
    });
  }, [singleDesktopFluid, tabKey, viewports]);

  // Clear locked scale if user explicitly changes stage zoom
  useEffect(() => {
    setLockedScaleByTab((prev) => {
      if (prev[tabKey] == null) return prev;
      return { ...prev, [tabKey]: null };
    });
  }, [stageZoom, tabKey]);

  const computedScale = useMemo(() => {
    if (singleDesktopFluid) {
      return typeof stageZoom === 'number'
        ? Number(Math.max(0.25, Math.min(2, stageZoom)).toFixed(3))
        : 1;
    }
    if (typeof stageZoom === 'number') {
      return Number(Math.max(0.25, Math.min(2, stageZoom)).toFixed(3));
    }
    if (lockedScale !== null) {
      return lockedScale;
    }

    const n = Math.max(1, viewports.length);
    const stagePadTotal = STAGE_PAD * 2;

    if (arrangePreset === 'column') {
      const availW = Math.max(240, stageSize.width - stagePadTotal - CARD_BEZEL_W);
      const availH = Math.max(
        80,
        stageSize.height -
          stagePadTotal -
          Math.max(0, n - 1) * DOCK_GAP -
          n * CARD_CHROME_H,
      );
      const maxLogicalW =
        viewports.reduce((m, v) => Math.max(m, v.width), 0) || 1440;
      const totalLogicalH =
        viewports.reduce((sum, v) => sum + v.height, 0) || 900;
      const raw = Math.min(1, availW / maxLogicalW, availH / totalLogicalH);
      return Number(Math.max(0.25, Math.min(1, raw)).toFixed(3));
    }

    if (arrangePreset === 'grid') {
      const cols = Math.min(2, n);
      const rows = Math.ceil(n / cols);
      const colWidths = new Array<number>(cols).fill(0);
      const rowHeights = new Array<number>(rows).fill(0);
      viewports.forEach((v, idx) => {
        const c = idx % cols;
        const r = Math.floor(idx / cols);
        colWidths[c] = Math.max(colWidths[c], v.width);
        rowHeights[r] = Math.max(rowHeights[r], v.height);
      });
      const totalLogicalW = colWidths.reduce((a, b) => a + b, 0) || 1440;
      const totalLogicalH = rowHeights.reduce((a, b) => a + b, 0) || 900;
      const availW = Math.max(
        240,
        stageSize.width -
          stagePadTotal -
          Math.max(0, cols - 1) * DOCK_GAP -
          cols * CARD_BEZEL_W,
      );
      const availH = Math.max(
        80,
        stageSize.height -
          stagePadTotal -
          Math.max(0, rows - 1) * DOCK_GAP -
          rows * CARD_CHROME_H,
      );
      const raw = Math.min(1, availW / totalLogicalW, availH / totalLogicalH);
      return Number(Math.max(0.25, Math.min(1, raw)).toFixed(3));
    }

    // Default 'row' side-by-side Auto-Fit (guarantees all 4 borders visible with zero cutoff)
    const gap = Math.max(0, n - 1) * ROW_GAP;
    const availW = Math.max(
      240,
      stageSize.width - stagePadTotal - gap - n * CARD_BEZEL_W,
    );
    const availH = Math.max(80, stageSize.height - stagePadTotal - CARD_CHROME_H);

    const totalLogicalW =
      viewports.reduce((sum, v) => sum + v.width, 0) || 1440;
    const maxLogicalH =
      viewports.reduce((m, v) => Math.max(m, v.height), 0) || 900;

    let raw = Math.min(1, availW / totalLogicalW, availH / maxLogicalH);

    // Account for MIN_CARD_W floor on very narrow viewports so row never overflows horizontally
    const extraMinCardW = viewports.reduce((acc, v) => {
      const naturalW = v.width * raw + CARD_BEZEL_W;
      return acc + Math.max(0, MIN_CARD_W - naturalW);
    }, 0);
    if (extraMinCardW > 0 && availW > extraMinCardW + 100) {
      raw = Math.min(raw, (availW - extraMinCardW) / totalLogicalW);
    }

    return Number(Math.max(0.25, Math.min(1, raw)).toFixed(3));
  }, [
    singleDesktopFluid,
    stageZoom,
    lockedScale,
    arrangePreset,
    viewports,
    stageSize.width,
    stageSize.height,
  ]);

  // Resolved card boxes (x, y, cardW, cardH) for Mode B arrangeable canvas
  const resolvedLayout = useMemo(() => {
    if (singleDesktopFluid) {
      return {
        positions: {} as Record<string, Point>,
        boxes: [] as LayoutBox[],
        canvasWidth: stageSize.width,
        canvasHeight: stageSize.height,
      };
    }

    const baseItems = viewports.map((vp) => {
      const m = getCardMetrics(vp.width, vp.height, computedScale);
      const isResizingThis = liveResize?.id === vp.id;
      return {
        id: vp.id,
        width: isResizingThis ? liveResize.cardWidth : m.cardW,
        height: isResizingThis ? liveResize.cardHeight : m.cardH,
      };
    });

    const autoPos = computeArrangeLayout(
      baseItems,
      stageSize.width,
      stageSize.height,
      arrangePreset,
    );

    const positions: Record<string, Point> = {};
    const placedBoxes: LayoutBox[] = [];

    if (!hasCustomPositions) {
      for (const item of baseItems) {
        const pt = autoPos[item.id] ?? { x: STAGE_PAD, y: STAGE_PAD };
        const finalPt =
          liveDrag?.id === item.id ? { x: liveDrag.x, y: liveDrag.y } : pt;
        positions[item.id] = finalPt;
        placedBoxes.push({
          id: item.id,
          x: finalPt.x,
          y: finalPt.y,
          width: item.width,
          height: item.height,
        });
      }
    } else {
      // First place viewports that already have custom positions
      for (const item of baseItems) {
        const stored = customPositions[item.id];
        if (stored) {
          const finalPt =
            liveDrag?.id === item.id ? { x: liveDrag.x, y: liveDrag.y } : stored;
          positions[item.id] = finalPt;
          placedBoxes.push({
            id: item.id,
            x: finalPt.x,
            y: finalPt.y,
            width: item.width,
            height: item.height,
          });
        }
      }
      // Dock any newly added viewports neatly next to existing boxes
      for (const item of baseItems) {
        if (!positions[item.id]) {
          const pt = placeNewBox(placedBoxes, item.width, item.height);
          const finalPt =
            liveDrag?.id === item.id ? { x: liveDrag.x, y: liveDrag.y } : pt;
          positions[item.id] = finalPt;
          placedBoxes.push({
            id: item.id,
            x: finalPt.x,
            y: finalPt.y,
            width: item.width,
            height: item.height,
          });
        }
      }
    }

    let maxRight = 0;
    let maxBottom = 0;
    for (const b of placedBoxes) {
      maxRight = Math.max(maxRight, b.x + b.width);
      maxBottom = Math.max(maxBottom, b.y + b.height);
    }

    return {
      positions,
      boxes: placedBoxes,
      canvasWidth:
        Math.ceil(maxRight + STAGE_PAD) > stageSize.width
          ? Math.ceil(maxRight + STAGE_PAD)
          : null,
      canvasHeight:
        Math.ceil(maxBottom + STAGE_PAD) > stageSize.height
          ? Math.ceil(maxBottom + STAGE_PAD)
          : null,
    };
  }, [
    singleDesktopFluid,
    viewports,
    computedScale,
    stageSize.width,
    stageSize.height,
    arrangePreset,
    hasCustomPositions,
    customPositions,
    liveDrag,
    liveResize,
  ]);

  const measureAndSync = useCallback(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const stageRect = stageEl.getBoundingClientRect();
    const innerW = Math.floor(stageEl.clientWidth || stageRect.width);
    const innerH = Math.floor(stageEl.clientHeight || stageRect.height);
    setStageSize((prev) =>
      prev.width !== innerW || prev.height !== innerH
        ? { width: innerW, height: innerH }
        : prev,
    );

    const bounds: ViewportBoundsRect[] = [];

    for (const vp of viewports) {
      const slotEl = slotRefs.current.get(vp.id);
      if (!slotEl) continue;

      const slotRect = slotEl.getBoundingClientRect();
      const clipLeft = Math.max(slotRect.left, stageRect.left, 0);
      const clipTop = Math.max(slotRect.top, stageRect.top, 0);
      const clipRight = Math.min(
        slotRect.right,
        stageRect.right,
        window.innerWidth,
      );
      const clipBottom = Math.min(
        slotRect.bottom,
        stageRect.bottom,
        window.innerHeight,
      );

      const emulateSlotSize = isSingleDesktop && vp.fluidMode !== false;
      const boxW = Math.round(vp.width * computedScale);
      const boxH = Math.round(vp.height * computedScale);

      const fullyInsideStage =
        slotRect.left >= stageRect.left - 0.5 &&
        slotRect.top >= stageRect.top - 0.5 &&
        slotRect.right <= stageRect.right + 0.5 &&
        slotRect.bottom <= stageRect.bottom + 0.5 &&
        slotRect.left >= -0.5 &&
        slotRect.top >= -0.5 &&
        slotRect.right <= window.innerWidth + 0.5 &&
        slotRect.bottom <= window.innerHeight + 0.5;

      const width =
        !emulateSlotSize && fullyInsideStage
          ? boxW
          : Math.max(0, Math.round(clipRight - clipLeft));
      const height =
        !emulateSlotSize && fullyInsideStage
          ? boxH
          : Math.max(0, Math.round(clipBottom - clipTop));

      const hasLoadedPage = Boolean(vp.url && vp.url.trim().length > 0);
      const showErrorCard = Boolean(vp.loadFailed);
      const visible =
        !viewsSuspended &&
        !isInteracting &&
        hasLoadedPage &&
        !showErrorCard &&
        width >= 8 &&
        height >= 8;

      bounds.push({
        viewportId: vp.id,
        x: Math.round(clipLeft),
        y: Math.round(clipTop),
        width,
        height,
        visible,
        zoomFactor: computedScale,
        emulateSlotSize,
      });
    }

    const serialized = JSON.stringify(bounds);
    if (serialized !== lastSerializedRef.current) {
      lastSerializedRef.current = serialized;
      onBoundsChange(bounds);
    }
  }, [
    viewports,
    viewsSuspended,
    isInteracting,
    isSingleDesktop,
    computedScale,
    onBoundsChange,
  ]);

  const scheduleSync = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      measureAndSync();
    });
  }, [measureAndSync]);

  // Smoothly track native WebContentsView bounds during the 240ms chrome collapse/expand transition
  useEffect(() => {
    lastSerializedRef.current = '';
    const start = performance.now();
    let frameId = 0;
    const tick = () => {
      measureAndSync();
      if (performance.now() - start < 320) {
        frameId = window.requestAnimationFrame(tick);
      }
    };
    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [chromeCollapsed, measureAndSync]);

  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const ro = new ResizeObserver(() => {
      scheduleSync();
    });
    ro.observe(stageEl);

    for (const slotEl of slotRefs.current.values()) {
      ro.observe(slotEl);
    }

    const handleScroll = () => scheduleSync();
    const handleResize = () => scheduleSync();

    stageEl.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize);

    scheduleSync();

    return () => {
      ro.disconnect();
      stageEl.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [
    scheduleSync,
    activeTabId,
    viewports,
    layoutVersion,
    viewsSuspended,
    isInteracting,
    computedScale,
    isCleanStartPage,
    isFocusSingleFluid,
    resolvedLayout.positions,
    arrangePreset,
  ]);

  const handleApplyQuickArrange = useCallback(
    (preset: QuickArrangePreset) => {
      setPresetByTab((prev) => ({ ...prev, [tabKey]: preset }));
      setPositionsByTab((prev) => {
        if (!prev[tabKey]) return prev;
        const next = { ...prev };
        delete next[tabKey];
        return next;
      });
      setLockedScaleByTab((prev) => ({ ...prev, [tabKey]: null }));
      lastSerializedRef.current = '';
    },
    [tabKey],
  );

  const handleResetCustomLayout = useCallback(() => {
    setPositionsByTab((prev) => {
      if (!prev[tabKey]) return prev;
      const next = { ...prev };
      delete next[tabKey];
      return next;
    });
    setLockedScaleByTab((prev) => ({ ...prev, [tabKey]: null }));
    lastSerializedRef.current = '';
  }, [tabKey]);

  const handleHeaderMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, vp: ViewportState) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          'button, input, select, a, [role="listbox"], [data-no-drag="true"]',
        )
      ) {
        return;
      }

      if (vp.id !== activeViewportId) {
        onSelectViewport(vp.id);
      }

      const stageEl = stageRef.current;
      if (!stageEl) return;

      // Unlock single Fluid Desktop automatically when user starts dragging its header
      if (singleDesktopFluid) {
        const startX = e.clientX;
        const startY = e.clientY;
        let unlocked = false;

        const onMoveFluid = (ev: MouseEvent) => {
          if (unlocked) return;
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 5) {
            unlocked = true;
            cleanupFluid();
            onSetViewportFluidMode(vp.id, false);
          }
        };
        const cleanupFluid = () => {
          window.removeEventListener('mousemove', onMoveFluid);
          window.removeEventListener('mouseup', cleanupFluid);
          window.removeEventListener('blur', cleanupFluid);
          activeInteractionCleanupRef.current = null;
        };
        activeInteractionCleanupRef.current?.();
        activeInteractionCleanupRef.current = cleanupFluid;
        window.addEventListener('mousemove', onMoveFluid);
        window.addEventListener('mouseup', cleanupFluid);
        window.addEventListener('blur', cleanupFluid);
        return;
      }

      const snapshotBoxes = resolvedLayout.boxes;
      const originBox = snapshotBoxes.find((b) => b.id === vp.id);
      if (!originBox) return;
      const otherBoxes = snapshotBoxes.filter((b) => b.id !== vp.id);
      const snapshotPos: Record<string, Point> = {};
      for (const b of snapshotBoxes) {
        snapshotPos[b.id] = { x: b.x, y: b.y };
      }

      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const startScrollLeft = stageEl.scrollLeft;
      const startScrollTop = stageEl.scrollTop;
      const dragScale = computedScale;

      let activated = false;
      let latestPos: Point = { x: originBox.x, y: originBox.y };

      const handleMove = (ev: MouseEvent) => {
        const dx =
          ev.clientX - startClientX + (stageEl.scrollLeft - startScrollLeft);
        const dy =
          ev.clientY - startClientY + (stageEl.scrollTop - startScrollTop);

        if (!activated) {
          if (Math.hypot(dx, dy) < 3) return;
          activated = true;
          onOverlayChange('viewport-arrange', true);
          setPositionsByTab((prev) => ({
            ...prev,
            [tabKey]: { ...snapshotPos },
          }));
          if (stageZoom === 'auto') {
            setLockedScaleByTab((prev) => ({ ...prev, [tabKey]: dragScale }));
          }
        }

        const snapped = computeMagneticMove(
          vp.id,
          originBox.x + dx,
          originBox.y + dy,
          originBox.width,
          originBox.height,
          otherBoxes,
          { disableSnap: ev.altKey },
        );

        latestPos = { x: snapped.x, y: snapped.y };
        setLiveDrag({
          id: vp.id,
          x: snapped.x,
          y: snapped.y,
          dockedTo: snapped.dockedTo,
          altBypass: ev.altKey,
        });
        setSnapGuides(snapped.guides);
      };

      const finish = () => {
        window.removeEventListener('mousemove', handleMove);
        window.removeEventListener('mouseup', finish);
        window.removeEventListener('blur', finish);
        activeInteractionCleanupRef.current = null;

        if (activated) {
          setPositionsByTab((prev) => ({
            ...prev,
            [tabKey]: {
              ...(prev[tabKey] ?? snapshotPos),
              [vp.id]: latestPos,
            },
          }));
          setLiveDrag(null);
          setSnapGuides([]);
          lastSerializedRef.current = '';
          onOverlayChange('viewport-arrange', false);
        }
      };

      activeInteractionCleanupRef.current?.();
      activeInteractionCleanupRef.current = finish;
      window.addEventListener('mousemove', handleMove);
      window.addEventListener('mouseup', finish);
      window.addEventListener('blur', finish);
    },
    [
      activeViewportId,
      computedScale,
      onOverlayChange,
      onSelectViewport,
      onSetViewportFluidMode,
      resolvedLayout.boxes,
      singleDesktopFluid,
      stageZoom,
      tabKey,
    ],
  );

  const handleResizeMouseDown = useCallback(
    (
      e: React.MouseEvent<HTMLDivElement>,
      vp: ViewportState,
      mode: 'right' | 'bottom' | 'corner',
    ) => {
      if (e.button !== 0 || singleDesktopFluid) return;
      e.preventDefault();
      e.stopPropagation();

      if (vp.id !== activeViewportId) {
        onSelectViewport(vp.id);
      }

      const stageEl = stageRef.current;
      if (!stageEl) return;

      const snapshotBoxes = resolvedLayout.boxes;
      const originBox = snapshotBoxes.find((b) => b.id === vp.id);
      if (!originBox) return;
      const otherBoxes = snapshotBoxes.filter((b) => b.id !== vp.id);
      const snapshotPos: Record<string, Point> = {};
      for (const b of snapshotBoxes) {
        snapshotPos[b.id] = { x: b.x, y: b.y };
      }

      const resizeScale = computedScale;
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const startScrollLeft = stageEl.scrollLeft;
      const startScrollTop = stageEl.scrollTop;

      const minCardW = Math.max(
        MIN_CARD_W,
        Math.round(MIN_VIEWPORT_LOGICAL_SIZE * resizeScale) + CARD_BEZEL_W,
      );
      const minCardH =
        Math.round(MIN_VIEWPORT_LOGICAL_SIZE * resizeScale) + CARD_CHROME_H;
      const maxCardW =
        Math.round(MAX_VIEWPORT_LOGICAL_SIZE * resizeScale) + CARD_BEZEL_W;
      const maxCardH =
        Math.round(MAX_VIEWPORT_LOGICAL_SIZE * resizeScale) + CARD_CHROME_H;

      onOverlayChange('viewport-arrange', true);
      setPositionsByTab((prev) => ({
        ...prev,
        [tabKey]: { ...snapshotPos },
      }));
      if (stageZoom === 'auto') {
        setLockedScaleByTab((prev) => ({ ...prev, [tabKey]: resizeScale }));
      }

      let latestLogicalW = vp.width;
      let latestLogicalH = vp.height;

      setLiveResize({
        id: vp.id,
        cardWidth: originBox.width,
        cardHeight: originBox.height,
        logicalWidth: vp.width,
        logicalHeight: vp.height,
        altBypass: false,
      });

      const handleMove = (ev: MouseEvent) => {
        const dx =
          ev.clientX - startClientX + (stageEl.scrollLeft - startScrollLeft);
        const dy =
          ev.clientY - startClientY + (stageEl.scrollTop - startScrollTop);

        const rawW = mode === 'bottom' ? originBox.width : originBox.width + dx;
        const rawH =
          mode === 'right' ? originBox.height : originBox.height + dy;

        const snapped = computeMagneticResize(
          vp.id,
          { x: originBox.x, y: originBox.y },
          rawW,
          rawH,
          { right: mode !== 'bottom', bottom: mode !== 'right' },
          otherBoxes,
          {
            minWidth: minCardW,
            minHeight: minCardH,
            maxWidth: maxCardW,
            maxHeight: maxCardH,
            disableSnap: ev.altKey,
          },
        );

        const nextLogicalW =
          mode === 'bottom'
            ? vp.width
            : clampLogicalDimension((snapped.width - CARD_BEZEL_W) / resizeScale);
        const nextLogicalH =
          mode === 'right'
            ? vp.height
            : clampLogicalDimension(
                (snapped.height - CARD_CHROME_H) / resizeScale,
              );

        latestLogicalW = nextLogicalW;
        latestLogicalH = nextLogicalH;

        setLiveResize({
          id: vp.id,
          cardWidth: snapped.width,
          cardHeight: snapped.height,
          logicalWidth: nextLogicalW,
          logicalHeight: nextLogicalH,
          altBypass: ev.altKey,
        });
        setSnapGuides(snapped.guides);
      };

      const finish = () => {
        window.removeEventListener('mousemove', handleMove);
        window.removeEventListener('mouseup', finish);
        window.removeEventListener('blur', finish);
        activeInteractionCleanupRef.current = null;

        setLiveResize(null);
        setSnapGuides([]);
        lastSerializedRef.current = '';
        onOverlayChange('viewport-arrange', false);

        if (latestLogicalW !== vp.width || latestLogicalH !== vp.height) {
          onResizeViewport(vp, latestLogicalW, latestLogicalH);
        }
      };

      activeInteractionCleanupRef.current?.();
      activeInteractionCleanupRef.current = finish;
      window.addEventListener('mousemove', handleMove);
      window.addEventListener('mouseup', finish);
      window.addEventListener('blur', finish);
    },
    [
      activeViewportId,
      computedScale,
      onOverlayChange,
      onResizeViewport,
      onSelectViewport,
      resolvedLayout.boxes,
      singleDesktopFluid,
      stageZoom,
      tabKey,
    ],
  );

  const profileOptions = useMemo(
    () =>
      profiles.map((p) => ({
        value: p.id,
        label: p.name,
        sublabel: p.partition,
        badge: p.kind === 'temp' ? 'RAM' : 'DISK',
      })),
    [profiles],
  );

  const handleSaveQuickBookmark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBmLabel.trim() || !newBmUrl.trim()) return;
    const saved = await onAddBookmark({
      label: newBmLabel.trim(),
      url: newBmUrl.trim(),
    });
    if (saved) {
      setNewBmLabel('');
      setNewBmUrl('');
      setAddingBookmarkVpId(null);
    }
  };

  const stepZoom = (delta: number) => {
    const base = typeof stageZoom === 'number' ? stageZoom : computedScale;
    const next = Math.max(0.25, Math.min(2, Number((base + delta).toFixed(2))));
    onChangeStageZoom(next);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
      {/* Stage Control Strip (collapses smoothly with top chrome in Focus Mode) */}
      {!isCleanStartPage && (
        <div
          className={`chrome-collapse-shell chrome-collapse-clip shrink-0 ${
            chromeCollapsed ? 'is-collapsed' : ''
          }`}
        >
          <div className="chrome-collapse-inner">
            <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface-alt px-3 text-[11px] select-none">
              <div className="flex items-center gap-2 overflow-hidden">
                <span className="font-medium text-ink-muted">
                  {viewports.length} {viewports.length === 1 ? 'tela' : 'telas'}
                </span>

                {isSingleDesktop && (
                  <button
                    type="button"
                    onClick={() =>
                      onSetViewportFluidMode(
                        viewports[0].id,
                        !singleDesktopFluid,
                      )
                    }
                    title={
                      singleDesktopFluid
                        ? 'Modo Fluido: acompanha o tamanho da janela. Clique para soltar e moldar livremente.'
                        : 'Modo Livre ativo. Clique para voltar ao Modo Fluido.'
                    }
                    className={`flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                      singleDesktopFluid
                        ? 'border-line bg-surface text-ink-secondary hover:border-line-strong hover:text-ink'
                        : 'border-accent-border bg-accent-soft text-accent-text'
                    }`}
                  >
                    {singleDesktopFluid ? (
                      <>
                        <Maximize2 className="h-3 w-3" />
                        Fluido
                      </>
                    ) : (
                      <>
                        <Minimize2 className="h-3 w-3" />
                        {viewports[0].width}×{viewports[0].height}
                      </>
                    )}
                  </button>
                )}

                {/* Quick Arrange & Snap Controls (shown for multi-screen or custom-moved layouts) */}
                {(!singleDesktopFluid && (viewports.length > 1 || hasCustomPositions)) && (
                  <div className="flex items-center gap-0.5 rounded-md border border-line bg-canvas p-0.5">
                    {viewports.length > 1 && (
                      <>
                        <button
                          type="button"
                          data-stage-arrange="row"
                          onClick={() => handleApplyQuickArrange('row')}
                          title="Encaixar lado a lado"
                          className={`flex h-5 items-center gap-1 rounded px-1.5 text-[10px] font-medium transition ${
                            !hasCustomPositions && arrangePreset === 'row'
                              ? 'bg-accent-soft text-accent-text'
                              : 'text-ink-muted hover:bg-elevated hover:text-ink'
                          }`}
                        >
                          <Columns2 className="h-3 w-3" />
                          <span className="hidden md:inline">Lado a lado</span>
                        </button>
                        <button
                          type="button"
                          data-stage-arrange="column"
                          onClick={() => handleApplyQuickArrange('column')}
                          title="Empilhar verticalmente"
                          className={`flex h-5 items-center gap-1 rounded px-1.5 text-[10px] font-medium transition ${
                            !hasCustomPositions && arrangePreset === 'column'
                              ? 'bg-accent-soft text-accent-text'
                              : 'text-ink-muted hover:bg-elevated hover:text-ink'
                          }`}
                        >
                          <Rows2 className="h-3 w-3" />
                          <span className="hidden md:inline">Empilhar</span>
                        </button>
                        <button
                          type="button"
                          data-stage-arrange="grid"
                          onClick={() => handleApplyQuickArrange('grid')}
                          title="Organizar em grade"
                          className={`flex h-5 items-center gap-1 rounded px-1.5 text-[10px] font-medium transition ${
                            !hasCustomPositions && arrangePreset === 'grid'
                              ? 'bg-accent-soft text-accent-text'
                              : 'text-ink-muted hover:bg-elevated hover:text-ink'
                          }`}
                        >
                          <LayoutGrid className="h-3 w-3" />
                          <span className="hidden md:inline">Grade</span>
                        </button>
                      </>
                    )}

                    {hasCustomPositions && (
                      <button
                        type="button"
                        data-stage-reset-layout="true"
                        onClick={handleResetCustomLayout}
                        title="Reencaixar e centralizar telas automaticamente"
                        className="flex h-5 items-center gap-1 rounded px-1.5 text-[10px] font-medium text-accent-text transition hover:bg-accent-soft"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Reencaixar</span>
                      </button>
                    )}
                  </div>
                )}

                {!singleDesktopFluid && viewports.length > 1 && (
                  <span className="hidden truncate text-[10px] text-ink-subtle xl:inline">
                    Arraste pela barra da tela para mover e encaixar · bordas
                    moldam o tamanho
                  </span>
                )}

                {networkCondition !== 'online' && (
                  <span className="flex items-center gap-1 rounded-md border border-warn-border bg-warn-bg px-2 py-0.5 font-mono text-[10px] font-medium text-warn">
                    <WifiOff className="h-3 w-3" />
                    {NETWORK_CONDITION_PRESETS[networkCondition].label}
                  </span>
                )}

                {cacheDisabled && (
                  <span className="rounded-md border border-err-border bg-err-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-err">
                    No-Cache
                  </span>
                )}
              </div>

              {/* Zoom Controls */}
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => onChangeStageZoom('auto')}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                    stageZoom === 'auto' && lockedScale === null
                      ? 'bg-accent-soft text-accent-text'
                      : 'text-ink-muted hover:bg-elevated hover:text-ink'
                  }`}
                  title="Ajuste automático (Auto-Fit)"
                >
                  Auto
                </button>

                <div className="flex items-center rounded-md border border-line bg-canvas">
                  <button
                    type="button"
                    onClick={() => stepZoom(-0.1)}
                    title="Diminuir zoom (Ctrl+-)"
                    className="px-1.5 py-0.5 text-ink-muted transition hover:bg-elevated hover:text-ink"
                  >
                    <ZoomOut className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeStageZoom(1)}
                    title="Redefinir para 100%"
                    className="min-w-[40px] px-1 text-center font-mono text-[10px] text-ink-secondary transition hover:text-ink"
                  >
                    {Math.round(computedScale * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => stepZoom(0.1)}
                    title="Aumentar zoom (Ctrl++)"
                    className="px-1.5 py-0.5 text-ink-muted transition hover:bg-elevated hover:text-ink"
                  >
                    <ZoomIn className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Stage Canvas (clean flat canvas, zero dot-grid) */}
      <div
        ref={stageRef}
        className={`stage-canvas relative flex min-h-0 min-w-0 flex-1 ${
          isCleanStartPage ? 'overflow-hidden p-0' : 'overflow-auto'
        } ${
          singleDesktopFluid
            ? isCleanStartPage || isFocusSingleFluid
              ? 'p-0'
              : 'p-3'
            : 'p-0'
        }`}
      >
        {/* Pooled persistent Teltech Company 3D Tower host (mounted once; 0-rAF paused when hidden or suspended) */}
        <div
          data-tower-stage-host="true"
          aria-hidden={!isCleanStartPage}
          className={`absolute inset-0 z-0 isolate overflow-hidden ${
            isCleanStartPage
              ? 'pointer-events-auto visible opacity-100'
              : 'pointer-events-none invisible opacity-0'
          }`}
        >
          <TeltechTowerView
            mode={towerMode}
            visible={isCleanStartPage}
            paused={!isCleanStartPage || viewsSuspended}
            appTheme={theme}
            onEnterInteractive={() => onTowerModeChange('tower-interactive')}
            onReturnToHomeSearch={() => onTowerModeChange('home-search')}
          />
        </div>

        <div
          style={
            singleDesktopFluid
              ? undefined
              : {
                  width: resolvedLayout.canvasWidth
                    ? `${resolvedLayout.canvasWidth}px`
                    : '100%',
                  height: resolvedLayout.canvasHeight
                    ? `${resolvedLayout.canvasHeight}px`
                    : '100%',
                }
          }
          className={
            singleDesktopFluid
              ? isCleanStartPage
                ? 'pointer-events-none relative z-10 flex h-full min-h-0 w-full'
                : 'relative z-10 flex h-full min-h-0 w-full'
              : 'relative z-10 shrink-0'
          }
        >
          {/* Magnetic Snap Guides (Monochrome precision hairlines visible while dragging or molding) */}
          {!singleDesktopFluid &&
            snapGuides.map((guide, idx) => {
              const isDock = guide.kind === 'dock';
              if (guide.orientation === 'vertical') {
                return (
                  <div
                    key={`v-${idx}-${guide.pos}`}
                    data-snap-guide="vertical"
                    style={{
                      left: `${Math.round(guide.pos)}px`,
                      top: `${Math.round(guide.start)}px`,
                      height: `${Math.max(8, Math.round(guide.end - guide.start))}px`,
                    }}
                    className={`pointer-events-none absolute z-40 ${
                      isDock
                        ? 'w-[2px] -translate-x-[1px] bg-accent'
                        : 'w-0 border-l border-dashed border-accent/80'
                    }`}
                  />
                );
              }
              return (
                <div
                  key={`h-${idx}-${guide.pos}`}
                  data-snap-guide="horizontal"
                  style={{
                    top: `${Math.round(guide.pos)}px`,
                    left: `${Math.round(guide.start)}px`,
                    width: `${Math.max(8, Math.round(guide.end - guide.start))}px`,
                  }}
                  className={`pointer-events-none absolute z-40 ${
                    isDock
                      ? 'h-[2px] -translate-y-[1px] bg-accent'
                      : 'h-0 border-t border-dashed border-accent/80'
                  }`}
                />
              );
            })}

          {viewports.map((vp) => {
            const isActive = vp.id === activeViewportId;
            const urlInfo = parseUrlSummary(vp.url);
            const report = securityReports[vp.id];
            const gradeStyle = report ? getGradeStyles(report.grade) : null;
            const hasLoadedPage = Boolean(vp.url && vp.url.trim().length > 0);
            const showErrorCard = Boolean(vp.loadFailed);

            const isDraggingThis = liveDrag?.id === vp.id;
            const isResizingThis = liveResize?.id === vp.id;
            const isDockTarget = liveDrag?.dockedTo?.targetId === vp.id;

            const metrics = getCardMetrics(vp.width, vp.height, computedScale);
            const cardW = isResizingThis ? liveResize.cardWidth : metrics.cardW;
            const cardH = isResizingThis
              ? liveResize.cardHeight
              : metrics.cardH;
            const slotW = isResizingThis
              ? Math.max(80, liveResize.cardWidth - CARD_BEZEL_W)
              : metrics.slotW;
            const slotH = isResizingThis
              ? Math.max(80, liveResize.cardHeight - CARD_CHROME_H)
              : metrics.slotH;

            const pos = resolvedLayout.positions[vp.id] ?? {
              x: STAGE_PAD,
              y: STAGE_PAD,
            };

            const outerStyle: React.CSSProperties = singleDesktopFluid
              ? { width: '100%', minWidth: 320 }
              : {
                  position: 'absolute',
                  left: `${pos.x}px`,
                  top: `${pos.y}px`,
                  width: `${cardW}px`,
                  height: `${cardH}px`,
                  zIndex: isDraggingThis || isResizingThis ? 30 : isActive ? 20 : 10,
                };

            const slotStyle: React.CSSProperties = singleDesktopFluid
              ? {}
              : {
                  width: `${slotW}px`,
                  height: `${slotH}px`,
                  minWidth: `${slotW}px`,
                  minHeight: `${slotH}px`,
                };

            const displayLogicalW = isResizingThis
              ? liveResize.logicalWidth
              : vp.width;
            const displayLogicalH = isResizingThis
              ? liveResize.logicalHeight
              : vp.height;

            // Keep narrow Mobile / Tablet headers 100% unclipped so all action buttons fit
            const isCompactCard = !singleDesktopFluid && cardW < 440;
            const isVeryNarrowCard = !singleDesktopFluid && cardW < 310;

            return (
              <section
                key={vp.id}
                data-viewport-card={vp.id}
                style={outerStyle}
                onMouseDown={() => {
                  if (!isActive) onSelectViewport(vp.id);
                }}
                className={`relative flex flex-col overflow-hidden ${
                  singleDesktopFluid ? 'h-full min-h-0' : 'shrink-0'
                } ${
                  isCleanStartPage
                    ? 'pointer-events-none bg-transparent'
                    : isFocusSingleFluid
                      ? 'bg-canvas'
                      : `rounded-xl border bg-surface surface-card ${
                          isDraggingThis || isResizingThis
                            ? 'border-accent shadow-lg ring-1 ring-accent/40'
                            : isDockTarget
                              ? 'border-accent ring-2 ring-accent/45'
                              : isActive && viewports.length > 1
                                ? 'border-accent-border'
                                : 'border-line'
                        }`
                }`}
              >
                {/* Device Header Bar (also serves as drag handle to move & dock containers) */}
                {!isCleanStartPage && !isFocusSingleFluid && (
                  <div
                    data-viewport-drag-handle={vp.id}
                    onMouseDown={(e) => handleHeaderMouseDown(e, vp)}
                    title={
                      singleDesktopFluid
                        ? 'Arraste para destravar e mover esta tela livremente'
                        : 'Arraste para mover e encaixar esta tela (segure Alt para soltar do ímã)'
                    }
                    className={`flex h-9 shrink-0 items-center gap-1.5 border-b border-line px-2 text-xs select-none ${
                      isDraggingThis
                        ? 'cursor-grabbing bg-accent-soft'
                        : 'cursor-grab active:cursor-grabbing'
                    } ${
                      !isDraggingThis && isActive
                        ? 'bg-surface-alt'
                        : !isDraggingThis
                          ? 'bg-surface'
                          : ''
                    }`}
                  >
                    <GripVertical
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isDraggingThis ? 'text-accent' : 'text-ink-subtle'
                      }`}
                    />

                    <div className="flex min-w-0 shrink items-center gap-1.5">
                      <PresetIcon preset={vp.preset} />
                      <span
                        className={`truncate font-medium text-ink ${
                          isVeryNarrowCard ? 'max-w-[54px]' : 'max-w-[85px]'
                        }`}
                      >
                        {vp.label}
                      </span>
                      {!isVeryNarrowCard && (
                        <span
                          className={`shrink-0 font-mono text-[10px] ${
                            isResizingThis
                              ? 'font-semibold text-accent-text'
                              : 'text-ink-muted'
                          }`}
                        >
                          {singleDesktopFluid
                            ? 'Fluido'
                            : `${displayLogicalW}×${displayLogicalH}`}
                        </span>
                      )}
                      {!isCompactCard && vp.deviceScaleFactor > 1 && (
                        <span className="hidden rounded bg-elevated px-1 font-mono text-[9px] text-ink-muted sm:inline">
                          {vp.deviceScaleFactor}x
                        </span>
                      )}
                      {!isCompactCard && vp.hasTouch && (
                        <span
                          title="Emulação touch ativa"
                          className="text-ink-subtle"
                        >
                          <Hand className="h-3 w-3" />
                        </span>
                      )}
                    </div>

                    {profiles.length > 1 && !isVeryNarrowCard && (
                      <div
                        data-no-drag="true"
                        onMouseDown={(e) => e.stopPropagation()}
                        className="shrink-0"
                      >
                        <DarkSelect
                          value={vp.profileId}
                          options={profileOptions}
                          onChange={(nextPid) => {
                            if (nextPid !== vp.profileId) {
                              onSetViewportProfile(vp.id, nextPid);
                            }
                          }}
                          overlayId={`vp-profile-${vp.id}`}
                          title={`Perfil desta tela (${vp.partition})`}
                          className="h-6 max-w-[92px]"
                          menuMinWidth={210}
                        />
                      </div>
                    )}

                    {/* URL snippet (hidden on compact Tablet/Mobile cards so actions never clip) */}
                    {!isCompactCard ? (
                      <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-canvas px-2 py-0.5">
                        {vp.isLoading ? (
                          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
                        ) : urlInfo.isHttps ? (
                          <Lock className="h-3 w-3 shrink-0 text-ok" />
                        ) : vp.lastError ? (
                          <AlertTriangle className="h-3 w-3 shrink-0 text-err" />
                        ) : null}
                        <span
                          className="truncate font-mono text-[10px] text-ink-muted"
                          title={vp.url || 'Nova aba'}
                        >
                          {vp.url || 'Nova aba'}
                        </span>
                      </div>
                    ) : (
                      <div className="flex-1" />
                    )}

                    {/* Security Grade Badge */}
                    {report && gradeStyle && !isVeryNarrowCard && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectSecurity(vp.id);
                        }}
                        title={`Segurança: Nota ${report.grade} (${report.score}/100)`}
                        className={`flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition hover:opacity-85 ${gradeStyle.bg} ${gradeStyle.border} ${gradeStyle.text}`}
                      >
                        <Shield className="h-2.5 w-2.5" />
                        {report.grade}
                      </button>
                    )}

                    {/* Per-viewport actions */}
                    <div
                      data-no-drag="true"
                      className="flex shrink-0 items-center gap-0.5"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRotateViewport(vp.id);
                        }}
                        title="Girar orientação"
                        className={`flex items-center justify-center rounded text-ink-muted transition hover:bg-elevated hover:text-ink ${
                          isCompactCard ? 'h-5 w-5' : 'h-6 w-6'
                        }`}
                      >
                        <Smartphone className="h-3 w-3 rotate-90" />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditViewport(vp);
                        }}
                        title="Editar tela"
                        className={`flex items-center justify-center rounded text-ink-muted transition hover:bg-elevated hover:text-ink ${
                          isCompactCard ? 'h-5 w-5' : 'h-6 w-6'
                        }`}
                      >
                        <SlidersHorizontal className="h-3 w-3" />
                      </button>

                      <div className="relative">
                        <button
                          type="button"
                          disabled={!hasLoadedPage}
                          onClick={(e) => {
                            e.stopPropagation();
                            openScreenshotMenu(
                              screenshotMenuVpId === vp.id ? null : vp.id,
                            );
                          }}
                          title="Capturar screenshot"
                          className={`flex items-center justify-center rounded text-ink-muted transition hover:bg-elevated hover:text-ink disabled:opacity-35 ${
                            isCompactCard ? 'h-5 w-5' : 'h-6 w-6'
                          }`}
                        >
                          <Camera className="h-3 w-3" />
                        </button>

                        {screenshotMenuVpId === vp.id && (
                          <>
                            <div
                              className="fixed inset-0 z-40"
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                openScreenshotMenu(null);
                              }}
                            />
                            <div className="surface-popover absolute right-0 top-7 z-50 w-44 rounded-lg border border-line-strong bg-surface p-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openScreenshotMenu(null);
                                  onCaptureScreenshot(vp.id, 'file');
                                }}
                                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] text-ink transition hover:bg-elevated"
                              >
                                <Download className="h-3.5 w-3.5 text-ink-muted" />
                                Salvar PNG...
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openScreenshotMenu(null);
                                  onCaptureScreenshot(vp.id, 'clipboard');
                                }}
                                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] text-ink transition hover:bg-elevated"
                              >
                                <ClipboardCopy className="h-3.5 w-3.5 text-ink-muted" />
                                Copiar imagem
                              </button>
                            </div>
                          </>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (vp.isLoading) {
                            onStopViewport(vp.id);
                          } else {
                            onReloadViewport(vp.id);
                          }
                        }}
                        title={vp.isLoading ? 'Parar' : 'Recarregar'}
                        className={`flex items-center justify-center rounded text-ink-muted transition hover:bg-elevated hover:text-ink ${
                          isCompactCard ? 'h-5 w-5' : 'h-6 w-6'
                        }`}
                      >
                        {vp.isLoading ? (
                          <X className="h-3.5 w-3.5 text-err" />
                        ) : (
                          <RotateCw className="h-3 w-3" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleDevTools(vp);
                        }}
                        title={
                          vp.devtoolsOpen
                            ? 'Fechar DevTools (F12)'
                            : 'Abrir DevTools (F12)'
                        }
                        className={`flex items-center justify-center rounded text-[10px] font-medium transition ${
                          isCompactCard ? 'h-5 w-5' : 'h-6 px-1.5'
                        } ${
                          vp.devtoolsOpen
                            ? 'bg-accent-soft text-accent-text'
                            : 'text-ink-muted hover:bg-elevated hover:text-ink'
                        }`}
                      >
                        <Code2 className="h-3.5 w-3.5" />
                      </button>

                      {viewports.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCloseViewport(vp.id);
                          }}
                          title="Fechar tela"
                          className={`flex items-center justify-center rounded text-ink-subtle transition hover:bg-err-bg hover:text-err ${
                            isCompactCard ? 'h-5 w-5' : 'h-6 w-6'
                          }`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Device Bezel / Viewport Slot */}
                <div
                  className={
                    isCleanStartPage
                      ? 'pointer-events-none flex min-h-0 flex-1 flex-col bg-transparent'
                      : singleDesktopFluid
                        ? 'flex min-h-0 flex-1 flex-col bg-canvas'
                        : 'flex min-h-0 flex-1 items-center justify-center bg-canvas p-2'
                  }
                >
                  <div
                    ref={(el) => {
                      if (el) {
                        slotRefs.current.set(vp.id, el);
                      } else {
                        slotRefs.current.delete(vp.id);
                      }
                    }}
                    style={slotStyle}
                    className={`relative flex flex-col overflow-hidden ${
                      isCleanStartPage
                        ? 'pointer-events-none min-h-0 flex-1 bg-transparent'
                        : singleDesktopFluid
                          ? 'min-h-0 flex-1 bg-canvas'
                          : 'rounded-md bg-canvas ring-1 ring-line'
                    }`}
                  >
                    {isInteracting && hasLoadedPage ? (
                      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-canvas p-4 text-center select-none">
                        <div
                          className={`flex h-9 w-9 items-center justify-center rounded-lg border ${
                            isDraggingThis || isResizingThis
                              ? 'border-accent-border bg-accent-soft text-accent-text'
                              : isDockTarget
                                ? 'border-accent-border bg-accent-soft text-accent-text'
                                : 'border-line bg-surface text-ink-muted'
                          }`}
                        >
                          {isDraggingThis ? (
                            <Move className="h-4 w-4" />
                          ) : (
                            <PresetIcon preset={vp.preset} />
                          )}
                        </div>
                        <div className="text-xs font-medium text-ink">
                          {vp.label}{' '}
                          <span className="font-mono text-[11px] text-ink-muted">
                            {displayLogicalW}×{displayLogicalH}
                          </span>
                        </div>
                        {isDraggingThis && (
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${
                              liveDrag.dockedTo
                                ? 'border-accent-border bg-accent-soft text-accent-text'
                                : 'border-line bg-surface text-ink-muted'
                            }`}
                          >
                            {liveDrag.dockedTo
                              ? 'Encaixado'
                              : liveDrag.altBypass
                                ? 'Movimento livre (Alt)'
                                : 'Aproxime de outra tela para encaixar'}
                          </span>
                        )}
                        {isResizingThis && (
                          <span className="rounded-full border border-accent-border bg-accent-soft px-2.5 py-0.5 font-mono text-[10px] font-medium text-accent-text">
                            Moldando · {liveResize.logicalWidth}×
                            {liveResize.logicalHeight}
                          </span>
                        )}
                        {vp.url && (
                          <div className="max-w-full truncate rounded-md border border-line bg-surface px-2.5 py-0.5 font-mono text-[10px] text-ink-muted">
                            {vp.url}
                          </div>
                        )}
                      </div>
                    ) : viewsSuspended && hasLoadedPage ? (
                      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-canvas p-6 text-center">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface text-ink-muted">
                          <PauseCircle className="h-5 w-5" />
                        </div>
                        <div className="text-xs font-medium text-ink">
                          Visualização pausada
                        </div>
                        <div className="max-w-xs text-[11px] text-ink-muted">
                          Pausada momentaneamente enquanto um menu ou modal está
                          aberto.
                        </div>
                        {vp.url && (
                          <div className="mt-1 max-w-full truncate rounded-md border border-line bg-surface px-2.5 py-1 font-mono text-[10px] text-ink-muted">
                            {vp.url}
                          </div>
                        )}
                      </div>
                    ) : showErrorCard ? (
                      <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto p-6 text-center">
                        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-err-border bg-err-bg text-err">
                          <AlertTriangle className="h-5 w-5" />
                        </div>
                        <h3 className="text-sm font-semibold text-ink">
                          Não foi possível carregar esta página
                        </h3>
                        <p className="mt-2 max-w-md break-all rounded-lg border border-err-border bg-err-bg px-3 py-2 font-mono text-[11px] text-err">
                          {vp.lastError || `Falha ao conectar em ${vp.url}`}
                        </p>
                        <div className="mt-4 flex items-center gap-2">
                          {vp.canGoBack && (
                            <button
                              type="button"
                              onClick={() => onGoBackViewport(vp.id)}
                              className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-ink-secondary transition hover:bg-elevated hover:text-ink"
                            >
                              <ArrowLeft className="h-3.5 w-3.5" />
                              Voltar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onReloadViewport(vp.id)}
                            className="flex items-center gap-1.5 rounded-lg bg-accent px-4 py-1.5 text-xs font-medium text-accent-fg transition hover:bg-accent-hover"
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                            Tentar novamente
                          </button>
                        </div>
                      </div>
                    ) : !hasLoadedPage ? (
                      isCleanStartPage && towerMode === 'tower-interactive' ? null : (
                        /* Clean Start Page: translucent glass floating over live 3D Tower on clean Home, or static card in split/non-fluid viewports */
                        <div
                          data-home-search-overlay={
                            isCleanStartPage ? 'true' : undefined
                          }
                          className={
                            isCleanStartPage
                              ? 'pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-between overflow-hidden px-6 py-5 sm:py-7 transition-all duration-300'
                              : 'teltech-start-stage flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10'
                          }
                        >
                          {isCleanStartPage && (
                            <div className="h-1 shrink-0" aria-hidden="true" />
                          )}

                          <div
                            className={
                              isCleanStartPage
                                ? 'teltech-home-glass pointer-events-auto my-auto flex max-h-[calc(100%-3rem)] w-full max-w-[424px] flex-col items-center overflow-y-auto rounded-2xl border px-4 py-4'
                                : 'flex w-full max-w-xl flex-col items-center'
                            }
                          >
                            {/* Subtle Teltech Telemetry Eyebrow */}
                            <div
                              className={`inline-flex items-center gap-2 rounded-full border border-line bg-surface/85 px-3 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-ink-muted ${
                                isCleanStartPage ? 'mb-3' : 'mb-4'
                              }`}
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-ok-solid" />
                              <span>&gt;_ NAVEASY // BY TELTECH</span>
                            </div>

                            {/* Minimal Brand Wordmark */}
                            <div className="flex items-center gap-3.5">
                              <BrandMark size="lg" />
                              <h1 className="font-brand text-3xl font-extrabold tracking-tight text-ink">
                                NavEasy
                              </h1>
                            </div>

                            {!isElectronBridge && (
                              <p className="mt-2 text-xs text-ink-muted">
                                Modo preview isolado — execute no Electron para
                                renderização nativa.
                              </p>
                            )}

                            {/* Clean Search Box */}
                            <form
                              data-start-search-form="true"
                              onSubmit={(e) => {
                                e.preventDefault();
                                const query = (
                                  startSearchInputs[vp.id] ?? ''
                                ).trim();
                                if (!query) return;
                                onNavigateViewport(query, vp.id);
                                setStartSearchInputs((prev) => ({
                                  ...prev,
                                  [vp.id]: '',
                                }));
                              }}
                              className={
                                isCleanStartPage ? 'mt-5 w-full' : 'mt-7 w-full'
                              }
                            >
                              <div
                                className={`surface-card flex w-full items-center gap-2.5 rounded-xl border border-line px-3.5 transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20 ${
                                  isCleanStartPage
                                    ? 'h-11 bg-surface/90'
                                    : 'h-12 bg-surface'
                                }`}
                              >
                                <Search className="h-4 w-4 shrink-0 text-ink-muted" />
                                <input
                                  type="text"
                                  data-start-search-input="true"
                                  value={startSearchInputs[vp.id] ?? ''}
                                  onChange={(e) =>
                                    setStartSearchInputs((prev) => ({
                                      ...prev,
                                      [vp.id]: e.target.value,
                                    }))
                                  }
                                  placeholder={
                                    isCleanStartPage
                                      ? `Pesquisar no ${SEARCH_ENGINES[searchEngine].label} ou URL...`
                                      : `Pesquisar no ${SEARCH_ENGINES[searchEngine].label} ou digitar um endereço...`
                                  }
                                  spellCheck={false}
                                  className={`min-w-0 flex-1 bg-transparent text-ink placeholder:text-ink-muted focus:outline-none ${
                                    isCleanStartPage ? 'text-[13px]' : 'text-sm'
                                  }`}
                                />
                                <button
                                  type="submit"
                                  className="shrink-0 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-fg transition hover:bg-accent-hover"
                                >
                                  Pesquisar
                                </button>
                              </div>

                              {/* Subtle Search Engine Selector */}
                              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1 text-[11px]">
                                {(
                                  [
                                    'google',
                                    'duckduckgo',
                                    'bing',
                                    'brave',
                                  ] as SearchEngineId[]
                                ).map((engId) => (
                                  <button
                                    key={engId}
                                    type="button"
                                    data-search-engine={engId}
                                    onClick={() => onChangeSearchEngine(engId)}
                                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                                      searchEngine === engId
                                        ? 'bg-accent-soft text-accent-text'
                                        : 'text-ink-muted hover:bg-elevated hover:text-ink'
                                    }`}
                                  >
                                    {SEARCH_ENGINES[engId].label}
                                  </button>
                                ))}
                              </div>
                            </form>

                            {/* Clean Shortcuts Grid */}
                            <div
                              className={
                                isCleanStartPage ? 'mt-5 w-full' : 'mt-8 w-full'
                              }
                            >
                              <div className="mb-2.5 flex items-center justify-between text-xs">
                                <span className="font-medium text-ink-muted">
                                  Atalhos
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAddingBookmarkVpId(
                                      addingBookmarkVpId === vp.id ? null : vp.id,
                                    )
                                  }
                                  className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-ink-muted transition hover:bg-elevated hover:text-ink"
                                >
                                  <Plus className="h-3 w-3" />
                                  Adicionar
                                </button>
                              </div>

                              {addingBookmarkVpId === vp.id && (
                                <form
                                  onSubmit={handleSaveQuickBookmark}
                                  className="mb-3 flex flex-wrap gap-2 rounded-xl border border-line bg-surface/95 p-2.5 text-left"
                                >
                                  <input
                                    type="text"
                                    value={newBmLabel}
                                    onChange={(e) => setNewBmLabel(e.target.value)}
                                    placeholder="Nome (ex: Localhost)"
                                    className="w-32 flex-1 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                                  />
                                  <input
                                    type="text"
                                    value={newBmUrl}
                                    onChange={(e) => setNewBmUrl(e.target.value)}
                                    placeholder="localhost:3000"
                                    className="w-40 flex-1 rounded-lg border border-line bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                                  />
                                  <button
                                    type="submit"
                                    className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-fg transition hover:bg-accent-hover"
                                  >
                                    Salvar
                                  </button>
                                </form>
                              )}

                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                {bookmarks.map((item) => (
                                  <div
                                    key={item.id}
                                    className={`surface-card group relative flex items-stretch rounded-xl border border-line transition hover:border-line-strong hover:bg-surface-alt ${
                                      isCleanStartPage
                                        ? 'bg-surface/85'
                                        : 'bg-surface'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onNavigateViewport(item.url, vp.id)
                                      }
                                      className="flex min-w-0 flex-1 flex-col items-start px-3.5 py-2.5 text-left"
                                    >
                                      <div className="flex w-full items-center justify-between gap-2">
                                        <span className="truncate text-xs font-medium text-ink">
                                          {item.label}
                                        </span>
                                        <ExternalLink className="h-3 w-3 shrink-0 text-ink-subtle transition group-hover:text-accent-text" />
                                      </div>
                                      <span className="mt-0.5 max-w-full truncate font-mono text-[10px] text-ink-muted">
                                        {item.desc || item.url}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onRemoveBookmark(item.id);
                                      }}
                                      title="Remover atalho"
                                      className="flex items-center px-2 text-ink-subtle opacity-0 transition hover:text-err group-hover:opacity-100"
                                    >
                                      <X className="h-3 w-3" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>

                          {isCleanStartPage && (
                            <div
                              data-tower-enter-hint="true"
                              className="teltech-home-hint pointer-events-none mt-3 inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 font-mono text-[10.5px] font-medium tracking-wide"
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-ok-solid" />
                              <span>Clique fora para abrir a Teltech Company</span>
                            </div>
                          )}
                        </div>
                      )
                    ) : (
                      /* Native WebContentsView paints over these slot bounds */
                      <div className="flex flex-1 items-center justify-center text-[11px] text-ink-subtle">
                        {!isElectronBridge && (
                          <span>Preview sem WebContentsView ({vp.url})</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Interactive Mold / Resize Handles (right, bottom, and bottom-right corner) */}
                {!singleDesktopFluid && (
                  <>
                    <div
                      data-viewport-resize="right"
                      onMouseDown={(e) => handleResizeMouseDown(e, vp, 'right')}
                      title="Arraste para moldar a largura (encaixa nas bordas de outras telas)"
                      className="absolute right-0 top-9 bottom-3 z-20 w-2 cursor-ew-resize transition-colors hover:bg-accent/30"
                    />
                    <div
                      data-viewport-resize="bottom"
                      onMouseDown={(e) =>
                        handleResizeMouseDown(e, vp, 'bottom')
                      }
                      title="Arraste para moldar a altura (encaixa nas bordas de outras telas)"
                      className="absolute right-3 bottom-0 left-3 z-20 h-2 cursor-ns-resize transition-colors hover:bg-accent/30"
                    />
                    <div
                      data-viewport-resize="corner"
                      onMouseDown={(e) =>
                        handleResizeMouseDown(e, vp, 'corner')
                      }
                      title="Arraste para moldar largura e altura livremente"
                      className="group/corner absolute right-0 bottom-0 z-20 flex h-4 w-4 cursor-nwse-resize items-end justify-end p-0.5 text-ink-subtle transition hover:text-accent"
                    >
                      <svg
                        viewBox="0 0 10 10"
                        className="h-2.5 w-2.5"
                        aria-hidden="true"
                      >
                        <path
                          d="M9 3L3 9M9 6.5L6.5 9"
                          stroke="currentColor"
                          strokeWidth="1.25"
                          strokeLinecap="round"
                        />
                      </svg>
                    </div>
                  </>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};
