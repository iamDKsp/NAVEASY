import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isAllowedNavigationUrl, validateNavigationUrl } from '../shared/ipc';
import type { InstalledWebApp, InstallWebAppInput } from '../shared/types';

const MAX_INSTALLED_APPS = 64;
const MAX_ICON_BYTES = 512 * 1024;
const ICON_FETCH_TIMEOUT_MS = 3000;
const APP_ID_RE = /^app-[a-z0-9]{4,24}$/i;
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export interface ShortcutOptions {
  target: string;
  args?: string;
  description?: string;
  icon?: string;
  iconIndex?: number;
  appUserModelId?: string;
}

export interface WebAppPlatformHooks {
  platform?: NodeJS.Platform;
  execPath: string;
  appPath: string;
  isPackaged: boolean;
  desktopDir?: string;
  startMenuDir?: string;
  writeShortcutLink?: (
    shortcutPath: string,
    operation: 'create' | 'update' | 'replace',
    options: ShortcutOptions,
  ) => boolean;
  /** Converts raw image bytes (ICO/PNG/JPEG/WEBP) to a normalized 64x64 PNG buffer */
  normalizeImageToPng?: (raw: Buffer) => Buffer | null;
  /** Creates a crisp 64x64 PNG fallback icon buffer when the site has no fetchable favicon */
  createFallbackIconPng?: (label: string) => Buffer | null;
  /** Fetches icon bytes using the target profile's isolated session */
  fetchUrlBytes?: (
    url: string,
    profileId: string,
    timeoutMs: number,
    maxBytes: number,
  ) => Promise<Buffer | null>;
}

/**
 * Wraps a PNG buffer inside a standard Windows ICO container (PNG-in-ICO, Vista+/Win10/11 native).
 */
export function encodePngAsIco(
  pngBuffer: Buffer,
  width = 64,
  height = 64,
): Buffer {
  if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length < 16) {
    throw new Error('Invalid PNG buffer for ICO encoding');
  }
  const wByte = width >= 256 || width <= 0 ? 0 : Math.round(width);
  const hByte = height >= 256 || height <= 0 ? 0 : Math.round(height);

  const header = Buffer.alloc(22);
  // ICONDIR (6 bytes)
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type = 1 (ICO)
  header.writeUInt16LE(1, 4); // Image count = 1
  // ICONDIRENTRY (16 bytes)
  header.writeUInt8(wByte, 6); // Width
  header.writeUInt8(hByte, 7); // Height
  header.writeUInt8(0, 8); // Color count
  header.writeUInt8(0, 9); // Reserved
  header.writeUInt16LE(1, 10); // Color planes
  header.writeUInt16LE(32, 12); // Bits per pixel
  header.writeUInt32LE(pngBuffer.length, 14); // Size of PNG data
  header.writeUInt32LE(22, 18); // Offset to PNG data

  return Buffer.concat([header, pngBuffer]);
}

/**
 * Sanitizes an app name into a safe Windows shortcut filename (without extension).
 */
export function sanitizeShortcutFilename(name: string): string {
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 60)
    .trim();

  if (!cleaned || WINDOWS_RESERVED_NAME_RE.test(cleaned)) {
    return 'NavEasy App';
  }
  return cleaned;
}

/**
 * Parses `--app-id=<id>` or `--app-id <id>` from process.argv with strict format validation.
 */
export function parseAppIdArg(argv: string[]): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (typeof arg !== 'string') continue;
    if (arg.startsWith('--app-id=')) {
      const candidate = arg.slice('--app-id='.length).trim();
      return APP_ID_RE.test(candidate) ? candidate : null;
    }
    if (arg === '--app-id' && typeof argv[i + 1] === 'string') {
      const candidate = argv[i + 1].trim();
      return APP_ID_RE.test(candidate) ? candidate : null;
    }
  }
  return null;
}

/**
 * Generates a crisp 64x64 BGRA raw bitmap (NavEasy by Teltech Obsidian rounded tile + white geometric "N")
 * compatible with Electron's `nativeImage.createFromBitmap(buf, { width: 64, height: 64 })`.
 */
export function createFallbackTileBgra64(): Buffer {
  const size = 64;
  const buf = Buffer.alloc(size * size * 4);
  const radius = 14;
  // Teltech Obsidiana #0A0A0C -> B=0x0C, G=0x0A, R=0x0A
  const bgR = 0x0a;
  const bgG = 0x0a;
  const bgB = 0x0c;
  // Subtle hairline border #2A2A2E -> B=0x2E, G=0x2A, R=0x2A
  const borderR = 0x2a;
  const borderG = 0x2a;
  const borderB = 0x2e;

  const insideRoundedRect = (x: number, y: number, inset = 0): boolean => {
    const min = inset;
    const max = size - 1 - inset;
    const r = Math.max(1, radius - inset);
    if (x < min || x > max || y < min || y > max) return false;
    const dx =
      x < min + r ? min + r - x : x > max - r ? x - (max - r) : 0;
    const dy =
      y < min + r ? min + r - y : y > max - r ? y - (max - r) : 0;
    return dx * dx + dy * dy <= r * r;
  };

  const isGlyphN = (x: number, y: number): boolean => {
    // Bounding box of "N": x in [17, 46], y in [16, 47]
    if (y < 16 || y > 47 || x < 17 || x > 46) return false;
    // Left vertical stem
    if (x >= 17 && x <= 23) return true;
    // Right vertical stem
    if (x >= 40 && x <= 46) return true;
    // Diagonal connecting (20, 18) -> (43, 45)
    const t = (y - 18) / (45 - 18);
    const diagX = 20 + t * (43 - 20);
    return Math.abs(x - diagX) <= 3.1;
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;
      if (!insideRoundedRect(x, y, 0)) {
        buf[offset] = 0;
        buf[offset + 1] = 0;
        buf[offset + 2] = 0;
        buf[offset + 3] = 0;
        continue;
      }
      if (isGlyphN(x, y)) {
        buf[offset] = 0xff;
        buf[offset + 1] = 0xff;
        buf[offset + 2] = 0xff;
        buf[offset + 3] = 0xff;
      } else if (!insideRoundedRect(x, y, 2)) {
        buf[offset] = borderB;
        buf[offset + 1] = borderG;
        buf[offset + 2] = borderR;
        buf[offset + 3] = 0xff;
      } else {
        buf[offset] = bgB;
        buf[offset + 1] = bgG;
        buf[offset + 2] = bgR;
        buf[offset + 3] = 0xff;
      }
    }
  }

  return buf;
}

export function buildWebAppLaunchArgs(
  appId: string,
  options: { isPackaged: boolean; appPath: string },
): string {
  if (options.isPackaged) {
    return `--app-id=${appId}`;
  }
  const safePath = options.appPath.replace(/"/g, '\\"');
  return `"${safePath}" --app-id=${appId}`;
}

export class WebAppManager {
  private readonly storagePath: string;
  private readonly iconsDir: string;
  private readonly hooks: WebAppPlatformHooks;
  private items: InstalledWebApp[] = [];
  private readonly listeners = new Set<(apps: InstalledWebApp[]) => void>();

  constructor(options: {
    storagePath: string;
    iconsDir: string;
    hooks: WebAppPlatformHooks;
  }) {
    this.storagePath = options.storagePath;
    this.iconsDir = options.iconsDir;
    this.hooks = options.hooks;
    this.load();
  }

  onChange(listener: (apps: InstalledWebApp[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.list();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.storagePath)) {
        this.items = [];
        return;
      }
      const raw = fs.readFileSync(this.storagePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        this.items = [];
        return;
      }
      const loaded: InstalledWebApp[] = [];
      for (const entry of parsed) {
        if (!entry || typeof entry !== 'object') continue;
        const rec = entry as Partial<InstalledWebApp>;
        if (
          typeof rec.id !== 'string' ||
          !APP_ID_RE.test(rec.id) ||
          typeof rec.name !== 'string' ||
          typeof rec.profileId !== 'string'
        ) {
          continue;
        }
        const urlCheck = validateNavigationUrl(rec.url, {
          allowBareLocalhost: true,
          allowBareDomains: true,
        });
        if (!urlCheck.ok) continue;

        loaded.push({
          id: rec.id,
          name: rec.name.slice(0, 64),
          url: urlCheck.value,
          profileId: rec.profileId,
          iconUrl: typeof rec.iconUrl === 'string' ? rec.iconUrl : null,
          iconDataUrl:
            typeof rec.iconDataUrl === 'string' ? rec.iconDataUrl : null,
          iconPath: typeof rec.iconPath === 'string' ? rec.iconPath : null,
          desktopShortcutPath:
            typeof rec.desktopShortcutPath === 'string'
              ? rec.desktopShortcutPath
              : null,
          startMenuShortcutPath:
            typeof rec.startMenuShortcutPath === 'string'
              ? rec.startMenuShortcutPath
              : null,
          appUserModelId:
            typeof rec.appUserModelId === 'string' && rec.appUserModelId
              ? rec.appUserModelId
              : `com.naveasy.webapp.${rec.id}`,
          createdAt:
            typeof rec.createdAt === 'number' ? rec.createdAt : Date.now(),
          ...(typeof rec.lastOpenedAt === 'number'
            ? { lastOpenedAt: rec.lastOpenedAt }
            : {}),
        });
      }
      this.items = loaded.slice(0, MAX_INSTALLED_APPS);
    } catch {
      this.items = [];
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.storagePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.storagePath,
        JSON.stringify(this.items, null, 2),
        'utf8',
      );
    } catch (err) {
      console.error('[NavEasy] Failed to persist installed web apps:', err);
    }
  }

  list(): InstalledWebApp[] {
    return this.items
      .slice()
      .sort((a, b) => (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt))
      .map((item) => ({ ...item }));
  }

  get(appId: string): InstalledWebApp | null {
    const found = this.items.find((a) => a.id === appId);
    return found ? { ...found } : null;
  }

  markOpened(appId: string): void {
    const found = this.items.find((a) => a.id === appId);
    if (!found) return;
    found.lastOpenedAt = Date.now();
    this.save();
    this.emit();
  }

  private async prepareIcons(
    appId: string,
    label: string,
    url: string,
    profileId: string,
    iconUrl?: string | null,
  ): Promise<{ iconPath: string | null; iconDataUrl: string | null }> {
    let pngBuffer: Buffer | null = null;

    const candidates: string[] = [];
    if (iconUrl && isAllowedNavigationUrl(iconUrl)) {
      candidates.push(iconUrl);
    }
    try {
      const originFavicon = new URL('/favicon.ico', url).toString();
      if (isAllowedNavigationUrl(originFavicon) && !candidates.includes(originFavicon)) {
        candidates.push(originFavicon);
      }
    } catch {
      // Ignore malformed origin
    }

    if (this.hooks.fetchUrlBytes && this.hooks.normalizeImageToPng) {
      for (const candidate of candidates) {
        try {
          const rawBytes = await this.hooks.fetchUrlBytes(
            candidate,
            profileId,
            ICON_FETCH_TIMEOUT_MS,
            MAX_ICON_BYTES,
          );
          if (rawBytes && rawBytes.length > 0) {
            const converted = this.hooks.normalizeImageToPng(rawBytes);
            if (converted && converted.length > 16) {
              pngBuffer = converted;
              break;
            }
          }
        } catch {
          // Try next icon candidate
        }
      }
    }

    if (!pngBuffer && this.hooks.createFallbackIconPng) {
      try {
        pngBuffer = this.hooks.createFallbackIconPng(label);
      } catch {
        pngBuffer = null;
      }
    }

    if (!pngBuffer) {
      return { iconPath: null, iconDataUrl: null };
    }

    let iconPath: string | null = null;
    try {
      if (!fs.existsSync(this.iconsDir)) {
        fs.mkdirSync(this.iconsDir, { recursive: true });
      }
      const icoBuffer = encodePngAsIco(pngBuffer, 64, 64);
      iconPath = path.join(this.iconsDir, `${appId}.ico`);
      fs.writeFileSync(iconPath, icoBuffer);
    } catch {
      iconPath = null;
    }

    const iconDataUrl =
      pngBuffer.length <= 64 * 1024
        ? `data:image/png;base64,${pngBuffer.toString('base64')}`
        : null;

    return { iconPath, iconDataUrl };
  }

  private resolveUniqueShortcutPath(dir: string, baseName: string): string {
    let candidate = path.join(dir, `${baseName}.lnk`);
    if (!fs.existsSync(candidate)) return candidate;
    for (let i = 2; i <= 50; i += 1) {
      candidate = path.join(dir, `${baseName} (${i}).lnk`);
      if (!fs.existsSync(candidate)) return candidate;
    }
    return path.join(dir, `${baseName}-${Date.now()}.lnk`);
  }

  async install(
    input: InstallWebAppInput & { profileId: string },
  ): Promise<InstalledWebApp> {
    if (this.items.length >= MAX_INSTALLED_APPS) {
      throw new Error(
        `Limite máximo de ${MAX_INSTALLED_APPS} apps instalados atingido`,
      );
    }

    const id = `app-${crypto.randomBytes(4).toString('hex')}`;
    const appUserModelId = `com.naveasy.webapp.${id}`;
    const { iconPath, iconDataUrl } = await this.prepareIcons(
      id,
      input.name,
      input.url,
      input.profileId,
      input.iconUrl,
    );

    const safeFileName = sanitizeShortcutFilename(input.name);
    const launchArgs = buildWebAppLaunchArgs(id, {
      isPackaged: this.hooks.isPackaged,
      appPath: this.hooks.appPath,
    });

    const platform = this.hooks.platform ?? process.platform;
    let desktopShortcutPath: string | null = null;
    let startMenuShortcutPath: string | null = null;

    if (platform === 'win32' && this.hooks.writeShortcutLink) {
      const shortcutOpts: ShortcutOptions = {
        target: this.hooks.execPath,
        args: launchArgs,
        description: `${input.name} — ${input.url}`,
        appUserModelId,
        ...(iconPath ? { icon: iconPath, iconIndex: 0 } : {}),
      };

      if (input.createDesktopShortcut !== false && this.hooks.desktopDir) {
        try {
          if (!fs.existsSync(this.hooks.desktopDir)) {
            fs.mkdirSync(this.hooks.desktopDir, { recursive: true });
          }
          const targetLnk = this.resolveUniqueShortcutPath(
            this.hooks.desktopDir,
            safeFileName,
          );
          const ok = this.hooks.writeShortcutLink(
            targetLnk,
            'create',
            shortcutOpts,
          );
          if (ok) desktopShortcutPath = targetLnk;
        } catch {
          // Non-fatal shortcut creation failure
        }
      }

      if (input.createStartMenuShortcut !== false && this.hooks.startMenuDir) {
        try {
          if (!fs.existsSync(this.hooks.startMenuDir)) {
            fs.mkdirSync(this.hooks.startMenuDir, { recursive: true });
          }
          const targetLnk = this.resolveUniqueShortcutPath(
            this.hooks.startMenuDir,
            safeFileName,
          );
          const ok = this.hooks.writeShortcutLink(
            targetLnk,
            'create',
            shortcutOpts,
          );
          if (ok) startMenuShortcutPath = targetLnk;
        } catch {
          // Non-fatal shortcut creation failure
        }
      }
    }

    const record: InstalledWebApp = {
      id,
      name: input.name,
      url: input.url,
      profileId: input.profileId,
      iconUrl: input.iconUrl ?? null,
      iconDataUrl,
      iconPath,
      desktopShortcutPath,
      startMenuShortcutPath,
      appUserModelId,
      createdAt: Date.now(),
    };

    this.items.push(record);
    this.save();
    this.emit();
    return { ...record };
  }

  uninstall(appId: string): boolean {
    const idx = this.items.findIndex((a) => a.id === appId);
    if (idx === -1) return false;
    const [removed] = this.items.splice(idx, 1);

    // Clean up Windows shortcuts & cached .ico file safely
    for (const filePath of [
      removed.desktopShortcutPath,
      removed.startMenuShortcutPath,
      removed.iconPath,
    ]) {
      if (filePath && fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // Ignore file removal error if user already deleted/moved shortcut
        }
      }
    }

    this.save();
    this.emit();
    return true;
  }
}
