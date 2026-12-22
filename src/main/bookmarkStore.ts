import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isAllowedNavigationUrl, validateNavigationUrl } from '../shared/ipc';
import type { BookmarkItem } from '../shared/types';

export const MAX_BOOKMARKS = 64;
export const BOOKMARK_THUMB_TTL_MS = 15 * 60 * 1000;

const MAX_FAVICON_FETCH_BYTES = 256 * 1024;
const MAX_HTML_HEAD_BYTES = 64 * 1024;
const MAX_CACHED_ICON_BYTES = 32 * 1024;
const MAX_CACHED_THUMB_BYTES = 72 * 1024;
const PUBLIC_FETCH_TIMEOUT_MS = 2600;
const LOCAL_FETCH_TIMEOUT_MS = 900;
const SAFE_ASSET_FILENAME_RE = /^[a-zA-Z0-9._-]{4,96}$/;

export const DEFAULT_BOOKMARKS: BookmarkItem[] = [
  {
    id: 'bm-localhost-3000',
    label: 'Localhost :3000',
    url: 'http://localhost:3000/',
    desc: 'Next.js / Node dev server',
  },
  {
    id: 'bm-localhost-5173',
    label: 'Vite :5173',
    url: 'http://localhost:5173/',
    desc: 'Vite / React dev server',
  },
  {
    id: 'bm-example',
    label: 'Example.com',
    url: 'https://example.com/',
    desc: 'Teste HTTPS & headers',
  },
  {
    id: 'bm-httpbin',
    label: 'HTTPBin JSON',
    url: 'https://httpbin.org/get',
    desc: 'Inspeção de APIs & headers',
  },
];

interface PersistedBookmarkRecord {
  id: string;
  label: string;
  url: string;
  desc?: string;
  faviconUrl?: string | null;
  iconFile?: string | null;
  thumbFile?: string | null;
  previewUpdatedAt?: number;
}

interface HydratedBookmarkRecord extends PersistedBookmarkRecord {
  faviconDataUrl: string | null;
  thumbnailDataUrl: string | null;
}

export interface BookmarkFetchResponse {
  buffer: Buffer;
  contentType: string;
  finalUrl: string;
}

export interface BookmarkAssetHooks {
  fetchUrl?: (
    url: string,
    timeoutMs: number,
    maxBytes: number,
  ) => Promise<BookmarkFetchResponse | null>;
  /** Converts raster icon bytes (ICO/PNG/JPEG/WEBP) into a normalized PNG buffer and reports source dimensions */
  normalizeFaviconToPng?: (
    raw: Buffer,
  ) => { png: Buffer; sourceWidth: number; sourceHeight: number } | null;
  onChange?: (bookmarks: BookmarkItem[]) => void;
}

export interface BookmarkStoreOptions {
  filePath: string;
  previewDir?: string;
  hooks?: BookmarkAssetHooks;
}

/**
 * Returns true for localhost, loopback, RFC1918 private IPs, `.local` hosts, or bare intranet labels.
 * We NEVER send private/local hostnames to third-party favicon lookup services.
 */
export function isPrivateOrLocalHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (!lower.includes('.')) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes an HTTP(S) URL for bookmark equality matching (strips hash & non-root trailing slash).
 */
export function normalizeBookmarkMatchUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const cleanPath =
      parsed.pathname.length > 1
        ? parsed.pathname.replace(/\/+$/, '')
        : '/';
    return `${parsed.origin.toLowerCase()}${cleanPath}${parsed.search}`;
  } catch {
    return null;
  }
}

function safeOrigin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function isOriginRootBookmark(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (parsed.pathname === '/' || parsed.pathname === '') && !parsed.search;
  } catch {
    return false;
  }
}

function parseLinkAttr(tag: string, attrName: string): string | null {
  const re = new RegExp(
    `\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`,
    'i',
  );
  const match = re.exec(tag);
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? '').trim() || null;
}

function parseIconSizeScore(sizesAttr: string | null): number {
  if (!sizesAttr) return 0;
  if (sizesAttr.toLowerCase() === 'any') return 220;
  let best = 0;
  const matches = sizesAttr.matchAll(/(\d{2,4})x(\d{2,4})/gi);
  for (const m of matches) {
    const w = Number(m[1]);
    if (Number.isFinite(w) && w > best) {
      best = w;
    }
  }
  return Math.min(best, 512);
}

/**
 * Extracts and ranks favicon / apple-touch-icon URLs from an HTML document's `<head>`.
 */
export function extractFaviconCandidatesFromHtml(
  html: string,
  baseUrl: string,
): string[] {
  const headChunk = html.slice(0, MAX_HTML_HEAD_BYTES);
  const linkTags = headChunk.match(/<link\b[^>]*>/gi) ?? [];
  const scored: Array<{ url: string; score: number }> = [];
  const seen = new Set<string>();

  for (const tag of linkTags) {
    const relRaw = parseLinkAttr(tag, 'rel');
    if (!relRaw) continue;
    const relTokens = relRaw.toLowerCase().split(/\s+/);
    const isApple =
      relTokens.includes('apple-touch-icon') ||
      relTokens.includes('apple-touch-icon-precomposed');
    const isIcon = relTokens.includes('icon');
    if (!isApple && !isIcon) continue;
    // Skip Safari monochrome mask-icon unless nothing else exists
    if (relTokens.includes('mask-icon') && !isIcon && !isApple) continue;

    const hrefRaw = parseLinkAttr(tag, 'href');
    if (!hrefRaw) continue;

    const typeAttr = (parseLinkAttr(tag, 'type') ?? '').toLowerCase();
    const sizesAttr = parseLinkAttr(tag, 'sizes');

    let resolved: string | null = null;
    if (/^data:image\/(png|jpeg|jpg|webp|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/i.test(hrefRaw)) {
      resolved = hrefRaw;
    } else {
      try {
        const u = new URL(hrefRaw, baseUrl).toString();
        if (isAllowedNavigationUrl(u)) {
          resolved = u;
        }
      } catch {
        resolved = null;
      }
    }

    if (!resolved || seen.has(resolved)) continue;
    seen.add(resolved);

    let score = 50;
    const isSvg =
      typeAttr.includes('svg') ||
      resolved.toLowerCase().includes('.svg') ||
      resolved.toLowerCase().startsWith('data:image/svg+xml');
    const sizeScore = parseIconSizeScore(sizesAttr);

    if (isApple) {
      score = 180 + Math.min(sizeScore, 192);
    } else if (isSvg) {
      score = 210;
    } else if (sizeScore >= 64) {
      score = 170 + Math.min(sizeScore, 192);
    } else if (sizeScore >= 32) {
      score = 120 + sizeScore;
    } else if (typeAttr.includes('png') || resolved.toLowerCase().endsWith('.png')) {
      score = 110;
    } else {
      score = 60;
    }

    scored.push({ url: resolved, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.url);
}

/**
 * Strictly sanitizes an SVG document before embedding it as a `data:image/svg+xml;base64,...` icon.
 * Rejects malformed SVGs or oversized payloads; strips scripts, event handlers, foreignObject, and remote links.
 */
export function sanitizeSvgToUtf8(
  raw: Buffer | string,
  maxBytes = MAX_CACHED_ICON_BYTES,
): string | null {
  const text = (typeof raw === 'string' ? raw : raw.toString('utf8')).trim();
  if (!text || text.length > maxBytes * 2) return null;

  const svgStart = text.search(/<svg\b/i);
  const svgEnd = text.search(/<\/svg\s*>/i);
  if (svgStart === -1 || svgEnd === -1 || svgEnd < svgStart) {
    return null;
  }

  let cleaned = text.slice(svgStart, svgEnd + 6);
  // Strip XML scripts, foreignObject, embedded iframes/objects, inline JS handlers, and external URLs
  cleaned = cleaned
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/<(?:iframe|object|embed|applet)\b[\s\S]*?(?:<\/(?:iframe|object|embed|applet)\s*>|\/>)/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/\b(?:xlink:)?href\s*=\s*(?:"https?:[^"]*"|'https?:[^']*')/gi, '')
    .replace(/url\(\s*['"]?https?:[^)]*\)/gi, 'none');

  if (!/^<svg\b/i.test(cleaned) || !/<\/svg\s*>$/i.test(cleaned)) {
    return null;
  }

  const byteLen = Buffer.byteLength(cleaned, 'utf8');
  if (byteLen === 0 || byteLen > maxBytes) {
    return null;
  }
  return cleaned;
}

function decodeInlineImageDataUrl(
  dataUrl: string,
): { buffer: Buffer; mime: string } | null {
  const match =
    /^data:(image\/(?:png|jpeg|jpg|webp|x-icon|vnd\.microsoft\.icon|svg\+xml))(;base64)?,([\s\S]+)$/i.exec(
      dataUrl.trim(),
    );
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const isBase64 = Boolean(match[2]);
  const payload = match[3];
  try {
    const buffer = isBase64
      ? Buffer.from(payload, 'base64')
      : Buffer.from(decodeURIComponent(payload), 'utf8');
    if (buffer.length === 0 || buffer.length > MAX_FAVICON_FETCH_BYTES) {
      return null;
    }
    return { buffer, mime };
  } catch {
    return null;
  }
}

export class BookmarkStore {
  private items: HydratedBookmarkRecord[] = [];
  private readonly filePath: string;
  private readonly previewDir: string;
  private readonly hooks: BookmarkAssetHooks;
  private readonly inFlightIconFetches = new Map<string, Promise<boolean>>();

  constructor(optionsOrPath: string | BookmarkStoreOptions) {
    if (typeof optionsOrPath === 'string') {
      this.filePath = optionsOrPath;
      this.previewDir = path.join(path.dirname(optionsOrPath), 'bookmark-previews');
      this.hooks = {};
    } else {
      this.filePath = optionsOrPath.filePath;
      this.previewDir =
        optionsOrPath.previewDir ??
        path.join(path.dirname(optionsOrPath.filePath), 'bookmark-previews');
      this.hooks = optionsOrPath.hooks ?? {};
    }
    this.load();
  }

  private emitChange(): void {
    if (!this.hooks.onChange) return;
    try {
      this.hooks.onChange(this.list());
    } catch {
      // Isolate listener errors
    }
  }

  private readCachedAssetDataUrl(
    filename: string | null | undefined,
    mime: 'image/png' | 'image/svg+xml' | 'image/jpeg',
    maxBytes: number,
  ): string | null {
    if (!filename || !SAFE_ASSET_FILENAME_RE.test(filename)) return null;
    try {
      const fullPath = path.join(this.previewDir, filename);
      if (!fs.existsSync(fullPath)) return null;
      const buf = fs.readFileSync(fullPath);
      if (buf.length === 0 || buf.length > maxBytes) return null;
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  private writeCachedAsset(filename: string, buffer: Buffer): boolean {
    if (!SAFE_ASSET_FILENAME_RE.test(filename)) return false;
    try {
      if (!fs.existsSync(this.previewDir)) {
        fs.mkdirSync(this.previewDir, { recursive: true });
      }
      fs.writeFileSync(path.join(this.previewDir, filename), buffer);
      return true;
    } catch {
      return false;
    }
  }

  private deleteCachedAsset(filename: string | null | undefined): void {
    if (!filename || !SAFE_ASSET_FILENAME_RE.test(filename)) return;
    try {
      const fullPath = path.join(this.previewDir, filename);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    } catch {
      // Ignore best-effort cleanup errors
    }
  }

  private toPublicItem(rec: HydratedBookmarkRecord): BookmarkItem {
    return {
      id: rec.id,
      label: rec.label,
      url: rec.url,
      ...(rec.desc ? { desc: rec.desc } : {}),
      ...(rec.faviconUrl ? { faviconUrl: rec.faviconUrl } : {}),
      ...(rec.faviconDataUrl ? { faviconDataUrl: rec.faviconDataUrl } : {}),
      ...(rec.thumbnailDataUrl
        ? { thumbnailDataUrl: rec.thumbnailDataUrl }
        : {}),
      ...(typeof rec.previewUpdatedAt === 'number'
        ? { previewUpdatedAt: rec.previewUpdatedAt }
        : {}),
    };
  }

  private makeDefaultRecords(): HydratedBookmarkRecord[] {
    return DEFAULT_BOOKMARKS.map((b) => ({
      ...b,
      faviconUrl: null,
      iconFile: null,
      thumbFile: null,
      faviconDataUrl: null,
      thumbnailDataUrl: null,
    }));
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.items = this.makeDefaultRecords();
        this.save();
        return;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        this.items = this.makeDefaultRecords();
        return;
      }
      const loaded: HydratedBookmarkRecord[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Partial<PersistedBookmarkRecord>;
        if (typeof rec.id !== 'string' || typeof rec.label !== 'string') continue;
        const urlCheck = validateNavigationUrl(rec.url, {
          allowBareLocalhost: true,
          allowBareDomains: true,
        });
        if (!urlCheck.ok) continue;

        const safeFaviconUrl =
          typeof rec.faviconUrl === 'string' &&
          isAllowedNavigationUrl(rec.faviconUrl)
            ? rec.faviconUrl
            : null;

        const iconFile =
          typeof rec.iconFile === 'string' &&
          SAFE_ASSET_FILENAME_RE.test(rec.iconFile)
            ? rec.iconFile
            : null;
        const thumbFile =
          typeof rec.thumbFile === 'string' &&
          SAFE_ASSET_FILENAME_RE.test(rec.thumbFile)
            ? rec.thumbFile
            : null;

        const iconMime = iconFile?.endsWith('.svg')
          ? 'image/svg+xml'
          : 'image/png';
        const faviconDataUrl = this.readCachedAssetDataUrl(
          iconFile,
          iconMime,
          MAX_CACHED_ICON_BYTES,
        );
        const thumbnailDataUrl = this.readCachedAssetDataUrl(
          thumbFile,
          'image/jpeg',
          MAX_CACHED_THUMB_BYTES,
        );

        loaded.push({
          id: rec.id,
          label: rec.label.slice(0, 64),
          url: urlCheck.value,
          ...(typeof rec.desc === 'string' && rec.desc.trim()
            ? { desc: rec.desc.trim().slice(0, 120) }
            : {}),
          faviconUrl: safeFaviconUrl,
          iconFile: faviconDataUrl ? iconFile : null,
          thumbFile: thumbnailDataUrl ? thumbFile : null,
          ...(typeof rec.previewUpdatedAt === 'number' &&
          Number.isFinite(rec.previewUpdatedAt)
            ? { previewUpdatedAt: rec.previewUpdatedAt }
            : {}),
          faviconDataUrl,
          thumbnailDataUrl,
        });
      }
      this.items = loaded;
    } catch {
      this.items = this.makeDefaultRecords();
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const persisted: PersistedBookmarkRecord[] = this.items.map((item) => ({
        id: item.id,
        label: item.label,
        url: item.url,
        ...(item.desc ? { desc: item.desc } : {}),
        ...(item.faviconUrl ? { faviconUrl: item.faviconUrl } : {}),
        ...(item.iconFile ? { iconFile: item.iconFile } : {}),
        ...(item.thumbFile ? { thumbFile: item.thumbFile } : {}),
        ...(typeof item.previewUpdatedAt === 'number'
          ? { previewUpdatedAt: item.previewUpdatedAt }
          : {}),
      }));
      fs.writeFileSync(
        this.filePath,
        JSON.stringify(persisted, null, 2),
        'utf8',
      );
    } catch (err) {
      console.error('[NavEasy] Failed to persist bookmarks:', err);
    }
  }

  list(): BookmarkItem[] {
    return this.items.map((rec) => this.toPublicItem(rec));
  }

  get(id: string): BookmarkItem | null {
    const found = this.items.find((b) => b.id === id);
    return found ? this.toPublicItem(found) : null;
  }

  add(input: {
    label: string;
    url: string;
    desc?: string;
    faviconUrl?: string;
  }): BookmarkItem {
    if (this.items.length >= MAX_BOOKMARKS) {
      throw new Error(`Maximum number of bookmarks (${MAX_BOOKMARKS}) reached`);
    }
    const safeFaviconUrl =
      typeof input.faviconUrl === 'string' &&
      isAllowedNavigationUrl(input.faviconUrl)
        ? input.faviconUrl
        : null;

    const created: HydratedBookmarkRecord = {
      id: `bm-${crypto.randomBytes(4).toString('hex')}`,
      label: input.label,
      url: input.url,
      ...(input.desc ? { desc: input.desc } : {}),
      faviconUrl: safeFaviconUrl,
      iconFile: null,
      thumbFile: null,
      faviconDataUrl: null,
      thumbnailDataUrl: null,
    };
    this.items.push(created);
    this.save();
    return this.toPublicItem(created);
  }

  remove(id: string): boolean {
    const idx = this.items.findIndex((b) => b.id === id);
    if (idx === -1) return false;
    const [removed] = this.items.splice(idx, 1);
    this.deleteCachedAsset(removed.iconFile);
    this.deleteCachedAsset(removed.thumbFile);
    this.save();
    return true;
  }

  /**
   * Finds bookmark IDs that correspond to a visited page URL:
   * - Exact normalized URL match always matches.
   * - Origin-root bookmarks (e.g. `https://ledger.teltech.com.br/`) also match sub-pages on the same origin
   *   when no more specific bookmark matches the exact URL.
   */
  findMatchingIdsByUrl(pageUrl: string): string[] {
    const normPage = normalizeBookmarkMatchUrl(pageUrl);
    if (!normPage) return [];
    const pageOrigin = safeOrigin(pageUrl);

    const exactMatches: string[] = [];
    const rootOriginMatches: string[] = [];

    for (const item of this.items) {
      const normBm = normalizeBookmarkMatchUrl(item.url);
      if (normBm && normBm === normPage) {
        exactMatches.push(item.id);
      } else if (
        pageOrigin &&
        isOriginRootBookmark(item.url) &&
        safeOrigin(item.url) === pageOrigin
      ) {
        rootOriginMatches.push(item.id);
      }
    }

    return exactMatches.length > 0 ? exactMatches : rootOriginMatches;
  }

  shouldRefreshThumbnail(id: string, now = Date.now()): boolean {
    const item = this.items.find((b) => b.id === id);
    if (!item) return false;
    if (!item.thumbnailDataUrl) return true;
    if (!item.previewUpdatedAt) return true;
    return now - item.previewUpdatedAt >= BOOKMARK_THUMB_TTL_MS;
  }

  setFaviconAsset(
    id: string,
    asset: {
      buffer: Buffer;
      mime: 'image/png' | 'image/svg+xml';
      faviconUrl?: string | null;
    },
  ): boolean {
    const item = this.items.find((b) => b.id === id);
    if (!item) return false;
    if (asset.buffer.length === 0 || asset.buffer.length > MAX_CACHED_ICON_BYTES) {
      return false;
    }

    const ext = asset.mime === 'image/svg+xml' ? 'svg' : 'png';
    const nextFile = `${item.id}.icon.${ext}`;
    if (item.iconFile && item.iconFile !== nextFile) {
      this.deleteCachedAsset(item.iconFile);
    }

    const wrote = this.writeCachedAsset(nextFile, asset.buffer);
    if (!wrote) return false;

    item.iconFile = nextFile;
    item.faviconDataUrl = `data:${asset.mime};base64,${asset.buffer.toString('base64')}`;
    if (asset.faviconUrl && isAllowedNavigationUrl(asset.faviconUrl)) {
      item.faviconUrl = asset.faviconUrl;
    }
    this.save();
    this.emitChange();
    return true;
  }

  setThumbnailJpeg(id: string, jpegBuffer: Buffer): boolean {
    const item = this.items.find((b) => b.id === id);
    if (!item) return false;
    if (jpegBuffer.length < 32 || jpegBuffer.length > MAX_CACHED_THUMB_BYTES) {
      return false;
    }

    const nextFile = `${item.id}.thumb.jpg`;
    const wrote = this.writeCachedAsset(nextFile, jpegBuffer);
    if (!wrote) return false;

    item.thumbFile = nextFile;
    item.thumbnailDataUrl = `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`;
    item.previewUpdatedAt = Date.now();
    this.save();
    this.emitChange();
    return true;
  }

  private async tryDecodeAndStoreIcon(
    id: string,
    raw: Buffer,
    contentType: string,
    sourceUrl: string | null,
    requireLargerThan16: boolean,
  ): Promise<boolean> {
    const lowerCt = contentType.toLowerCase();
    const looksSvg =
      lowerCt.includes('svg') ||
      (sourceUrl?.toLowerCase().includes('.svg') ?? false) ||
      raw.subarray(0, 256).toString('utf8').includes('<svg');

    if (looksSvg) {
      const sanitized = sanitizeSvgToUtf8(raw, MAX_CACHED_ICON_BYTES);
      if (sanitized) {
        return this.setFaviconAsset(id, {
          buffer: Buffer.from(sanitized, 'utf8'),
          mime: 'image/svg+xml',
          faviconUrl: sourceUrl,
        });
      }
    }

    if (!this.hooks.normalizeFaviconToPng) return false;
    const normalized = this.hooks.normalizeFaviconToPng(raw);
    if (!normalized || normalized.png.length < 16) return false;
    if (
      requireLargerThan16 &&
      normalized.sourceWidth <= 16 &&
      normalized.sourceHeight <= 16
    ) {
      return false;
    }
    return this.setFaviconAsset(id, {
      buffer: normalized.png,
      mime: 'image/png',
      faviconUrl: sourceUrl,
    });
  }

  /**
   * Asynchronously resolves and caches the site's favicon/logo for a bookmark.
   * Priority:
   *   1. Preferred / known favicon URL (from live page-favicon-updated or history)
   *   2. `<link rel="apple-touch-icon">` / `<link rel="icon">` parsed from the page HTML
   *   3. `<origin>/favicon.ico`
   *   4. Public-host-only high-res fallback (`google.com/s2/favicons?sz=128`, rejecting 16px generic globe)
   */
  async enrichBookmarkFavicon(
    id: string,
    options?: { preferredFaviconUrl?: string | null; force?: boolean },
  ): Promise<boolean> {
    const existing = this.inFlightIconFetches.get(id);
    if (existing) return existing;

    const job = this.runEnrichBookmarkFavicon(id, options).finally(() => {
      this.inFlightIconFetches.delete(id);
    });
    this.inFlightIconFetches.set(id, job);
    return job;
  }

  private async runEnrichBookmarkFavicon(
    id: string,
    options?: { preferredFaviconUrl?: string | null; force?: boolean },
  ): Promise<boolean> {
    if (!this.hooks.fetchUrl) return false;
    const item = this.items.find((b) => b.id === id);
    if (!item) return false;

    const preferredUrl =
      options?.preferredFaviconUrl &&
      isAllowedNavigationUrl(options.preferredFaviconUrl)
        ? options.preferredFaviconUrl
        : null;

    if (
      !options?.force &&
      item.faviconDataUrl &&
      (!preferredUrl || preferredUrl === item.faviconUrl)
    ) {
      return false;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(item.url);
    } catch {
      return false;
    }

    const isLocal = isPrivateOrLocalHost(parsedUrl.hostname);
    const timeoutMs = isLocal ? LOCAL_FETCH_TIMEOUT_MS : PUBLIC_FETCH_TIMEOUT_MS;
    const tried = new Set<string>();

    const tryCandidate = async (
      candidate: string,
      requireLargerThan16 = false,
      saveAsFaviconUrl = true,
    ): Promise<boolean> => {
      if (tried.has(candidate)) return false;
      tried.add(candidate);

      if (candidate.startsWith('data:image/')) {
        const decoded = decodeInlineImageDataUrl(candidate);
        if (!decoded) return false;
        return this.tryDecodeAndStoreIcon(
          id,
          decoded.buffer,
          decoded.mime,
          null,
          requireLargerThan16,
        );
      }

      if (!isAllowedNavigationUrl(candidate)) return false;
      const res = await this.hooks.fetchUrl!(
        candidate,
        timeoutMs,
        MAX_FAVICON_FETCH_BYTES,
      );
      if (!res || res.buffer.length === 0) return false;
      // Reject HTML error pages returned with HTTP 200 on `/favicon.ico`
      if (res.contentType.toLowerCase().includes('text/html')) {
        return false;
      }
      return this.tryDecodeAndStoreIcon(
        id,
        res.buffer,
        res.contentType,
        saveAsFaviconUrl ? res.finalUrl || candidate : null,
        requireLargerThan16,
      );
    };

    // 1. Known / live favicon URL
    if (preferredUrl && (await tryCandidate(preferredUrl))) {
      return true;
    }
    if (item.faviconUrl && (await tryCandidate(item.faviconUrl))) {
      return true;
    }

    // 2. Discover <link rel="icon" / "apple-touch-icon"> from page HTML
    try {
      const htmlRes = await this.hooks.fetchUrl(
        item.url,
        timeoutMs,
        MAX_HTML_HEAD_BYTES,
      );
      if (
        htmlRes &&
        htmlRes.buffer.length > 0 &&
        (htmlRes.contentType.toLowerCase().includes('html') ||
          htmlRes.contentType === '')
      ) {
        const html = htmlRes.buffer.toString('utf8');
        const discovered = extractFaviconCandidatesFromHtml(
          html,
          htmlRes.finalUrl || item.url,
        );
        for (const candidate of discovered.slice(0, 4)) {
          if (await tryCandidate(candidate)) {
            return true;
          }
        }
      }
    } catch {
      // Ignore HTML discovery errors and fall through
    }

    // 3. Direct /favicon.ico on origin
    try {
      const originIco = new URL('/favicon.ico', parsedUrl.origin).toString();
      if (await tryCandidate(originIco)) {
        return true;
      }
    } catch {
      // Ignore invalid origin
    }

    // 4. Public-only high-res favicon service fallback (skip private/localhost and reject 16px generic globe)
    if (!isLocal) {
      const googleIconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
        parsedUrl.hostname,
      )}&sz=128`;
      if (await tryCandidate(googleIconUrl, true, false)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Background warmup for any bookmarks lacking cached logos, with bounded concurrency.
   */
  async warmupMissingFavicons(
    lookupKnownFavicon?: (url: string) => string | null,
  ): Promise<void> {
    const pending = this.items.filter((b) => !b.faviconDataUrl);
    if (pending.length === 0) return;

    const queue = pending.map((b) => b.id);
    const workerCount = Math.min(2, queue.length);
    const workers: Promise<void>[] = [];

    for (let i = 0; i < workerCount; i += 1) {
      workers.push(
        (async () => {
          while (queue.length > 0) {
            const nextId = queue.shift();
            if (!nextId) break;
            const current = this.items.find((b) => b.id === nextId);
            if (!current || current.faviconDataUrl) continue;
            const knownFav = lookupKnownFavicon
              ? lookupKnownFavicon(current.url)
              : null;
            try {
              await this.enrichBookmarkFavicon(nextId, {
                preferredFaviconUrl: knownFav,
              });
            } catch {
              // Keep warmup resilient
            }
          }
        })(),
      );
    }

    await Promise.all(workers);
  }
}
