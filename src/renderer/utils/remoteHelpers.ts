import type { RemoteQualityPreset } from '@shared/types';

export interface RemoteQualityConfig {
  label: string;
  shortLabel: string;
  maxBitrate: number;
  maxFramerate: number;
  scaleResolutionDownBy: number;
  degradationPreference: 'maintain-resolution' | 'balanced' | 'maintain-framerate';
  relayMaxWidth: number;
  relayJpegQuality: number;
  relayIntervalMs: number;
}

export const REMOTE_QUALITY_PROFILES: Record<
  RemoteQualityPreset,
  RemoteQualityConfig
> = {
  best: {
    label: 'Melhor Qualidade (HD 60fps)',
    shortLabel: 'HD+',
    maxBitrate: 12_000_000,
    maxFramerate: 60,
    scaleResolutionDownBy: 1,
    degradationPreference: 'maintain-resolution',
    relayMaxWidth: 1600,
    relayJpegQuality: 0.84,
    relayIntervalMs: 48,
  },
  auto: {
    label: 'Ultra Fluido (60fps Auto)',
    shortLabel: 'Auto',
    maxBitrate: 8_000_000,
    maxFramerate: 60,
    scaleResolutionDownBy: 1,
    degradationPreference: 'maintain-framerate',
    relayMaxWidth: 1440,
    relayJpegQuality: 0.74,
    relayIntervalMs: 45,
  },
  speed: {
    label: 'Velocidade (Baixa Latência)',
    shortLabel: 'Rápido',
    maxBitrate: 3_500_000,
    maxFramerate: 60,
    scaleResolutionDownBy: 1.25,
    degradationPreference: 'maintain-framerate',
    relayMaxWidth: 1024,
    relayJpegQuality: 0.58,
    relayIntervalMs: 42,
  },
};

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const sub = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatSessionDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatUptime(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const days = Math.floor(safe / 86400);
  const hrs = Math.floor((safe % 86400) / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  if (days > 0) return `${days}d ${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}
