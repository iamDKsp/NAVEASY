import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildWebAppLaunchArgs,
  createFallbackTileBgra64,
  encodePngAsIco,
  parseAppIdArg,
  sanitizeShortcutFilename,
  WebAppManager,
} from '../src/main/webAppManager';
import { validateInstallWebAppInput } from '../src/shared/ipc';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'naveasy-webapp-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }
});

describe('WebAppManager — Site as App (PWA / Windows shortcuts)', () => {
  it('wraps PNG bytes into a valid Windows ICO binary header', () => {
    const fakePng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x01, 0x02, 0x03, 0x04,
    ]);
    const ico = encodePngAsIco(fakePng, 64, 64);

    expect(ico.length).toBe(22 + fakePng.length);
    expect(ico.readUInt16LE(0)).toBe(0); // reserved
    expect(ico.readUInt16LE(2)).toBe(1); // ICO type
    expect(ico.readUInt16LE(4)).toBe(1); // 1 image
    expect(ico.readUInt8(6)).toBe(64); // width
    expect(ico.readUInt8(7)).toBe(64); // height
    expect(ico.readUInt32LE(14)).toBe(fakePng.length);
    expect(ico.readUInt32LE(18)).toBe(22);
    expect(ico.subarray(22).equals(fakePng)).toBe(true);
  });

  it('sanitizes shortcut filenames against Windows illegal chars & reserved names', () => {
    expect(sanitizeShortcutFilename('Valem: Chat / CRM *2026*?')).toBe(
      'Valem Chat CRM 2026',
    );
    expect(sanitizeShortcutFilename('CON')).toBe('NavEasy App');
    expect(sanitizeShortcutFilename('   ...  ')).toBe('NavEasy App');
    expect(sanitizeShortcutFilename('WhatsApp Web')).toBe('WhatsApp Web');
  });

  it('strictly parses --app-id CLI arguments and rejects traversal/invalid IDs', () => {
    expect(parseAppIdArg(['NavEasy.exe', '--app-id=app-1a2b3c4d'])).toBe(
      'app-1a2b3c4d',
    );
    expect(parseAppIdArg(['NavEasy.exe', '--app-id', 'app-abcd99'])).toBe(
      'app-abcd99',
    );
    expect(parseAppIdArg(['NavEasy.exe', '--app-id=../../etc'])).toBeNull();
    expect(parseAppIdArg(['NavEasy.exe', '--no-splash'])).toBeNull();
  });

  it('generates a 64x64 BGRA fallback Teltech Obsidian tile with white geometric N pixels', () => {
    const bgra = createFallbackTileBgra64();
    expect(bgra.length).toBe(64 * 64 * 4);
    // Corner (0,0) should be transparent outside rounded radius
    expect(bgra[3]).toBe(0);
    // Interior obsidian tile background (x=10, y=32) should be #0A0A0C (BGRA: 0x0C, 0x0A, 0x0A, 0xFF)
    const bgOffset = (32 * 64 + 10) * 4;
    expect(bgra[bgOffset]).toBe(0x0c);
    expect(bgra[bgOffset + 1]).toBe(0x0a);
    expect(bgra[bgOffset + 2]).toBe(0x0a);
    expect(bgra[bgOffset + 3]).toBe(0xff);
    // Center of left stem of 'N' (x=20, y=32) should be opaque white
    const stemOffset = (32 * 64 + 20) * 4;
    expect(bgra[stemOffset]).toBe(255);
    expect(bgra[stemOffset + 1]).toBe(255);
    expect(bgra[stemOffset + 2]).toBe(255);
    expect(bgra[stemOffset + 3]).toBe(255);
  });

  it('validates install payloads strictly and blocks forbidden URL schemes', () => {
    const valid = validateInstallWebAppInput({
      name: '  Valem Chat  ',
      url: 'tecfagchat.up.railway.app',
      profileId: 'default',
      createDesktopShortcut: true,
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.value.name).toBe('Valem Chat');
      expect(valid.value.url).toBe('https://tecfagchat.up.railway.app/');
    }

    const blocked = validateInstallWebAppInput({
      name: 'Evil',
      url: 'file:///C:/Windows/System32/cmd.exe',
    });
    expect(blocked.ok).toBe(false);

    const blockedJs = validateInstallWebAppInput({
      name: 'XSS',
      url: 'javascript:alert(1)',
    });
    expect(blockedJs.ok).toBe(false);
  });

  it('installs, persists, creates Windows shortcuts + .ico, and cleanly uninstalls apps', async () => {
    const root = makeTempDir();
    const storagePath = path.join(root, 'naveasy-apps.json');
    const iconsDir = path.join(root, 'icons');
    const desktopDir = path.join(root, 'Desktop');
    const startMenuDir = path.join(root, 'StartMenu');
    const createdShortcuts: Array<{ shortcutPath: string; args?: string; appUserModelId?: string }> = [];

    const fakePng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x01, 0x02, 0x03, 0x04,
    ]);

    const manager = new WebAppManager({
      storagePath,
      iconsDir,
      hooks: {
        platform: 'win32',
        execPath: 'C:\\NavEasy\\NavEasy.exe',
        appPath: 'C:\\NavEasy',
        isPackaged: true,
        desktopDir,
        startMenuDir,
        createFallbackIconPng: () => fakePng,
        writeShortcutLink: (shortcutPath, _op, opts) => {
          fs.writeFileSync(shortcutPath, JSON.stringify(opts), 'utf8');
          createdShortcuts.push({
            shortcutPath,
            args: opts.args,
            appUserModelId: opts.appUserModelId,
          });
          return true;
        },
      },
    });

    const installed = await manager.install({
      name: 'Valem Chat',
      url: 'https://tecfagchat.up.railway.app/',
      profileId: 'default',
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
    });

    expect(installed.id).toMatch(/^app-[a-f0-9]{8}$/);
    expect(installed.appUserModelId).toBe(`com.naveasy.webapp.${installed.id}`);
    expect(installed.iconPath && fs.existsSync(installed.iconPath)).toBe(true);
    expect(
      installed.desktopShortcutPath && fs.existsSync(installed.desktopShortcutPath),
    ).toBe(true);
    expect(
      installed.startMenuShortcutPath &&
        fs.existsSync(installed.startMenuShortcutPath),
    ).toBe(true);
    expect(createdShortcuts).toHaveLength(2);
    expect(createdShortcuts[0].args).toBe(
      buildWebAppLaunchArgs(installed.id, { isPackaged: true, appPath: 'C:\\NavEasy' }),
    );

    // Reload from disk to verify persistence
    const reloaded = new WebAppManager({
      storagePath,
      iconsDir,
      hooks: {
        platform: 'win32',
        execPath: 'C:\\NavEasy\\NavEasy.exe',
        appPath: 'C:\\NavEasy',
        isPackaged: true,
      },
    });
    expect(reloaded.list()).toHaveLength(1);
    expect(reloaded.get(installed.id)?.name).toBe('Valem Chat');

    // Uninstall should remove JSON entry, .lnk shortcuts, and .ico file
    expect(manager.uninstall(installed.id)).toBe(true);
    expect(manager.list()).toHaveLength(0);
    expect(installed.iconPath && fs.existsSync(installed.iconPath)).toBe(false);
    expect(
      installed.desktopShortcutPath && fs.existsSync(installed.desktopShortcutPath),
    ).toBe(false);
    expect(
      installed.startMenuShortcutPath &&
        fs.existsSync(installed.startMenuShortcutPath),
    ).toBe(false);
  });
});
