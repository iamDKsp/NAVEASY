import type { BookmarkItem } from '@shared/types';

export interface BookmarkDisplayMeta {
  host: string;
  hostname: string;
  port: string;
  pathSummary: string;
  isHttps: boolean;
  isLocalhost: boolean;
  monogram: string;
  accentHue: number;
}

const SAFE_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|svg\+xml);base64,[a-zA-Z0-9+/=\s]+$/i;

export function getSafeBookmarkImageSrc(src?: string | null): string | null {
  if (typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) return trimmed;
  return null;
}

export function resolveBookmarkFaviconSrc(item: BookmarkItem): string | null {
  return (
    getSafeBookmarkImageSrc(item.faviconDataUrl) ??
    getSafeBookmarkImageSrc(item.faviconUrl)
  );
}

export function resolveBookmarkThumbnailSrc(item: BookmarkItem): string | null {
  return getSafeBookmarkImageSrc(item.thumbnailDataUrl);
}

function hashStringToHue(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 360;
}

function buildMonogram(label: string, hostname: string): string {
  const cleanLabel = label.replace(/https?:\/\//i, '').trim();
  const words = cleanLabel
    .split(/[\s./:_-]+/)
    .map((w) => w.replace(/[^a-zA-Z0-9]/g, ''))
    .filter((w) => w.length > 0 && w.toLowerCase() !== 'www');

  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  if (words.length === 1 && words[0].length >= 2) {
    return words[0].slice(0, 2).toUpperCase();
  }
  const hostClean = hostname.replace(/^www\./i, '').replace(/[^a-zA-Z0-9]/g, '');
  if (hostClean.length >= 2) {
    return hostClean.slice(0, 2).toUpperCase();
  }
  return (cleanLabel[0] || 'N').toUpperCase();
}

export function getBookmarkDisplayMeta(item: BookmarkItem): BookmarkDisplayMeta {
  let host = item.url;
  let hostname = '';
  let port = '';
  let pathSummary = '';
  let isHttps = false;
  let isLocalhost = false;

  try {
    const parsed = new URL(item.url);
    isHttps = parsed.protocol === 'https:';
    hostname = parsed.hostname.toLowerCase();
    port = parsed.port;
    isLocalhost =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname === '[::1]';
    const cleanHost = hostname.replace(/^www\./i, '');
    host = port ? `${cleanHost}:${port}` : cleanHost;
    pathSummary =
      parsed.pathname && parsed.pathname !== '/'
        ? parsed.pathname.replace(/\/+$/, '')
        : '';
  } catch {
    host = item.url.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    hostname = host;
  }

  return {
    host,
    hostname,
    port,
    pathSummary,
    isHttps,
    isLocalhost,
    monogram: buildMonogram(item.label, hostname),
    accentHue: hashStringToHue(hostname || item.label),
  };
}
