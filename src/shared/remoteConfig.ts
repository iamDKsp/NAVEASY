import type { RemoteClientProfile, RemoteQualityPreset } from './types';

export const DEFAULT_REMOTE_RELAY_URL =
  'https://relay-production-03c9d334.up.railway.app';

export const LEGACY_REMOTE_RELAY_URLS: readonly string[] = [
  'https://relay-production-bb2f58fd.up.railway.app',
];

const LOCAL_HOST_RE =
  /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)(?::\d+)?(?:[/?#]|$)/i;

export function normalizeRelayHttpUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  // Reject explicit non-http(s)/ws(s) schemes (while keeping host:port like localhost:8787)
  if (
    /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(trimmed) &&
    !/^(https?|wss?):\/\//i.test(trimmed)
  ) {
    return '';
  }

  let candidate = trimmed;
  if (/^wss?:\/\//i.test(candidate)) {
    candidate = candidate
      .replace(/^wss:\/\//i, 'https://')
      .replace(/^ws:\/\//i, 'http://');
  } else if (!/^https?:\/\//i.test(candidate)) {
    const scheme = LOCAL_HOST_RE.test(candidate) ? 'http://' : 'https://';
    candidate = `${scheme}${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const cleanPath = parsed.pathname
      .replace(/\/(ws|index\.html)$/i, '')
      .replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host}${cleanPath}`;
  } catch {
    return '';
  }
}

export function relayHttpToWsBase(raw: string): string {
  const httpBase = normalizeRelayHttpUrl(raw);
  if (!httpBase) return '';
  if (/^https:\/\//i.test(httpBase)) {
    return httpBase.replace(/^https:\/\//i, 'wss://');
  }
  if (/^http:\/\//i.test(httpBase)) {
    return httpBase.replace(/^http:\/\//i, 'ws://');
  }
  return `wss://${httpBase}`;
}

export function isLegacyRemoteRelayUrl(
  raw: string,
  legacyUrls: readonly string[] = LEGACY_REMOTE_RELAY_URLS,
): boolean {
  const normalized = normalizeRelayHttpUrl(raw).toLowerCase();
  if (!normalized) return false;
  return legacyUrls.some(
    (u) => normalizeRelayHttpUrl(u).toLowerCase() === normalized,
  );
}

/**
 * Parses a pasted NavEasy Remote web link (e.g.
 * `https://relay-production-03c9d334.up.railway.app/?id=897408236`)
 * into its normalized `relayUrl` and optional `deviceId`.
 * Returns `null` if the input does not look like a URL.
 */
export function parseRemoteWebLink(
  raw: string,
): { relayUrl: string; deviceId?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const looksLikeUrl =
    /^(https?|wss?):\/\//i.test(trimmed) ||
    /^[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(trimmed) ||
    LOCAL_HOST_RE.test(trimmed);
  if (!looksLikeUrl) return null;

  let candidate = trimmed;
  if (/^wss?:\/\//i.test(candidate)) {
    candidate = candidate
      .replace(/^wss:\/\//i, 'https://')
      .replace(/^ws:\/\//i, 'http://');
  } else if (!/^https?:\/\//i.test(candidate)) {
    const scheme = LOCAL_HOST_RE.test(candidate) ? 'http://' : 'https://';
    candidate = `${scheme}${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const relayUrl = normalizeRelayHttpUrl(candidate);
    if (!relayUrl) return null;

    const rawId = parsed.searchParams.get('id');
    const cleanId = rawId
      ? rawId.replace(/[^a-z0-9]/gi, '').toLowerCase()
      : '';
    return {
      relayUrl,
      ...(cleanId.length >= 6 && cleanId.length <= 20
        ? { deviceId: cleanId }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Builds the ordered list of relay URLs to try when connecting as controller:
 * always tries the requested relay first, and when the requested relay is the
 * current default relay, appends legacy default relays as transparent fallback
 * so older un-updated hosts remain reachable until they auto-update.
 */
export function buildControllerRelayCandidates(
  requestedRelayUrl: string,
  options?: {
    defaultRelayUrl?: string;
    legacyRelayUrls?: readonly string[];
  },
): string[] {
  const primary = normalizeRelayHttpUrl(requestedRelayUrl);
  if (!primary) return [];

  const defaultRelay = normalizeRelayHttpUrl(
    options?.defaultRelayUrl ?? DEFAULT_REMOTE_RELAY_URL,
  );
  const legacyList = (options?.legacyRelayUrls ?? LEGACY_REMOTE_RELAY_URLS)
    .map((u) => normalizeRelayHttpUrl(u))
    .filter(Boolean);

  const candidates = [primary];
  if (defaultRelay && primary.toLowerCase() === defaultRelay.toLowerCase()) {
    for (const legacy of legacyList) {
      if (!candidates.some((c) => c.toLowerCase() === legacy.toLowerCase())) {
        candidates.push(legacy);
      }
    }
  }
  return candidates;
}

export interface RemoteStreamProfile {
  preset: RemoteQualityPreset;
  clientProfile: RemoteClientProfile;
  /** WebRTC target bitrates in kbps (for SDP) and bps (for RTCRtpSender) */
  minBitrateKbps: number;
  startBitrateKbps: number;
  maxBitrateKbps: number;
  maxBitrate: number;
  maxFramerate: number;
  scaleResolutionDownBy: number;
  degradationPreference: 'maintain-resolution' | 'balanced' | 'maintain-framerate';
  /** WSS Relay JPEG fallback parameters */
  relayMaxWidth: number;
  relayJpegQuality: number;
  relayIntervalMs: number;
  relayMaxInFlight: number;
}

export function normalizeRemoteClientProfile(raw: unknown): RemoteClientProfile {
  return raw === 'mobile' ? 'mobile' : 'desktop';
}

export function normalizeRemoteQualityPreset(raw: unknown): RemoteQualityPreset {
  if (raw === 'best' || raw === 'speed' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

/**
 * Resolves WebRTC + WSS Relay streaming budgets tailored to both user-selected
 * quality preset (`auto` | `best` | `speed`) and client form-factor (`mobile` | `desktop`).
 * Mobile clients use gentler startup/min bitrates so 4G/5G and TCP-TURN never choke.
 */
export function resolveRemoteStreamProfile(
  preset: RemoteQualityPreset = 'auto',
  clientProfile: RemoteClientProfile = 'desktop',
): RemoteStreamProfile {
  const isMobile = clientProfile === 'mobile';
  if (preset === 'speed') {
    const maxKbps = isMobile ? 1800 : 3500;
    return {
      preset,
      clientProfile,
      minBitrateKbps: isMobile ? 180 : 300,
      startBitrateKbps: isMobile ? 700 : 1500,
      maxBitrateKbps: maxKbps,
      maxBitrate: maxKbps * 1000,
      maxFramerate: isMobile ? 30 : 60,
      scaleResolutionDownBy: isMobile ? 1.5 : 1.25,
      degradationPreference: 'maintain-framerate',
      relayMaxWidth: isMobile ? 960 : 1024,
      relayJpegQuality: isMobile ? 0.52 : 0.58,
      relayIntervalMs: isMobile ? 75 : 42,
      relayMaxInFlight: 2,
    };
  }
  if (preset === 'best') {
    const maxKbps = isMobile ? 6500 : 12000;
    return {
      preset,
      clientProfile,
      minBitrateKbps: isMobile ? 500 : 1200,
      startBitrateKbps: isMobile ? 2500 : 5000,
      maxBitrateKbps: maxKbps,
      maxBitrate: maxKbps * 1000,
      maxFramerate: 60,
      scaleResolutionDownBy: 1,
      degradationPreference: 'maintain-resolution',
      relayMaxWidth: isMobile ? 1440 : 1600,
      relayJpegQuality: isMobile ? 0.76 : 0.84,
      relayIntervalMs: isMobile ? 60 : 48,
      relayMaxInFlight: isMobile ? 2 : 3,
    };
  }
  // 'auto' (Ultra-Low-Latency Balanced): 60fps desktop, hardware H.264 friendly, zero frame-drop stalls
  const maxKbps = isMobile ? 4200 : 8000;
  return {
    preset: 'auto',
    clientProfile,
    minBitrateKbps: isMobile ? 300 : 800,
    startBitrateKbps: isMobile ? 1600 : 3500,
    maxBitrateKbps: maxKbps,
    maxBitrate: maxKbps * 1000,
    maxFramerate: isMobile ? 45 : 60,
    scaleResolutionDownBy: 1,
    degradationPreference: 'maintain-framerate',
    relayMaxWidth: isMobile ? 1120 : 1440,
    relayJpegQuality: isMobile ? 0.64 : 0.74,
    relayIntervalMs: isMobile ? 65 : 45,
    relayMaxInFlight: isMobile ? 2 : 3,
  };
}

export interface VideoCodecLike {
  mimeType: string;
  sdpFmtpLine?: string;
}

/**
 * Reorders RTCRtpCapabilities video codecs to prefer zero-B-frame GPU hardware
 * codecs (H.264 Constrained Baseline 42e0 -> other H.264 -> VP8 -> AV1 -> VP9)
 * while keeping auxiliary RTX/RED/ULPFEC codecs intact for packet loss recovery.
 */
export function sortVideoCodecsForLowLatency<T extends VideoCodecLike>(
  codecs: readonly T[],
): T[] {
  const rank = (c: T): number => {
    const mime = (c.mimeType || '').toLowerCase();
    const fmtp = (c.sdpFmtpLine || '').toLowerCase();
    if (mime === 'video/h264') {
      const hasPacketMode1 = fmtp.includes('packetization-mode=1');
      if (fmtp.includes('profile-level-id=42e0') && hasPacketMode1) return 0;
      if (fmtp.includes('profile-level-id=42e0')) return 1;
      if (fmtp.includes('profile-level-id=4200') && hasPacketMode1) return 2;
      if (hasPacketMode1) return 3;
      return 4;
    }
    if (mime === 'video/vp8') return 5;
    if (mime === 'video/av1') return 6;
    if (mime === 'video/vp9') return 7;
    if (mime === 'video/rtx') return 8;
    if (mime === 'video/red' || mime === 'video/ulpfec') return 9;
    return 10;
  };
  return codecs
    .map((codec, idx) => ({ codec, idx, r: rank(codec) }))
    .sort((a, b) => (a.r !== b.r ? a.r - b.r : a.idx - b.idx))
    .map((entry) => entry.codec);
}

const REAL_VIDEO_CODECS = new Set(['vp8', 'vp9', 'h264', 'av1']);

/**
 * Safely tunes video bitrate hints in an SDP strictly on real video codecs
 * (VP8, VP9, H264, AV1) — never touching auxiliary RTX/RED/ULPFEC payload lines
 * (whose `a=fmtp:<pt> apt=...` lines can break mobile WebKit/Safari negotiation).
 */
export function tuneVideoSdpForProfile(
  sdp: string | undefined,
  profile: RemoteStreamProfile,
): string | undefined {
  if (!sdp) return sdp;
  const lineSep = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp.split(/\r?\n/);

  const videoCodecPts = new Set<string>();
  const existingFmtpPts = new Set<string>();
  let inVideo = false;
  for (const line of lines) {
    if (line.startsWith('m=video ')) {
      inVideo = true;
      continue;
    }
    if (line.startsWith('m=')) {
      inVideo = false;
      continue;
    }
    if (!inVideo) continue;

    const rtpmapMatch = /^a=rtpmap:(\d+)\s+([a-z0-9-]+)\//i.exec(line);
    if (rtpmapMatch && REAL_VIDEO_CODECS.has(rtpmapMatch[2].toLowerCase())) {
      videoCodecPts.add(rtpmapMatch[1]);
    }
    const fmtpMatch = /^a=fmtp:(\d+)\s+/i.exec(line);
    if (fmtpMatch) {
      existingFmtpPts.add(fmtpMatch[1]);
    }
  }

  const bitrateParams =
    `x-google-min-bitrate=${profile.minBitrateKbps};` +
    `x-google-start-bitrate=${profile.startBitrateKbps};` +
    `x-google-max-bitrate=${profile.maxBitrateKbps}`;

  const out: string[] = [];
  inVideo = false;
  let injectedBandwidth = false;
  for (const line of lines) {
    if (line.startsWith('m=video ')) {
      inVideo = true;
      injectedBandwidth = false;
      out.push(line);
      continue;
    }
    if (line.startsWith('m=')) {
      inVideo = false;
      out.push(line);
      continue;
    }
    if (inVideo && line.startsWith('b=AS:')) {
      if (!injectedBandwidth) {
        out.push(`b=AS:${profile.maxBitrateKbps}`);
        injectedBandwidth = true;
      }
      continue;
    }
    if (inVideo && line.startsWith('c=IN ')) {
      out.push(line);
      if (!injectedBandwidth) {
        out.push(`b=AS:${profile.maxBitrateKbps}`);
        injectedBandwidth = true;
      }
      continue;
    }
    if (inVideo) {
      const fmtpMatch = /^a=fmtp:(\d+)\s+(.+)$/i.exec(line);
      if (fmtpMatch && videoCodecPts.has(fmtpMatch[1])) {
        const pt = fmtpMatch[1];
        const cleaned = fmtpMatch[2]
          .replace(/(?:^|;)x-google-(?:min|start|max)-bitrate=\d+/gi, '')
          .replace(/^;+|;+$/g, '');
        out.push(
          cleaned
            ? `a=fmtp:${pt} ${cleaned};${bitrateParams}`
            : `a=fmtp:${pt} ${bitrateParams}`,
        );
        continue;
      }

      const rtpmapMatch = /^a=rtpmap:(\d+)\s+([a-z0-9-]+)\//i.exec(line);
      if (
        rtpmapMatch &&
        videoCodecPts.has(rtpmapMatch[1]) &&
        !existingFmtpPts.has(rtpmapMatch[1])
      ) {
        out.push(line);
        out.push(`a=fmtp:${rtpmapMatch[1]} ${bitrateParams}`);
        existingFmtpPts.add(rtpmapMatch[1]);
        continue;
      }
    }
    out.push(line);
  }

  return out.join(lineSep);
}

/**
 * Lightweight normalized mean absolute luma difference (0..255) between two
 * small frame signature buffers so static screens skip redundant Relay JPEG sends.
 */
export function computeFrameSignatureDiff(
  prev: Uint8Array | null,
  next: Uint8Array,
): number {
  if (!prev || prev.length !== next.length || next.length === 0) {
    return 255;
  }
  let sum = 0;
  for (let i = 0; i < next.length; i += 1) {
    const d = prev[i] - next[i];
    sum += d < 0 ? -d : d;
  }
  return sum / next.length;
}
