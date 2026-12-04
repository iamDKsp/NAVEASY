import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  Clipboard,
  Cpu,
  Eraser,
  EyeOff,
  Folder,
  Info,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  MousePointer2,
  Pencil,
  Power,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ShieldAlert,
  Sparkles,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  RemoteComboId,
  RemoteFileEntry,
  RemoteQualityPreset,
  RemoteSystemActionId,
  RemoteViewMode,
  RemoteWhiteboardStroke,
  RemoteWhiteboardTool,
} from '@shared/types';
import type {
  RemoteFallbackFrame,
  RemoteViewerSession,
} from '../hooks/useRemoteAccess';
import {
  formatFileSize,
  formatSessionDuration,
  formatUptime,
  REMOTE_QUALITY_PROFILES,
} from '../utils/remoteHelpers';
import { RemoteChatDrawer } from './RemoteChatDrawer';
import { RemoteFileTransferDrawer } from './RemoteFileTransferDrawer';

const WB_COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#ffffff'];

const MODIFIER_KEY_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
]);

export interface RemoteViewerOverlayProps {
  session: RemoteViewerSession;
  onDisconnect: () => void;
  onSendControl: (payload: Record<string, unknown>) => void;
  onSendFastMove?: (x: number, y: number) => void;
  onSendCombo: (combo: RemoteComboId) => void;
  onSendChat: (text: string) => void;
  onMarkChatRead: () => void;
  onSetQuality: (preset: RemoteQualityPreset) => void;
  onToggleAudio: () => void;
  onToggleAutoClipboard: () => void;
  onTogglePrivacy: (enabled: boolean) => void;
  onToggleBlockHostInput: (blocked: boolean) => void;
  onToggleLockOnDisconnect: (enabled: boolean) => void;
  onSystemAction: (action: RemoteSystemActionId) => void;
  onRequestSystemInfo: () => void;
  onClearSystemInfo: () => void;
  onSendWhiteboardStroke: (stroke: RemoteWhiteboardStroke) => void;
  onClearWhiteboard: () => void;
  onRefreshFiles: (dirPath?: string) => void;
  onCreateFolder: (
    parentPath: string,
    name: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onDownloadFile: (entry: RemoteFileEntry) => void;
  onUploadFiles: (files: File[], targetDir?: string) => void;
  onCancelTransfer: (transferId: string) => void;
  onVideoReady?: () => void;
  registerFallbackFrameHandler?: (
    handler: ((frame: RemoteFallbackFrame) => void) | null,
  ) => void;
}

export const RemoteViewerOverlay: React.FC<RemoteViewerOverlayProps> = ({
  session,
  onDisconnect,
  onSendControl,
  onSendFastMove,
  onSendCombo,
  onSendChat,
  onMarkChatRead,
  onSetQuality,
  onToggleAudio,
  onToggleAutoClipboard,
  onTogglePrivacy,
  onToggleBlockHostInput,
  onToggleLockOnDisconnect,
  onSystemAction,
  onRequestSystemInfo,
  onClearSystemInfo,
  onSendWhiteboardStroke,
  onClearWhiteboard,
  onRefreshFiles,
  onCreateFolder,
  onDownloadFile,
  onUploadFiles,
  onCancelTransfer,
  onVideoReady,
  registerFallbackFrameHandler,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wbCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasDecodingRef = useRef(false);
  const lastMoveRef = useRef(0);
  const pendingMoveRef = useRef<{ x: number; y: number } | null>(null);
  const moveRafRef = useRef<number | null>(null);
  const pressedKeysRef = useRef<Set<string>>(new Set());

  // Drawers & Popovers
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const [displayMenuOpen, setDisplayMenuOpen] = useState(false);
  const [clipDrawerOpen, setClipDrawerOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [restartScheduled, setRestartScheduled] = useState(false);
  const [clipText, setClipText] = useState('');
  const [parallelUrlInput, setParallelUrlInput] = useState(
    session.parallelUrl || '',
  );
  const [stageDragOver, setStageDragOver] = useState(false);

  // View Scale & Zoom
  const [viewMode, setViewMode] = useState<RemoteViewMode>('fit');
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [showRemoteCursor, setShowRemoteCursor] = useState(true);

  // Whiteboard local state
  const [wbOpen, setWbOpen] = useState(false);
  const [wbTool, setWbTool] = useState<RemoteWhiteboardTool>('pen');
  const [wbColor, setWbColor] = useState('#ef4444');
  const [wbWidth, setWbWidth] = useState(4);
  const wbDrawingRef = useRef<RemoteWhiteboardStroke | null>(null);
  const wbLasersRef = useRef<
    Array<{ stroke: RemoteWhiteboardStroke; ts: number }>
  >([]);

  // Screenshot & Recording state
  const [screenshotFlash, setScreenshotFlash] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);

  // Session live elapsed clock
  const [nowTs, setNowTs] = useState(() => Date.now());

  const isParallelMode = session.activeSourceId.startsWith('parallel:');
  const isRelayTransport = session.transport === 'relay';
  const elapsedSec =
    session.connectedAt > 0
      ? Math.max(0, Math.floor((nowTs - session.connectedAt) / 1000))
      : 0;

  useEffect(() => {
    const t = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (!recording) {
      setRecordingSec(0);
      return;
    }
    const t = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [recording]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    setParallelUrlInput(session.parallelUrl || '');
  }, [session.parallelUrl]);

  useEffect(() => {
    if (chatOpen && session.unreadChatCount > 0) {
      onMarkChatRead();
    }
  }, [chatOpen, session.unreadChatCount, onMarkChatRead]);

  // Attach WebRTC MediaStream (video decoupled from audio for zero A/V sync delay)
  useEffect(() => {
    const v = videoRef.current;
    if (v && session.stream) {
      if (v.srcObject !== session.stream) {
        v.srcObject = session.stream;
      }
      // Keep <video> muted whenever separate audioStream is active; only unmute <video> for legacy combined streams
      v.muted = session.audioStream ? true : !session.audioEnabled;
      void v.play().catch(() => {});
      stageRef.current?.focus();
    }
  }, [session.stream, session.audioStream, session.audioEnabled, isRelayTransport]);

  // Attach separate audio-only MediaStream cleanly
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    if (session.audioStream) {
      if (a.srcObject !== session.audioStream) {
        a.srcObject = session.audioStream;
      }
      a.muted = !session.audioEnabled;
      if (session.audioEnabled) {
        void a.play().catch(() => {});
      }
    } else {
      a.srcObject = null;
    }
  }, [session.audioStream, session.audioEnabled]);

  // Release all held keys & host modifiers on window blur, tab hide, or unmount (prevents stuck Win/Ctrl/Alt!)
  const releaseAllRemoteKeys = useCallback(() => {
    const held = Array.from(pressedKeysRef.current);
    pressedKeysRef.current.clear();
    for (const code of held) {
      onSendControl({ t: 'ku', code });
    }
    onSendControl({ t: 'rel' });
  }, [onSendControl]);

  useEffect(() => {
    const onBlur = () => releaseAllRemoteKeys();
    const onVisChange = () => {
      if (document.hidden) releaseAllRemoteKeys();
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisChange);
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current);
        moveRafRef.current = null;
      }
      pendingMoveRef.current = null;
      releaseAllRemoteKeys();
    };
  }, [releaseAllRemoteKeys]);

  // Stop recording cleanly on unmount
  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {}
      }
    };
  }, []);

  // Relay fallback JPEG frame renderer (with latest-frame queue so final static frame is never lost)
  useEffect(() => {
    if (!registerFallbackFrameHandler) return;
    let pendingFrame: RemoteFallbackFrame | null = null;
    const renderFrame = (frame: RemoteFallbackFrame) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        canvasDecodingRef.current = false;
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        canvasDecodingRef.current = false;
        return;
      }
      canvasDecodingRef.current = true;
      const img = new Image();
      const finish = () => {
        const next = pendingFrame;
        pendingFrame = null;
        if (next) {
          renderFrame(next);
        } else {
          canvasDecodingRef.current = false;
        }
      };
      img.onload = () => {
        if (canvas.width !== frame.w || canvas.height !== frame.h) {
          canvas.width = frame.w;
          canvas.height = frame.h;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        finish();
      };
      img.onerror = finish;
      img.src = `data:image/jpeg;base64,${frame.jpeg}`;
    };

    registerFallbackFrameHandler((frame) => {
      if (canvasDecodingRef.current) {
        pendingFrame = frame;
        return;
      }
      renderFrame(frame);
    });
    return () => {
      pendingFrame = null;
      canvasDecodingRef.current = false;
      registerFallbackFrameHandler(null);
    };
  }, [registerFallbackFrameHandler]);

  const getActiveMediaMetrics = useCallback(() => {
    const targetEl = isRelayTransport ? canvasRef.current : videoRef.current;
    if (!targetEl) return null;
    const rect = targetEl.getBoundingClientRect();
    const vw = isRelayTransport
      ? canvasRef.current?.width || rect.width
      : videoRef.current?.videoWidth || rect.width;
    const vh = isRelayTransport
      ? canvasRef.current?.height || rect.height
      : videoRef.current?.videoHeight || rect.height;
    if (!vw || !vh || !rect.width || !rect.height) return null;

    let renderW = rect.width;
    let renderH = rect.height;
    let offsetX = 0;
    let offsetY = 0;
    if (viewMode === 'fit') {
      const videoAspect = vw / vh;
      const boxAspect = rect.width / rect.height;
      if (boxAspect > videoAspect) {
        renderW = rect.height * videoAspect;
        offsetX = (rect.width - renderW) / 2;
      } else {
        renderH = rect.width / videoAspect;
        offsetY = (rect.height - renderH) / 2;
      }
    }
    return { rect, vw, vh, renderW, renderH, offsetX, offsetY };
  }, [isRelayTransport, viewMode]);

  const mapPointer = useCallback(
    (clientX: number, clientY: number) => {
      const m = getActiveMediaMetrics();
      if (!m) return null;
      const nx = (clientX - m.rect.left - m.offsetX) / m.renderW;
      const ny = (clientY - m.rect.top - m.offsetY) / m.renderH;
      if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
      return { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) };
    },
    [getActiveMediaMetrics],
  );

  // Redraw local Whiteboard canvas overlay
  const redrawWhiteboard = useCallback(() => {
    const canvas = wbCanvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const stageRect = stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.max(1, Math.round(stageRect.width * dpr));
    const ch = Math.max(1, Math.round(stageRect.height * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stageRect.width, stageRect.height);

    const m = getActiveMediaMetrics();
    if (!m) return;
    const baseLeft = m.rect.left - stageRect.left + m.offsetX;
    const baseTop = m.rect.top - stageRect.top + m.offsetY;

    const paintStroke = (s: RemoteWhiteboardStroke, alpha: number) => {
      if (!s.points.length) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 4;

      const toX = (nx: number) => baseLeft + nx * m.renderW;
      const toY = (ny: number) => baseTop + ny * m.renderH;

      const pts = s.points;
      if (s.tool === 'rect' && pts.length >= 2) {
        const p0 = pts[0];
        const p1 = pts[pts.length - 1];
        ctx.strokeRect(
          toX(p0.x),
          toY(p0.y),
          (p1.x - p0.x) * m.renderW,
          (p1.y - p0.y) * m.renderH,
        );
      } else if (s.tool === 'arrow' && pts.length >= 2) {
        const a0 = pts[0];
        const a1 = pts[pts.length - 1];
        const x1 = toX(a0.x);
        const y1 = toY(a0.y);
        const x2 = toX(a1.x);
        const y2 = toY(a1.y);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const head = Math.max(12, s.width * 3.2);
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(
          x2 - head * Math.cos(angle - Math.PI / 6),
          y2 - head * Math.sin(angle - Math.PI / 6),
        );
        ctx.moveTo(x2, y2);
        ctx.lineTo(
          x2 - head * Math.cos(angle + Math.PI / 6),
          y2 - head * Math.sin(angle + Math.PI / 6),
        );
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(toX(pts[0].x), toY(pts[0].y));
        if (pts.length === 1) {
          ctx.arc(toX(pts[0].x), toY(pts[0].y), s.width / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          for (let i = 1; i < pts.length; i += 1) {
            ctx.lineTo(toX(pts[i].x), toY(pts[i].y));
          }
          ctx.stroke();
        }
      }
      ctx.restore();
    };

    for (const s of session.whiteboardStrokes) {
      paintStroke(s, 0.95);
    }
    if (wbDrawingRef.current) {
      paintStroke(wbDrawingRef.current, 0.95);
    }
    const now = Date.now();
    wbLasersRef.current = wbLasersRef.current.filter((l) => now - l.ts < 1500);
    for (const item of wbLasersRef.current) {
      const alpha = Math.max(0, 1 - (now - item.ts) / 1500);
      paintStroke(item.stroke, alpha);
    }
    if (wbLasersRef.current.length > 0) {
      window.requestAnimationFrame(redrawWhiteboard);
    }
  }, [getActiveMediaMetrics, session.whiteboardStrokes]);

  useEffect(() => {
    redrawWhiteboard();
  }, [redrawWhiteboard, viewMode, zoomPct, filesOpen, chatOpen]);

  const handleVideoFrameReady = () => {
    const v = videoRef.current;
    if (v && v.videoWidth > 0 && v.videoHeight > 0) {
      onVideoReady?.();
    }
  };

  const handleScreenshot = () => {
    const srcEl = isRelayTransport ? canvasRef.current : videoRef.current;
    if (!srcEl) return;
    const w = isRelayTransport
      ? canvasRef.current?.width || 0
      : videoRef.current?.videoWidth || 0;
    const h = isRelayTransport
      ? canvasRef.current?.height || 0
      : videoRef.current?.videoHeight || 0;
    if (!w || !h) return;

    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(srcEl, 0, 0, w, h);
    const dataUrl = c.toDataURL('image/png');
    const a = document.createElement('a');
    const safeHost = session.hostName.replace(/[^a-z0-9_-]/gi, '_').slice(0, 32);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    a.href = dataUrl;
    a.download = `naveasy-remote-${safeHost}-${stamp}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setScreenshotFlash(true);
    window.setTimeout(() => setScreenshotFlash(false), 1200);
  };

  const handleToggleRecording = () => {
    if (recording) {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      setRecording(false);
      return;
    }

    let sourceStream: MediaStream | null = null;
    if (isRelayTransport && canvasRef.current) {
      sourceStream = canvasRef.current.captureStream(16);
    } else if (session.stream) {
      sourceStream = session.stream;
    }
    if (!sourceStream || typeof MediaRecorder === 'undefined') return;

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType =
      mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    try {
      const rec = new MediaRecorder(
        sourceStream,
        mimeType ? { mimeType } : undefined,
      );
      recordChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordChunksRef.current.push(ev.data);
        }
      };
      rec.onstop = () => {
        const blob = new Blob(recordChunksRef.current, {
          type: mimeType || 'video/webm',
        });
        recordChunksRef.current = [];
        if (blob.size === 0) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const safeHost = session.hostName
          .replace(/[^a-z0-9_-]/gi, '_')
          .slice(0, 32);
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        a.href = url;
        a.download = `naveasy-session-${safeHost}-${stamp}.webm`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      };
      rec.start(1000);
      recorderRef.current = rec;
      setRecording(true);
    } catch {
      setRecording(false);
    }
  };

  const emitFastMove = useCallback(
    (x: number, y: number) => {
      if (onSendFastMove) {
        onSendFastMove(x, y);
      } else {
        onSendControl({ t: 'mm', x, y });
      }
    },
    [onSendControl, onSendFastMove],
  );

  const handleSurfaceMouseDown = (e: React.MouseEvent) => {
    if (actionsMenuOpen) setActionsMenuOpen(false);
    if (displayMenuOpen) setDisplayMenuOpen(false);

    if (wbOpen) {
      e.preventDefault();
      const pt = mapPointer(e.clientX, e.clientY);
      if (!pt) return;
      wbDrawingRef.current = {
        id: `wb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tool: wbTool,
        color: wbColor,
        width: wbWidth,
        points: [pt],
      };
      redrawWhiteboard();
      return;
    }

    e.preventDefault();
    stageRef.current?.focus();
    const pt = mapPointer(e.clientX, e.clientY);
    if (pt) {
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current);
        moveRafRef.current = null;
      }
      pendingMoveRef.current = null;
      lastMoveRef.current = performance.now();
      onSendControl({ t: 'mm', x: pt.x, y: pt.y });
      onSendControl({ t: 'md', b: e.button, x: pt.x, y: pt.y });
    }
  };

  const handleSurfaceMouseMove = (e: React.MouseEvent) => {
    if (wbOpen && wbDrawingRef.current) {
      const pt = mapPointer(e.clientX, e.clientY);
      if (!pt) return;
      const cur = wbDrawingRef.current;
      if (cur.tool === 'arrow' || cur.tool === 'rect') {
        cur.points = [cur.points[0], pt];
      } else if (cur.points.length < 480) {
        cur.points.push(pt);
      }
      redrawWhiteboard();
      return;
    }

    if (wbOpen) return;
    const pt = mapPointer(e.clientX, e.clientY);
    if (!pt) return;

    const now = performance.now();
    const minInterval = isRelayTransport ? 24 : 8;
    if (now - lastMoveRef.current >= minInterval) {
      lastMoveRef.current = now;
      pendingMoveRef.current = null;
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current);
        moveRafRef.current = null;
      }
      emitFastMove(pt.x, pt.y);
      return;
    }

    // Trailing coalesce so the exact final cursor coordinate is NEVER dropped
    pendingMoveRef.current = pt;
    if (moveRafRef.current === null) {
      moveRafRef.current = window.requestAnimationFrame(() => {
        moveRafRef.current = null;
        const latest = pendingMoveRef.current;
        if (!latest) return;
        pendingMoveRef.current = null;
        lastMoveRef.current = performance.now();
        emitFastMove(latest.x, latest.y);
      });
    }
  };

  const handleSurfaceMouseUp = (e: React.MouseEvent) => {
    if (wbOpen && wbDrawingRef.current) {
      const finished = wbDrawingRef.current;
      wbDrawingRef.current = null;
      if (finished.tool === 'laser') {
        wbLasersRef.current.push({ stroke: finished, ts: Date.now() });
      }
      onSendWhiteboardStroke(finished);
      redrawWhiteboard();
      return;
    }

    if (wbOpen) return;
    const pt = mapPointer(e.clientX, e.clientY);
    onSendControl({
      t: 'mu',
      b: e.button,
      ...(pt ? { x: pt.x, y: pt.y } : {}),
    });
  };

  const handleSurfaceWheel = (e: React.WheelEvent) => {
    if (wbOpen) return;
    onSendControl({
      t: 'wh',
      dx: Math.round(e.deltaX),
      dy: Math.round(e.deltaY),
    });
  };

  const mediaWidth = isRelayTransport
    ? canvasRef.current?.width || session.stats.width || 1280
    : videoRef.current?.videoWidth || session.stats.width || 1280;
  const mediaHeight = isRelayTransport
    ? canvasRef.current?.height || session.stats.height || 720
    : videoRef.current?.videoHeight || session.stats.height || 720;

  const originalStyle: React.CSSProperties | undefined =
    viewMode === 'original'
      ? {
          width: `${Math.round((mediaWidth * zoomPct) / 100)}px`,
          height: `${Math.round((mediaHeight * zoomPct) / 100)}px`,
          maxWidth: 'none',
          maxHeight: 'none',
        }
      : undefined;

  const surfaceFitClass =
    viewMode === 'stretch'
      ? 'h-full w-full object-fill'
      : viewMode === 'original'
        ? 'shrink-0 object-fill'
        : 'h-full w-full object-contain';

  const activeTransfersCount = session.transfers.filter(
    (t) => t.status === 'active',
  ).length;

  return (
    <div
      ref={containerRef}
      data-remote-viewer="true"
      className="fixed inset-0 z-50 flex flex-col bg-canvas"
    >
      {/* Collapsed Floating Handle (AnyDesk Fullscreen Pull-Down Pill) */}
      {toolbarCollapsed ? (
        <div className="pointer-events-none fixed left-1/2 top-0 z-[60] -translate-x-1/2">
          <div className="pointer-events-auto flex items-center gap-2 rounded-b-xl border border-t-0 border-line-strong bg-surface/95 px-3 py-1 text-[11px] shadow-xl backdrop-blur">
            <span
              className={`h-2 w-2 rounded-full ${
                session.status === 'connected' ? 'bg-ok' : 'bg-warn'
              }`}
            />
            <span className="max-w-[140px] truncate font-medium text-ink">
              {session.hostName}
            </span>
            <span className="font-mono text-[10px] text-ink-muted">
              {formatSessionDuration(elapsedSec)}
            </span>
            {recording && (
              <span className="inline-flex items-center gap-1 rounded bg-err-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-err">
                <Circle className="h-2 w-2 animate-pulse fill-current" />
                REC {formatSessionDuration(recordingSec)}
              </span>
            )}
            <button
              type="button"
              onClick={() => setToolbarCollapsed(false)}
              className="flex items-center gap-1 rounded border border-line bg-canvas px-1.5 py-0.5 text-[10px] text-ink-secondary hover:bg-elevated hover:text-ink"
              title="Mostrar barra de ferramentas"
            >
              <ChevronDown className="h-3 w-3" />
              Barra
            </button>
            <button
              type="button"
              onClick={onDisconnect}
              className="rounded border border-err-border bg-err-bg px-1.5 py-0.5 text-[10px] font-semibold text-err hover:opacity-90"
              title="Encerrar sessão"
            >
              Encerrar
            </button>
          </div>
        </div>
      ) : (
        /* AnyDesk-Style Main Viewer Toolbar */
        <div className="relative z-30 flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-2.5 text-xs select-none">
          {/* Left: Host Pill, Stats, Display Selector */}
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="inline-flex max-w-[210px] items-center gap-1.5 rounded-md border border-line bg-canvas px-2 py-1 font-medium text-ink">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  session.status === 'connected' ? 'bg-ok' : 'bg-warn'
                }`}
              />
              <span className="truncate">{session.hostName}</span>
              <span
                className={`shrink-0 rounded px-1 py-[1px] font-mono text-[9px] font-semibold uppercase ${
                  isRelayTransport
                    ? 'bg-accent-soft text-accent-text'
                    : session.stats.routeKind === 'turn'
                      ? 'bg-warn-bg text-warn'
                      : 'bg-ok-bg text-ok'
                }`}
                title={
                  isRelayTransport
                    ? 'Modo Relay WebSocket (fallback)'
                    : session.stats.routeKind === 'turn'
                      ? 'WebRTC via servidor TURN (rede bloqueou P2P direto)'
                      : 'Conexão direta WebRTC P2P UDP'
                }
              >
                {isRelayTransport
                  ? 'Relay'
                  : session.stats.routeKind === 'turn'
                    ? 'TURN'
                    : 'P2P'}
              </span>
            </span>

            {/* Live Connection Telemetry Pill */}
            {session.status === 'connected' && (
              <span
                className="hidden items-center gap-1.5 rounded-md border border-line bg-canvas px-2 py-1 font-mono text-[10px] text-ink-muted xl:inline-flex"
                title={`Telemetria em tempo real · Rota: ${
                  isRelayTransport
                    ? 'Relay WSS'
                    : session.stats.routeKind === 'turn'
                      ? 'TURN'
                      : 'P2P Direto'
                }${session.stats.codec ? ` · Codec: ${session.stats.codec}` : ''}${
                  typeof session.stats.jitterMs === 'number'
                    ? ` · Buffer: ${session.stats.jitterMs}ms`
                    : ''
                }`}
              >
                <Activity className="h-3 w-3 text-ok" />
                {session.stats.rttMs !== null && (
                  <span>{session.stats.rttMs}ms</span>
                )}
                {session.stats.fps !== null && (
                  <span>· {session.stats.fps}fps</span>
                )}
                {session.stats.codec && (
                  <span className="text-ink-secondary">
                    · {session.stats.codec}
                  </span>
                )}
                {session.stats.bitrateKbps !== null && (
                  <span>
                    ·{' '}
                    {session.stats.bitrateKbps >= 1000
                      ? `${(session.stats.bitrateKbps / 1000).toFixed(1)}Mbps`
                      : `${session.stats.bitrateKbps}kbps`}
                  </span>
                )}
                <span className="text-ink-subtle">
                  · {formatSessionDuration(elapsedSec)}
                </span>
              </span>
            )}

            {/* Monitor / Parallel Mode Selector */}
            {session.displays.length > 0 && (
              <div className="flex items-center gap-1">
                <select
                  value={session.activeSourceId}
                  onChange={(e) => {
                    onSendControl({ t: 'display', sourceId: e.target.value });
                    stageRef.current?.focus();
                  }}
                  className="h-7 max-w-[200px] rounded-md border border-line bg-canvas px-2 text-[11px] text-ink focus:border-accent focus:outline-none"
                  title="Alternar monitor ou Modo Paralelo"
                >
                  {session.displays.map((d) => (
                    <option key={d.sourceId} value={d.sourceId}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onSendControl({ t: 'refresh-displays' })}
                  className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-canvas text-ink-secondary transition hover:bg-elevated hover:text-ink"
                  title="Atualizar lista de monitores e abas"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              </div>
            )}

            {/* 2nd Independent Cursor / Parallel badge */}
            {isParallelMode ? (
              <span className="hidden items-center gap-1 rounded-md border border-accent-border bg-accent-soft px-2 py-1 text-[11px] font-medium text-accent-text lg:inline-flex">
                <Zap className="h-3 w-3" />
                Paralelo
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onSendControl({
                    t: 'cursor-mode',
                    independent: !session.independentCursor,
                  });
                  stageRef.current?.focus();
                }}
                className={`hidden items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition lg:inline-flex ${
                  session.independentCursor
                    ? 'border-accent-border bg-accent-soft text-accent-text'
                    : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
                }`}
                title="Alternar entre 2º Mouse Independente e Mouse Direto"
              >
                <MousePointer2 className="h-3 w-3" />
                {session.independentCursor ? '2º Mouse' : 'Direto'}
              </button>
            )}
          </div>

          {/* Right: AnyDesk Action Icons */}
          <div className="flex shrink-0 items-center gap-1">
            {/* Active Security Indicators */}
            {session.privacyActive && (
              <span
                className="inline-flex items-center gap-1 rounded-md border border-warn-border bg-warn-bg px-2 py-1 text-[10px] font-semibold text-warn"
                title="Modo Privacidade ativo (tela preta no host)"
              >
                <EyeOff className="h-3 w-3" />
                Privacidade
              </span>
            )}
            {session.hostInputBlocked && (
              <span
                className="inline-flex items-center gap-1 rounded-md border border-warn-border bg-warn-bg px-2 py-1 text-[10px] font-semibold text-warn"
                title="Mouse/teclado local do host bloqueado"
              >
                <Lock className="h-3 w-3" />
                Host Bloq.
              </span>
            )}

            {/* Display & Quality Popover Button */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setDisplayMenuOpen((v) => !v);
                  setActionsMenuOpen(false);
                }}
                className={`flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition ${
                  displayMenuOpen
                    ? 'border-accent-border bg-accent-soft text-accent-text'
                    : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
                }`}
                title="Qualidade de vídeo, escala e exibição"
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>{REMOTE_QUALITY_PROFILES[session.quality].shortLabel}</span>
              </button>

              {displayMenuOpen && (
                <div className="absolute right-0 top-9 z-50 w-64 space-y-3 rounded-xl border border-line-strong bg-surface p-3 shadow-2xl">
                  <div>
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Qualidade de Transmissão
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          ['best', 'HD+'],
                          ['auto', 'Auto'],
                          ['speed', 'Rápido'],
                        ] as Array<[RemoteQualityPreset, string]>
                      ).map(([preset, lbl]) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => onSetQuality(preset)}
                          className={`rounded-md border px-2 py-1.5 text-[11px] font-medium transition ${
                            session.quality === preset
                              ? 'border-accent-border bg-accent-soft text-accent-text'
                              : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Modo de Exibição
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          ['fit', 'Ajustar'],
                          ['original', '1:1 Real'],
                          ['stretch', 'Esticar'],
                        ] as Array<[RemoteViewMode, string]>
                      ).map(([mode, lbl]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            setViewMode(mode);
                            if (mode === 'original') setZoomPct(100);
                          }}
                          className={`rounded-md border px-2 py-1.5 text-[11px] font-medium transition ${
                            viewMode === mode
                              ? 'border-accent-border bg-accent-soft text-accent-text'
                              : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    {viewMode === 'original' && (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-line bg-canvas px-2 py-1">
                        <button
                          type="button"
                          onClick={() =>
                            setZoomPct((z) => Math.max(50, z - 25))
                          }
                          className="rounded p-1 text-ink-secondary hover:bg-elevated hover:text-ink"
                        >
                          <ZoomOut className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setZoomPct(100)}
                          className="font-mono text-[11px] font-semibold text-ink"
                        >
                          {zoomPct}%
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setZoomPct((z) => Math.min(200, z + 25))
                          }
                          className="rounded p-1 text-ink-secondary hover:bg-elevated hover:text-ink"
                        >
                          <ZoomIn className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  <label className="flex cursor-pointer items-center justify-between border-t border-line pt-2 text-[11px] text-ink-secondary">
                    <span>Mostrar cursor local sobre a tela</span>
                    <input
                      type="checkbox"
                      checked={showRemoteCursor}
                      onChange={(e) => setShowRemoteCursor(e.target.checked)}
                      className="h-3.5 w-3.5 accent-accent"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between text-[11px] text-ink-secondary">
                    <span>Sincronizar Clipboard automático</span>
                    <input
                      type="checkbox"
                      checked={session.autoClipboard}
                      onChange={onToggleAutoClipboard}
                      className="h-3.5 w-3.5 accent-accent"
                    />
                  </label>
                </div>
              )}
            </div>

            {/* AnyDesk Actions Menu (⚡) */}
            <div className="relative">
              <button
                type="button"
                data-remote-actions-btn="true"
                onClick={() => {
                  setActionsMenuOpen((v) => !v);
                  setDisplayMenuOpen(false);
                  setConfirmRestart(false);
                }}
                className={`flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition ${
                  actionsMenuOpen
                    ? 'border-accent-border bg-accent-soft text-accent-text'
                    : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
                }`}
                title="Ações remotas, atalhos de teclado, privacidade e sistema"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>Ações</span>
              </button>

              {actionsMenuOpen && (
                <div className="absolute right-0 top-9 z-50 w-72 space-y-3 rounded-xl border border-line-strong bg-surface p-3 shadow-2xl">
                  {/* Keyboard Combos */}
                  <div>
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Atalhos de Teclado
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          ['ctrl+shift+esc', 'Task Mgr'],
                          ['win+l', 'Win + L'],
                          ['alt+tab', 'Alt + Tab'],
                          ['win+d', 'Win + D'],
                          ['win+r', 'Win + R'],
                          ['win+e', 'Win + E'],
                          ['win', 'Tecla Win'],
                          ['alt+f4', 'Alt + F4'],
                          ['printscreen', 'PrintScr'],
                          ['ctrl+c', 'Ctrl + C'],
                          ['ctrl+v', 'Ctrl + V'],
                          ['ctrl+a', 'Ctrl + A'],
                        ] as Array<[RemoteComboId, string]>
                      ).map(([combo, lbl]) => (
                        <button
                          key={combo}
                          type="button"
                          onClick={() => {
                            onSendCombo(combo);
                            setActionsMenuOpen(false);
                            stageRef.current?.focus();
                          }}
                          className="rounded-md border border-line bg-canvas px-1.5 py-1 text-[10px] font-medium text-ink-secondary transition hover:bg-elevated hover:text-ink"
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        releaseAllRemoteKeys();
                        setActionsMenuOpen(false);
                        stageRef.current?.focus();
                      }}
                      className="mt-1.5 w-full rounded-md border border-line bg-canvas px-2 py-1 text-[10px] font-medium text-ink-secondary transition hover:bg-elevated hover:text-ink"
                      title="Soltar imediatamente Win, Ctrl, Alt e Shift no PC remoto"
                    >
                      Soltar teclas presas (Win / Ctrl / Alt)
                    </button>
                  </div>

                  {/* Privacy & Host Lock Controls */}
                  <div className="space-y-1 border-t border-line pt-2.5">
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Privacidade & Controle Local
                    </div>
                    <button
                      type="button"
                      onClick={() => onTogglePrivacy(!session.privacyActive)}
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                        session.privacyActive
                          ? 'border-warn-border bg-warn-bg text-warn'
                          : 'border-line bg-canvas text-ink hover:bg-elevated'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <EyeOff className="h-3.5 w-3.5" />
                        Modo Privacidade (Tela Preta)
                      </span>
                      <span className="font-mono text-[10px]">
                        {session.privacyActive ? 'ON' : 'OFF'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onToggleBlockHostInput(!session.hostInputBlocked)
                      }
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                        session.hostInputBlocked
                          ? 'border-warn-border bg-warn-bg text-warn'
                          : 'border-line bg-canvas text-ink hover:bg-elevated'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Lock className="h-3.5 w-3.5" />
                        Bloquear mouse/teclado do host
                      </span>
                      <span className="font-mono text-[10px]">
                        {session.hostInputBlocked ? 'ON' : 'OFF'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onToggleLockOnDisconnect(!session.lockOnDisconnect)
                      }
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                        session.lockOnDisconnect
                          ? 'border-accent-border bg-accent-soft text-accent-text'
                          : 'border-line bg-canvas text-ink hover:bg-elevated'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Bloquear PC ao desconectar
                      </span>
                      <span className="font-mono text-[10px]">
                        {session.lockOnDisconnect ? 'SIM' : 'NÃO'}
                      </span>
                    </button>
                  </div>

                  {/* Remote System Actions */}
                  <div className="space-y-1 border-t border-line pt-2.5">
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Sistema Remoto
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onSystemAction('lock-workstation');
                          setActionsMenuOpen(false);
                        }}
                        className="flex items-center justify-center gap-1 rounded-lg border border-line bg-canvas px-2 py-1.5 text-[11px] text-ink hover:bg-elevated"
                      >
                        <Lock className="h-3 w-3" />
                        Bloquear PC
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSystemAction('open-task-manager');
                          setActionsMenuOpen(false);
                        }}
                        className="flex items-center justify-center gap-1 rounded-lg border border-line bg-canvas px-2 py-1.5 text-[11px] text-ink hover:bg-elevated"
                      >
                        <Cpu className="h-3 w-3" />
                        Task Manager
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onRequestSystemInfo();
                        setActionsMenuOpen(false);
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-canvas px-2 py-1.5 text-[11px] text-ink hover:bg-elevated"
                    >
                      <Info className="h-3.5 w-3.5 text-accent-text" />
                      Informações do Sistema Remoto
                    </button>

                    {restartScheduled ? (
                      <button
                        type="button"
                        onClick={() => {
                          onSystemAction('cancel-restart');
                          setRestartScheduled(false);
                          setConfirmRestart(false);
                        }}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-ok-border bg-ok-bg px-2 py-1.5 text-[11px] font-semibold text-ok"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Cancelar Reinicialização Agendada
                      </button>
                    ) : confirmRestart ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onSystemAction('restart-pc');
                            setRestartScheduled(true);
                            setConfirmRestart(false);
                          }}
                          className="flex-1 rounded-lg border border-err-border bg-err-bg px-2 py-1.5 text-[11px] font-semibold text-err"
                        >
                          Confirmar Reinício (10s)
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRestart(false)}
                          className="rounded-lg border border-line bg-canvas px-2 py-1.5 text-[11px] text-ink-muted"
                        >
                          Não
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRestart(true)}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-err-border/60 bg-canvas px-2 py-1.5 text-[11px] text-err hover:bg-err-bg"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                        Reiniciar PC Remoto
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* File Transfer Toggle */}
            <button
              type="button"
              data-remote-files-btn="true"
              onClick={() => {
                setFilesOpen((v) => {
                  const next = !v;
                  if (next) setChatOpen(false);
                  return next;
                });
              }}
              className={`relative flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition ${
                filesOpen
                  ? 'border-accent-border bg-accent-soft text-accent-text'
                  : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
              title="Transferência de Arquivos (Upload / Download)"
            >
              <Folder className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Arquivos</span>
              {activeTransfersCount > 0 && (
                <span className="ml-0.5 rounded-full bg-accent px-1.5 text-[9px] font-bold text-accent-fg">
                  {activeTransfersCount}
                </span>
              )}
            </button>

            {/* Chat Toggle */}
            <button
              type="button"
              data-remote-chat-btn="true"
              onClick={() => {
                setChatOpen((v) => {
                  const next = !v;
                  if (next) {
                    setFilesOpen(false);
                    onMarkChatRead();
                  }
                  return next;
                });
              }}
              className={`relative flex h-7 w-7 items-center justify-center rounded-md border transition ${
                chatOpen
                  ? 'border-accent-border bg-accent-soft text-accent-text'
                  : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
              title="Chat da sessão"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              {session.unreadChatCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-err px-1 text-[9px] font-bold text-white">
                  {session.unreadChatCount}
                </span>
              )}
            </button>

            {/* Whiteboard Toggle */}
            <button
              type="button"
              data-remote-whiteboard-btn="true"
              onClick={() => setWbOpen((v) => !v)}
              className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
                wbOpen
                  ? 'border-accent-border bg-accent-soft text-accent-text'
                  : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
              title="Quadro Branco (desenhar / apontar na tela remota)"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>

            {/* Clipboard / Text Drawer Toggle */}
            <button
              type="button"
              onClick={() => setClipDrawerOpen((p) => !p)}
              className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
                clipDrawerOpen
                  ? 'border-accent-border bg-accent-soft text-accent-text'
                  : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
              title={
                session.autoClipboard
                  ? 'Clipboard automático ativo · Clique para digitar texto / colar manual'
                  : 'Digitar texto ou enviar para área de transferência'
              }
            >
              <Clipboard className="h-3.5 w-3.5" />
            </button>

            {/* Remote Audio Toggle */}
            <button
              type="button"
              onClick={onToggleAudio}
              className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
                session.audioEnabled
                  ? 'border-ok-border bg-ok-bg text-ok'
                  : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
              title={
                session.audioEnabled
                  ? 'Silenciar áudio do PC remoto'
                  : 'Ouvir áudio do PC remoto'
              }
            >
              {session.audioEnabled ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
            </button>

            {/* 1-Click Screenshot */}
            <button
              type="button"
              onClick={handleScreenshot}
              className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
                screenshotFlash
                  ? 'border-ok-border bg-ok-bg text-ok'
                  : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
              title="Capturar Screenshot da tela remota (PNG)"
            >
              {screenshotFlash ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Camera className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Session Recording (.webm) */}
            <button
              type="button"
              onClick={handleToggleRecording}
              className={`flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition ${
                recording
                  ? 'border-err-border bg-err-bg text-err'
                  : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
              title={
                recording
                  ? 'Parar gravação e salvar vídeo (.webm)'
                  : 'Gravar sessão remota em vídeo (.webm)'
              }
            >
              <Circle
                className={`h-2.5 w-2.5 ${recording ? 'animate-pulse fill-current' : 'fill-err text-err'}`}
              />
              {recording && (
                <span className="font-mono text-[10px]">
                  {formatSessionDuration(recordingSec)}
                </span>
              )}
            </button>

            {/* Fullscreen */}
            <button
              type="button"
              onClick={() => {
                if (!document.fullscreenElement) {
                  void containerRef.current?.requestFullscreen?.().catch(() => {});
                } else {
                  void document.exitFullscreen?.().catch(() => {});
                }
              }}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-canvas text-ink-secondary transition hover:bg-elevated hover:text-ink"
              title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Collapse Toolbar */}
            <button
              type="button"
              onClick={() => setToolbarCollapsed(true)}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-canvas text-ink-secondary transition hover:bg-elevated hover:text-ink"
              title="Ocultar barra de ferramentas"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>

            {/* Disconnect */}
            <button
              type="button"
              onClick={onDisconnect}
              className="flex h-7 items-center gap-1 rounded-md border border-err-border bg-err-bg px-2.5 text-[11px] font-semibold text-err transition hover:opacity-90"
            >
              <Power className="h-3 w-3" />
              Encerrar
            </button>
          </div>
        </div>
      )}

      {/* Whiteboard Sub-Toolbar */}
      {wbOpen && !toolbarCollapsed && (
        <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line bg-canvas px-3 text-xs select-none">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold text-accent-text">
              Quadro Branco:
            </span>
            {(
              [
                ['pen', 'Caneta', Pencil],
                ['arrow', 'Seta', ArrowUpRight],
                ['rect', 'Retângulo', Square],
                ['laser', 'Laser', Sparkles],
              ] as Array<
                [
                  RemoteWhiteboardTool,
                  string,
                  React.ComponentType<{ className?: string }>,
                ]
              >
            ).map(([tool, label, Icon]) => (
              <button
                key={tool}
                type="button"
                onClick={() => setWbTool(tool)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition ${
                  wbTool === tool
                    ? 'border-accent-border bg-accent-soft text-accent-text'
                    : 'border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink'
                }`}
              >
                <Icon className="h-3 w-3" />
                {label}
              </button>
            ))}

            <div className="mx-1 h-4 w-px bg-line" />

            {WB_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setWbColor(c)}
                className={`h-4 w-4 rounded-full border transition ${
                  wbColor === c
                    ? 'scale-110 border-white ring-2 ring-accent'
                    : 'border-line-strong'
                }`}
                style={{ backgroundColor: c }}
                title={`Cor ${c}`}
              />
            ))}

            <div className="mx-1 h-4 w-px bg-line" />

            {[2, 4, 8].map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWbWidth(w)}
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                  wbWidth === w
                    ? 'border-accent-border bg-accent-soft text-accent-text'
                    : 'border-line bg-surface text-ink-muted'
                }`}
              >
                {w}px
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClearWhiteboard}
              className="flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-[11px] text-ink-secondary hover:bg-elevated hover:text-ink"
            >
              <Eraser className="h-3 w-3" />
              Limpar Tudo
            </button>
            <button
              type="button"
              onClick={() => setWbOpen(false)}
              className="rounded-md border border-line bg-surface px-2 py-0.5 text-[11px] text-ink-secondary hover:bg-elevated hover:text-ink"
            >
              Voltar ao Mouse
            </button>
          </div>
        </div>
      )}

      {/* Parallel Browser Mini Address Bar */}
      {isParallelMode && !toolbarCollapsed && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!parallelUrlInput.trim()) return;
            onSendControl({
              t: 'nav',
              action: 'url',
              url: parallelUrlInput.trim(),
            });
            stageRef.current?.focus();
          }}
          className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line bg-canvas px-3 text-xs"
        >
          <button
            type="button"
            onClick={() => onSendControl({ t: 'nav', action: 'back' })}
            className="flex h-6 w-6 items-center justify-center rounded border border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink"
            title="Voltar"
          >
            <ArrowLeft className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => onSendControl({ t: 'nav', action: 'forward' })}
            className="flex h-6 w-6 items-center justify-center rounded border border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink"
            title="Avançar"
          >
            <ArrowRight className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => onSendControl({ t: 'nav', action: 'reload' })}
            className="flex h-6 w-6 items-center justify-center rounded border border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink"
            title="Recarregar"
          >
            <RotateCw className="h-3 w-3" />
          </button>
          <input
            type="text"
            value={parallelUrlInput}
            onChange={(e) => setParallelUrlInput(e.target.value)}
            placeholder="Digite um endereço ou pesquisa para navegar em 2º plano sem atrapalhar o PC..."
            className="h-6 flex-1 rounded-md border border-line bg-surface px-2.5 font-mono text-[11px] text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
          />
          <button
            type="submit"
            className="h-6 rounded-md bg-accent px-2.5 text-[11px] font-medium text-accent-fg hover:bg-accent-hover"
          >
            Ir
          </button>
        </form>
      )}

      {/* Main Content Area: Video Stage + Optional Side Drawers (Files / Chat) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          ref={stageRef}
          tabIndex={0}
          onKeyDown={(e) => {
            if (
              document.activeElement?.tagName === 'INPUT' ||
              document.activeElement?.tagName === 'TEXTAREA' ||
              wbOpen
            ) {
              return;
            }
            e.preventDefault();
            if (!e.code || e.code === 'Unidentified') {
              if (e.key && e.key.length === 1) {
                onSendControl({ t: 'txt', s: e.key });
              }
              return;
            }
            if (e.repeat && MODIFIER_KEY_CODES.has(e.code)) {
              return;
            }
            // Reconcile any modifier key that lost its keyup (e.g. after Win key or Alt+Tab focus steal)
            const held = pressedKeysRef.current;
            if (!e.metaKey && e.code !== 'MetaLeft' && e.code !== 'MetaRight') {
              if (held.delete('MetaLeft')) onSendControl({ t: 'ku', code: 'MetaLeft' });
              if (held.delete('MetaRight')) onSendControl({ t: 'ku', code: 'MetaRight' });
            }
            if (!e.ctrlKey && e.code !== 'ControlLeft' && e.code !== 'ControlRight') {
              if (held.delete('ControlLeft')) onSendControl({ t: 'ku', code: 'ControlLeft' });
              if (held.delete('ControlRight')) onSendControl({ t: 'ku', code: 'ControlRight' });
            }
            if (!e.altKey && e.code !== 'AltLeft' && e.code !== 'AltRight') {
              if (held.delete('AltLeft')) onSendControl({ t: 'ku', code: 'AltLeft' });
              if (held.delete('AltRight')) onSendControl({ t: 'ku', code: 'AltRight' });
            }
            if (!e.shiftKey && e.code !== 'ShiftLeft' && e.code !== 'ShiftRight') {
              if (held.delete('ShiftLeft')) onSendControl({ t: 'ku', code: 'ShiftLeft' });
              if (held.delete('ShiftRight')) onSendControl({ t: 'ku', code: 'ShiftRight' });
            }

            const mods =
              (e.shiftKey ? 1 : 0) |
              (e.ctrlKey ? 2 : 0) |
              (e.altKey ? 4 : 0) |
              (e.metaKey ? 8 : 0);
            held.add(e.code);
            onSendControl({ t: 'kd', code: e.code, key: e.key, mods });
          }}
          onKeyUp={(e) => {
            if (
              document.activeElement?.tagName === 'INPUT' ||
              document.activeElement?.tagName === 'TEXTAREA' ||
              wbOpen
            ) {
              return;
            }
            e.preventDefault();
            if (!e.code || e.code === 'Unidentified') return;
            pressedKeysRef.current.delete(e.code);
            onSendControl({ t: 'ku', code: e.code, key: e.key });
          }}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setStageDragOver(true);
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setStageDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setStageDragOver(false);
            const dropped = Array.from(e.dataTransfer.files || []);
            if (dropped.length > 0) {
              setFilesOpen(true);
              setChatOpen(false);
              onUploadFiles(dropped, session.fileList?.path);
            }
          }}
          className={`relative flex min-h-0 flex-1 bg-black outline-none ${
            viewMode === 'original'
              ? 'items-start justify-start overflow-auto'
              : 'items-center justify-center overflow-hidden'
          } ${wbOpen ? 'cursor-crosshair' : !showRemoteCursor ? 'cursor-none' : ''}`}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted={session.audioStream ? true : !session.audioEnabled}
            style={originalStyle}
            onLoadedMetadata={() => {
              void videoRef.current?.play().catch(() => {});
              handleVideoFrameReady();
            }}
            onLoadedData={handleVideoFrameReady}
            onPlaying={handleVideoFrameReady}
            onResize={handleVideoFrameReady}
            onContextMenu={(e) => e.preventDefault()}
            onMouseMove={handleSurfaceMouseMove}
            onMouseDown={handleSurfaceMouseDown}
            onMouseUp={handleSurfaceMouseUp}
            onWheel={handleSurfaceWheel}
            className={`select-none ${surfaceFitClass} ${
              !isRelayTransport && session.stream
                ? 'block'
                : 'pointer-events-none absolute inset-0 opacity-0'
            }`}
          />

          <audio
            ref={audioRef}
            autoPlay
            playsInline
            muted={!session.audioEnabled}
            className="hidden"
          />

          <canvas
            ref={canvasRef}
            style={originalStyle}
            onContextMenu={(e) => e.preventDefault()}
            onMouseMove={handleSurfaceMouseMove}
            onMouseDown={handleSurfaceMouseDown}
            onMouseUp={handleSurfaceMouseUp}
            onWheel={handleSurfaceWheel}
            className={`select-none ${surfaceFitClass} ${
              isRelayTransport ? 'block' : 'hidden'
            }`}
          />

          {/* Local Whiteboard Rendering Overlay */}
          <canvas
            ref={wbCanvasRef}
            className="pointer-events-none absolute inset-0 z-10 h-full w-full"
          />

          {/* Drag & Drop File Upload Banner */}
          {stageDragOver && (
            <div className="pointer-events-none absolute inset-4 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-black/80 text-center">
              <Upload className="mb-2 h-8 w-8 text-accent-text" />
              <div className="text-sm font-semibold text-white">
                Solte para enviar arquivos ao PC remoto
              </div>
              <div className="mt-1 text-xs text-ink-muted">
                Destino: {session.fileList?.path || 'Área de Trabalho do PC remoto'}
              </div>
            </div>
          )}

          {/* Connecting Overlay */}
          {(session.status !== 'connected' || Boolean(session.statusMessage)) && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/75">
              <div className="max-w-sm rounded-xl border border-line-strong bg-surface/95 px-5 py-4 text-center text-xs text-ink shadow-2xl">
                <div className="font-semibold">
                  {session.statusMessage ||
                    (session.status === 'authenticating'
                      ? 'Autenticando senha pessoal...'
                      : 'Conectando à tela remota...')}
                </div>
                <div className="mt-1.5 text-[11px] text-ink-muted">
                  Se a rede bloquear P2P direto, o modo Relay automático assume
                  em alguns segundos.
                </div>
              </div>
            </div>
          )}

          {/* Remote System Info Modal */}
          {session.systemInfo && (
            <div
              className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 p-4"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) onClearSystemInfo();
              }}
            >
              <div className="w-full max-w-md rounded-xl border border-line-strong bg-surface p-4 text-xs shadow-2xl">
                <div className="mb-3 flex items-center justify-between border-b border-line pb-2.5">
                  <div className="flex items-center gap-2 font-semibold text-ink">
                    <Cpu className="h-4 w-4 text-accent-text" />
                    <span>Informações do Sistema Remoto</span>
                  </div>
                  <button
                    type="button"
                    onClick={onClearSystemInfo}
                    className="rounded p-1 text-ink-muted hover:bg-elevated hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-2 text-[11px]">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg border border-line bg-canvas p-2">
                      <div className="text-[10px] text-ink-muted">Computador</div>
                      <div className="mt-0.5 truncate font-mono font-semibold text-ink">
                        {session.systemInfo.hostname}
                      </div>
                    </div>
                    <div className="rounded-lg border border-line bg-canvas p-2">
                      <div className="text-[10px] text-ink-muted">Usuário</div>
                      <div className="mt-0.5 truncate font-mono font-semibold text-ink">
                        {session.systemInfo.username}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-line bg-canvas p-2">
                    <div className="text-[10px] text-ink-muted">Processador</div>
                    <div className="mt-0.5 font-medium text-ink">
                      {session.systemInfo.cpuModel} ({session.systemInfo.cpuCores}{' '}
                      núcleos · {session.systemInfo.arch})
                    </div>
                  </div>

                  <div className="rounded-lg border border-line bg-canvas p-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-ink-muted">
                        Memória RAM
                      </span>
                      <span className="font-mono text-[10px] text-ink">
                        {formatFileSize(
                          session.systemInfo.totalMemBytes -
                            session.systemInfo.freeMemBytes,
                        )}{' '}
                        / {formatFileSize(session.systemInfo.totalMemBytes)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface">
                      <div
                        className="h-full bg-accent"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              ((session.systemInfo.totalMemBytes -
                                session.systemInfo.freeMemBytes) /
                                Math.max(1, session.systemInfo.totalMemBytes)) *
                                100,
                            ),
                          )}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg border border-line bg-canvas p-2">
                      <div className="text-[10px] text-ink-muted">
                        Sistema Operacional
                      </div>
                      <div className="mt-0.5 font-mono text-ink">
                        {session.systemInfo.platform} {session.systemInfo.osRelease}
                      </div>
                    </div>
                    <div className="rounded-lg border border-line bg-canvas p-2">
                      <div className="text-[10px] text-ink-muted">
                        Tempo Ligado / Monitores
                      </div>
                      <div className="mt-0.5 font-mono text-ink">
                        {formatUptime(session.systemInfo.uptimeSec)} ·{' '}
                        {session.systemInfo.displaysCount} tela(s)
                      </div>
                    </div>
                  </div>

                  {session.systemInfo.localIps.length > 0 && (
                    <div className="rounded-lg border border-line bg-canvas p-2">
                      <div className="text-[10px] text-ink-muted">
                        Endereços IP Locais
                      </div>
                      <div className="mt-0.5 font-mono text-ink">
                        {session.systemInfo.localIps.join(', ')}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* File Transfer Side Drawer */}
        {filesOpen && (
          <RemoteFileTransferDrawer
            fileList={session.fileList}
            loading={session.fileListLoading}
            transfers={session.transfers}
            onRefresh={onRefreshFiles}
            onCreateFolder={onCreateFolder}
            onDownloadFile={onDownloadFile}
            onUploadFiles={onUploadFiles}
            onCancelTransfer={onCancelTransfer}
            onClose={() => setFilesOpen(false)}
          />
        )}

        {/* Session Chat Side Drawer */}
        {chatOpen && (
          <RemoteChatDrawer
            title={`Chat · ${session.hostName}`}
            selfRole="controller"
            messages={session.chatMessages}
            onSend={onSendChat}
            onClose={() => setChatOpen(false)}
          />
        )}
      </div>

      {/* Optional Manual Text / Clipboard Bar */}
      {clipDrawerOpen && (
        <div className="flex shrink-0 items-center gap-2 border-t border-line bg-surface px-3 py-2">
          <button
            type="button"
            onClick={onToggleAutoClipboard}
            className={`shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
              session.autoClipboard
                ? 'border-ok-border bg-ok-bg text-ok'
                : 'border-line bg-canvas text-ink-muted'
            }`}
            title="Sincronização automática bidirecional de área de transferência"
          >
            Auto-Sync: {session.autoClipboard ? 'ON' : 'OFF'}
          </button>
          <input
            type="text"
            value={clipText}
            onChange={(e) => setClipText(e.target.value)}
            placeholder="Digite texto com acentos ou cole aqui para enviar ao PC remoto..."
            className="flex-1 rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              if (!clipText) return;
              onSendControl({ t: 'txt', s: clipText });
              setClipText('');
              stageRef.current?.focus();
            }}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-fg hover:bg-accent-hover"
          >
            Digitar no PC
          </button>
          <button
            type="button"
            onClick={() => {
              if (!clipText) return;
              onSendControl({ t: 'clip-set', s: clipText });
              setClipText('');
              stageRef.current?.focus();
            }}
            className="rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:bg-elevated hover:text-ink"
          >
            Enviar p/ Ctrl+V
          </button>
        </div>
      )}
    </div>
  );
};
