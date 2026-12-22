import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronUp,
  Download,
  Info,
  ShieldAlert,
  X,
  Zap,
} from 'lucide-react';
import type {
  AppUpdateState,
  CreateMockRuleInput,
  CreateProfileInput,
  CreateViewportInput,
  MockHttpMethod,
  MockRule,
  NetworkEntry,
  TowerViewMode,
  ViewportPresetId,
  ViewportState,
} from '@shared/types';
import { useNavEasy } from './hooks/useNavEasy';
import { useRemoteAccess } from './hooks/useRemoteAccess';
import { InspectorPanel, type InspectorTabId } from './components/InspectorPanel';
import {
  CustomViewportModal,
  ImportMocksModal,
  MockRuleModal,
  NewProfileModal,
  ReplayModal,
  WebAppsModal,
} from './components/Modals';
import { OverlayProvider } from './components/OverlayContext';
import { PasswordsModal } from './components/PasswordsModal';
import {
  RemoteAccessModal,
  RemoteViewerOverlay,
} from './components/RemoteAccessModal';
import { HostActiveSessionDock } from './components/RemoteHostPanels';
import { SavePasswordBar } from './components/SavePasswordBar';
import { TabBar } from './components/TabBar';
import { TopBar } from './components/TopBar';
import {
  UpdateExperienceOverlay,
  type UpdateExperiencePhase,
} from './components/UpdateExperienceOverlay';
import {
  ViewportStage,
  type StageZoomMode,
} from './components/ViewportStage';

const UPDATE_REMINDER_INTERVAL_MS = 10 * 60 * 1000; // Pop-up volta automaticamente a cada 10 min até atualizar

const ALLOWED_MOCK_METHODS = new Set<MockHttpMethod>([
  'ALL',
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);

const LAYOUT_STORAGE_KEY = 'naveasy:inspector-layout:v2.1';

interface SavedInspectorLayout {
  open: boolean;
  dock: 'bottom' | 'right';
  bottomSize: number;
  rightSize: number;
  tab: InspectorTabId;
}

const VALID_TABS = new Set<InspectorTabId>([
  'network',
  'console',
  'security',
  'proxy-mock',
  'storage',
  'sessions',
]);

function loadSavedLayout(): SavedInspectorLayout {
  const defaults: SavedInspectorLayout = {
    open: false,
    dock: 'right',
    bottomSize: 220,
    rightSize: 440,
    tab: 'network',
  };
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SavedInspectorLayout>;
    return {
      open: typeof parsed.open === 'boolean' ? parsed.open : defaults.open,
      dock: parsed.dock === 'bottom' ? 'bottom' : 'right',
      bottomSize:
        typeof parsed.bottomSize === 'number' &&
        parsed.bottomSize >= 180 &&
        parsed.bottomSize <= 900
          ? parsed.bottomSize
          : defaults.bottomSize,
      rightSize:
        typeof parsed.rightSize === 'number' &&
        parsed.rightSize >= 340 &&
        parsed.rightSize <= 1100
          ? parsed.rightSize
          : defaults.rightSize,
      tab: parsed.tab && VALID_TABS.has(parsed.tab) ? parsed.tab : defaults.tab,
    };
  } catch {
    return defaults;
  }
}

export const App: React.FC = () => {
  const nav = useNavEasy();
  const remote = useRemoteAccess({
    isElectronBridge: nav.isElectronBridge,
    onNotice: nav.pushNotice,
  });
  const initialLayout = useMemo(() => loadSavedLayout(), []);

  // Inspector panel state (persisted to localStorage)
  const [inspectorOpen, setInspectorOpen] = useState(initialLayout.open);
  const [inspectorDock, setInspectorDock] = useState<'bottom' | 'right'>(
    initialLayout.dock,
  );
  const [inspectorBottomSize, setInspectorBottomSize] = useState(
    initialLayout.bottomSize,
  );
  const [inspectorRightSize, setInspectorRightSize] = useState(
    initialLayout.rightSize,
  );
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>(
    initialLayout.tab,
  );
  const [securityFocusViewportId, setSecurityFocusViewportId] = useState<
    string | null
  >(null);

  // Track live window dimensions so Inspector never starves the viewport stage on HiDPI displays
  const [winSize, setWinSize] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  useEffect(() => {
    const onResize = () => {
      setWinSize({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Stage zoom state ('auto' | numeric factor 0.25..2)
  const [stageZoom, setStageZoom] = useState<StageZoomMode>('auto');
  const [focusUrlTrigger, setFocusUrlTrigger] = useState(0);
  // Per-tab Teltech Tower view mode ('home-search' = Floor 5 Sócios + search overlay | 'tower-interactive' = Full Tower Overview & HUD)
  const [towerModeByTab, setTowerModeByTab] = useState<
    Record<string, TowerViewMode>
  >({});

  const activeTowerMode: TowerViewMode =
    (nav.activeTabId ? towerModeByTab[nav.activeTabId] : undefined) ??
    'home-search';

  const isActiveTabCleanHome =
    nav.viewports.length === 1 &&
    nav.viewports[0].preset === 'desktop' &&
    nav.viewports[0].fluidMode !== false &&
    !(nav.viewports[0].url && nav.viewports[0].url.trim().length > 0) &&
    !nav.viewports[0].loadFailed &&
    nav.networkCondition === 'online' &&
    !nav.cacheDisabled &&
    stageZoom === 'auto';

  const isActiveTabCleanHomeRef = useRef(isActiveTabCleanHome);
  isActiveTabCleanHomeRef.current = isActiveTabCleanHome;

  // Prune removed tabs & reset Tower mode back to 'home-search' whenever a tab navigates to a real URL
  useEffect(() => {
    const liveTabById = new Map(nav.tabs.map((t) => [t.id, t]));
    setTowerModeByTab((prev) => {
      if (Object.keys(prev).length === 0) return prev;
      let changed = false;
      const next: Record<string, TowerViewMode> = {};
      for (const [tabId, mode] of Object.entries(prev)) {
        const tab = liveTabById.get(tabId);
        if (!tab || (tab.url && tab.url.trim().length > 0)) {
          changed = true;
          continue;
        }
        next[tabId] = mode;
      }
      return changed ? next : prev;
    });
  }, [nav.tabs]);
  // Collapsible top chrome (Focus / Cinema mode) toggled by discreet arrow handle or Ctrl+Shift+H
  const [chromeCollapsed, setChromeCollapsed] = useState(false);
  const [chromeAnimating, setChromeAnimating] = useState(false);
  const chromeAnimTimerRef = useRef<number | null>(null);

  const setChromeCollapsedAnimated = useCallback(
    (nextOrUpdater: boolean | ((prev: boolean) => boolean)) => {
      setChromeCollapsed((prev) => {
        const next =
          typeof nextOrUpdater === 'function'
            ? nextOrUpdater(prev)
            : nextOrUpdater;
        if (next === prev) return prev;
        setChromeAnimating(true);
        if (chromeAnimTimerRef.current !== null) {
          window.clearTimeout(chromeAnimTimerRef.current);
        }
        chromeAnimTimerRef.current = window.setTimeout(() => {
          chromeAnimTimerRef.current = null;
          setChromeAnimating(false);
        }, 260);
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (chromeAnimTimerRef.current !== null) {
        window.clearTimeout(chromeAnimTimerRef.current);
      }
    };
  }, []);

  // Modal states (all wired to setOverlayOpen so WebContentsViews suspend safely)
  const [newProfileModalOpen, setNewProfileModalOpen] = useState(false);
  const [customViewportModalOpen, setCustomViewportModalOpen] = useState(false);
  const [editingViewport, setEditingViewport] = useState<ViewportState | null>(
    null,
  );
  const [mockModalOpen, setMockModalOpen] = useState(false);
  const [editingMockRule, setEditingMockRule] = useState<MockRule | null>(null);
  const [prefillMockRule, setPrefillMockRule] =
    useState<Partial<CreateMockRuleInput> | null>(null);
  const [replayEntry, setReplayEntry] = useState<NetworkEntry | null>(null);
  const [importMocksModalOpen, setImportMocksModalOpen] = useState(false);
  const [webAppsModalTab, setWebAppsModalTab] = useState<
    'install' | 'list' | null
  >(null);
  const [remoteModalOpen, setRemoteModalOpen] = useState(false);
  const [hostSessionPanelOpen, setHostSessionPanelOpen] = useState(false);
  const [passwordsModalOpen, setPasswordsModalOpen] = useState(false);
  const [passwordsPrefillUrl, setPasswordsPrefillUrl] = useState<
    string | undefined
  >(undefined);

  // Persistent Update Pop-up + Kinetic Reforge Animation state machine
  // (Pop-up returns automatically after snooze until the update is actually installed)
  const [previewUpdateState, setPreviewUpdateState] =
    useState<AppUpdateState | null>(null);
  const [updateOverlayOpen, setUpdateOverlayOpen] = useState(false);
  const [updateOverlayPhase, setUpdateOverlayPhase] =
    useState<UpdateExperiencePhase>('popup');
  const [updateReminderCount, setUpdateReminderCount] = useState(1);
  const [updateIsReturning, setUpdateIsReturning] = useState(false);
  const [nextUpdateReminderAt, setNextUpdateReminderAt] = useState<
    number | null
  >(null);
  const seenUpdateVersionRef = useRef<string | null>(null);
  const prevUpdateStatusRef = useRef<AppUpdateState['status']>(
    nav.updateState.status,
  );
  const updateReminderTimerRef = useRef<number | null>(null);

  const effectiveUpdateState = previewUpdateState ?? nav.updateState;
  const hasPendingUpdate =
    effectiveUpdateState.status === 'available' ||
    effectiveUpdateState.status === 'downloading' ||
    effectiveUpdateState.status === 'downloaded';
  const showUpdateExperience =
    updateOverlayOpen &&
    (hasPendingUpdate ||
      (updateOverlayPhase === 'animating' &&
        effectiveUpdateState.status === 'error'));

  const clearUpdateReminderTimer = useCallback(() => {
    if (updateReminderTimerRef.current !== null) {
      window.clearTimeout(updateReminderTimerRef.current);
      updateReminderTimerRef.current = null;
    }
    setNextUpdateReminderAt(null);
  }, []);

  useEffect(() => {
    return () => {
      if (updateReminderTimerRef.current !== null) {
        window.clearTimeout(updateReminderTimerRef.current);
        updateReminderTimerRef.current = null;
      }
    };
  }, []);

  // Automatically open persistent update pop-up when a new version is detected
  useEffect(() => {
    const status = effectiveUpdateState.status;
    const prevStatus = prevUpdateStatusRef.current;
    prevUpdateStatusRef.current = status;

    if (status === 'available' || status === 'downloaded') {
      const versionKey = effectiveUpdateState.availableVersion ?? 'pending';
      if (seenUpdateVersionRef.current !== versionKey) {
        seenUpdateVersionRef.current = versionKey;
        clearUpdateReminderTimer();
        setUpdateReminderCount(1);
        setUpdateIsReturning(false);
        setUpdateOverlayPhase('popup');
        setUpdateOverlayOpen(true);
      } else if (
        prevStatus === 'downloading' &&
        status === 'downloaded' &&
        !updateOverlayOpen
      ) {
        clearUpdateReminderTimer();
        setUpdateIsReturning(true);
        setUpdateOverlayPhase('popup');
        setUpdateOverlayOpen(true);
      }
      return;
    }

    if (
      status === 'idle' ||
      status === 'not-available' ||
      status === 'unsupported'
    ) {
      seenUpdateVersionRef.current = null;
      clearUpdateReminderTimer();
      setUpdateOverlayOpen(false);
      setUpdateOverlayPhase('popup');
    }
  }, [
    clearUpdateReminderTimer,
    effectiveUpdateState.availableVersion,
    effectiveUpdateState.status,
    updateOverlayOpen,
  ]);

  // Suspend native WebContentsViews whenever the update pop-up or Kinetic Reforge animation is open
  useEffect(() => {
    nav.setOverlayOpen('update-experience', showUpdateExperience);
    return () => {
      nav.setOverlayOpen('update-experience', false);
    };
  }, [nav.setOverlayOpen, showUpdateExperience]);

  // Dev/QA-only hook (never active in packaged production .exe) for visual verification
  useEffect(() => {
    if (nav.updateState.isPackaged || typeof window === 'undefined') return;
    const w = window as unknown as {
      __naveasyPreviewUpdate?: (
        next: AppUpdateState | null,
        phase?: UpdateExperiencePhase,
      ) => void;
    };
    w.__naveasyPreviewUpdate = (next, phase) => {
      setPreviewUpdateState(next);
      if (next && phase) {
        setUpdateOverlayPhase(phase);
        setUpdateOverlayOpen(true);
      } else if (!next) {
        setUpdateOverlayOpen(false);
      }
    };
    return () => {
      delete w.__naveasyPreviewUpdate;
    };
  }, [nav.updateState.isPackaged]);

  const handleSnoozeUpdate = useCallback(() => {
    clearUpdateReminderTimer();
    setUpdateOverlayOpen(false);
    setUpdateOverlayPhase('popup');

    const returnAt = Date.now() + UPDATE_REMINDER_INTERVAL_MS;
    setNextUpdateReminderAt(returnAt);
    updateReminderTimerRef.current = window.setTimeout(() => {
      updateReminderTimerRef.current = null;
      setNextUpdateReminderAt(null);
      setUpdateReminderCount((c) => c + 1);
      setUpdateIsReturning(true);
      setUpdateOverlayPhase('popup');
      setUpdateOverlayOpen(true);
    }, UPDATE_REMINDER_INTERVAL_MS);
  }, [clearUpdateReminderTimer]);

  const handleStartUpdateFlow = useCallback(() => {
    clearUpdateReminderTimer();
    setUpdateOverlayPhase('animating');
    setUpdateOverlayOpen(true);

    if (previewUpdateState) return;

    if (
      nav.updateState.status === 'available' ||
      nav.updateState.status === 'error'
    ) {
      void nav.downloadUpdate();
    }
  }, [clearUpdateReminderTimer, nav, previewUpdateState]);

  const handleReopenUpdateFromChip = useCallback(() => {
    clearUpdateReminderTimer();
    if (effectiveUpdateState.status === 'downloading') {
      setUpdateOverlayPhase('animating');
    } else {
      setUpdateIsReturning(true);
      setUpdateOverlayPhase('popup');
    }
    setUpdateOverlayOpen(true);
  }, [clearUpdateReminderTimer, effectiveUpdateState.status]);

  const handleRetryUpdate = useCallback(() => {
    if (previewUpdateState) return;
    clearUpdateReminderTimer();
    setUpdateOverlayPhase('animating');
    setUpdateOverlayOpen(true);
    if (nav.updateState.availableVersion) {
      void nav.downloadUpdate();
    } else {
      void nav.checkForUpdates();
    }
  }, [clearUpdateReminderTimer, nav, previewUpdateState]);

  const handleInstallAndRestartFromOverlay = useCallback(async () => {
    if (previewUpdateState) {
      setPreviewUpdateState(null);
      setUpdateOverlayOpen(false);
      return true;
    }
    return nav.installUpdateAndRestart();
  }, [nav, previewUpdateState]);

  // Suspend native WebContentsViews whenever the full-screen remote viewer
  // or Host Active Session Chat dock is open
  useEffect(() => {
    nav.setOverlayOpen('remote-viewer', Boolean(remote.viewerSession));
    return () => {
      nav.setOverlayOpen('remote-viewer', false);
    };
  }, [nav.setOverlayOpen, remote.viewerSession]);

  const activeHostSessions = remote.remoteState.activeSessions ?? [];
  const showHostSessionDock =
    hostSessionPanelOpen && activeHostSessions.length > 0;

  useEffect(() => {
    if (activeHostSessions.length === 0 && hostSessionPanelOpen) {
      setHostSessionPanelOpen(false);
    }
  }, [activeHostSessions.length, hostSessionPanelOpen]);

  useEffect(() => {
    nav.setOverlayOpen('remote-host-dock', showHostSessionDock);
    return () => {
      nav.setOverlayOpen('remote-host-dock', false);
    };
  }, [nav.setOverlayOpen, showHostSessionDock]);

  const totalHostUnreadChat = Object.values(remote.hostChatUnread).reduce(
    (acc, n) => acc + n,
    0,
  );

  // Persist Inspector layout
  useEffect(() => {
    try {
      const payload: SavedInspectorLayout = {
        open: inspectorOpen,
        dock: inspectorDock,
        bottomSize: inspectorBottomSize,
        rightSize: inspectorRightSize,
        tab: inspectorTab,
      };
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    inspectorOpen,
    inspectorDock,
    inspectorBottomSize,
    inspectorRightSize,
    inspectorTab,
  ]);

  // Handle renderer-owned keyboard shortcuts forwarded from main process (even when a WebContentsView had focus!)
  // Note: 'reload', 'back', 'forward', and 'toggle-devtools' are already executed directly in main process.
  useEffect(() => {
    if (!nav.lastShortcut) return;
    const { action } = nav.lastShortcut;
    switch (action) {
      case 'focus-url':
        setChromeCollapsedAnimated(false);
        setFocusUrlTrigger((n) => n + 1);
        break;
      case 'new-tab':
        setChromeCollapsedAnimated(false);
        break;
      case 'toggle-chrome':
        setChromeCollapsedAnimated((prev) => !prev);
        break;
      case 'toggle-inspector':
        setInspectorOpen((prev) => !prev);
        break;
      case 'zoom-in':
        if (isActiveTabCleanHomeRef.current) break;
        setStageZoom((prev) => {
          const base = typeof prev === 'number' ? prev : 1;
          return Number(Math.min(2, base + 0.1).toFixed(2));
        });
        break;
      case 'zoom-out':
        if (isActiveTabCleanHomeRef.current) break;
        setStageZoom((prev) => {
          const base = typeof prev === 'number' ? prev : 1;
          return Number(Math.max(0.25, base - 0.1).toFixed(2));
        });
        break;
      case 'zoom-reset':
        if (isActiveTabCleanHomeRef.current) break;
        setStageZoom('auto');
        break;
      default:
        break;
    }
  }, [nav.lastShortcut]);

  // Modal open/close helpers
  const openNewProfileModal = useCallback(() => {
    nav.setOverlayOpen('modal-new-profile', true);
    setNewProfileModalOpen(true);
  }, [nav]);

  const closeNewProfileModal = useCallback(() => {
    setNewProfileModalOpen(false);
    nav.setOverlayOpen('modal-new-profile', false);
  }, [nav]);

  const openCustomViewportModal = useCallback(() => {
    setEditingViewport(null);
    nav.setOverlayOpen('modal-custom-viewport', true);
    setCustomViewportModalOpen(true);
  }, [nav]);

  const openEditViewportModal = useCallback(
    (vp: ViewportState) => {
      setEditingViewport(vp);
      nav.setOverlayOpen('modal-custom-viewport', true);
      setCustomViewportModalOpen(true);
    },
    [nav],
  );

  const closeCustomViewportModal = useCallback(() => {
    setCustomViewportModalOpen(false);
    setEditingViewport(null);
    nav.setOverlayOpen('modal-custom-viewport', false);
  }, [nav]);

  const openNewMockModal = useCallback(() => {
    setEditingMockRule(null);
    setPrefillMockRule(null);
    nav.setOverlayOpen('modal-mock-rule', true);
    setMockModalOpen(true);
  }, [nav]);

  const openEditMockModal = useCallback(
    (rule: MockRule) => {
      setPrefillMockRule(null);
      setEditingMockRule(rule);
      nav.setOverlayOpen('modal-mock-rule', true);
      setMockModalOpen(true);
    },
    [nav],
  );

  const openMockFromNetworkEntry = useCallback(
    (entry: NetworkEntry) => {
      let pathPattern = entry.url;
      let ruleName = `Mock ${entry.method}`;
      try {
        const parsed = new URL(entry.url);
        pathPattern = `${parsed.pathname}${parsed.search}`;
        ruleName = `Mock ${entry.method} ${parsed.pathname.slice(0, 48)}`;
      } catch {
        // Keep full url
      }
      const upperMethod = entry.method.toUpperCase() as MockHttpMethod;
      setEditingMockRule(null);
      setPrefillMockRule({
        name: ruleName,
        enabled: true,
        autoCors: true,
        matchType: 'substring',
        urlPattern: pathPattern,
        method: ALLOWED_MOCK_METHODS.has(upperMethod) ? upperMethod : 'ALL',
        statusCode: entry.status ?? 200,
        delayMs: 0,
        responseHeaders: [
          {
            name: 'Content-Type',
            value: entry.mimeType || 'application/json; charset=utf-8',
          },
        ],
        responseBody: entry.responseBodyPreview ?? '{\n  "mocked": true\n}',
      });
      nav.setOverlayOpen('modal-mock-rule', true);
      setMockModalOpen(true);
    },
    [nav],
  );

  const closeMockModal = useCallback(() => {
    setMockModalOpen(false);
    setEditingMockRule(null);
    setPrefillMockRule(null);
    nav.setOverlayOpen('modal-mock-rule', false);
  }, [nav]);

  const openReplayModal = useCallback(
    (entry: NetworkEntry) => {
      nav.setOverlayOpen('modal-replay', true);
      setReplayEntry(entry);
    },
    [nav],
  );

  const closeReplayModal = useCallback(() => {
    setReplayEntry(null);
    nav.setOverlayOpen('modal-replay', false);
  }, [nav]);

  const openImportMocksModal = useCallback(() => {
    nav.setOverlayOpen('modal-import-mocks', true);
    setImportMocksModalOpen(true);
  }, [nav]);

  const closeImportMocksModal = useCallback(() => {
    setImportMocksModalOpen(false);
    nav.setOverlayOpen('modal-import-mocks', false);
  }, [nav]);

  const openWebAppsModal = useCallback(
    (tab: 'install' | 'list') => {
      nav.setOverlayOpen('modal-webapps', true);
      setWebAppsModalTab(tab);
    },
    [nav],
  );

  const closeWebAppsModal = useCallback(() => {
    setWebAppsModalTab(null);
    nav.setOverlayOpen('modal-webapps', false);
  }, [nav]);

  const openRemoteModal = useCallback(() => {
    nav.setOverlayOpen('modal-remote', true);
    setRemoteModalOpen(true);
  }, [nav]);

  const closeRemoteModal = useCallback(() => {
    setRemoteModalOpen(false);
    nav.setOverlayOpen('modal-remote', false);
  }, [nav]);

  const openPasswordsModal = useCallback(
    (prefillUrl?: string) => {
      setPasswordsPrefillUrl(prefillUrl);
      nav.setOverlayOpen('modal-passwords', true);
      setPasswordsModalOpen(true);
    },
    [nav],
  );

  const closePasswordsModal = useCallback(() => {
    setPasswordsModalOpen(false);
    setPasswordsPrefillUrl(undefined);
    nav.setOverlayOpen('modal-passwords', false);
  }, [nav]);

  // Action handlers
  const handleAddPresetViewport = useCallback(
    async (preset: Exclude<ViewportPresetId, 'custom'>) => {
      const currentUrl = nav.activeViewport?.url || undefined;
      await nav.createViewport({
        preset,
        initialUrl: currentUrl,
      });
    },
    [nav],
  );

  const handleSaveCustomOrEditedViewport = useCallback(
    async (input: CreateViewportInput, editingViewportId?: string) => {
      if (editingViewportId) {
        const updated = await nav.updateViewportPreset(editingViewportId, input);
        if (!updated) throw new Error('Falha ao atualizar tela');
      } else {
        const created = await nav.createViewport(input);
        if (!created) throw new Error('Falha ao criar tela customizada');
      }
    },
    [nav],
  );

  const handleResizeViewport = useCallback(
    async (vp: ViewportState, width: number, height: number) => {
      await nav.updateViewportPreset(vp.id, {
        preset: vp.preset,
        label: vp.label,
        width,
        height,
        deviceScaleFactor: vp.deviceScaleFactor,
        mobile: vp.mobile,
        hasTouch: vp.hasTouch,
        // Preserve native Chromium Desktop UA when molding a Desktop container
        userAgent: vp.preset === 'desktop' ? undefined : vp.userAgent,
        fluidMode: false,
      });
    },
    [nav],
  );

  const handleCreateProfile = useCallback(
    async (input: CreateProfileInput, activateImmediately: boolean) => {
      const created = await nav.createProfile(input);
      if (!created) {
        throw new Error('Não foi possível criar o perfil');
      }
      if (activateImmediately) {
        await nav.switchProfile(created.id);
      }
    },
    [nav],
  );

  const handleSaveMockRule = useCallback(
    async (input: CreateMockRuleInput, editingId?: string) => {
      if (editingId) {
        await nav.updateMockRule({ id: editingId, patch: input });
      } else {
        await nav.addMockRule(input);
      }
    },
    [nav],
  );

  const handleToggleBookmark = useCallback(
    async (
      url: string,
      title?: string,
      meta?: { faviconUrl?: string | null; sourceViewportId?: string },
    ) => {
      const normalized = url.replace(/\/$/, '');
      const existing = nav.bookmarks.find(
        (b) => b.url.replace(/\/$/, '') === normalized,
      );
      if (existing) {
        await nav.removeBookmark(existing.id);
      } else {
        let label = title?.trim() || url;
        try {
          const parsed = new URL(url);
          if (!title || title === 'Nova Aba') {
            label = parsed.host + (parsed.pathname === '/' ? '' : parsed.pathname);
          }
        } catch {
          // Keep label
        }
        await nav.addBookmark({
          label: label.slice(0, 64),
          url,
          ...(meta?.faviconUrl ? { faviconUrl: meta.faviconUrl } : {}),
          ...(meta?.sourceViewportId
            ? { sourceViewportId: meta.sourceViewportId }
            : {}),
        });
      }
    },
    [nav],
  );

  const handleInspectSecurity = useCallback((viewportId: string) => {
    setSecurityFocusViewportId(viewportId);
    setInspectorTab('security');
    setInspectorOpen(true);
  }, []);

  const currentInspectorSize =
    inspectorDock === 'bottom'
      ? Math.min(
          inspectorBottomSize,
          Math.max(180, Math.floor(winSize.height * 0.36)),
        )
      : Math.min(
          inspectorRightSize,
          Math.max(340, Math.floor(winSize.width * 0.42)),
        );

  const handleInspectorSizeChange = useCallback(
    (nextSize: number) => {
      if (inspectorDock === 'bottom') {
        setInspectorBottomSize(nextSize);
      } else {
        setInspectorRightSize(nextSize);
      }
    },
    [inspectorDock],
  );

  const activeMockCount = nav.mockRules.filter((r) => r.enabled).length;
  const consoleErrorCount = useMemo(
    () =>
      nav.consoleEntries.filter(
        (c) => c.level === 'error' || c.level === 'exception',
      ).length,
    [nav.consoleEntries],
  );

  const handleCreateTab = useCallback(() => {
    setFocusUrlTrigger((n) => n + 1);
    void nav.createTab();
  }, [nav]);

  const handleTowerModeChange = useCallback(
    (mode: TowerViewMode) => {
      const targetTabId = nav.activeTabId;
      if (!targetTabId) return;
      setTowerModeByTab((prev) => {
        if ((prev[targetTabId] ?? 'home-search') === mode) return prev;
        return { ...prev, [targetTabId]: mode };
      });
    },
    [nav.activeTabId],
  );

  const handleTowerLogoClick = useCallback(async () => {
    setChromeCollapsedAnimated(false);
    const currentTabId = nav.activeTabId;
    if (isActiveTabCleanHome && currentTabId) {
      setTowerModeByTab((prev) => {
        const current = prev[currentTabId] ?? 'home-search';
        return {
          ...prev,
          [currentTabId]:
            current === 'tower-interactive'
              ? 'home-search'
              : 'tower-interactive',
        };
      });
      return;
    }

    const existingHomeTab = nav.tabs.find(
      (t) => !(t.url && t.url.trim().length > 0) && t.viewportCount === 1,
    );
    if (existingHomeTab) {
      setTowerModeByTab((prev) => ({
        ...prev,
        [existingHomeTab.id]: 'tower-interactive',
      }));
      if (stageZoom !== 'auto') {
        setStageZoom('auto');
      }
      if (existingHomeTab.id !== currentTabId) {
        await nav.switchTab(existingHomeTab.id);
      }
      return;
    }

    if (stageZoom !== 'auto') {
      setStageZoom('auto');
    }
    const created = await nav.createTab();
    if (created?.id) {
      setTowerModeByTab((prev) => ({
        ...prev,
        [created.id]: 'tower-interactive',
      }));
    }
  }, [
    isActiveTabCleanHome,
    nav,
    setChromeCollapsedAnimated,
    stageZoom,
  ]);

  const handleNavigate = useCallback(
    (url: string, viewportId?: string) => {
      const currentTabId = nav.activeTabId;
      if (currentTabId) {
        setTowerModeByTab((prev) => {
          if (!prev[currentTabId]) return prev;
          const next = { ...prev };
          delete next[currentTabId];
          return next;
        });
      }
      void nav.navigate(url, viewportId);
    },
    [nav],
  );

  const layoutVersion = `${nav.activeTabId ?? ''}-${inspectorOpen}-${inspectorDock}-${currentInspectorSize}-${Boolean(nav.notice)}-${Boolean(nav.pendingPasswordPrompt)}-${nav.isElectronBridge}-${stageZoom}-${chromeCollapsed}`;

  return (
    <OverlayProvider onOverlayChange={nav.setOverlayOpen}>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-canvas text-ink">
        {/* Smoothly Collapsible Top Chrome (TabBar + TopBar) */}
        <div
          data-chrome-shell="true"
          data-chrome-collapsed={chromeCollapsed ? 'true' : 'false'}
          className={`chrome-collapse-shell shrink-0 ${
            chromeCollapsed ? 'is-collapsed' : ''
          } ${chromeAnimating ? 'is-animating' : ''}`}
        >
          <div className="chrome-collapse-inner">
            {/* Integrated Frameless Titlebar + Tab Strip */}
            <TabBar
              tabs={nav.tabs}
              activeTabId={nav.activeTabId}
              profiles={nav.profiles}
              windowState={nav.windowState}
              preferences={nav.preferences}
              installedAppsCount={nav.installedApps.length}
              savedPasswordsCount={nav.passwordVault.items.length}
              remoteOnline={
                remote.remoteState.hostEnabled && remote.relayStatus === 'online'
              }
              remoteActiveSessions={remote.remoteState.activeSessionsCount}
              appVersion={nav.appVersions.app}
              updateState={effectiveUpdateState}
              isTowerInteractive={
                isActiveTabCleanHome && activeTowerMode === 'tower-interactive'
              }
              onTowerLogoClick={() => void handleTowerLogoClick()}
              onSelectTab={(tabId) => void nav.switchTab(tabId)}
              onCreateTab={handleCreateTab}
              onCloseTab={(tabId) => void nav.closeTab(tabId)}
              onDuplicateTab={(tabId) => void nav.duplicateTab(tabId)}
              onMinimizeWindow={nav.minimizeWindow}
              onToggleMaximizeWindow={nav.toggleMaximizeWindow}
              onCloseWindow={nav.closeWindow}
              onUpdatePreferences={(patch) => void nav.updatePreferences(patch)}
              onReplaySplash={() => void nav.replaySplash()}
              onOpenWebApps={() =>
                openWebAppsModal(
                  nav.activeViewport?.url
                    ? 'install'
                    : nav.installedApps.length > 0
                      ? 'list'
                      : 'install',
                )
              }
              onOpenPasswords={() => openPasswordsModal()}
              onOpenRemoteAccess={openRemoteModal}
              onCheckForUpdates={() => void nav.checkForUpdates()}
              onInstallUpdate={handleStartUpdateFlow}
              onOverlayChange={nav.setOverlayOpen}
            />

            {/* Top Navigation & Control Bar */}
            <TopBar
              activeViewport={nav.activeViewport}
              viewports={nav.viewports}
              profiles={nav.profiles}
              activeProfile={nav.activeProfile}
              bookmarks={nav.bookmarks}
              installedApps={nav.installedApps}
              savedPasswords={nav.passwordVault.items}
              hasPendingPasswordPrompt={Boolean(nav.pendingPasswordPrompt)}
              searchEngine={nav.searchEngine}
              history={nav.history}
              downloads={nav.downloads}
              syncNavigation={nav.syncNavigation}
              syncScroll={nav.syncScroll}
              inspectorOpen={inspectorOpen}
              inspectorDock={inspectorDock}
              networkCount={nav.networkEntries.length}
              activeMockCount={activeMockCount}
              consoleErrorCount={consoleErrorCount}
              focusUrlTrigger={focusUrlTrigger}
              onNavigate={(url) => handleNavigate(url)}
              onGoBack={() => void nav.goBack()}
              onGoForward={() => void nav.goForward()}
              onReload={() => void nav.reload()}
              onStop={() => void nav.stop()}
              onAddPresetViewport={(preset) =>
                void handleAddPresetViewport(preset)
              }
              onOpenCustomViewport={openCustomViewportModal}
              onToggleSync={() => void nav.toggleSyncNavigation()}
              onToggleSyncScroll={() => void nav.toggleSyncScroll()}
              onToggleBookmark={(url, title, meta) =>
                void handleToggleBookmark(url, title, meta)
              }
              onOpenInstallApp={(tab) => openWebAppsModal(tab)}
              onLaunchWebApp={(appId) => void nav.launchWebApp(appId)}
              onOpenPasswordsManager={(url) => openPasswordsModal(url)}
              onFillPasswordInViewport={nav.fillPasswordInViewport}
              onCopyPassword={nav.copyPassword}
              onChangeSearchEngine={(eng) => void nav.setSearchEngine(eng)}
              onGetOmniboxSuggestions={nav.getOmniboxSuggestions}
              onRefreshHistory={(pid) => void nav.refreshHistory(pid)}
              onClearHistory={(pid) => void nav.clearHistory(pid)}
              onRemoveHistoryItem={(id) => void nav.removeHistoryItem(id)}
              onCancelDownload={(id) => void nav.cancelDownload(id)}
              onShowDownloadInFolder={(id) => void nav.showDownloadInFolder(id)}
              onClearDownloads={() => void nav.clearDownloads()}
              onSwitchProfile={(id) => void nav.switchProfile(id)}
              onOpenNewProfile={openNewProfileModal}
              onToggleInspector={() => setInspectorOpen((prev) => !prev)}
              onToggleInspectorDock={() =>
                setInspectorDock((prev) =>
                  prev === 'bottom' ? 'right' : 'bottom',
                )
              }
              onOverlayChange={nav.setOverlayOpen}
            />
          </div>
        </div>

        {/* Discreet Arrow Handle Between Top Menu and Site Stage (never covered by WebContentsView) */}
        <div
          onDoubleClick={chromeCollapsed ? nav.toggleMaximizeWindow : undefined}
          className={`relative z-20 flex h-3.5 shrink-0 items-center justify-center border-b border-line/70 bg-canvas select-none transition-colors ${
            chromeCollapsed ? 'app-drag-region hover:bg-surface' : ''
          }`}
        >
          <button
            type="button"
            data-chrome-toggle="true"
            aria-expanded={!chromeCollapsed}
            aria-label={
              chromeCollapsed
                ? 'Mostrar menu superior'
                : 'Recolher menu superior'
            }
            title={
              chromeCollapsed
                ? 'Mostrar menu superior (Ctrl+Shift+H)'
                : 'Recolher menu superior para focar no site (Ctrl+Shift+H)'
            }
            onClick={() => setChromeCollapsedAnimated((prev) => !prev)}
            className="app-no-drag group flex h-3.5 w-14 items-center justify-center rounded-b-md text-ink-subtle transition hover:bg-elevated hover:text-ink"
          >
            <ChevronUp
              className={`h-3 w-3 transition-transform duration-200 ease-out ${
                chromeCollapsed ? 'rotate-180' : 'rotate-0'
              }`}
            />
          </button>
        </div>

        {/* Fallback notice when opened outside Electron (isolated check) */}
        {!nav.isElectronBridge && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-warn-border bg-warn-bg px-3 py-1.5 text-[11px] text-warn">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span>
                <strong>Modo Preview Isolado:</strong> bridge{' '}
                <code className="font-mono">window.naveasy</code> não detectado.
              </span>
            </div>
          </div>
        )}

        {/* Chrome-style Save / Update Password Bar (shifts ViewportStage cleanly without hiding the page) */}
        {nav.pendingPasswordPrompt && (
          <SavePasswordBar
            prompt={nav.pendingPasswordPrompt}
            onResolve={nav.resolvePasswordPrompt}
          />
        )}

        {/* Inline Alert / Blocked URL Banner */}
        {nav.notice && (
          <div
            className={`flex shrink-0 items-center justify-between gap-3 border-b px-3 py-1.5 text-xs ${
              nav.notice.kind === 'error'
                ? 'border-err-border bg-err-bg text-err'
                : nav.notice.kind === 'warn'
                  ? 'border-warn-border bg-warn-bg text-warn'
                  : nav.notice.kind === 'success'
                    ? 'border-ok-border bg-ok-bg text-ok'
                    : 'border-accent-border bg-accent-soft text-accent-text'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              {nav.notice.kind === 'error' ? (
                <AlertCircle className="h-4 w-4 shrink-0" />
              ) : nav.notice.kind === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <Info className="h-4 w-4 shrink-0" />
              )}
              <span className="font-semibold">{nav.notice.title}</span>
              {nav.notice.detail && (
                <span className="truncate font-mono text-[11px] opacity-85">
                  — {nav.notice.detail}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={nav.dismissNotice}
              className="shrink-0 rounded p-0.5 opacity-80 transition hover:bg-elevated hover:opacity-100"
              title="Fechar aviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Central Workspace: Multi-Viewport Stage + Collapsible Dockable Inspector */}
        <main
          className={`flex min-h-0 min-w-0 flex-1 overflow-hidden ${
            inspectorDock === 'bottom' ? 'flex-col' : 'flex-row'
          }`}
        >
          <ViewportStage
            activeTabId={nav.activeTabId}
            viewports={nav.viewports}
            activeViewportId={nav.activeViewportId}
            profiles={nav.profiles}
            bookmarks={nav.bookmarks}
            searchEngine={nav.searchEngine}
            viewsSuspended={nav.viewsSuspended}
            isElectronBridge={nav.isElectronBridge}
            securityReports={nav.securityReports}
            stageZoom={stageZoom}
            networkCondition={nav.networkCondition}
            cacheDisabled={nav.cacheDisabled}
            chromeCollapsed={chromeCollapsed}
            layoutVersion={layoutVersion}
            towerMode={activeTowerMode}
            theme={nav.preferences.theme}
            onTowerModeChange={handleTowerModeChange}
            onChangeStageZoom={setStageZoom}
            onSelectViewport={(id) => void nav.setActiveViewport(id)}
            onReloadViewport={(id) => void nav.reload(id)}
            onStopViewport={(id) => void nav.stop(id)}
            onGoBackViewport={(id) => void nav.goBack(id)}
            onRotateViewport={(id) => void nav.rotateViewport(id)}
            onEditViewport={openEditViewportModal}
            onResizeViewport={(vp, width, height) =>
              void handleResizeViewport(vp, width, height)
            }
            onSetViewportProfile={(vpId, profileId) =>
              void nav.setViewportProfile(vpId, profileId)
            }
            onSetViewportFluidMode={(vpId, fluidMode) =>
              void nav.setViewportFluidMode(vpId, fluidMode)
            }
            onCaptureScreenshot={(vpId, mode) =>
              void nav.captureScreenshot(vpId, mode)
            }
            onToggleDevTools={(vp) => void nav.toggleDevTools(vp)}
            onCloseViewport={(id) => void nav.closeViewport(id)}
            onNavigateViewport={(url, vpId) => handleNavigate(url, vpId)}
            onChangeSearchEngine={(eng) => void nav.setSearchEngine(eng)}
            onAddBookmark={nav.addBookmark}
            onRemoveBookmark={(id) => void nav.removeBookmark(id)}
            onInspectSecurity={handleInspectSecurity}
            onBoundsChange={nav.updateViewportBounds}
            onOverlayChange={nav.setOverlayOpen}
          />

          {inspectorOpen && (
            <InspectorPanel
              dock={inspectorDock}
              size={currentInspectorSize}
              activeTab={inspectorTab}
              securityFocusViewportId={securityFocusViewportId}
              viewports={nav.viewports}
              activeViewportId={nav.activeViewportId}
              profiles={nav.profiles}
              activeProfileId={nav.activeProfileId}
              networkEntries={nav.networkEntries}
              consoleEntries={nav.consoleEntries}
              networkCondition={nav.networkCondition}
              cacheDisabled={nav.cacheDisabled}
              securityReports={nav.securityReports}
              mockRules={nav.mockRules}
              onChangeTab={setInspectorTab}
              onChangeSize={handleInspectorSizeChange}
              onToggleDock={() =>
                setInspectorDock((prev) =>
                  prev === 'bottom' ? 'right' : 'bottom',
                )
              }
              onClose={() => setInspectorOpen(false)}
              onOverlayChange={nav.setOverlayOpen}
              onClearNetwork={(vpId) => void nav.clearNetworkEntries(vpId)}
              onSetNetworkConditions={(preset) =>
                void nav.setNetworkConditions(preset)
              }
              onSetCacheDisabled={(disabled) =>
                void nav.setCacheDisabled(disabled)
              }
              onExportHar={(vpId) => void nav.exportHar(vpId)}
              onDecodeJwt={nav.decodeJwt}
              onCreateMockFromEntry={openMockFromNetworkEntry}
              onOpenReplayModal={openReplayModal}
              onClearConsole={(vpId) => void nav.clearConsoleEntries(vpId)}
              onReauditSecurity={nav.reauditViewport}
              onExportSecurityReport={(vpId, fmt) =>
                void nav.exportSecurityReport(vpId, fmt)
              }
              onOpenNewMockModal={openNewMockModal}
              onOpenEditMockModal={openEditMockModal}
              onOpenImportMocksModal={openImportMocksModal}
              onExportMockRules={() => void nav.exportMockRulesJson()}
              onToggleMockRule={(id, enabled) =>
                void nav.toggleMockRule(id, enabled)
              }
              onMoveMockRule={(id, dir) => void nav.moveMockRule(id, dir)}
              onRemoveMockRule={(id) => void nav.removeMockRule(id)}
              onClearMockHits={() => void nav.clearMockHits()}
              onApplyProfileProxy={nav.setProfileProxy}
              onListCookies={nav.listCookies}
              onSetCookie={nav.setCookie}
              onRemoveCookie={nav.removeCookie}
              onGetWebStorage={nav.getWebStorage}
              onSetWebStorage={nav.setWebStorage}
              onRemoveWebStorage={nav.removeWebStorage}
              onClearWebStorage={nav.clearWebStorage}
              onOpenNewProfileModal={openNewProfileModal}
              onQuickCreateProfile={nav.createProfile}
              onSwitchProfile={(id) => void nav.switchProfile(id)}
              onClearProfileData={nav.clearProfileData}
              onDeleteProfile={(id) => void nav.deleteProfile(id)}
            />
          )}
        </main>

        {/* Smoothly Collapsible Minimal Footer Status Strip */}
        <div
          className={`chrome-collapse-shell chrome-collapse-clip shrink-0 ${
            chromeCollapsed ? 'is-collapsed' : ''
          }`}
        >
          <div className="chrome-collapse-inner">
            <footer className="flex h-6 shrink-0 items-center justify-between gap-3 border-t border-line bg-surface px-3 font-mono text-[10px] text-ink-muted select-none">
              <div className="flex items-center gap-3 overflow-hidden">
                <span className="truncate">
                  Perfil:{' '}
                  <strong className="font-medium text-ink-secondary">
                    {nav.activeProfile?.name ?? 'Padrão'}
                  </strong>
                </span>
                {nav.viewports.length > 1 && (
                  <span>
                    Telas:{' '}
                    <strong className="font-medium text-ink-secondary">
                      {nav.viewports.length}
                    </strong>
                  </span>
                )}
                {nav.activeProfile &&
                  nav.activeProfile.proxy.mode !== 'direct' && (
                    <span className="text-accent-text">
                      Proxy: {nav.activeProfile.proxy.mode}
                    </span>
                  )}
                {nav.lastMockHit && (
                  <span className="hidden items-center gap-1 truncate text-warn md:inline-flex">
                    <Zap className="h-2.5 w-2.5 shrink-0" />
                    Mock: {nav.lastMockHit.ruleName} (
                    {nav.lastMockHit.statusCode})
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-3">
                {remote.remoteState.hostEnabled && (
                  <div className="flex items-center gap-1">
                    {remote.remoteState.activeSessionsCount > 0 ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setHostSessionPanelOpen((prev) => !prev)
                          }
                          className="flex items-center gap-1.5 rounded bg-warn-bg px-1.5 py-0.5 text-warn transition hover:opacity-90"
                          title="Abrir chat e controles da sessão remota ativa"
                        >
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-warn" />
                          <span>
                            Remoto: {remote.remoteState.activeSessionsCount}{' '}
                            conectado · Chat
                          </span>
                          {totalHostUnreadChat > 0 && (
                            <span className="rounded-full bg-err px-1.5 text-[9px] font-bold text-white">
                              {totalHostUnreadChat}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={remote.kickAllIncomingSessions}
                          className="rounded border border-err-border bg-err-bg px-1.5 py-0.5 text-[10px] font-semibold text-err transition hover:opacity-90"
                          title="Encerrar imediatamente todas as sessões remotas ativas"
                        >
                          Encerrar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={openRemoteModal}
                        className={`flex items-center gap-1.5 rounded px-1.5 py-0.5 transition ${
                          remote.relayStatus === 'online'
                            ? 'text-ok hover:bg-elevated'
                            : remote.relayStatus === 'error'
                              ? 'text-err hover:bg-elevated'
                              : 'text-ink-muted hover:bg-elevated'
                        }`}
                        title={
                          remote.relayError
                            ? remote.relayError
                            : 'Abrir configurações do NavEasy Remote'
                        }
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            remote.relayStatus === 'online'
                              ? 'bg-ok'
                              : remote.relayStatus === 'error'
                                ? 'bg-err'
                                : 'bg-ink-subtle'
                          }`}
                        />
                        <span>
                          {remote.relayStatus === 'online'
                            ? `Remoto Online (${remote.remoteState.formattedDeviceId})`
                            : remote.relayStatus === 'error'
                              ? 'Remoto: offline (clique p/ ver)'
                              : 'Remoto: conectando...'}
                        </span>
                      </button>
                    )}
                  </div>
                )}
                {hasPendingUpdate && !showUpdateExperience && (
                  <button
                    type="button"
                    data-update-footer-chip="true"
                    onClick={handleReopenUpdateFromChip}
                    className="flex items-center gap-1.5 rounded border border-ok-border bg-ok-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ok transition hover:opacity-90"
                    title={
                      effectiveUpdateState.status === 'downloading'
                        ? `Baixando NavEasy v${effectiveUpdateState.availableVersion ?? ''} (${effectiveUpdateState.downloadPercent ?? 0}%) — clique para acompanhar`
                        : nextUpdateReminderAt
                          ? `NavEasy v${effectiveUpdateState.availableVersion ?? ''} disponível — aviso retorna em ~${Math.max(1, Math.ceil((nextUpdateReminderAt - Date.now()) / 60000))} min. Clique para atualizar agora.`
                          : `NavEasy v${effectiveUpdateState.availableVersion ?? ''} disponível — clique para atualizar agora`
                    }
                  >
                    <Download className="h-2.5 w-2.5 animate-pulse" />
                    <span>
                      {effectiveUpdateState.status === 'downloading'
                        ? `Baixando v${effectiveUpdateState.availableVersion ?? ''} (${effectiveUpdateState.downloadPercent ?? 0}%)`
                        : `Atualizar v${effectiveUpdateState.availableVersion ?? ''}`}
                    </span>
                  </button>
                )}
                <span className="hidden text-ink-subtle sm:inline">
                  NavEasy · Teltech
                </span>
                <span>Chromium {nav.appVersions.chrome}</span>
              </div>
            </footer>
          </div>
        </div>

        {/* Modals (native WebContentsViews are guaranteed suspended while any modal is open) */}
        {newProfileModalOpen && (
          <NewProfileModal
            onClose={closeNewProfileModal}
            onSubmit={handleCreateProfile}
          />
        )}

        {customViewportModalOpen && (
          <CustomViewportModal
            defaultUrl={nav.activeViewport?.url || undefined}
            editingViewport={editingViewport}
            profiles={nav.profiles}
            defaultProfileId={nav.activeProfileId}
            onClose={closeCustomViewportModal}
            onSubmit={handleSaveCustomOrEditedViewport}
          />
        )}

        {mockModalOpen && (
          <MockRuleModal
            initialRule={editingMockRule}
            prefill={prefillMockRule}
            viewports={nav.viewports}
            profiles={nav.profiles}
            onClose={closeMockModal}
            onSave={handleSaveMockRule}
          />
        )}

        {replayEntry && (
          <ReplayModal
            entry={replayEntry}
            profiles={nav.profiles}
            onClose={closeReplayModal}
            onReplay={nav.replayRequest}
          />
        )}

        {importMocksModalOpen && (
          <ImportMocksModal
            onClose={closeImportMocksModal}
            onImport={async (rawJson, mode) => {
              await nav.importMockRulesJson(rawJson, mode);
            }}
          />
        )}

        {webAppsModalTab && (
          <WebAppsModal
            initialTab={webAppsModalTab}
            activeViewport={nav.activeViewport}
            profiles={nav.profiles}
            activeProfileId={nav.activeProfileId}
            installedApps={nav.installedApps}
            onClose={closeWebAppsModal}
            onInstall={nav.installWebApp}
            onLaunch={nav.launchWebApp}
            onUninstall={nav.uninstallWebApp}
          />
        )}

        {passwordsModalOpen && (
          <PasswordsModal
            vault={nav.passwordVault}
            profiles={nav.profiles}
            activeProfileId={nav.activeProfileId}
            activeViewport={nav.activeViewport}
            initialAddUrl={passwordsPrefillUrl}
            onClose={closePasswordsModal}
            onNavigate={(url) => handleNavigate(url)}
            onAddPassword={nav.addPassword}
            onUpdatePassword={nav.updatePassword}
            onRemovePassword={nav.removePassword}
            onRevealPassword={nav.revealPassword}
            onCopyPassword={nav.copyPassword}
            onFillInViewport={nav.fillPasswordInViewport}
            onRemoveNeverSave={nav.removeNeverSaveSite}
            onUpdateSettings={nav.updatePasswordSettings}
            onImportCsv={nav.importPasswordsCsv}
            onExportCsv={nav.exportPasswordsCsv}
            onGeneratePassword={nav.generateStrongPassword}
          />
        )}

        {remoteModalOpen && (
          <RemoteAccessModal
            remoteState={remote.remoteState}
            relayStatus={remote.relayStatus}
            relayError={remote.relayError}
            viewerError={remote.viewerError}
            onClearViewerError={remote.clearViewerError}
            onReconnectRelay={remote.reconnectRelay}
            onClose={closeRemoteModal}
            onUpdateConfig={remote.updateRemoteConfig}
            onSavePeer={remote.saveRemotePeer}
            onRemovePeer={remote.removeRemotePeer}
            onToggleFavoritePeer={remote.toggleFavoritePeer}
            onToggleLocalRelay={remote.toggleLocalRelay}
            onKickAllSessions={remote.kickAllIncomingSessions}
            onConnectToPeer={remote.connectToPeer}
          />
        )}

        {remote.viewerSession && (
          <RemoteViewerOverlay
            session={remote.viewerSession}
            onDisconnect={() => remote.disconnectViewer()}
            onSendControl={remote.sendViewerControl}
            onSendFastMove={remote.sendViewerFastMove}
            onSendCombo={remote.sendViewerCombo}
            onSendChat={remote.sendViewerChat}
            onMarkChatRead={remote.markViewerChatRead}
            onSetQuality={remote.setViewerQuality}
            onToggleAudio={remote.toggleViewerAudio}
            onToggleAutoClipboard={remote.toggleViewerAutoClipboard}
            onTogglePrivacy={remote.toggleRemotePrivacy}
            onToggleBlockHostInput={remote.toggleRemoteBlockHostInput}
            onToggleLockOnDisconnect={remote.toggleRemoteLockOnDisconnect}
            onSystemAction={remote.sendRemoteSystemAction}
            onRequestSystemInfo={remote.requestRemoteSystemInfo}
            onClearSystemInfo={remote.clearRemoteSystemInfo}
            onSendWhiteboardStroke={remote.sendWhiteboardStroke}
            onClearWhiteboard={remote.clearWhiteboard}
            onRefreshFiles={(dir) => void remote.requestRemoteFiles(dir)}
            onCreateFolder={remote.createRemoteFolder}
            onDownloadFile={(entry) => void remote.downloadRemoteFile(entry)}
            onUploadFiles={(files, dir) =>
              void remote.uploadLocalFiles(files, dir)
            }
            onCancelTransfer={remote.cancelTransfer}
            onVideoReady={remote.markViewerVideoReady}
            registerFallbackFrameHandler={
              remote.registerViewerFallbackFrameHandler
            }
          />
        )}

        {showHostSessionDock && (
          <HostActiveSessionDock
            sessions={activeHostSessions}
            chats={remote.hostChats}
            unreadMap={remote.hostChatUnread}
            onSendChat={remote.sendHostChat}
            onMarkChatRead={remote.markHostChatRead}
            onClearWhiteboard={(sid) => remote.clearHostWhiteboard(sid)}
            onKickSession={remote.kickHostSession}
            onClose={() => setHostSessionPanelOpen(false)}
          />
        )}

        {showUpdateExperience && (
          <UpdateExperienceOverlay
            updateState={effectiveUpdateState}
            theme={nav.preferences.theme}
            soundEnabled={nav.preferences.splashSound}
            phase={updateOverlayPhase}
            reminderCount={updateReminderCount}
            isReturning={updateIsReturning}
            onSnooze={handleSnoozeUpdate}
            onStartUpdate={handleStartUpdateFlow}
            onInstallAndRestart={handleInstallAndRestartFromOverlay}
            onRetry={handleRetryUpdate}
          />
        )}
      </div>
    </OverlayProvider>
  );
};
