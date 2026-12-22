import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BookmarkStore,
  DEFAULT_BOOKMARKS,
  extractFaviconCandidatesFromHtml,
  isPrivateOrLocalHost,
  normalizeBookmarkMatchUrl,
  sanitizeSvgToUtf8,
  type BookmarkFetchResponse,
} from '../src/main/bookmarkStore';
import {
  getBookmarkDisplayMeta,
  getSafeBookmarkImageSrc,
  resolveBookmarkFaviconSrc,
  resolveBookmarkThumbnailSrc,
} from '../src/renderer/utils/bookmarkVisuals';

const tempDirs: string[] = [];

function createTempBookmarkEnv(): { filePath: string; previewDir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'naveasy-bm-test-'));
  tempDirs.push(dir);
  return {
    filePath: path.join(dir, 'naveasy-bookmarks.json'),
    previewDir: path.join(dir, 'bookmark-previews'),
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('BookmarkStore & Visual Asset Pipeline', () => {
  it('classifies localhost, loopback, RFC1918 and intranet labels as private hosts', () => {
    expect(isPrivateOrLocalHost('localhost')).toBe(true);
    expect(isPrivateOrLocalHost('127.0.0.1')).toBe(true);
    expect(isPrivateOrLocalHost('[::1]')).toBe(true);
    expect(isPrivateOrLocalHost('192.168.1.50')).toBe(true);
    expect(isPrivateOrLocalHost('10.0.0.12')).toBe(true);
    expect(isPrivateOrLocalHost('172.20.1.5')).toBe(true);
    expect(isPrivateOrLocalHost('intranet')).toBe(true);
    expect(isPrivateOrLocalHost('printer.local')).toBe(true);

    expect(isPrivateOrLocalHost('teltech.com.br')).toBe(false);
    expect(isPrivateOrLocalHost('ledger.teltech.com.br')).toBe(false);
    expect(isPrivateOrLocalHost('8.8.8.8')).toBe(false);
  });

  it('extracts and prioritizes high-res icons and SVG favicons from HTML head', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <link rel="shortcut icon" href="/favicon.ico">
          <link rel="icon" type="image/png" sizes="32x32" href="/assets/icon-32.png">
          <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
          <link rel="icon" type="image/svg+xml" href="/brand.svg">
          <link rel="icon" href="javascript:alert(1)">
          <link rel="icon" href="file:///etc/passwd">
        </head>
      </html>
    `;
    const candidates = extractFaviconCandidatesFromHtml(
      html,
      'https://ledger.teltech.com.br/app/',
    );
    expect(candidates).toEqual([
      'https://ledger.teltech.com.br/apple-touch-icon.png',
      'https://ledger.teltech.com.br/brand.svg',
      'https://ledger.teltech.com.br/assets/icon-32.png',
      'https://ledger.teltech.com.br/favicon.ico',
    ]);
  });

  it('sanitizes untrusted SVG favicons by stripping scripts, handlers, and remote links', () => {
    const dirtySvg = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" onload="alert(1)">
        <script>alert("xss")</script>
        <foreignObject><div>evil</div></foreignObject>
        <image href="https://evil.example/pixel.png" />
        <rect width="32" height="32" fill="#10b981" onclick="evil()" />
      </svg>
    `;
    const safe = sanitizeSvgToUtf8(dirtySvg);
    expect(safe).not.toBeNull();
    expect(safe).toContain('<rect');
    expect(safe).not.toMatch(/script/i);
    expect(safe).not.toMatch(/foreignObject/i);
    expect(safe).not.toMatch(/onload|onclick/i);
    expect(safe).not.toMatch(/https:\/\/evil\.example/i);

    expect(sanitizeSvgToUtf8('<html><body>not svg</body></html>')).toBeNull();
  });

  it('persists bookmarks, caches favicons & JPEG thumbnails on disk, reloads cleanly, and deletes assets on remove', () => {
    const { filePath, previewDir } = createTempBookmarkEnv();
    const store1 = new BookmarkStore({ filePath, previewDir });
    expect(store1.list().length).toBe(DEFAULT_BOOKMARKS.length);

    const added = store1.add({
      label: 'Teltech Ledger',
      url: 'https://ledger.teltech.com.br/',
      desc: 'Painel financeiro',
    });

    const fakePng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(32, 0xab),
    ]);
    const fakeJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.alloc(64, 0xcd),
    ]);

    expect(
      store1.setFaviconAsset(added.id, {
        buffer: fakePng,
        mime: 'image/png',
        faviconUrl: 'https://ledger.teltech.com.br/icon.png',
      }),
    ).toBe(true);
    expect(store1.setThumbnailJpeg(added.id, fakeJpeg)).toBe(true);

    const iconPath = path.join(previewDir, `${added.id}.icon.png`);
    const thumbPath = path.join(previewDir, `${added.id}.thumb.jpg`);
    expect(fs.existsSync(iconPath)).toBe(true);
    expect(fs.existsSync(thumbPath)).toBe(true);

    // Reload into fresh store instance and confirm full hydration
    const store2 = new BookmarkStore({ filePath, previewDir });
    const hydrated = store2.get(added.id);
    expect(hydrated).not.toBeNull();
    expect(hydrated?.faviconUrl).toBe('https://ledger.teltech.com.br/icon.png');
    expect(hydrated?.faviconDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(hydrated?.thumbnailDataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(typeof hydrated?.previewUpdatedAt).toBe('number');

    // Origin-root bookmark matches sub-pages on same origin; exact URLs win when present
    expect(store2.findMatchingIdsByUrl('https://ledger.teltech.com.br/dashboard')).toEqual([
      added.id,
    ]);
    expect(store2.findMatchingIdsByUrl('https://httpbin.org/get')).toEqual([
      'bm-httpbin',
    ]);
    expect(normalizeBookmarkMatchUrl('https://Example.COM/path/#frag')).toBe(
      'https://example.com/path',
    );

    // Removing the bookmark removes its cached image files too
    expect(store2.remove(added.id)).toBe(true);
    expect(fs.existsSync(iconPath)).toBe(false);
    expect(fs.existsSync(thumbPath)).toBe(false);
  });

  it('enriches public bookmarks via HTML discovery and NEVER leaks private/localhost hosts to external services', async () => {
    const { filePath, previewDir } = createTempBookmarkEnv();
    const requestedUrls: string[] = [];

    const store = new BookmarkStore({
      filePath,
      previewDir,
      hooks: {
        fetchUrl: async (url): Promise<BookmarkFetchResponse | null> => {
          requestedUrls.push(url);
          if (url === 'https://ledger.teltech.com.br/') {
            return {
              buffer: Buffer.from(
                '<head><link rel="icon" type="image/svg+xml" href="/logo.svg"></head>',
              ),
              contentType: 'text/html; charset=utf-8',
              finalUrl: url,
            };
          }
          if (url === 'https://ledger.teltech.com.br/logo.svg') {
            return {
              buffer: Buffer.from(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7"/></svg>',
              ),
              contentType: 'image/svg+xml',
              finalUrl: url,
            };
          }
          return null;
        },
        normalizeFaviconToPng: (raw) => ({
          png: raw,
          sourceWidth: 64,
          sourceHeight: 64,
        }),
      },
    });

    const publicBm = store.add({
      label: 'Teltech Ledger',
      url: 'https://ledger.teltech.com.br/',
    });
    const okPublic = await store.enrichBookmarkFavicon(publicBm.id);
    expect(okPublic).toBe(true);
    expect(store.get(publicBm.id)?.faviconDataUrl).toMatch(
      /^data:image\/svg\+xml;base64,/,
    );

    // Localhost failure must NEVER call google.com/s2/favicons
    requestedUrls.length = 0;
    const okLocal = await store.enrichBookmarkFavicon('bm-localhost-3000');
    expect(okLocal).toBe(false);
    expect(
      requestedUrls.some((u) => u.includes('google.com/s2/favicons')),
    ).toBe(false);
  });

  it('computes clean display metadata and validates safe image sources for renderer cards', () => {
    const meta = getBookmarkDisplayMeta({
      id: 'bm-1',
      label: 'Teltech Ledger',
      url: 'https://www.ledger.teltech.com.br/reports/',
    });
    expect(meta.host).toBe('ledger.teltech.com.br');
    expect(meta.pathSummary).toBe('/reports');
    expect(meta.isHttps).toBe(true);
    expect(meta.isLocalhost).toBe(false);
    expect(meta.monogram).toBe('TL');

    const localMeta = getBookmarkDisplayMeta({
      id: 'bm-2',
      label: 'Localhost :3000',
      url: 'http://localhost:3000/',
    });
    expect(localMeta.isLocalhost).toBe(true);
    expect(localMeta.port).toBe('3000');

    expect(getSafeBookmarkImageSrc('javascript:alert(1)')).toBeNull();
    expect(getSafeBookmarkImageSrc('file:///C:/secret.png')).toBeNull();
    expect(getSafeBookmarkImageSrc('data:text/html;base64,abc')).toBeNull();
    expect(
      getSafeBookmarkImageSrc('data:image/png;base64,iVBORw0KGgo='),
    ).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(
      resolveBookmarkFaviconSrc({
        id: 'bm-3',
        label: 'Test',
        url: 'https://example.com/',
        faviconDataUrl: 'data:image/png;base64,AAAA',
        faviconUrl: 'https://example.com/favicon.ico',
      }),
    ).toBe('data:image/png;base64,AAAA');
    expect(
      resolveBookmarkThumbnailSrc({
        id: 'bm-3',
        label: 'Test',
        url: 'https://example.com/',
        thumbnailDataUrl: 'data:image/jpeg;base64,BBBB',
      }),
    ).toBe('data:image/jpeg;base64,BBBB');
  });
});
