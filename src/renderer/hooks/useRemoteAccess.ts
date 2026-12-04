import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildControllerRelayCandidates,
  computeFrameSignatureDiff,
  normalizeRelayHttpUrl,
  normalizeRemoteClientProfile,
  parseRemoteWebLink,
  relayHttpToWsBase,
  resolveRemoteStreamProfile,
  sortVideoCodecsForLowLatency,
  tuneVideoSdpForProfile,
} from '@shared/remoteConfig';
import type {
  RemoteChatMessage,
  RemoteClientProfile,
  RemoteComboId,
  RemoteConfigUpdateInput,
  RemoteDisplayInfo,
  RemoteFileChunkReadResult,
  RemoteFileChunkWriteResult,
  RemoteFileEntry,
  RemoteFileListResult,
  RemoteInputEvent,
  RemoteQualityPreset,
  RemoteStateSnapshot,
  RemoteSystemActionId,
  RemoteSystemInfo,
  RemoteWhiteboardStroke,
  RemoteViewerStats,
} from '@shared/types';
import { base64ToUint8, uint8ToBase64 } from '../utils/remoteHelpers';

export type RelayConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'online'
  | 'error';

export type RemoteTransportMode = 'webrtc' | 'relay';

export interface RemoteFallbackFrame {
  jpeg: string;
  w: number;
  h: number;
}

export interface RemoteTransferItem {
  id: string;
  direction: 'upload' | 'download';
  fileName: string;
  totalBytes: number;
  transferredBytes: number;
  status: 'active' | 'done' | 'error' | 'cancelled';
  error?: string;
}

export interface RemoteViewerSession {
  deviceId: string;
  hostName: string;
  relayUrl: string;
  status: 'connecting' | 'authenticating' | 'negotiating' | 'connected';
  transport: RemoteTransportMode;
  statusMessage?: string;
  stream: MediaStream | null;
  audioStream: MediaStream | null;
  displays: RemoteDisplayInfo[];
  activeSourceId: string;
  independentCursor: boolean;
  parallelUrl: string;
  connectedAt: number;
  quality: RemoteQualityPreset;
  audioEnabled: boolean;
  hasAudioTrack: boolean;
  autoClipboard: boolean;
  privacyActive: boolean;
  hostInputBlocked: boolean;
  lockOnDisconnect: boolean;
  stats: RemoteViewerStats;
  systemInfo: RemoteSystemInfo | null;
  chatMessages: RemoteChatMessage[];
  unreadChatCount: number;
  whiteboardStrokes: RemoteWhiteboardStroke[];
  fileList: RemoteFileListResult | null;
  fileListLoading: boolean;
  transfers: RemoteTransferItem[];
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  {
    urls: [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun2.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
    ],
  },
];

const HOST_ICE_FALLBACK_TIMEOUT_MS = 6500;
const HOST_ICE_GATHER_FALLBACK_MS = 2800;
const VIEWER_ICE_FALLBACK_TIMEOUT_MS = 7500;
const WEBRTC_DISCONNECT_GRACE_MS = 4500;
const FALLBACK_DIFF_W = 48;
const FALLBACK_DIFF_H = 27;
const FALLBACK_DIFF_THRESHOLD = 1.25;
const FALLBACK_STATIC_REFRESH_MS = 1200;
const FALLBACK_INPUT_BOOST_MS = 350;
const ICE_CONFIG_TIMEOUT_MS = 3500;
const CONTROLLER_HANDSHAKE_TIMEOUT_MS = 10000;
const FALLBACK_RELAY_HANDSHAKE_TIMEOUT_MS = 5000;
const FILE_CHUNK_SIZE = 32 * 1024;
const FILE_TRANSFER_ACK_TIMEOUT_MS = 15000;

function isHostOfflineErrorMessage(message: string): boolean {
  return /offline|desligado/i.test(message);
}

async function fetchIceServers(relayHttpUrl: string): Promise<RTCIceServer[]> {
  const httpBase = normalizeRelayHttpUrl(relayHttpUrl);
  if (!httpBase) return DEFAULT_ICE_SERVERS;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), ICE_CONFIG_TIMEOUT_MS);
  try {
    const res = await fetch(`${httpBase}/ice-config`, {
      signal: controller.signal,
    });
    if (!res.ok) return DEFAULT_ICE_SERVERS;
    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      return data.iceServers;
    }
  } catch {
    // fallback to STUN
  } finally {
    window.clearTimeout(timer);
  }
  return DEFAULT_ICE_SERVERS;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function computeWebCryptoProof(
  password: string,
  salt: string,
  iterations: number,
  nonce: string,
): Promise<string> {
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256,
  );
  const hmacKey = await window.crypto.subtle.importKey(
    'raw',
    derived,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await window.crypto.subtle.sign(
    'HMAC',
    hmacKey,
    enc.encode(nonce),
  );
  return bytesToHex(new Uint8Array(sig));
}

async function captureDesktopDisplayStream(
  sourceId: string,
  withAudio = false,
): Promise<MediaStream> {
  const videoMandatory = {
    chromeMediaSource: 'desktop',
    chromeMediaSourceId: sourceId,
    maxWidth: 1920,
    maxHeight: 1080,
    maxFrameRate: 60,
  };

  let stream: MediaStream;
  if (withAudio) {
    try {
      const constraintsWithAudio = {
        audio: {
          mandatory: {
            chromeMediaSource: 'desktop',
          },
        },
        video: {
          mandatory: videoMandatory,
        },
      } as unknown as MediaStreamConstraints;
      stream = await navigator.mediaDevices.getUserMedia(constraintsWithAudio);
    } catch {
      // Fallback cleanly to video-only if loopback audio capture is unsupported on host device
      const videoOnly = {
        audio: false,
        video: { mandatory: videoMandatory },
      } as unknown as MediaStreamConstraints;
      stream = await navigator.mediaDevices.getUserMedia(videoOnly);
    }
  } else {
    const videoOnly = {
      audio: false,
      video: { mandatory: videoMandatory },
    } as unknown as MediaStreamConstraints;
    stream = await navigator.mediaDevices.getUserMedia(videoOnly);
  }

  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack && 'contentHint' in videoTrack) {
    try {
      // 'motion' unlocks 60fps pacing & GPU hardware encoding instead of CPU screenshare throttling
      videoTrack.contentHint = 'motion';
    } catch {}
  }
  return stream;
}

function applyLowLatencyVideoCodecPreferences(pc: RTCPeerConnection): void {
  try {
    if (
      typeof RTCRtpSender === 'undefined' ||
      typeof RTCRtpSender.getCapabilities !== 'function'
    ) {
      return;
    }
    const caps = RTCRtpSender.getCapabilities('video');
    if (!caps?.codecs || caps.codecs.length === 0) return;
    const preferred = sortVideoCodecsForLowLatency(caps.codecs);
    for (const transceiver of pc.getTransceivers()) {
      const kind =
        transceiver.sender?.track?.kind || transceiver.receiver?.track?.kind;
      if (
        kind === 'video' &&
        typeof transceiver.setCodecPreferences === 'function'
      ) {
        transceiver.setCodecPreferences(preferred);
      }
    }
  } catch {
    // Some WebRTC implementations reject custom codec ordering — safe to fall back
  }
}

function applyLowLatencyReceiverHints(
  receiver: RTCRtpReceiver | undefined | null,
  kind?: string,
): void {
  if (!receiver) return;
  const trackKind = kind || receiver.track?.kind;
  if (trackKind !== 'video') return;
  try {
    const r = receiver as RTCRtpReceiver & {
      playoutDelayHint?: number;
      jitterBufferTarget?: number | null;
    };
    if ('playoutDelayHint' in r) {
      r.playoutDelayHint = 0;
    }
    if ('jitterBufferTarget' in r) {
      r.jitterBufferTarget = 0;
    }
  } catch {
    // Ignore unsupported browser hints
  }
}

function tuneVideoSenderForQuality(
  pc: RTCPeerConnection,
  preset: RemoteQualityPreset = 'auto',
  clientProfile: RemoteClientProfile = 'desktop',
): void {
  const sender = pc
    .getSenders()
    .find((s) => s.track && s.track.kind === 'video');
  if (!sender || typeof sender.getParameters !== 'function') return;
  const profile = resolveRemoteStreamProfile(preset, clientProfile);
  try {
    if (sender.track && 'contentHint' in sender.track) {
      sender.track.contentHint = preset === 'best' ? 'detail' : 'motion';
    }
  } catch {}
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    const enc = params.encodings[0] as RTCRtpEncodingParameters & {
      priority?: 'very-low' | 'low' | 'medium' | 'high';
      networkPriority?: 'very-low' | 'low' | 'medium' | 'high';
    };
    enc.maxBitrate = profile.maxBitrate;
    enc.maxFramerate = profile.maxFramerate;
    enc.scaleResolutionDownBy = profile.scaleResolutionDownBy;
    enc.priority = 'high';
    enc.networkPriority = 'high';
    (
      params as RTCRtpSendParameters & { degradationPreference?: string }
    ).degradationPreference = profile.degradationPreference;
    void sender.setParameters(params).catch(() => {});
  } catch {}
}

interface ActiveHostPeer {
  sessionId: string;
  controllerLabel: string;
  clientProfile: RemoteClientProfile;
  ws: WebSocket;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  fastDc: RTCDataChannel | null;
  lastFastMoveSeq: number;
  stream: MediaStream | null;
  audioTrack: MediaStreamTrack | null;
  activeSourceId: string;
  lastDisplays: RemoteDisplayInfo[];
  quality: RemoteQualityPreset;
  privacyActive: boolean;
  hostInputBlocked: boolean;
  lockOnDisconnect: boolean;
  offerSent: boolean;
  remoteDescSet: boolean;
  pendingLocalIce: RTCIceCandidateInit[];
  pendingRemoteIce: RTCIceCandidateInit[];
  disconnectTimer: number | null;
  iceFallbackTimer: number | null;
  wsFallbackActive: boolean;
  fallbackLoopTimer: number | null;
  fallbackVideoEl: HTMLVideoElement | null;
  fallbackCanvas: HTMLCanvasElement | null;
  fallbackCtx: CanvasRenderingContext2D | null;
  fallbackDiffCanvas: HTMLCanvasElement | null;
  fallbackDiffCtx: CanvasRenderingContext2D | null;
  fallbackPrevSig: Uint8Array | null;
  fallbackLastInputAt: number;
  fallbackSeq: number;
  fallbackAckSeq: number;
  fallbackLastSentAt: number;
  parallelCanvas: HTMLCanvasElement | null;
  parallelCtx: CanvasRenderingContext2D | null;
  parallelDecoding: boolean;
  lastParallelUrl: string;
}

function sendHostMeta(
  peer: ActiveHostPeer,
  payload: Record<string, unknown>,
): void {
  if (peer.dc && peer.dc.readyState === 'open') {
    try {
      peer.dc.send(JSON.stringify(payload));
      return;
    } catch {}
  }
  if (peer.ws.readyState === WebSocket.OPEN) {
    try {
      peer.ws.send(
        JSON.stringify({
          type: 'relay-meta',
          sessionId: peer.sessionId,
          payload,
        }),
      );
    } catch {}
  }
}

function stopPeerFallbackLoop(peer: ActiveHostPeer): void {
  peer.wsFallbackActive = false;
  if (peer.fallbackLoopTimer !== null) {
    window.clearInterval(peer.fallbackLoopTimer);
    peer.fallbackLoopTimer = null;
  }
  if (peer.fallbackVideoEl) {
    try {
      peer.fallbackVideoEl.pause();
      peer.fallbackVideoEl.srcObject = null;
    } catch {}
    peer.fallbackVideoEl = null;
  }
  peer.fallbackCanvas = null;
  peer.fallbackCtx = null;
  peer.fallbackDiffCanvas = null;
  peer.fallbackDiffCtx = null;
  peer.fallbackPrevSig = null;
}

export function useRemoteAccess(options: {
  initialState?: RemoteStateSnapshot;
  isElectronBridge: boolean;
  onNotice?: (
    kind: 'info' | 'warn' | 'error' | 'success',
    title: string,
    detail?: string,
  ) => void;
}) {
  const { initialState, isElectronBridge, onNotice } = options;

  const [remoteState, setRemoteState] = useState<RemoteStateSnapshot>(
    initialState ?? {
      deviceId: '000000000',
      formattedDeviceId: '000 000 000',
      deviceName: 'NavEasy PC',
      relayUrl: '',
      localRelayUrl: null,
      hostEnabled: false,
      independentCursor: true,
      hasPassword: false,
      activeSessionsCount: 0,
      activeSessions: [],
      savedPeers: [],
      recentSessions: [],
    },
  );

  const [relayStatus, setRelayStatus] = useState<RelayConnectionStatus>('idle');
  const [relayError, setRelayError] = useState<string | null>(null);
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [viewerSession, setViewerSession] =
    useState<RemoteViewerSession | null>(null);
  const [viewerError, setViewerError] = useState<string | null>(null);

  // Host Chat state
  const [hostChats, setHostChats] = useState<
    Record<string, RemoteChatMessage[]>
  >({});
  const [hostChatUnread, setHostChatUnread] = useState<Record<string, number>>(
    {},
  );

  // Host refs
  const hostWsRef = useRef<WebSocket | null>(null);
  const hostPeersRef = useRef<Map<string, ActiveHostPeer>>(new Map());
  const pendingAuthLabelsRef = useRef<Map<string, string>>(new Map());
  const pendingAuthProfilesRef = useRef<Map<string, RemoteClientProfile>>(
    new Map(),
  );
  const reconnectTimerRef = useRef<number | null>(null);
  const independentCursorRef = useRef<boolean>(remoteState.independentCursor);
  const deviceNameRef = useRef(remoteState.deviceName);
  const onNoticeRef = useRef(onNotice);

  useEffect(() => {
    onNoticeRef.current = onNotice;
  }, [onNotice]);

  useEffect(() => {
    deviceNameRef.current = remoteState.deviceName;
  }, [remoteState.deviceName]);

  useEffect(() => {
    independentCursorRef.current = remoteState.independentCursor;
    for (const peer of hostPeersRef.current.values()) {
      sendHostMeta(peer, {
        type: 'cursor-mode',
        independent: remoteState.independentCursor,
      });
    }
  }, [remoteState.independentCursor]);

  // Listen to Host OS clipboard changes -> broadcast to active sessions
  useEffect(() => {
    if (!isElectronBridge || !window.naveasy?.onRemoteHostClipboard) return;
    const unsub = window.naveasy.onRemoteHostClipboard(({ text }) => {
      if (!text) return;
      for (const peer of hostPeersRef.current.values()) {
        sendHostMeta(peer, { type: 'clip-sync', text });
      }
    });
    return () => {
      unsub?.();
    };
  }, [isElectronBridge]);

  // Listen to Host security escape shortcuts (Ctrl+Alt+Shift+P / Pause)
  useEffect(() => {
    if (!isElectronBridge || !window.naveasy?.onRemoteSecurityEscape) return;
    const unsub = window.naveasy.onRemoteSecurityEscape(({ kind }) => {
      for (const peer of hostPeersRef.current.values()) {
        if (kind === 'privacy') peer.privacyActive = false;
        if (kind === 'input-unblock') peer.hostInputBlocked = false;
        sendHostMeta(peer, {
          type: 'security-state',
          privacyActive: peer.privacyActive,
          hostInputBlocked: peer.hostInputBlocked,
          lockOnDisconnect: peer.lockOnDisconnect,
        });
      }
      onNoticeRef.current?.(
        'info',
        kind === 'privacy'
          ? 'Modo Privacidade encerrado localmente'
          : 'Entrada local desbloqueada',
        'O controle local foi restaurado pelo atalho de emergência.',
      );
    });
    return () => {
      unsub?.();
    };
  }, [isElectronBridge]);

  // Paint incoming Main-process parallel browser JPEG frames onto each watching peer's canvas
  useEffect(() => {
    if (!isElectronBridge || !window.naveasy?.onRemoteParallelFrame) return;
    const unsub = window.naveasy.onRemoteParallelFrame((frame) => {
      if (!frame || !frame.jpeg || frame.jpeg.byteLength === 0) return;
      for (const peer of hostPeersRef.current.values()) {
        if (
          peer.activeSourceId !== frame.sourceId ||
          !peer.parallelCanvas ||
          !peer.parallelCtx ||
          peer.parallelDecoding
        ) {
          continue;
        }
        if (frame.url && frame.url !== peer.lastParallelUrl) {
          peer.lastParallelUrl = frame.url;
          sendHostMeta(peer, {
            type: 'parallel-meta',
            sourceId: frame.sourceId,
            url: frame.url,
            title: frame.title || '',
          });
        }

        peer.parallelDecoding = true;
        const copy = new Uint8Array(frame.jpeg.byteLength);
        copy.set(frame.jpeg);
        const blob = new Blob([copy.buffer], { type: 'image/jpeg' });
        void createImageBitmap(blob)
          .then((bmp) => {
            if (peer.parallelCanvas && peer.parallelCtx) {
              if (
                peer.parallelCanvas.width !== frame.width ||
                peer.parallelCanvas.height !== frame.height
              ) {
                peer.parallelCanvas.width = frame.width;
                peer.parallelCanvas.height = frame.height;
              }
              peer.parallelCtx.drawImage(
                bmp,
                0,
                0,
                peer.parallelCanvas.width,
                peer.parallelCanvas.height,
              );
            }
            bmp.close();
          })
          .catch(() => {})
          .finally(() => {
            peer.parallelDecoding = false;
          });
      }
    });
    return () => {
      unsub?.();
    };
  }, [isElectronBridge]);

  // Viewer refs
  const viewerWsRef = useRef<WebSocket | null>(null);
  const viewerPcRef = useRef<RTCPeerConnection | null>(null);
  const viewerDcRef = useRef<RTCDataChannel | null>(null);
  const viewerFastDcRef = useRef<RTCDataChannel | null>(null);
  const viewerFastMoveSeqRef = useRef<number>(0);
  const viewerSessionIdRef = useRef<string | null>(null);
  const viewerConnectSeqRef = useRef<number>(0);
  const viewerCancelPendingRef = useRef<(() => void) | null>(null);
  const viewerFallbackActiveRef = useRef<boolean>(false);
  const viewerHasFrameRef = useRef<boolean>(false);
  const viewerFallbackTimerRef = useRef<number | null>(null);
  const viewerDisconnectTimerRef = useRef<number | null>(null);
  const viewerFallbackHandlerRef = useRef<
    ((frame: RemoteFallbackFrame) => void) | null
  >(null);
  const lastViewerFallbackFrameRef = useRef<RemoteFallbackFrame | null>(null);
  const viewerMetaRef = useRef<{
    deviceId: string;
    hostName: string;
    relayUrl: string;
    connectedAt: number;
  } | null>(null);
  const viewerAutoClipboardRef = useRef<boolean>(true);
  const lastSyncedClipboardRef = useRef<string>('');
  const relayFramesCounterRef = useRef<number>(0);
  const relayLastFpsTsRef = useRef<number>(Date.now());
  const relayDimsRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });

  // File Transfer client pending resolvers
  const pendingFsListRef = useRef<
    Map<string, (res: RemoteFileListResult) => void>
  >(new Map());
  const pendingFsMkdirRef = useRef<
    Map<string, (res: { ok: boolean; error?: string }) => void>
  >(new Map());
  const pendingDlChunkRef = useRef<
    Map<string, (res: RemoteFileChunkReadResult) => void>
  >(new Map());
  const pendingUlAckRef = useRef<
    Map<string, (res: RemoteFileChunkWriteResult) => void>
  >(new Map());
  const cancelledTransfersRef = useRef<Set<string>>(new Set());

  const registerViewerFallbackFrameHandler = useCallback(
    (handler: ((frame: RemoteFallbackFrame) => void) | null) => {
      viewerFallbackHandlerRef.current = handler;
      if (handler && lastViewerFallbackFrameRef.current) {
        handler(lastViewerFallbackFrameRef.current);
      }
    },
    [],
  );

  const markViewerVideoReady = useCallback(() => {
    viewerHasFrameRef.current = true;
    if (viewerFallbackTimerRef.current !== null) {
      window.clearTimeout(viewerFallbackTimerRef.current);
      viewerFallbackTimerRef.current = null;
    }
    setViewerSession((prev) =>
      prev && (prev.status !== 'connected' || prev.statusMessage)
        ? {
            ...prev,
            status: 'connected',
            statusMessage: undefined,
            connectedAt: prev.connectedAt || Date.now(),
          }
        : prev,
    );
  }, []);

  // Sync initial & live state from Main process
  useEffect(() => {
    if (initialState) {
      setRemoteState(initialState);
    }
  }, [initialState]);

  useEffect(() => {
    if (!isElectronBridge || !window.naveasy) return;
    let active = true;
    void window.naveasy
      .remoteGetState()
      .then((snap) => {
        if (active && snap) setRemoteState(snap);
      })
      .catch(() => {});

    const unsub = window.naveasy.onRemoteStateChanged?.((next) => {
      if (active) setRemoteState(next);
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [isElectronBridge]);

  const teardownHostPeer = useCallback((sessionId: string) => {
    pendingAuthLabelsRef.current.delete(sessionId);
    pendingAuthProfilesRef.current.delete(sessionId);
    const peer = hostPeersRef.current.get(sessionId);
    if (peer) {
      hostPeersRef.current.delete(sessionId);
      if (peer.disconnectTimer !== null) {
        window.clearTimeout(peer.disconnectTimer);
        peer.disconnectTimer = null;
      }
      if (peer.iceFallbackTimer !== null) {
        window.clearTimeout(peer.iceFallbackTimer);
        peer.iceFallbackTimer = null;
      }
      stopPeerFallbackLoop(peer);
      peer.parallelCanvas = null;
      peer.parallelCtx = null;
      try {
        peer.fastDc?.close();
      } catch {}
      try {
        peer.dc?.close();
      } catch {}
      try {
        peer.pc.close();
      } catch {}
      peer.stream?.getTracks().forEach((t) => t.stop());
      try {
        peer.audioTrack?.stop();
      } catch {}
    }
    setHostChats((prev) => {
      if (!(sessionId in prev)) return prev;
      const copy = { ...prev };
      delete copy[sessionId];
      return copy;
    });
    setHostChatUnread((prev) => {
      if (!(sessionId in prev)) return prev;
      const copy = { ...prev };
      delete copy[sessionId];
      return copy;
    });
    void window.naveasy?.remoteStopParallelStream?.(sessionId).catch(() => {});
    void window.naveasy?.remoteEndSession(sessionId).catch(() => {});
  }, []);

  const teardownAllHostPeers = useCallback(() => {
    pendingAuthLabelsRef.current.clear();
    pendingAuthProfilesRef.current.clear();
    const ids = Array.from(hostPeersRef.current.keys());
    for (const id of ids) {
      teardownHostPeer(id);
    }
    void window.naveasy?.remoteEndSession().catch(() => {});
  }, [teardownHostPeer]);

  // Background Host WebRTC Agent
  useEffect(() => {
    const effectiveRelayUrl =
      remoteState.relayUrl || remoteState.localRelayUrl || '';
    const shouldConnect =
      isElectronBridge &&
      remoteState.hostEnabled &&
      remoteState.hasPassword &&
      effectiveRelayUrl.length > 0;

    if (!shouldConnect) {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (hostWsRef.current) {
        try {
          hostWsRef.current.close();
        } catch {}
        hostWsRef.current = null;
      }
      teardownAllHostPeers();
      setRelayStatus('idle');
      setRelayError(null);
      return;
    }

    let cancelled = false;
    let retryDelayMs = 2500;

    const activateHostWsFallback = (peerRecord: ActiveHostPeer) => {
      if (cancelled || peerRecord.wsFallbackActive) return;
      if (peerRecord.ws.readyState !== WebSocket.OPEN) return;
      if (!hostPeersRef.current.has(peerRecord.sessionId)) return;

      peerRecord.wsFallbackActive = true;
      if (peerRecord.iceFallbackTimer !== null) {
        window.clearTimeout(peerRecord.iceFallbackTimer);
        peerRecord.iceFallbackTimer = null;
      }
      if (peerRecord.disconnectTimer !== null) {
        window.clearTimeout(peerRecord.disconnectTimer);
        peerRecord.disconnectTimer = null;
      }

      try {
        peerRecord.ws.send(
          JSON.stringify({
            type: 'relay-fallback-start',
            sessionId: peerRecord.sessionId,
          }),
        );
      } catch {
        return;
      }

      sendHostMeta(peerRecord, {
        type: 'displays',
        displays: peerRecord.lastDisplays,
        activeSourceId: peerRecord.activeSourceId,
        independentCursor: independentCursorRef.current,
        privacyActive: peerRecord.privacyActive,
        hostInputBlocked: peerRecord.hostInputBlocked,
        lockOnDisconnect: peerRecord.lockOnDisconnect,
      });

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      peerRecord.fallbackCanvas = canvas;
      peerRecord.fallbackCtx = ctx;

      const diffCanvas = document.createElement('canvas');
      diffCanvas.width = FALLBACK_DIFF_W;
      diffCanvas.height = FALLBACK_DIFF_H;
      const diffCtx = diffCanvas.getContext('2d', { willReadFrequently: true });
      peerRecord.fallbackDiffCanvas = diffCanvas;
      peerRecord.fallbackDiffCtx = diffCtx;
      peerRecord.fallbackPrevSig = null;

      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      if (
        peerRecord.stream &&
        !peerRecord.activeSourceId.startsWith('parallel:')
      ) {
        video.srcObject = peerRecord.stream;
        void video.play().catch(() => {});
      }
      peerRecord.fallbackVideoEl = video;

      peerRecord.fallbackLoopTimer = window.setInterval(() => {
        if (
          cancelled ||
          !peerRecord.wsFallbackActive ||
          peerRecord.ws.readyState !== WebSocket.OPEN ||
          !peerRecord.fallbackCanvas ||
          !peerRecord.fallbackCtx
        ) {
          return;
        }
        const now = Date.now();
        const profile = resolveRemoteStreamProfile(
          peerRecord.quality,
          peerRecord.clientProfile,
        );
        if (now - peerRecord.fallbackLastSentAt < profile.relayIntervalMs) {
          return;
        }
        if (peerRecord.ws.bufferedAmount > 256 * 1024) return;
        const inFlight = peerRecord.fallbackSeq - peerRecord.fallbackAckSeq;
        if (
          inFlight >= profile.relayMaxInFlight &&
          now - peerRecord.fallbackLastSentAt < 500
        ) {
          return;
        }

        let drawSource: CanvasImageSource | null = null;
        let sw = 0;
        let sh = 0;

        if (peerRecord.activeSourceId.startsWith('parallel:')) {
          if (
            peerRecord.parallelCanvas &&
            peerRecord.parallelCanvas.width > 0 &&
            peerRecord.parallelCanvas.height > 0
          ) {
            drawSource = peerRecord.parallelCanvas;
            sw = peerRecord.parallelCanvas.width;
            sh = peerRecord.parallelCanvas.height;
          }
        } else if (peerRecord.fallbackVideoEl) {
          if (
            peerRecord.stream &&
            peerRecord.fallbackVideoEl.srcObject !== peerRecord.stream
          ) {
            peerRecord.fallbackVideoEl.srcObject = peerRecord.stream;
            void peerRecord.fallbackVideoEl.play().catch(() => {});
          }
          if (
            peerRecord.fallbackVideoEl.readyState >= 2 &&
            peerRecord.fallbackVideoEl.videoWidth > 0 &&
            peerRecord.fallbackVideoEl.videoHeight > 0
          ) {
            drawSource = peerRecord.fallbackVideoEl;
            sw = peerRecord.fallbackVideoEl.videoWidth;
            sh = peerRecord.fallbackVideoEl.videoHeight;
          }
        }

        if (!drawSource || sw < 16 || sh < 16) return;

        // Lightweight static-screen deduplication to save mobile 4G bandwidth & CPU
        let curSig: Uint8Array | null = null;
        if (peerRecord.fallbackDiffCtx && peerRecord.fallbackDiffCanvas) {
          try {
            peerRecord.fallbackDiffCtx.drawImage(
              drawSource,
              0,
              0,
              FALLBACK_DIFF_W,
              FALLBACK_DIFF_H,
            );
            const rgba = peerRecord.fallbackDiffCtx.getImageData(
              0,
              0,
              FALLBACK_DIFF_W,
              FALLBACK_DIFF_H,
            ).data;
            const n = FALLBACK_DIFF_W * FALLBACK_DIFF_H;
            curSig = new Uint8Array(n);
            for (let i = 0; i < n; i += 1) {
              const o = i * 4;
              curSig[i] = (rgba[o] * 3 + rgba[o + 1] * 6 + rgba[o + 2]) / 10;
            }
            const diff = computeFrameSignatureDiff(
              peerRecord.fallbackPrevSig,
              curSig,
            );
            const recentlyInteracted =
              now - peerRecord.fallbackLastInputAt < FALLBACK_INPUT_BOOST_MS;
            const staleHeartbeat =
              now - peerRecord.fallbackLastSentAt >= FALLBACK_STATIC_REFRESH_MS;
            if (
              diff < FALLBACK_DIFF_THRESHOLD &&
              !recentlyInteracted &&
              !staleHeartbeat
            ) {
              return;
            }
          } catch {
            // Fall through and encode normally
          }
        }

        const scale =
          sw > profile.relayMaxWidth ? profile.relayMaxWidth / sw : 1;
        const tw = Math.max(2, Math.round(sw * scale));
        const th = Math.max(2, Math.round(sh * scale));

        if (
          peerRecord.fallbackCanvas.width !== tw ||
          peerRecord.fallbackCanvas.height !== th
        ) {
          peerRecord.fallbackCanvas.width = tw;
          peerRecord.fallbackCanvas.height = th;
        }

        // Adapt JPEG quality gently when link has queued bytes or frames in flight
        const effectiveQuality =
          inFlight >= 2 || peerRecord.ws.bufferedAmount > 96 * 1024
            ? Math.max(0.45, profile.relayJpegQuality - 0.1)
            : profile.relayJpegQuality;

        try {
          peerRecord.fallbackCtx.drawImage(drawSource, 0, 0, tw, th);
          const dataUrl = peerRecord.fallbackCanvas.toDataURL(
            'image/jpeg',
            effectiveQuality,
          );
          const commaIdx = dataUrl.indexOf(',');
          const jpeg = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
          if (jpeg && jpeg.length < 900_000) {
            peerRecord.fallbackSeq += 1;
            peerRecord.fallbackLastSentAt = now;
            if (curSig) {
              peerRecord.fallbackPrevSig = curSig;
            }
            peerRecord.ws.send(
              JSON.stringify({
                type: 'relay-frame',
                sessionId: peerRecord.sessionId,
                seq: peerRecord.fallbackSeq,
                jpeg,
                w: tw,
                h: th,
              }),
            );
          }
        } catch {
          // Ignore transient draw/encode errors
        }
      }, 16);
    };

    const handleHostControlCommand = async (
      peerRecord: ActiveHostPeer,
      cmd: Record<string, unknown>,
    ) => {
      const api = window.naveasy;
      if (!api) return;
      const sid = peerRecord.sessionId;

      if (cmd.t === 'ping' && typeof cmd.ts === 'number') {
        sendHostMeta(peerRecord, { type: 'pong', ts: cmd.ts });
        return;
      }

      if (
        cmd.t === 'quality' &&
        (cmd.preset === 'auto' ||
          cmd.preset === 'best' ||
          cmd.preset === 'speed')
      ) {
        peerRecord.quality = cmd.preset;
        peerRecord.fallbackPrevSig = null;
        tuneVideoSenderForQuality(
          peerRecord.pc,
          cmd.preset,
          peerRecord.clientProfile,
        );
        sendHostMeta(peerRecord, {
          type: 'quality-applied',
          preset: cmd.preset,
        });
        return;
      }

      if (cmd.t === 'client-profile') {
        peerRecord.clientProfile = normalizeRemoteClientProfile(cmd.profile);
        peerRecord.fallbackPrevSig = null;
        tuneVideoSenderForQuality(
          peerRecord.pc,
          peerRecord.quality,
          peerRecord.clientProfile,
        );
        return;
      }

      if (cmd.t === 'chat' && typeof cmd.text === 'string' && cmd.text.trim()) {
        const msgObj: RemoteChatMessage = {
          id:
            typeof cmd.id === 'string'
              ? cmd.id
              : `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          sender: 'controller',
          senderName:
            typeof cmd.senderName === 'string' && cmd.senderName.trim()
              ? cmd.senderName.trim().slice(0, 48)
              : peerRecord.controllerLabel,
          text: cmd.text.trim().slice(0, 2000),
          timestamp: typeof cmd.ts === 'number' ? cmd.ts : Date.now(),
        };
        setHostChats((prev) => ({
          ...prev,
          [sid]: [...(prev[sid] ?? []), msgObj].slice(-200),
        }));
        setHostChatUnread((prev) => ({
          ...prev,
          [sid]: (prev[sid] ?? 0) + 1,
        }));
        void api.remoteNotifyHostAttention?.('chat').catch(() => {});
        return;
      }

      if (cmd.t === 'privacy' && typeof cmd.enabled === 'boolean') {
        try {
          const res = await api.remoteSetPrivacyScreen(sid, cmd.enabled);
          peerRecord.privacyActive = res.enabled;
          sendHostMeta(peerRecord, {
            type: 'security-state',
            privacyActive: peerRecord.privacyActive,
            hostInputBlocked: peerRecord.hostInputBlocked,
            lockOnDisconnect: peerRecord.lockOnDisconnect,
            ...(res.error ? { error: res.error } : {}),
          });
        } catch {}
        return;
      }

      if (cmd.t === 'block-input' && typeof cmd.blocked === 'boolean') {
        try {
          const res = await api.remoteSetBlockHostInput(sid, cmd.blocked);
          peerRecord.hostInputBlocked = res.blocked;
          sendHostMeta(peerRecord, {
            type: 'security-state',
            privacyActive: peerRecord.privacyActive,
            hostInputBlocked: peerRecord.hostInputBlocked,
            lockOnDisconnect: peerRecord.lockOnDisconnect,
            ...(res.error ? { error: res.error } : {}),
          });
        } catch {}
        return;
      }

      if (cmd.t === 'lock-on-disconnect' && typeof cmd.enabled === 'boolean') {
        try {
          const res = await api.remoteSetSessionFlags(sid, {
            lockOnDisconnect: cmd.enabled,
          });
          if (res.ok) {
            peerRecord.lockOnDisconnect = cmd.enabled;
          }
          sendHostMeta(peerRecord, {
            type: 'security-state',
            privacyActive: peerRecord.privacyActive,
            hostInputBlocked: peerRecord.hostInputBlocked,
            lockOnDisconnect: peerRecord.lockOnDisconnect,
          });
        } catch {}
        return;
      }

      if (cmd.t === 'sys-action' && typeof cmd.action === 'string') {
        try {
          const res = await api.remoteSystemAction(
            sid,
            cmd.action as RemoteSystemActionId,
          );
          sendHostMeta(peerRecord, {
            type: 'sys-action-result',
            action: cmd.action,
            ok: res.ok,
            message: res.message,
            error: res.error,
          });
        } catch {}
        return;
      }

      if (cmd.t === 'sys-info') {
        try {
          const res = await api.remoteGetSystemInfo(sid);
          sendHostMeta(peerRecord, {
            type: 'sys-info-result',
            ok: res.ok,
            info: res.info ?? null,
            error: res.error,
          });
        } catch {}
        return;
      }

      if (cmd.t === 'wb-stroke' && cmd.stroke && typeof cmd.stroke === 'object') {
        void api
          .remoteWhiteboardOp(sid, peerRecord.activeSourceId, {
            type: 'stroke',
            stroke: cmd.stroke as RemoteWhiteboardStroke,
          })
          .catch(() => {});
        return;
      }

      if (cmd.t === 'wb-clear') {
        void api
          .remoteWhiteboardOp(sid, peerRecord.activeSourceId, {
            type: 'clear',
          })
          .catch(() => {});
        return;
      }

      if (cmd.t === 'fs-list' && typeof cmd.reqId === 'string') {
        try {
          const result = await api.remoteFsList(
            sid,
            typeof cmd.path === 'string' ? cmd.path : undefined,
          );
          sendHostMeta(peerRecord, {
            type: 'fs-list-result',
            reqId: cmd.reqId,
            result,
          });
        } catch {}
        return;
      }

      if (
        cmd.t === 'fs-mkdir' &&
        typeof cmd.reqId === 'string' &&
        typeof cmd.parentPath === 'string' &&
        typeof cmd.name === 'string'
      ) {
        try {
          const result = await api.remoteFsMkdir(sid, cmd.parentPath, cmd.name);
          sendHostMeta(peerRecord, {
            type: 'fs-mkdir-result',
            reqId: cmd.reqId,
            result,
          });
        } catch {}
        return;
      }

      if (
        cmd.t === 'fs-dl-chunk' &&
        typeof cmd.transferId === 'string' &&
        typeof cmd.filePath === 'string' &&
        typeof cmd.offset === 'number'
      ) {
        try {
          const length =
            typeof cmd.length === 'number' ? cmd.length : FILE_CHUNK_SIZE;
          const result = await api.remoteFsReadChunk(
            sid,
            cmd.filePath,
            cmd.offset,
            length,
          );
          sendHostMeta(peerRecord, {
            type: 'fs-dl-chunk-result',
            transferId: cmd.transferId,
            offset: cmd.offset,
            result,
          });
        } catch {}
        return;
      }

      if (
        cmd.t === 'fs-ul-chunk' &&
        typeof cmd.transferId === 'string' &&
        typeof cmd.targetDir === 'string' &&
        typeof cmd.fileName === 'string' &&
        typeof cmd.offset === 'number' &&
        typeof cmd.dataBase64 === 'string' &&
        typeof cmd.totalSize === 'number'
      ) {
        try {
          const result = await api.remoteFsWriteChunk({
            sessionId: sid,
            transferId: cmd.transferId,
            targetDir: cmd.targetDir,
            fileName: cmd.fileName,
            offset: cmd.offset,
            dataBase64: cmd.dataBase64,
            totalSize: cmd.totalSize,
            done: Boolean(cmd.done),
          });
          sendHostMeta(peerRecord, {
            type: 'fs-ul-ack',
            transferId: cmd.transferId,
            offset: cmd.offset,
            done: Boolean(cmd.done),
            result,
          });
        } catch {}
        return;
      }

      if (cmd.t === 'fs-ul-cancel' && typeof cmd.transferId === 'string') {
        void api.remoteFsCancelUpload(sid, cmd.transferId).catch(() => {});
        return;
      }

      if (cmd.t === 'refresh-displays') {
        try {
          const latestDisplays = await api.remoteListDisplays();
          peerRecord.lastDisplays = latestDisplays;
          sendHostMeta(peerRecord, {
            type: 'displays',
            displays: latestDisplays,
            activeSourceId: peerRecord.activeSourceId,
            independentCursor: independentCursorRef.current,
          });
        } catch {}
        return;
      }

      if (cmd.t === 'cursor-mode' && typeof cmd.independent === 'boolean') {
        try {
          const next = await api.remoteUpdateConfig({
            independentCursor: cmd.independent,
          });
          setRemoteState(next);
        } catch {}
        return;
      }

      if (cmd.t === 'nav' && peerRecord.activeSourceId.startsWith('parallel:')) {
        try {
          const action =
            cmd.action === 'back' ||
            cmd.action === 'forward' ||
            cmd.action === 'reload'
              ? ({ type: cmd.action } as const)
              : typeof cmd.url === 'string'
                ? ({ type: 'url', url: cmd.url } as const)
                : null;
          if (action) {
            const navRes = await api.remoteParallelNavigate(
              sid,
              peerRecord.activeSourceId,
              action,
            );
            if (navRes?.url) {
              peerRecord.lastParallelUrl = navRes.url;
              sendHostMeta(peerRecord, {
                type: 'parallel-meta',
                sourceId: peerRecord.activeSourceId,
                url: navRes.url,
              });
            }
          }
        } catch {}
        return;
      }

      if (cmd.t === 'display' && typeof cmd.sourceId === 'string') {
        const targetSourceId = cmd.sourceId;
        try {
          const sender = peerRecord.pc
            .getSenders()
            .find((s) => s.track && s.track.kind === 'video');

          if (targetSourceId.startsWith('parallel:')) {
            const started = await api.remoteStartParallelStream(
              sid,
              targetSourceId,
            );
            if (!started?.ok) return;
            const canvas = document.createElement('canvas');
            canvas.width = started.width || 1280;
            canvas.height = started.height || 720;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#111317';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
            }
            const nextStream = canvas.captureStream(25);
            const nextTrack = nextStream.getVideoTracks()[0];
            if (nextTrack) {
              peerRecord.parallelCanvas = canvas;
              peerRecord.parallelCtx = ctx;
              peerRecord.parallelDecoding = false;
              peerRecord.activeSourceId = targetSourceId;
              peerRecord.lastParallelUrl = started.url || '';
              if (sender) {
                await sender.replaceTrack(nextTrack).catch(() => {});
                tuneVideoSenderForQuality(
                  peerRecord.pc,
                  peerRecord.quality,
                  peerRecord.clientProfile,
                );
              }
              peerRecord.fallbackPrevSig = null;
              peerRecord.stream?.getVideoTracks().forEach((t) => t.stop());
              peerRecord.stream = nextStream;
              const latestDisplays = await api.remoteListDisplays();
              peerRecord.lastDisplays = latestDisplays;
              sendHostMeta(peerRecord, {
                type: 'displays',
                displays: latestDisplays,
                activeSourceId: targetSourceId,
                independentCursor: independentCursorRef.current,
              });
              if (started.url) {
                sendHostMeta(peerRecord, {
                  type: 'parallel-meta',
                  sourceId: targetSourceId,
                  url: started.url,
                  title: started.title || '',
                });
              }
            }
            return;
          }

          // Switching to physical monitor
          await api.remoteStopParallelStream(sid).catch(() => {});
          peerRecord.parallelCanvas = null;
          peerRecord.parallelCtx = null;
          peerRecord.parallelDecoding = false;
          const nextStream = await captureDesktopDisplayStream(
            targetSourceId,
            false,
          );
          const nextTrack = nextStream.getVideoTracks()[0];
          if (nextTrack) {
            if (sender) {
              await sender.replaceTrack(nextTrack).catch(() => {});
              tuneVideoSenderForQuality(
                peerRecord.pc,
                peerRecord.quality,
                peerRecord.clientProfile,
              );
            }
            peerRecord.fallbackPrevSig = null;
            peerRecord.stream?.getVideoTracks().forEach((t) => t.stop());
            peerRecord.stream = nextStream;
            peerRecord.activeSourceId = targetSourceId;
            if (peerRecord.fallbackVideoEl) {
              peerRecord.fallbackVideoEl.srcObject = nextStream;
              void peerRecord.fallbackVideoEl.play().catch(() => {});
            }
            const latestDisplays = await api.remoteListDisplays();
            peerRecord.lastDisplays = latestDisplays;
            sendHostMeta(peerRecord, {
              type: 'displays',
              displays: latestDisplays,
              activeSourceId: targetSourceId,
              independentCursor: independentCursorRef.current,
            });
          }
        } catch {
          // Keep current display track on capture error
        }
        return;
      }

      if (cmd.t === 'clip-set' && typeof cmd.s === 'string') {
        void api.remoteWriteClipboard(sid, cmd.s).catch(() => {});
        return;
      }

      if (cmd.t === 'clip-get') {
        try {
          const res = await api.remoteReadClipboard(sid);
          if (res?.ok) {
            sendHostMeta(peerRecord, {
              type: 'clip-sync',
              text: typeof res.text === 'string' ? res.text : '',
              manual: true,
            });
          }
        } catch {}
        return;
      }

      if (cmd.t === 'audio-toggle' && typeof cmd.enabled === 'boolean') {
        if (peerRecord.audioTrack) {
          peerRecord.audioTrack.enabled = cmd.enabled;
        }
        return;
      }

      if (
        cmd.t === 'md' ||
        cmd.t === 'mu' ||
        cmd.t === 'wh' ||
        cmd.t === 'kd' ||
        cmd.t === 'txt' ||
        cmd.t === 'combo'
      ) {
        peerRecord.fallbackLastInputAt = Date.now();
        peerRecord.fallbackPrevSig = null;
      }

      if (typeof api.remoteInjectInputFast === 'function') {
        api.remoteInjectInputFast(
          sid,
          peerRecord.activeSourceId,
          cmd as unknown as RemoteInputEvent,
        );
      } else {
        void api
          .remoteInjectInput(
            sid,
            peerRecord.activeSourceId,
            cmd as unknown as RemoteInputEvent,
          )
          .catch(() => {});
      }
    };

    const startAuthenticatedHostPeer = async (
      ws: WebSocket,
      sid: string,
      controllerLabel: string,
      clientProfile: RemoteClientProfile = 'desktop',
    ) => {
      const api = window.naveasy;
      if (!api || cancelled || ws.readyState !== WebSocket.OPEN) return;

      try {
        const displays = await api.remoteListDisplays();
        const primary = displays.find((d) => d.primary) ?? displays[0];
        if (!primary) {
          throw new Error('Nenhum monitor disponível para captura');
        }
        const stream = await captureDesktopDisplayStream(
          primary.sourceId,
          true,
        );
        const videoTrack = stream.getVideoTracks()[0] ?? null;
        const audioTrack = stream.getAudioTracks()[0] ?? null;
        if (!videoTrack) {
          throw new Error('Falha ao capturar vídeo do monitor selecionado');
        }
        // Separate video & audio into distinct MediaStreams (distinct SDP msids)
        // so Chromium WebRTC NEVER locks video playout delay to the NetEq audio jitter buffer (saves 60-150ms!)
        const videoOnlyStream = new MediaStream([videoTrack]);
        const audioOnlyStream = audioTrack ? new MediaStream([audioTrack]) : null;

        const iceServers = await fetchIceServers(effectiveRelayUrl);
        const pc = new RTCPeerConnection({ iceServers });

        const peerRecord: ActiveHostPeer = {
          sessionId: sid,
          controllerLabel,
          clientProfile,
          ws,
          pc,
          dc: null,
          fastDc: null,
          lastFastMoveSeq: 0,
          stream: videoOnlyStream,
          audioTrack,
          activeSourceId: primary.sourceId,
          lastDisplays: displays,
          quality: 'auto',
          privacyActive: false,
          hostInputBlocked: false,
          lockOnDisconnect: false,
          offerSent: false,
          remoteDescSet: false,
          pendingLocalIce: [],
          pendingRemoteIce: [],
          disconnectTimer: null,
          iceFallbackTimer: null,
          wsFallbackActive: false,
          fallbackLoopTimer: null,
          fallbackVideoEl: null,
          fallbackCanvas: null,
          fallbackCtx: null,
          fallbackDiffCanvas: null,
          fallbackDiffCtx: null,
          fallbackPrevSig: null,
          fallbackLastInputAt: 0,
          fallbackSeq: 0,
          fallbackAckSeq: 0,
          fallbackLastSentAt: 0,
          parallelCanvas: null,
          parallelCtx: null,
          parallelDecoding: false,
          lastParallelUrl: '',
        };
        hostPeersRef.current.set(sid, peerRecord);

        pc.addTrack(videoTrack, videoOnlyStream);
        if (audioTrack && audioOnlyStream) {
          pc.addTrack(audioTrack, audioOnlyStream);
        }
        applyLowLatencyVideoCodecPreferences(pc);
        tuneVideoSenderForQuality(
          pc,
          peerRecord.quality,
          peerRecord.clientProfile,
        );

        const dc = pc.createDataChannel('control', { ordered: true });
        peerRecord.dc = dc;

        // Dedicated unordered, zero-retransmit channel exclusively for high-frequency mouse moves (mm)
        // Eliminates SCTP head-of-line blocking under packet loss or file transfer bursts
        const fastDc = pc.createDataChannel('input-fast', {
          ordered: false,
          maxRetransmits: 0,
        });
        peerRecord.fastDc = fastDc;
        fastDc.onmessage = (dcEv) => {
          const raw = String(dcEv.data);
          let x: number;
          let y: number;
          let seq = 0;
          if (raw.charCodeAt(0) === 109 && raw.charCodeAt(1) === 124) {
            // Ultra-compact wire format: "m|<x>|<y>|<seq>"
            const parts = raw.split('|');
            if (parts.length < 3) return;
            x = Number(parts[1]);
            y = Number(parts[2]);
            seq = parts.length >= 4 ? Number(parts[3]) : 0;
          } else {
            try {
              const parsed = JSON.parse(raw) as {
                t?: string;
                x?: number;
                y?: number;
                q?: number;
              };
              if (parsed.t !== 'mm') return;
              x = Number(parsed.x);
              y = Number(parsed.y);
              seq = typeof parsed.q === 'number' ? parsed.q : 0;
            } catch {
              return;
            }
          }
          if (!Number.isFinite(x) || !Number.isFinite(y)) return;
          if (seq > 0) {
            if (seq <= peerRecord.lastFastMoveSeq) return;
            peerRecord.lastFastMoveSeq = seq;
          }
          const evObj: RemoteInputEvent = { t: 'mm', x, y };
          if (typeof api.remoteInjectInputFast === 'function') {
            api.remoteInjectInputFast(sid, peerRecord.activeSourceId, evObj);
          } else {
            void api
              .remoteInjectInput(sid, peerRecord.activeSourceId, evObj)
              .catch(() => {});
          }
        };

        dc.onopen = () => {
          if (peerRecord.iceFallbackTimer !== null) {
            window.clearTimeout(peerRecord.iceFallbackTimer);
            peerRecord.iceFallbackTimer = null;
          }
          if (
            peerRecord.wsFallbackActive &&
            pc.connectionState === 'connected'
          ) {
            stopPeerFallbackLoop(peerRecord);
            try {
              dc.send(JSON.stringify({ type: 'transport-webrtc' }));
            } catch {}
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(
                  JSON.stringify({
                    type: 'relay-meta',
                    sessionId: sid,
                    payload: { type: 'transport-webrtc' },
                  }),
                );
              } catch {}
            }
          }
          sendHostMeta(peerRecord, {
            type: 'displays',
            displays: peerRecord.lastDisplays,
            activeSourceId: peerRecord.activeSourceId,
            independentCursor: independentCursorRef.current,
            privacyActive: peerRecord.privacyActive,
            hostInputBlocked: peerRecord.hostInputBlocked,
            lockOnDisconnect: peerRecord.lockOnDisconnect,
          });
        };

        dc.onmessage = async (dcEv) => {
          let cmd: Record<string, unknown>;
          try {
            cmd = JSON.parse(String(dcEv.data)) as Record<string, unknown>;
          } catch {
            return;
          }
          await handleHostControlCommand(peerRecord, cmd);
        };

        pc.onicecandidate = (e) => {
          if (!e.candidate) return;
          const cand = e.candidate.toJSON();
          if (!peerRecord.offerSent) {
            peerRecord.pendingLocalIce.push(cand);
            return;
          }
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'rtc-ice',
                sessionId: sid,
                candidate: cand,
              }),
            );
          }
        };

        const handleWebRtcHealthChange = () => {
          if (!hostPeersRef.current.has(sid)) return;
          const connState = pc.connectionState;
          const iceState = pc.iceConnectionState;

          if (
            connState === 'connected' ||
            iceState === 'connected' ||
            iceState === 'completed'
          ) {
            tuneVideoSenderForQuality(
              pc,
              peerRecord.quality,
              peerRecord.clientProfile,
            );
            if (peerRecord.disconnectTimer !== null) {
              window.clearTimeout(peerRecord.disconnectTimer);
              peerRecord.disconnectTimer = null;
            }
            if (peerRecord.iceFallbackTimer !== null) {
              window.clearTimeout(peerRecord.iceFallbackTimer);
              peerRecord.iceFallbackTimer = null;
            }
            if (peerRecord.wsFallbackActive && connState === 'connected') {
              stopPeerFallbackLoop(peerRecord);
              if (peerRecord.dc?.readyState === 'open') {
                try {
                  peerRecord.dc.send(
                    JSON.stringify({ type: 'transport-webrtc' }),
                  );
                } catch {}
              }
              if (ws.readyState === WebSocket.OPEN) {
                try {
                  ws.send(
                    JSON.stringify({
                      type: 'relay-meta',
                      sessionId: sid,
                      payload: { type: 'transport-webrtc' },
                    }),
                  );
                } catch {}
              }
            }
            return;
          }

          if (connState === 'failed' || iceState === 'failed') {
            if (ws.readyState === WebSocket.OPEN) {
              activateHostWsFallback(peerRecord);
            } else {
              teardownHostPeer(sid);
            }
            return;
          }

          if (connState === 'disconnected' || iceState === 'disconnected') {
            if (peerRecord.wsFallbackActive) return;
            if (peerRecord.disconnectTimer === null) {
              peerRecord.disconnectTimer = window.setTimeout(() => {
                peerRecord.disconnectTimer = null;
                if (!hostPeersRef.current.has(sid)) return;
                if (
                  pc.connectionState !== 'connected' &&
                  pc.iceConnectionState !== 'connected' &&
                  pc.iceConnectionState !== 'completed'
                ) {
                  if (ws.readyState === WebSocket.OPEN) {
                    activateHostWsFallback(peerRecord);
                  } else {
                    teardownHostPeer(sid);
                  }
                }
              }, WEBRTC_DISCONNECT_GRACE_MS);
            }
            return;
          }

          if (connState === 'closed' && !peerRecord.wsFallbackActive) {
            teardownHostPeer(sid);
          }
        };

        pc.onconnectionstatechange = handleWebRtcHealthChange;
        pc.oniceconnectionstatechange = handleWebRtcHealthChange;
        pc.onicegatheringstatechange = () => {
          if (
            !hostPeersRef.current.has(sid) ||
            peerRecord.wsFallbackActive ||
            pc.iceGatheringState !== 'complete'
          ) {
            return;
          }
          if (
            pc.connectionState !== 'connected' &&
            pc.iceConnectionState !== 'connected' &&
            pc.iceConnectionState !== 'completed'
          ) {
            if (peerRecord.iceFallbackTimer !== null) {
              window.clearTimeout(peerRecord.iceFallbackTimer);
            }
            peerRecord.iceFallbackTimer = window.setTimeout(() => {
              peerRecord.iceFallbackTimer = null;
              if (!hostPeersRef.current.has(sid)) return;
              if (
                pc.connectionState !== 'connected' &&
                pc.iceConnectionState !== 'connected' &&
                pc.iceConnectionState !== 'completed'
              ) {
                activateHostWsFallback(peerRecord);
              }
            }, HOST_ICE_GATHER_FALLBACK_MS);
          }
        };

        const offer = await pc.createOffer();
        offer.sdp = tuneVideoSdpForProfile(
          offer.sdp,
          resolveRemoteStreamProfile(
            peerRecord.quality,
            peerRecord.clientProfile,
          ),
        );
        await pc.setLocalDescription(offer);
        ws.send(
          JSON.stringify({
            type: 'rtc-offer',
            sessionId: sid,
            sdp: pc.localDescription,
          }),
        );
        peerRecord.offerSent = true;

        while (peerRecord.pendingLocalIce.length > 0) {
          const cand = peerRecord.pendingLocalIce.shift();
          if (cand && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'rtc-ice',
                sessionId: sid,
                candidate: cand,
              }),
            );
          }
        }

        peerRecord.iceFallbackTimer = window.setTimeout(() => {
          peerRecord.iceFallbackTimer = null;
          if (!hostPeersRef.current.has(sid)) return;
          if (
            pc.connectionState !== 'connected' &&
            pc.iceConnectionState !== 'connected' &&
            pc.iceConnectionState !== 'completed'
          ) {
            activateHostWsFallback(peerRecord);
          }
        }, HOST_ICE_FALLBACK_TIMEOUT_MS);
      } catch (err) {
        teardownHostPeer(sid);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'session-end',
              sessionId: sid,
              reason:
                err instanceof Error
                  ? err.message
                  : 'Falha ao iniciar captura de tela',
            }),
          );
        }
      }
    };

    const connectHost = () => {
      if (cancelled) return;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      setRelayStatus('connecting');
      setRelayError(null);

      let ws: WebSocket;
      try {
        const wsBase = relayHttpToWsBase(effectiveRelayUrl);
        if (!wsBase) {
          throw new Error('URL do servidor relay inválida.');
        }
        ws = new WebSocket(`${wsBase}/ws`);
      } catch (err) {
        setRelayStatus('error');
        setRelayError(err instanceof Error ? err.message : String(err));
        return;
      }
      hostWsRef.current = ws;

      ws.onopen = () => {
        if (cancelled || hostWsRef.current !== ws) return;
        retryDelayMs = 2500;
        ws.send(
          JSON.stringify({
            type: 'host-register',
            deviceId: remoteState.deviceId,
            hostName: remoteState.deviceName,
          }),
        );
      };

      ws.onmessage = async (ev) => {
        if (cancelled || hostWsRef.current !== ws) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const api = window.naveasy;
        if (!api) return;

        if (msg.type === 'host-registered') {
          setRelayStatus('online');
          setRelayError(null);
          return;
        }

        if (msg.type === 'auth-request' && typeof msg.sessionId === 'string') {
          const sid = msg.sessionId;
          const label =
            typeof msg.controllerLabel === 'string' && msg.controllerLabel.trim()
              ? msg.controllerLabel.trim().slice(0, 48)
              : 'Cliente Remoto';
          const clientProfile = normalizeRemoteClientProfile(msg.clientProfile);
          pendingAuthLabelsRef.current.set(sid, label);
          pendingAuthProfilesRef.current.set(sid, clientProfile);
          try {
            const challenge = await api.remoteCreateChallenge(sid, label);
            ws.send(
              JSON.stringify({
                type: 'auth-challenge',
                ...challenge,
              }),
            );
          } catch (err) {
            pendingAuthLabelsRef.current.delete(sid);
            pendingAuthProfilesRef.current.delete(sid);
            ws.send(
              JSON.stringify({
                type: 'auth-result',
                sessionId: sid,
                ok: false,
                error: err instanceof Error ? err.message : 'Recusado',
              }),
            );
          }
          return;
        }

        if (
          msg.type === 'auth-response' &&
          typeof msg.sessionId === 'string' &&
          typeof msg.proof === 'string'
        ) {
          const sid = msg.sessionId;
          const label =
            typeof msg.controllerLabel === 'string' && msg.controllerLabel.trim()
              ? msg.controllerLabel.trim().slice(0, 48)
              : pendingAuthLabelsRef.current.get(sid) || 'Cliente Remoto';
          const clientProfile =
            msg.clientProfile !== undefined
              ? normalizeRemoteClientProfile(msg.clientProfile)
              : (pendingAuthProfilesRef.current.get(sid) ?? 'desktop');

          const verified = await api.remoteVerifyChallenge(
            sid,
            msg.proof,
            label,
          );
          ws.send(
            JSON.stringify({
              type: 'auth-result',
              sessionId: sid,
              ok: verified.ok,
              ...(verified.error ? { error: verified.error } : {}),
            }),
          );
          if (!verified.ok) return;

          await startAuthenticatedHostPeer(ws, sid, label, clientProfile);
          return;
        }

        if (msg.type === 'rtc-answer' && typeof msg.sessionId === 'string') {
          const peer = hostPeersRef.current.get(msg.sessionId);
          if (peer && msg.sdp) {
            try {
              await peer.pc.setRemoteDescription(
                new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit),
              );
              peer.remoteDescSet = true;
              while (peer.pendingRemoteIce.length > 0) {
                const cand = peer.pendingRemoteIce.shift();
                if (cand) {
                  try {
                    await peer.pc.addIceCandidate(new RTCIceCandidate(cand));
                  } catch {}
                }
              }
            } catch {}
          }
          return;
        }

        if (msg.type === 'rtc-ice' && typeof msg.sessionId === 'string') {
          const peer = hostPeersRef.current.get(msg.sessionId);
          if (peer && msg.candidate) {
            const candInit = msg.candidate as RTCIceCandidateInit;
            if (!peer.remoteDescSet) {
              peer.pendingRemoteIce.push(candInit);
            } else {
              try {
                await peer.pc.addIceCandidate(new RTCIceCandidate(candInit));
              } catch {}
            }
          }
          return;
        }

        if (
          msg.type === 'relay-fallback-request' &&
          typeof msg.sessionId === 'string'
        ) {
          const peer = hostPeersRef.current.get(msg.sessionId);
          if (peer) {
            activateHostWsFallback(peer);
          }
          return;
        }

        if (
          msg.type === 'relay-frame-ack' &&
          typeof msg.sessionId === 'string' &&
          typeof msg.seq === 'number'
        ) {
          const peer = hostPeersRef.current.get(msg.sessionId);
          if (peer && msg.seq > peer.fallbackAckSeq) {
            peer.fallbackAckSeq = msg.seq;
          }
          return;
        }

        if (
          msg.type === 'relay-control' &&
          typeof msg.sessionId === 'string' &&
          msg.payload &&
          typeof msg.payload === 'object'
        ) {
          const peer = hostPeersRef.current.get(msg.sessionId);
          if (peer) {
            await handleHostControlCommand(
              peer,
              msg.payload as Record<string, unknown>,
            );
          }
          return;
        }

        if (msg.type === 'session-end' && typeof msg.sessionId === 'string') {
          teardownHostPeer(msg.sessionId);
        }
      };

      ws.onerror = () => {
        if (cancelled || hostWsRef.current !== ws) return;
        setRelayStatus('error');
        setRelayError('Não foi possível conectar ao servidor relay.');
      };

      ws.onclose = (ev) => {
        if (cancelled || hostWsRef.current !== ws) return;
        hostWsRef.current = null;
        teardownAllHostPeers();

        if (
          ev.code === 4001 ||
          (typeof ev.reason === 'string' && /replaced/i.test(ev.reason))
        ) {
          setRelayStatus('error');
          setRelayError(
            'Outra instância do NavEasy (ou outro PC) conectou com o mesmo ID. Feche a janela duplicada ou clique em "Gerar novo ID".',
          );
          return;
        }

        setRelayStatus('connecting');
        reconnectTimerRef.current = window.setTimeout(() => {
          retryDelayMs = Math.min(15000, Math.round(retryDelayMs * 1.5));
          connectHost();
        }, retryDelayMs);
      };
    };

    connectHost();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (hostWsRef.current) {
        try {
          hostWsRef.current.close();
        } catch {}
        hostWsRef.current = null;
      }
      teardownAllHostPeers();
    };
  }, [
    isElectronBridge,
    reconnectNonce,
    remoteState.deviceId,
    remoteState.deviceName,
    remoteState.hasPassword,
    remoteState.hostEnabled,
    remoteState.localRelayUrl,
    remoteState.relayUrl,
    teardownAllHostPeers,
    teardownHostPeer,
  ]);

  // Host actions for Chat / Whiteboard / Kick
  const sendHostChat = useCallback((sessionId: string, rawText: string) => {
    const text = rawText.trim().slice(0, 2000);
    if (!text) return;
    const peer = hostPeersRef.current.get(sessionId);
    if (!peer) return;
    const msg: RemoteChatMessage = {
      id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sender: 'host',
      senderName: deviceNameRef.current || 'Anfitrião',
      text,
      timestamp: Date.now(),
    };
    setHostChats((prev) => ({
      ...prev,
      [sessionId]: [...(prev[sessionId] ?? []), msg].slice(-200),
    }));
    sendHostMeta(peer, {
      type: 'chat',
      id: msg.id,
      sender: 'host',
      senderName: msg.senderName,
      text: msg.text,
      ts: msg.timestamp,
    });
  }, []);

  const markHostChatRead = useCallback((sessionId: string) => {
    setHostChatUnread((prev) =>
      prev[sessionId] ? { ...prev, [sessionId]: 0 } : prev,
    );
  }, []);

  const clearHostWhiteboard = useCallback((sessionId?: string) => {
    const targets = sessionId
      ? [hostPeersRef.current.get(sessionId)].filter(Boolean)
      : Array.from(hostPeersRef.current.values());
    for (const peer of targets) {
      if (!peer) continue;
      void window.naveasy
        ?.remoteWhiteboardOp(peer.sessionId, peer.activeSourceId, {
          type: 'clear',
        })
        .catch(() => {});
      sendHostMeta(peer, { type: 'wb-clear' });
    }
  }, []);

  const kickHostSession = useCallback(
    (sessionId: string) => {
      const peer = hostPeersRef.current.get(sessionId);
      if (peer && peer.ws.readyState === WebSocket.OPEN) {
        try {
          peer.ws.send(
            JSON.stringify({
              type: 'session-end',
              sessionId,
              reason: 'Sessão encerrada pelo computador anfitrião.',
            }),
          );
        } catch {}
      }
      teardownHostPeer(sessionId);
    },
    [teardownHostPeer],
  );

  // Controller Viewer teardown
  const disconnectViewer = useCallback((notifyMessage?: string) => {
    viewerConnectSeqRef.current += 1;
    const cancelPending = viewerCancelPendingRef.current;
    viewerCancelPendingRef.current = null;
    if (viewerFallbackTimerRef.current !== null) {
      window.clearTimeout(viewerFallbackTimerRef.current);
      viewerFallbackTimerRef.current = null;
    }
    if (viewerDisconnectTimerRef.current !== null) {
      window.clearTimeout(viewerDisconnectTimerRef.current);
      viewerDisconnectTimerRef.current = null;
    }

    // Record outgoing session history if we actually connected
    const meta = viewerMetaRef.current;
    viewerMetaRef.current = null;
    if (meta && meta.connectedAt > 0) {
      const durationSec = Math.max(
        1,
        Math.round((Date.now() - meta.connectedAt) / 1000),
      );
      void window.naveasy
        ?.remoteRecordRecentSession?.({
          deviceId: meta.deviceId,
          label: meta.hostName,
          relayUrl: meta.relayUrl,
          direction: 'outgoing',
          durationSec,
        })
        .catch(() => {});
    }

    // Reject/abort any pending file transfer promises
    pendingFsListRef.current.clear();
    pendingFsMkdirRef.current.clear();
    pendingDlChunkRef.current.clear();
    pendingUlAckRef.current.clear();
    cancelledTransfersRef.current.clear();

    const dc = viewerDcRef.current;
    const fastDc = viewerFastDcRef.current;
    const pc = viewerPcRef.current;
    const ws = viewerWsRef.current;
    const sid = viewerSessionIdRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && sid) {
      try {
        ws.send(JSON.stringify({ type: 'session-end', sessionId: sid }));
      } catch {}
    }
    viewerDcRef.current = null;
    viewerFastDcRef.current = null;
    viewerFastMoveSeqRef.current = 0;
    viewerPcRef.current = null;
    viewerWsRef.current = null;
    viewerSessionIdRef.current = null;
    viewerFallbackActiveRef.current = false;
    viewerHasFrameRef.current = false;
    lastViewerFallbackFrameRef.current = null;
    try {
      fastDc?.close();
    } catch {}
    try {
      dc?.close();
    } catch {}
    try {
      pc?.close();
    } catch {}
    try {
      ws?.close();
    } catch {}
    cancelPending?.();
    setViewerSession(null);
    if (notifyMessage) {
      setViewerError(notifyMessage);
    }
  }, []);

  useEffect(() => {
    return () => {
      disconnectViewer();
    };
  }, [disconnectViewer]);

  const sendViewerControl = useCallback((payload: Record<string, unknown>) => {
    const dc = viewerDcRef.current;
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(payload));
        return;
      } catch {}
    }
    const ws = viewerWsRef.current;
    const sid = viewerSessionIdRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && sid) {
      try {
        ws.send(
          JSON.stringify({
            type: 'relay-control',
            sessionId: sid,
            payload,
          }),
        );
      } catch {}
    }
  }, []);

  const sendViewerFastMove = useCallback(
    (x: number, y: number) => {
      const fastDc = viewerFastDcRef.current;
      if (fastDc && fastDc.readyState === 'open') {
        const seq = ++viewerFastMoveSeqRef.current;
        try {
          fastDc.send(`m|${x}|${y}|${seq}`);
          return;
        } catch {}
      }
      sendViewerControl({ t: 'mm', x, y });
    },
    [sendViewerControl],
  );

  // Viewer Auto-Clipboard Watcher (Controller -> Host)
  useEffect(() => {
    viewerAutoClipboardRef.current = Boolean(viewerSession?.autoClipboard);
  }, [viewerSession?.autoClipboard]);

  useEffect(() => {
    if (
      !viewerSession ||
      viewerSession.status !== 'connected' ||
      !viewerSession.autoClipboard
    ) {
      return;
    }

    const readLocalClip = async (): Promise<string> => {
      if (isElectronBridge && window.naveasy?.remoteLocalClipboardRead) {
        const r = await window.naveasy.remoteLocalClipboardRead();
        return r.ok ? r.text : '';
      }
      if (navigator.clipboard?.readText && document.hasFocus()) {
        try {
          return await navigator.clipboard.readText();
        } catch {
          return '';
        }
      }
      return '';
    };

    void readLocalClip().then((initial) => {
      if (initial) lastSyncedClipboardRef.current = initial;
    });

    const checkAndPush = () => {
      void readLocalClip().then((cur) => {
        if (
          cur &&
          cur !== lastSyncedClipboardRef.current &&
          cur.length <= 64 * 1024
        ) {
          lastSyncedClipboardRef.current = cur;
          sendViewerControl({ t: 'clip-set', s: cur });
        }
      });
    };

    const timer = window.setInterval(checkAndPush, 1000);
    window.addEventListener('focus', checkAndPush);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', checkAndPush);
    };
  }, [
    isElectronBridge,
    sendViewerControl,
    viewerSession?.autoClipboard,
    viewerSession?.status,
  ]);

  // Live Telemetry Stats Poller (WebRTC getStats + Relay Ping/FPS)
  useEffect(() => {
    if (!viewerSession || viewerSession.status !== 'connected') return;

    let prevBytes = 0;
    let prevBytesTs = Date.now();
    let prevJbDelay = 0;
    let prevJbEmitted = 0;

    const timer = window.setInterval(async () => {
      if (viewerFallbackActiveRef.current) {
        // Relay mode: ping for RTT + measure relay frame rate
        sendViewerControl({ t: 'ping', ts: Date.now() });
        const now = Date.now();
        const elapsedSec = Math.max(0.5, (now - relayLastFpsTsRef.current) / 1000);
        const fps = Math.round(relayFramesCounterRef.current / elapsedSec);
        relayFramesCounterRef.current = 0;
        relayLastFpsTsRef.current = now;
        setViewerSession((prev) =>
          prev
            ? {
                ...prev,
                stats: {
                  ...prev.stats,
                  fps,
                  width: relayDimsRef.current.w || prev.stats.width,
                  height: relayDimsRef.current.h || prev.stats.height,
                  routeKind: 'relay',
                  codec: 'JPEG',
                  jitterMs: null,
                },
              }
            : prev,
        );
        return;
      }

      const pc = viewerPcRef.current;
      if (!pc) return;
      try {
        const report = await pc.getStats();
        let rttMs: number | null = null;
        let fps: number | null = null;
        let bitrateKbps: number | null = null;
        let width = 0;
        let height = 0;
        let codecId: string | null = null;
        let codec: string | null = null;
        let jitterMs: number | null = null;
        let routeKind: 'p2p' | 'turn' | undefined;
        let selectedPairLocalId: string | null = null;
        let selectedPairRemoteId: string | null = null;

        const codecsById = new Map<string, string>();
        const candidateTypesById = new Map<string, string>();

        report.forEach((stat) => {
          const s = stat as Record<string, unknown>;
          if (stat.type === 'codec' && typeof s.mimeType === 'string') {
            codecsById.set(stat.id, s.mimeType);
          } else if (
            (stat.type === 'local-candidate' ||
              stat.type === 'remote-candidate') &&
            typeof s.candidateType === 'string'
          ) {
            candidateTypesById.set(stat.id, s.candidateType);
          } else if (stat.type === 'inbound-rtp' && s.kind === 'video') {
            if (typeof s.framesPerSecond === 'number') {
              fps = Math.round(s.framesPerSecond);
            }
            if (typeof s.frameWidth === 'number') width = s.frameWidth;
            if (typeof s.frameHeight === 'number') height = s.frameHeight;
            if (typeof s.codecId === 'string') codecId = s.codecId;
            if (
              typeof s.jitterBufferDelay === 'number' &&
              typeof s.jitterBufferEmittedCount === 'number'
            ) {
              const dDelay = s.jitterBufferDelay - prevJbDelay;
              const dCount = s.jitterBufferEmittedCount - prevJbEmitted;
              if (dCount > 0 && dDelay >= 0) {
                jitterMs = Math.round((dDelay / dCount) * 1000);
              }
              prevJbDelay = s.jitterBufferDelay;
              prevJbEmitted = s.jitterBufferEmittedCount;
            }
            if (typeof s.bytesReceived === 'number') {
              const now = Date.now();
              if (prevBytes > 0 && s.bytesReceived >= prevBytes) {
                const dt = Math.max(0.2, (now - prevBytesTs) / 1000);
                bitrateKbps = Math.round(
                  ((s.bytesReceived - prevBytes) * 8) / (dt * 1000),
                );
              }
              prevBytes = s.bytesReceived;
              prevBytesTs = now;
            }
          } else if (
            stat.type === 'candidate-pair' &&
            s.state === 'succeeded' &&
            (s.nominated === true || selectedPairLocalId === null)
          ) {
            if (typeof s.currentRoundTripTime === 'number') {
              rttMs = Math.round(s.currentRoundTripTime * 1000);
            }
            if (typeof s.localCandidateId === 'string') {
              selectedPairLocalId = s.localCandidateId;
            }
            if (typeof s.remoteCandidateId === 'string') {
              selectedPairRemoteId = s.remoteCandidateId;
            }
          }
        });

        if (codecId) {
          const rawMime = codecsById.get(codecId) || '';
          const parts = rawMime.split('/');
          if (parts.length === 2 && parts[1]) {
            codec = parts[1].toUpperCase();
          }
        }
        if (selectedPairLocalId || selectedPairRemoteId) {
          const localType = selectedPairLocalId
            ? candidateTypesById.get(selectedPairLocalId)
            : undefined;
          const remoteType = selectedPairRemoteId
            ? candidateTypesById.get(selectedPairRemoteId)
            : undefined;
          routeKind =
            localType === 'relay' || remoteType === 'relay' ? 'turn' : 'p2p';
        }

        setViewerSession((prev) =>
          prev
            ? {
                ...prev,
                stats: {
                  rttMs: rttMs ?? prev.stats.rttMs,
                  fps: fps ?? prev.stats.fps,
                  bitrateKbps: bitrateKbps ?? prev.stats.bitrateKbps,
                  width: width || prev.stats.width,
                  height: height || prev.stats.height,
                  routeKind: routeKind ?? prev.stats.routeKind,
                  codec: codec ?? prev.stats.codec,
                  jitterMs: jitterMs ?? prev.stats.jitterMs,
                },
              }
            : prev,
        );
      } catch {
        // Ignore transient getStats error
      }
    }, 1500);

    return () => {
      window.clearInterval(timer);
    };
  }, [sendViewerControl, viewerSession?.status]);

  const connectToPeer = useCallback(
    async (params: {
      deviceId: string;
      password: string;
      relayUrl: string;
    }): Promise<boolean> => {
      disconnectViewer();
      setViewerError(null);

      const idLink = parseRemoteWebLink(params.deviceId);
      const relayLink = parseRemoteWebLink(params.relayUrl);
      const rawDeviceId =
        idLink?.deviceId ||
        (!idLink ? params.deviceId : '') ||
        relayLink?.deviceId ||
        '';
      const cleanId = rawDeviceId.replace(/[^a-z0-9]/gi, '').toLowerCase();
      const normalizedRelay = normalizeRelayHttpUrl(
        idLink?.relayUrl || relayLink?.relayUrl || params.relayUrl,
      );
      const password = (params.password || '').trim();

      if (cleanId.length < 6) {
        setViewerError('Informe um ID de computador válido.');
        return false;
      }
      if (!password) {
        setViewerError('Informe a senha pessoal do computador remoto.');
        return false;
      }
      if (!normalizedRelay) {
        setViewerError('Informe uma URL válida para o servidor relay.');
        return false;
      }

      const relayCandidates = buildControllerRelayCandidates(normalizedRelay);
      if (relayCandidates.length === 0) {
        setViewerError('Informe uma URL válida para o servidor relay.');
        return false;
      }

      const mySeq = ++viewerConnectSeqRef.current;

      type AttemptResult =
        | { ok: true }
        | {
            ok: false;
            offline: boolean;
            cancelled?: boolean;
            error: string;
          };

      const attemptRelay = async (
        candidateRelay: string,
        isFallback: boolean,
      ): Promise<AttemptResult> => {
        if (viewerConnectSeqRef.current !== mySeq) {
          return { ok: false, offline: false, cancelled: true, error: '' };
        }

        viewerMetaRef.current = {
          deviceId: cleanId,
          hostName: cleanId,
          relayUrl: candidateRelay,
          connectedAt: 0,
        };

        setViewerSession({
          deviceId: cleanId,
          hostName: cleanId,
          relayUrl: candidateRelay,
          status: 'connecting',
          transport: 'webrtc',
          statusMessage: isFallback
            ? 'Procurando computador no servidor relay legado...'
            : 'Conectando ao servidor relay...',
          stream: null,
          audioStream: null,
          displays: [],
          activeSourceId: '',
          independentCursor: true,
          parallelUrl: '',
          connectedAt: 0,
          quality: 'auto',
          audioEnabled: false,
          hasAudioTrack: false,
          autoClipboard: true,
          privacyActive: false,
          hostInputBlocked: false,
          lockOnDisconnect: false,
          stats: {
            rttMs: null,
            fps: null,
            bitrateKbps: null,
            width: 0,
            height: 0,
          },
          systemInfo: null,
          chatMessages: [],
          unreadChatCount: 0,
          whiteboardStrokes: [],
          fileList: null,
          fileListLoading: false,
          transfers: [],
        });

        const iceServers = await fetchIceServers(candidateRelay);
        if (viewerConnectSeqRef.current !== mySeq) {
          return { ok: false, offline: false, cancelled: true, error: '' };
        }

        const wsBase = relayHttpToWsBase(candidateRelay);
        if (!wsBase) {
          return {
            ok: false,
            offline: false,
            error: 'URL do servidor relay inválida.',
          };
        }

        let ws: WebSocket;
        try {
          ws = new WebSocket(`${wsBase}/ws`);
        } catch {
          return {
            ok: false,
            offline: false,
            error: 'Não foi possível alcançar o servidor relay.',
          };
        }
        viewerWsRef.current = ws;

        return new Promise<AttemptResult>((resolve) => {
          let settled = false;
          let remoteDescSet = false;
          let answerSent = false;
          const pendingRemoteIce: RTCIceCandidateInit[] = [];
          const pendingLocalIce: RTCIceCandidateInit[] = [];
          let handshakeTimer: number | null = window.setTimeout(
            () => {
              handshakeTimer = null;
              settle({
                ok: false,
                offline: false,
                error: 'Tempo esgotado ao aguardar resposta do servidor relay.',
              });
            },
            isFallback
              ? FALLBACK_RELAY_HANDSHAKE_TIMEOUT_MS
              : CONTROLLER_HANDSHAKE_TIMEOUT_MS,
          );

          const clearHandshakeTimer = () => {
            if (handshakeTimer !== null) {
              window.clearTimeout(handshakeTimer);
              handshakeTimer = null;
            }
          };

          const cleanupAttemptSocket = () => {
            if (viewerFallbackTimerRef.current !== null) {
              window.clearTimeout(viewerFallbackTimerRef.current);
              viewerFallbackTimerRef.current = null;
            }
            if (viewerDisconnectTimerRef.current !== null) {
              window.clearTimeout(viewerDisconnectTimerRef.current);
              viewerDisconnectTimerRef.current = null;
            }
            if (viewerWsRef.current === ws) {
              viewerWsRef.current = null;
            }
            const dc = viewerDcRef.current;
            const fastDc = viewerFastDcRef.current;
            const pc = viewerPcRef.current;
            viewerDcRef.current = null;
            viewerFastDcRef.current = null;
            viewerFastMoveSeqRef.current = 0;
            viewerPcRef.current = null;
            viewerSessionIdRef.current = null;
            viewerFallbackActiveRef.current = false;
            viewerHasFrameRef.current = false;
            lastViewerFallbackFrameRef.current = null;
            try {
              fastDc?.close();
            } catch {}
            try {
              dc?.close();
            } catch {}
            try {
              pc?.close();
            } catch {}
            try {
              ws.close();
            } catch {}
          };

          const settle = (result: AttemptResult) => {
            if (settled) return;
            settled = true;
            clearHandshakeTimer();
            viewerCancelPendingRef.current = null;
            if (!result.ok && !result.cancelled) {
              cleanupAttemptSocket();
            }
            resolve(result);
          };

          viewerCancelPendingRef.current = () => {
            settle({ ok: false, offline: false, cancelled: true, error: '' });
          };

          const applyControlMeta = (data: Record<string, unknown>) => {
            const type = data.type;
            if (type === 'transport-webrtc') {
              viewerFallbackActiveRef.current = false;
              setViewerSession((prev) =>
                prev ? { ...prev, transport: 'webrtc' } : prev,
              );
              return;
            }
            if (type === 'pong' && typeof data.ts === 'number') {
              const rttMs = Math.max(1, Date.now() - data.ts);
              setViewerSession((prev) =>
                prev ? { ...prev, stats: { ...prev.stats, rttMs } } : prev,
              );
              return;
            }
            if (type === 'displays' && Array.isArray(data.displays)) {
              const displays = data.displays as RemoteDisplayInfo[];
              const activeSourceId = String(data.activeSourceId ?? '');
              const activeObj = displays.find(
                (d) => d.sourceId === activeSourceId,
              );
              setViewerSession((prev) =>
                prev
                  ? {
                      ...prev,
                      displays,
                      activeSourceId,
                      ...(typeof data.independentCursor === 'boolean'
                        ? { independentCursor: data.independentCursor }
                        : {}),
                      ...(typeof data.privacyActive === 'boolean'
                        ? { privacyActive: data.privacyActive }
                        : {}),
                      ...(typeof data.hostInputBlocked === 'boolean'
                        ? { hostInputBlocked: data.hostInputBlocked }
                        : {}),
                      ...(typeof data.lockOnDisconnect === 'boolean'
                        ? { lockOnDisconnect: data.lockOnDisconnect }
                        : {}),
                      parallelUrl: activeObj?.url || prev.parallelUrl,
                    }
                  : prev,
              );
              return;
            }
            if (
              type === 'cursor-mode' &&
              typeof data.independent === 'boolean'
            ) {
              setViewerSession((prev) =>
                prev
                  ? { ...prev, independentCursor: Boolean(data.independent) }
                  : prev,
              );
              return;
            }
            if (type === 'parallel-meta' && typeof data.url === 'string') {
              setViewerSession((prev) =>
                prev ? { ...prev, parallelUrl: data.url as string } : prev,
              );
              return;
            }
            if (type === 'security-state') {
              setViewerSession((prev) =>
                prev
                  ? {
                      ...prev,
                      ...(typeof data.privacyActive === 'boolean'
                        ? { privacyActive: data.privacyActive }
                        : {}),
                      ...(typeof data.hostInputBlocked === 'boolean'
                        ? { hostInputBlocked: data.hostInputBlocked }
                        : {}),
                      ...(typeof data.lockOnDisconnect === 'boolean'
                        ? { lockOnDisconnect: data.lockOnDisconnect }
                        : {}),
                    }
                  : prev,
              );
              if (typeof data.error === 'string' && data.error) {
                onNoticeRef.current?.('warn', 'Aviso remoto', data.error);
              }
              return;
            }
            if (type === 'clip-sync' && typeof data.text === 'string') {
              if (viewerAutoClipboardRef.current) {
                lastSyncedClipboardRef.current = data.text;
                if (
                  isElectronBridge &&
                  window.naveasy?.remoteLocalClipboardWrite
                ) {
                  void window.naveasy
                    .remoteLocalClipboardWrite(data.text)
                    .catch(() => {});
                } else {
                  void navigator.clipboard
                    ?.writeText(data.text)
                    .catch(() => {});
                }
              }
              return;
            }
            if (type === 'chat' && typeof data.text === 'string') {
              const msgObj: RemoteChatMessage = {
                id:
                  typeof data.id === 'string'
                    ? data.id
                    : `chat-${Date.now()}`,
                sender: 'host',
                senderName:
                  typeof data.senderName === 'string'
                    ? data.senderName
                    : 'Anfitrião',
                text: data.text,
                timestamp: typeof data.ts === 'number' ? data.ts : Date.now(),
              };
              setViewerSession((prev) =>
                prev
                  ? {
                      ...prev,
                      chatMessages: [...prev.chatMessages, msgObj].slice(-200),
                      unreadChatCount: prev.unreadChatCount + 1,
                    }
                  : prev,
              );
              return;
            }
            if (type === 'wb-clear') {
              setViewerSession((prev) =>
                prev ? { ...prev, whiteboardStrokes: [] } : prev,
              );
              return;
            }
            if (type === 'sys-info-result') {
              setViewerSession((prev) =>
                prev
                  ? {
                      ...prev,
                      systemInfo: (data.info as RemoteSystemInfo) ?? null,
                    }
                  : prev,
              );
              return;
            }
            if (type === 'sys-action-result') {
              if (data.ok) {
                onNoticeRef.current?.(
                  'success',
                  'Ação remota executada',
                  typeof data.message === 'string' ? data.message : undefined,
                );
              } else {
                onNoticeRef.current?.(
                  'warn',
                  'Ação remota recusada',
                  typeof data.error === 'string' ? data.error : undefined,
                );
              }
              return;
            }
            if (type === 'fs-list-result' && typeof data.reqId === 'string') {
              const res = data.result as RemoteFileListResult;
              const resolver = pendingFsListRef.current.get(data.reqId);
              if (resolver) {
                pendingFsListRef.current.delete(data.reqId);
                resolver(res);
              }
              setViewerSession((prev) =>
                prev ? { ...prev, fileList: res, fileListLoading: false } : prev,
              );
              return;
            }
            if (type === 'fs-mkdir-result' && typeof data.reqId === 'string') {
              const resolver = pendingFsMkdirRef.current.get(data.reqId);
              if (resolver) {
                pendingFsMkdirRef.current.delete(data.reqId);
                resolver(data.result as { ok: boolean; error?: string });
              }
              return;
            }
            if (
              type === 'fs-dl-chunk-result' &&
              typeof data.transferId === 'string'
            ) {
              const key = `${data.transferId}:${String(data.offset ?? 0)}`;
              const resolver = pendingDlChunkRef.current.get(key);
              if (resolver) {
                pendingDlChunkRef.current.delete(key);
                resolver(data.result as RemoteFileChunkReadResult);
              }
              return;
            }
            if (type === 'fs-ul-ack' && typeof data.transferId === 'string') {
              const key = `${data.transferId}:${String(data.offset ?? 0)}`;
              const resolver = pendingUlAckRef.current.get(key);
              if (resolver) {
                pendingUlAckRef.current.delete(key);
                resolver(data.result as RemoteFileChunkWriteResult);
              }
              return;
            }
          };

          const requestViewerWsFallback = () => {
            if (viewerFallbackActiveRef.current) return;
            if (
              ws.readyState === WebSocket.OPEN &&
              viewerSessionIdRef.current
            ) {
              setViewerSession((prev) =>
                prev
                  ? {
                      ...prev,
                      statusMessage:
                        'Conexão direta bloqueada pela rede — ativando modo Relay automático...',
                    }
                  : prev,
              );
              try {
                ws.send(
                  JSON.stringify({
                    type: 'relay-fallback-request',
                    sessionId: viewerSessionIdRef.current,
                  }),
                );
              } catch {}
            }
          };

          ws.onopen = () => {
            if (viewerWsRef.current !== ws) return;
            ws.send(
              JSON.stringify({
                type: 'controller-connect',
                deviceId: cleanId,
                controllerLabel: remoteState.deviceName || 'NavEasy',
              }),
            );
          };

          ws.onmessage = async (ev) => {
            if (viewerWsRef.current !== ws) return;
            let msg: Record<string, unknown>;
            try {
              msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
            } catch {
              return;
            }

            if (msg.type === 'error') {
              const errText = String(msg.message || 'Computador indisponível.');
              settle({
                ok: false,
                offline: isHostOfflineErrorMessage(errText),
                error: errText,
              });
              return;
            }

            if (
              msg.type === 'auth-challenge' &&
              typeof msg.sessionId === 'string'
            ) {
              clearHandshakeTimer();
              viewerSessionIdRef.current = msg.sessionId;
              const hostName = String(msg.hostName || cleanId);
              if (viewerMetaRef.current) {
                viewerMetaRef.current.hostName = hostName;
              }

              setViewerSession((prev) =>
                prev
                  ? {
                      ...prev,
                      hostName,
                      status: 'authenticating',
                      statusMessage: 'Autenticando senha pessoal...',
                    }
                  : prev,
              );
              try {
                const proof = await computeWebCryptoProof(
                  password,
                  String(msg.salt || ''),
                  Number(msg.iterations || 120000),
                  String(msg.nonce || ''),
                );
                if (
                  viewerWsRef.current !== ws ||
                  ws.readyState !== WebSocket.OPEN
                ) {
                  return;
                }
                ws.send(
                  JSON.stringify({
                    type: 'auth-response',
                    sessionId: msg.sessionId,
                    proof,
                    controllerLabel: remoteState.deviceName || 'NavEasy',
                  }),
                );
              } catch {
                settle({
                  ok: false,
                  offline: false,
                  error: 'Erro ao assinar desafio de autenticação.',
                });
              }
              return;
            }

            if (msg.type === 'auth-result') {
              if (!msg.ok) {
                const reason = String(msg.error || 'Acesso recusado.');
                if (!settled) {
                  settle({ ok: false, offline: false, error: reason });
                } else {
                  disconnectViewer(reason);
                }
                return;
              }
              if (viewerMetaRef.current) {
                viewerMetaRef.current.connectedAt = Date.now();
              }
              setViewerSession((prev) =>
                prev
                  ? {
                      ...prev,
                      status: 'negotiating',
                      connectedAt: Date.now(),
                      statusMessage:
                        'Autenticado! Iniciando transmissão de tela...',
                    }
                  : prev,
              );
              return;
            }

            if (msg.type === 'rtc-offer' && msg.sdp) {
              const pc = new RTCPeerConnection({ iceServers });
              viewerPcRef.current = pc;

              pc.onicecandidate = (e) => {
                if (!e.candidate) return;
                const cand = e.candidate.toJSON();
                if (!answerSent) {
                  pendingLocalIce.push(cand);
                  return;
                }
                if (
                  ws.readyState === WebSocket.OPEN &&
                  viewerSessionIdRef.current
                ) {
                  ws.send(
                    JSON.stringify({
                      type: 'rtc-ice',
                      sessionId: viewerSessionIdRef.current,
                      candidate: cand,
                    }),
                  );
                }
              };

              pc.ontrack = (e) => {
                applyLowLatencyReceiverHints(e.receiver, e.track.kind);
                const mediaStream = e.streams?.[0] ?? new MediaStream([e.track]);
                if (e.track.kind === 'audio') {
                  setViewerSession((prev) =>
                    prev
                      ? {
                          ...prev,
                          audioStream: mediaStream,
                          hasAudioTrack: true,
                        }
                      : prev,
                  );
                  return;
                }
                if (e.track.kind === 'video') {
                  const hasEmbeddedAudio =
                    mediaStream.getAudioTracks().length > 0;
                  setViewerSession((prev) =>
                    prev
                      ? {
                          ...prev,
                          status: viewerHasFrameRef.current
                            ? 'connected'
                            : 'negotiating',
                          statusMessage: viewerHasFrameRef.current
                            ? undefined
                            : 'Conectando vídeo (P2P)...',
                          stream: mediaStream,
                          hasAudioTrack: prev.hasAudioTrack || hasEmbeddedAudio,
                        }
                      : prev,
                  );
                  settle({ ok: true });
                }
              };

              pc.ondatachannel = (e) => {
                const ch = e.channel;
                if (ch.label === 'input-fast') {
                  viewerFastDcRef.current = ch;
                  return;
                }
                viewerDcRef.current = ch;
                ch.onopen = () => {
                  // Start muted cleanly on host (saves CPU/bandwidth) & release any lingering host modifiers
                  try {
                    ch.send(JSON.stringify({ t: 'audio-toggle', enabled: false }));
                    ch.send(JSON.stringify({ t: 'rel' }));
                  } catch {}
                };
                ch.onmessage = (dcEv) => {
                  try {
                    const data = JSON.parse(String(dcEv.data)) as Record<
                      string,
                      unknown
                    >;
                    applyControlMeta(data);
                  } catch {}
                };
              };

              const handleViewerWebRtcHealth = () => {
                if (viewerPcRef.current !== pc) return;
                const connState = pc.connectionState;
                const iceState = pc.iceConnectionState;

                if (
                  connState === 'connected' ||
                  iceState === 'connected' ||
                  iceState === 'completed'
                ) {
                  for (const receiver of pc.getReceivers()) {
                    applyLowLatencyReceiverHints(receiver);
                  }
                  if (viewerDisconnectTimerRef.current !== null) {
                    window.clearTimeout(viewerDisconnectTimerRef.current);
                    viewerDisconnectTimerRef.current = null;
                  }
                  return;
                }

                if (connState === 'failed' || iceState === 'failed') {
                  if (ws.readyState === WebSocket.OPEN) {
                    requestViewerWsFallback();
                  } else {
                    disconnectViewer('Conexão remota encerrada.');
                  }
                  return;
                }

                if (
                  connState === 'disconnected' ||
                  iceState === 'disconnected'
                ) {
                  if (viewerFallbackActiveRef.current) return;
                  if (viewerDisconnectTimerRef.current === null) {
                    viewerDisconnectTimerRef.current = window.setTimeout(() => {
                      viewerDisconnectTimerRef.current = null;
                      if (viewerPcRef.current !== pc) return;
                      if (
                        pc.connectionState !== 'connected' &&
                        pc.iceConnectionState !== 'connected' &&
                        pc.iceConnectionState !== 'completed'
                      ) {
                        if (ws.readyState === WebSocket.OPEN) {
                          requestViewerWsFallback();
                        } else {
                          disconnectViewer('Conexão remota encerrada.');
                        }
                      }
                    }, WEBRTC_DISCONNECT_GRACE_MS);
                  }
                }
              };

              pc.onconnectionstatechange = handleViewerWebRtcHealth;
              pc.oniceconnectionstatechange = handleViewerWebRtcHealth;

              await pc.setRemoteDescription(
                new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit),
              );
              remoteDescSet = true;

              while (pendingRemoteIce.length > 0) {
                const cand = pendingRemoteIce.shift();
                if (cand) {
                  try {
                    await pc.addIceCandidate(new RTCIceCandidate(cand));
                  } catch {}
                }
              }

              const answer = await pc.createAnswer();
              answer.sdp = tuneVideoSdpForProfile(
                answer.sdp,
                resolveRemoteStreamProfile('auto', 'desktop'),
              );
              await pc.setLocalDescription(answer);
              if (
                viewerWsRef.current !== ws ||
                ws.readyState !== WebSocket.OPEN
              ) {
                return;
              }
              ws.send(
                JSON.stringify({
                  type: 'rtc-answer',
                  sessionId: viewerSessionIdRef.current,
                  sdp: pc.localDescription,
                }),
              );
              answerSent = true;

              while (pendingLocalIce.length > 0) {
                const cand = pendingLocalIce.shift();
                if (
                  cand &&
                  ws.readyState === WebSocket.OPEN &&
                  viewerSessionIdRef.current
                ) {
                  ws.send(
                    JSON.stringify({
                      type: 'rtc-ice',
                      sessionId: viewerSessionIdRef.current,
                      candidate: cand,
                    }),
                  );
                }
              }

              viewerFallbackTimerRef.current = window.setTimeout(() => {
                viewerFallbackTimerRef.current = null;
                if (!viewerHasFrameRef.current && viewerWsRef.current === ws) {
                  requestViewerWsFallback();
                }
              }, VIEWER_ICE_FALLBACK_TIMEOUT_MS);

              return;
            }

            if (msg.type === 'rtc-ice' && msg.candidate) {
              const candInit = msg.candidate as RTCIceCandidateInit;
              if (!viewerPcRef.current || !remoteDescSet) {
                pendingRemoteIce.push(candInit);
              } else {
                try {
                  await viewerPcRef.current.addIceCandidate(
                    new RTCIceCandidate(candInit),
                  );
                } catch {}
              }
              return;
            }

            if (msg.type === 'relay-fallback-start') {
              viewerFallbackActiveRef.current = true;
              setViewerSession((prev) =>
                prev
                  ? {
                      ...prev,
                      transport: 'relay',
                      statusMessage: viewerHasFrameRef.current
                        ? undefined
                        : 'Modo Relay ativo — recebendo imagem...',
                    }
                  : prev,
              );
              settle({ ok: true });
              return;
            }

            if (
              msg.type === 'relay-frame' &&
              typeof msg.jpeg === 'string' &&
              typeof msg.w === 'number' &&
              typeof msg.h === 'number'
            ) {
              viewerFallbackActiveRef.current = true;
              relayFramesCounterRef.current += 1;
              relayDimsRef.current = { w: msg.w, h: msg.h };
              const frame: RemoteFallbackFrame = {
                jpeg: msg.jpeg,
                w: msg.w,
                h: msg.h,
              };
              lastViewerFallbackFrameRef.current = frame;
              viewerFallbackHandlerRef.current?.(frame);
              if (!viewerHasFrameRef.current) {
                viewerHasFrameRef.current = true;
                if (viewerFallbackTimerRef.current !== null) {
                  window.clearTimeout(viewerFallbackTimerRef.current);
                  viewerFallbackTimerRef.current = null;
                }
                setViewerSession((prev) =>
                  prev
                    ? {
                        ...prev,
                        status: 'connected',
                        transport: 'relay',
                        statusMessage: undefined,
                        connectedAt: prev.connectedAt || Date.now(),
                      }
                    : prev,
                );
                settle({ ok: true });
              }
              if (
                typeof msg.seq === 'number' &&
                ws.readyState === WebSocket.OPEN &&
                viewerSessionIdRef.current
              ) {
                try {
                  ws.send(
                    JSON.stringify({
                      type: 'relay-frame-ack',
                      sessionId: viewerSessionIdRef.current,
                      seq: msg.seq,
                    }),
                  );
                } catch {}
              }
              return;
            }

            if (
              msg.type === 'relay-meta' &&
              msg.payload &&
              typeof msg.payload === 'object'
            ) {
              applyControlMeta(msg.payload as Record<string, unknown>);
              return;
            }

            if (msg.type === 'session-end') {
              const reason = String(msg.reason || 'Sessão encerrada.');
              if (!settled) {
                settle({ ok: false, offline: false, error: reason });
              } else {
                disconnectViewer(reason);
              }
            }
          };

          ws.onerror = () =>
            settle({
              ok: false,
              offline: false,
              error: 'Não foi possível alcançar o servidor relay.',
            });
          ws.onclose = () => {
            if (viewerWsRef.current !== ws) return;
            if (!settled) {
              settle({
                ok: false,
                offline: false,
                error: 'Conexão fechada antes de completar.',
              });
            } else {
              disconnectViewer('Conexão com o servidor relay encerrada.');
            }
          };
        });
      };

      let primaryOfflineError: string | null = null;
      for (let idx = 0; idx < relayCandidates.length; idx += 1) {
        const candidateRelay = relayCandidates[idx];
        const isFallback = idx > 0;
        const result = await attemptRelay(candidateRelay, isFallback);
        if (result.ok) {
          return true;
        }
        if (result.cancelled || viewerConnectSeqRef.current !== mySeq) {
          return false;
        }
        if (result.offline && idx + 1 < relayCandidates.length) {
          primaryOfflineError = result.error;
          continue;
        }
        const finalError =
          isFallback && primaryOfflineError
            ? `${primaryOfflineError} Verifique se o NavEasy está aberto no PC remoto usando o mesmo Servidor Relay.`
            : result.offline
              ? `${result.error} Verifique se o PC remoto está usando o mesmo Servidor Relay.`
              : result.error || 'Falha na conexão remota.';
        disconnectViewer(finalError);
        return false;
      }

      disconnectViewer(
        primaryOfflineError ||
          'Este computador está offline ou com o Acesso Remoto desligado.',
      );
      return false;
    },
    [disconnectViewer, isElectronBridge, remoteState.deviceName],
  );

  // =========================================================================
  // Viewer AnyDesk Interactive Controls (Chat, Files, Quality, Security, etc.)
  // =========================================================================

  const sendViewerChat = useCallback(
    (rawText: string) => {
      const text = rawText.trim().slice(0, 2000);
      if (!text) return;
      const msg: RemoteChatMessage = {
        id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sender: 'controller',
        senderName: remoteState.deviceName || 'Você',
        text,
        timestamp: Date.now(),
      };
      setViewerSession((prev) =>
        prev
          ? {
              ...prev,
              chatMessages: [...prev.chatMessages, msg].slice(-200),
            }
          : prev,
      );
      sendViewerControl({
        t: 'chat',
        id: msg.id,
        senderName: msg.senderName,
        text: msg.text,
        ts: msg.timestamp,
      });
    },
    [remoteState.deviceName, sendViewerControl],
  );

  const markViewerChatRead = useCallback(() => {
    setViewerSession((prev) =>
      prev && prev.unreadChatCount > 0 ? { ...prev, unreadChatCount: 0 } : prev,
    );
  }, []);

  const setViewerQuality = useCallback(
    (preset: RemoteQualityPreset) => {
      setViewerSession((prev) => (prev ? { ...prev, quality: preset } : prev));
      sendViewerControl({ t: 'quality', preset });
    },
    [sendViewerControl],
  );

  const toggleViewerAudio = useCallback(() => {
    setViewerSession((prev) => {
      if (!prev) return prev;
      const nextEnabled = !prev.audioEnabled;
      sendViewerControl({ t: 'audio-toggle', enabled: nextEnabled });
      return { ...prev, audioEnabled: nextEnabled };
    });
  }, [sendViewerControl]);

  const toggleViewerAutoClipboard = useCallback(() => {
    setViewerSession((prev) =>
      prev ? { ...prev, autoClipboard: !prev.autoClipboard } : prev,
    );
  }, []);

  const toggleRemotePrivacy = useCallback(
    (enabled: boolean) => {
      sendViewerControl({ t: 'privacy', enabled });
    },
    [sendViewerControl],
  );

  const toggleRemoteBlockHostInput = useCallback(
    (blocked: boolean) => {
      sendViewerControl({ t: 'block-input', blocked });
    },
    [sendViewerControl],
  );

  const toggleRemoteLockOnDisconnect = useCallback(
    (enabled: boolean) => {
      sendViewerControl({ t: 'lock-on-disconnect', enabled });
    },
    [sendViewerControl],
  );

  const sendRemoteSystemAction = useCallback(
    (action: RemoteSystemActionId) => {
      sendViewerControl({ t: 'sys-action', action });
    },
    [sendViewerControl],
  );

  const requestRemoteSystemInfo = useCallback(() => {
    sendViewerControl({ t: 'sys-info' });
  }, [sendViewerControl]);

  const clearRemoteSystemInfo = useCallback(() => {
    setViewerSession((prev) => (prev ? { ...prev, systemInfo: null } : prev));
  }, []);

  const sendWhiteboardStroke = useCallback(
    (stroke: RemoteWhiteboardStroke) => {
      setViewerSession((prev) => {
        if (!prev) return prev;
        if (stroke.tool === 'laser') return prev;
        return {
          ...prev,
          whiteboardStrokes: [...prev.whiteboardStrokes, stroke].slice(-200),
        };
      });
      sendViewerControl({ t: 'wb-stroke', stroke });
    },
    [sendViewerControl],
  );

  const clearWhiteboard = useCallback(() => {
    setViewerSession((prev) =>
      prev ? { ...prev, whiteboardStrokes: [] } : prev,
    );
    sendViewerControl({ t: 'wb-clear' });
  }, [sendViewerControl]);

  // Remote File Manager Actions
  const requestRemoteFiles = useCallback(
    (dirPath?: string): Promise<RemoteFileListResult | null> => {
      const reqId = `fsl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setViewerSession((prev) =>
        prev ? { ...prev, fileListLoading: true } : prev,
      );
      return new Promise((resolve) => {
        const timer = window.setTimeout(() => {
          pendingFsListRef.current.delete(reqId);
          setViewerSession((prev) =>
            prev ? { ...prev, fileListLoading: false } : prev,
          );
          resolve(null);
        }, 12000);
        pendingFsListRef.current.set(reqId, (res) => {
          window.clearTimeout(timer);
          resolve(res);
        });
        sendViewerControl({ t: 'fs-list', reqId, path: dirPath ?? '' });
      });
    },
    [sendViewerControl],
  );

  const createRemoteFolder = useCallback(
    async (
      parentPath: string,
      name: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      const reqId = `fsm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const res = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        const timer = window.setTimeout(() => {
          pendingFsMkdirRef.current.delete(reqId);
          resolve({ ok: false, error: 'Tempo esgotado ao criar pasta.' });
        }, 10000);
        pendingFsMkdirRef.current.set(reqId, (r) => {
          window.clearTimeout(timer);
          resolve(r);
        });
        sendViewerControl({ t: 'fs-mkdir', reqId, parentPath, name });
      });
      if (res.ok) {
        void requestRemoteFiles(parentPath);
      }
      return res;
    },
    [requestRemoteFiles, sendViewerControl],
  );

  const updateTransferItem = useCallback(
    (id: string, patch: Partial<RemoteTransferItem>) => {
      setViewerSession((prev) =>
        prev
          ? {
              ...prev,
              transfers: prev.transfers.map((t) =>
                t.id === id ? { ...t, ...patch } : t,
              ),
            }
          : prev,
      );
    },
    [],
  );

  const cancelTransfer = useCallback(
    (transferId: string) => {
      cancelledTransfersRef.current.add(transferId);
      updateTransferItem(transferId, { status: 'cancelled' });
      sendViewerControl({ t: 'fs-ul-cancel', transferId });
    },
    [sendViewerControl, updateTransferItem],
  );

  const downloadRemoteFile = useCallback(
    async (entry: RemoteFileEntry) => {
      if (entry.isDir) return;
      const transferId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newItem: RemoteTransferItem = {
        id: transferId,
        direction: 'download',
        fileName: entry.name,
        totalBytes: entry.size,
        transferredBytes: 0,
        status: 'active',
      };
      setViewerSession((prev) =>
        prev
          ? { ...prev, transfers: [newItem, ...prev.transfers].slice(0, 25) }
          : prev,
      );

      const parts: Uint8Array[] = [];
      let offset = 0;
      let totalSize = entry.size;

      try {
        while (true) {
          if (cancelledTransfersRef.current.has(transferId)) {
            return;
          }
          const key = `${transferId}:${offset}`;
          const chunkRes = await new Promise<RemoteFileChunkReadResult>(
            (resolve) => {
              const timer = window.setTimeout(() => {
                pendingDlChunkRef.current.delete(key);
                resolve({ ok: false, error: 'Tempo esgotado no download.' });
              }, FILE_TRANSFER_ACK_TIMEOUT_MS);
              pendingDlChunkRef.current.set(key, (r) => {
                window.clearTimeout(timer);
                resolve(r);
              });
              sendViewerControl({
                t: 'fs-dl-chunk',
                transferId,
                filePath: entry.path,
                offset,
                length: FILE_CHUNK_SIZE,
              });
            },
          );

          if (!chunkRes.ok) {
            updateTransferItem(transferId, {
              status: 'error',
              error: chunkRes.error || 'Falha no download.',
            });
            return;
          }

          if (typeof chunkRes.totalSize === 'number') {
            totalSize = chunkRes.totalSize;
          }
          const bytes = base64ToUint8(chunkRes.dataBase64 || '');
          if (bytes.byteLength > 0) {
            parts.push(bytes);
            offset += bytes.byteLength;
          }
          updateTransferItem(transferId, {
            totalBytes: totalSize,
            transferredBytes: offset,
          });
          if (chunkRes.eof || bytes.byteLength === 0) break;
        }

        const blobParts = parts.map((p) => {
          const copy = new Uint8Array(p.byteLength);
          copy.set(p);
          return copy.buffer;
        });
        const blob = new Blob(blobParts, {
          type: 'application/octet-stream',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = entry.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 5000);

        updateTransferItem(transferId, {
          status: 'done',
          transferredBytes: totalSize || offset,
        });
      } catch (err) {
        updateTransferItem(transferId, {
          status: 'error',
          error: err instanceof Error ? err.message : 'Erro ao baixar arquivo.',
        });
      }
    },
    [sendViewerControl, updateTransferItem],
  );

  const uploadLocalFiles = useCallback(
    async (files: File[], targetDir?: string) => {
      const destDir = targetDir ?? '';
      for (const file of files) {
        const transferId = `ul-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const newItem: RemoteTransferItem = {
          id: transferId,
          direction: 'upload',
          fileName: file.name,
          totalBytes: file.size,
          transferredBytes: 0,
          status: 'active',
        };
        setViewerSession((prev) =>
          prev
            ? { ...prev, transfers: [newItem, ...prev.transfers].slice(0, 25) }
            : prev,
        );

        try {
          const totalSize = file.size;
          let offset = 0;

          if (totalSize === 0) {
            const key = `${transferId}:0`;
            const ack = await new Promise<RemoteFileChunkWriteResult>(
              (resolve) => {
                const timer = window.setTimeout(() => {
                  pendingUlAckRef.current.delete(key);
                  resolve({ ok: false, error: 'Tempo esgotado no envio.' });
                }, FILE_TRANSFER_ACK_TIMEOUT_MS);
                pendingUlAckRef.current.set(key, (r) => {
                  window.clearTimeout(timer);
                  resolve(r);
                });
                sendViewerControl({
                  t: 'fs-ul-chunk',
                  transferId,
                  targetDir: destDir,
                  fileName: file.name,
                  offset: 0,
                  totalSize: 0,
                  dataBase64: '',
                  done: true,
                });
              },
            );
            updateTransferItem(transferId, {
              status: ack.ok ? 'done' : 'error',
              error: ack.error,
            });
            continue;
          }

          let failed = false;
          while (offset < totalSize) {
            if (cancelledTransfersRef.current.has(transferId)) {
              failed = true;
              break;
            }
            const end = Math.min(totalSize, offset + FILE_CHUNK_SIZE);
            const sliceBuf = await file.slice(offset, end).arrayBuffer();
            const b64 = uint8ToBase64(new Uint8Array(sliceBuf));
            const done = end >= totalSize;
            const key = `${transferId}:${offset}`;

            const ack = await new Promise<RemoteFileChunkWriteResult>(
              (resolve) => {
                const timer = window.setTimeout(() => {
                  pendingUlAckRef.current.delete(key);
                  resolve({ ok: false, error: 'Tempo esgotado no envio.' });
                }, FILE_TRANSFER_ACK_TIMEOUT_MS);
                pendingUlAckRef.current.set(key, (r) => {
                  window.clearTimeout(timer);
                  resolve(r);
                });
                sendViewerControl({
                  t: 'fs-ul-chunk',
                  transferId,
                  targetDir: destDir,
                  fileName: file.name,
                  offset,
                  totalSize,
                  dataBase64: b64,
                  done,
                });
              },
            );

            if (!ack.ok) {
              updateTransferItem(transferId, {
                status: 'error',
                error: ack.error || 'Erro ao enviar arquivo.',
              });
              failed = true;
              break;
            }
            offset = end;
            updateTransferItem(transferId, {
              transferredBytes: offset,
              ...(done ? { status: 'done' as const } : {}),
            });
          }

          if (!failed && destDir) {
            void requestRemoteFiles(destDir);
          }
        } catch (err) {
          updateTransferItem(transferId, {
            status: 'error',
            error:
              err instanceof Error ? err.message : 'Erro ao enviar arquivo.',
          });
        }
      }
    },
    [requestRemoteFiles, sendViewerControl, updateTransferItem],
  );

  // Config helpers
  const updateRemoteConfig = useCallback(
    async (
      patch: RemoteConfigUpdateInput,
    ): Promise<RemoteStateSnapshot | null> => {
      const api = window.naveasy;
      if (!api?.remoteUpdateConfig) return null;
      try {
        const next = await api.remoteUpdateConfig(patch);
        setRemoteState(next);
        return next;
      } catch (err) {
        onNotice?.(
          'error',
          'Erro ao configurar Acesso Remoto',
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },
    [onNotice],
  );

  const saveRemotePeer = useCallback(
    async (input: {
      deviceId: string;
      label: string;
      relayUrl?: string;
      favorite?: boolean;
      group?: string;
      notes?: string;
    }) => {
      const api = window.naveasy;
      if (!api?.remoteSavePeer) return;
      const next = await api.remoteSavePeer(input);
      setRemoteState(next);
    },
    [],
  );

  const removeRemotePeer = useCallback(async (peerId: string) => {
    const api = window.naveasy;
    if (!api?.remoteRemovePeer) return;
    const next = await api.remoteRemovePeer(peerId);
    setRemoteState(next);
  }, []);

  const toggleFavoritePeer = useCallback(async (peerId: string) => {
    const api = window.naveasy;
    if (!api?.remoteToggleFavoritePeer) return;
    const next = await api.remoteToggleFavoritePeer(peerId);
    setRemoteState(next);
  }, []);

  const toggleLocalRelay = useCallback(async () => {
    const api = window.naveasy;
    if (!api) return;
    if (remoteState.localRelayUrl) {
      await api.remoteStopLocalRelay();
    } else {
      const res = await api.remoteStartLocalRelay();
      if (res?.url) {
        onNotice?.(
          'success',
          'Servidor LAN local ativo',
          `Acessível na sua rede em ${res.url}`,
        );
      }
    }
  }, [onNotice, remoteState.localRelayUrl]);

  const kickAllIncomingSessions = useCallback(() => {
    for (const sid of Array.from(hostPeersRef.current.keys())) {
      kickHostSession(sid);
    }
    teardownAllHostPeers();
    onNotice?.(
      'info',
      'Sessões remotas encerradas',
      'Todas as conexões ativas foram desconectadas.',
    );
  }, [kickHostSession, onNotice, teardownAllHostPeers]);

  const reconnectRelay = useCallback(() => {
    setReconnectNonce((n) => n + 1);
  }, []);

  return {
    remoteState,
    relayStatus,
    relayError,
    viewerSession,
    viewerError,
    hostChats,
    hostChatUnread,
    clearViewerError: () => setViewerError(null),
    reconnectRelay,
    updateRemoteConfig,
    saveRemotePeer,
    removeRemotePeer,
    toggleFavoritePeer,
    toggleLocalRelay,
    kickAllIncomingSessions,
    kickHostSession,
    sendHostChat,
    markHostChatRead,
    clearHostWhiteboard,
    connectToPeer,
    disconnectViewer,
    sendViewerControl,
    sendViewerFastMove,
    sendViewerCombo: (combo: RemoteComboId) =>
      sendViewerControl({ t: 'combo', combo }),
    sendViewerChat,
    markViewerChatRead,
    setViewerQuality,
    toggleViewerAudio,
    toggleViewerAutoClipboard,
    toggleRemotePrivacy,
    toggleRemoteBlockHostInput,
    toggleRemoteLockOnDisconnect,
    sendRemoteSystemAction,
    requestRemoteSystemInfo,
    clearRemoteSystemInfo,
    sendWhiteboardStroke,
    clearWhiteboard,
    requestRemoteFiles,
    createRemoteFolder,
    downloadRemoteFile,
    uploadLocalFiles,
    cancelTransfer,
    markViewerVideoReady,
    registerViewerFallbackFrameHandler,
  };
}
