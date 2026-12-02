import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AppUpdateManager,
  formatUpdaterError,
  normalizeReleaseNotes,
  shouldEnableAutoUpdater,
  type ElectronAutoUpdaterLike,
} from '../src/main/autoUpdater';
import type { AppUpdateState } from '../src/shared/types';

class FakeAutoUpdater extends EventEmitter implements ElectronAutoUpdaterLike {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  autoRunAppAfterInstall = false;
  allowPrerelease = true;
  allowDowngrade = true;
  disableWebInstaller = false;
  logger = null;

  checkForUpdates = vi.fn(async () => ({ updateInfo: { version: '0.2.0' } }));
  downloadUpdate = vi.fn(async () => ['NavEasy-0.2.0-win-x64.exe']);
  quitAndInstall = vi.fn();
}

describe('Auto-Updater Helpers & AppUpdateManager', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('enables auto-updater only for packaged builds unless explicitly disabled via env', () => {
    expect(shouldEnableAutoUpdater(false, {})).toBe(false);
    expect(shouldEnableAutoUpdater(true, {})).toBe(true);
    expect(
      shouldEnableAutoUpdater(true, { NAVEASY_DISABLE_AUTO_UPDATE: '1' }),
    ).toBe(false);
    expect(
      shouldEnableAutoUpdater(true, { NAVEASY_DISABLE_AUTO_UPDATE: 'true' }),
    ).toBe(false);
  });

  it('sanitizes HTML and array release notes cleanly without leaking tags', () => {
    expect(normalizeReleaseNotes(null)).toBeNull();
    expect(normalizeReleaseNotes('   ')).toBeNull();
    expect(
      normalizeReleaseNotes(
        '<h2>Novidades</h2><p>Auto-update &amp; <b>melhorias</b></p><br/><li>Item 1</li>',
      ),
    ).toBe('Novidades\nAuto-update & melhorias\n\nItem 1');

    expect(
      normalizeReleaseNotes([
        { version: '0.2.0', note: '<p>Corrige layout</p>' },
        { version: '0.1.1', note: 'Ajuste menor' },
      ]),
    ).toBe('v0.2.0: Corrige layout\n\nv0.1.1: Ajuste menor');

    const longText = normalizeReleaseNotes('a'.repeat(1500));
    expect(longText).not.toBeNull();
    expect(longText!.length).toBeLessThanOrEqual(1200);
    expect(longText!.endsWith('…')).toBe(true);
  });

  it('formats common GitHub Releases and network errors into friendly messages', () => {
    expect(
      formatUpdaterError(new Error('No published versions on GitHub')),
    ).toContain('Nenhuma versão publicada ainda');
    expect(
      formatUpdaterError(new Error('HttpError: 404 Cannot find latest.yml')),
    ).toContain('Nenhuma versão publicada ainda');
    expect(
      formatUpdaterError(new Error('net::ERR_INTERNET_DISCONNECTED')),
    ).toContain('Sem conexão com a internet');
    expect(
      formatUpdaterError(new Error('sha512 checksum mismatch')),
    ).toContain('SHA-512');
    expect(
      formatUpdaterError(new Error('ENOENT: no such file app-update.yml')),
    ).toContain('app-update.yml');
  });

  it('stays unsupported in unpackaged dev mode and never calls the underlying adapter', async () => {
    const adapter = new FakeAutoUpdater();
    const manager = new AppUpdateManager({
      currentVersion: '0.1.0',
      isPackaged: false,
      adapter,
    });

    expect(manager.getState()).toMatchObject({
      status: 'unsupported',
      currentVersion: '0.1.0',
      isPackaged: false,
    });

    await manager.checkForUpdates({ manual: true });
    expect(adapter.checkForUpdates).not.toHaveBeenCalled();
    expect(manager.installAndRestart()).toEqual({ ok: false });
    manager.dispose();
  });

  it('tracks full update lifecycle (checking -> available -> downloading -> downloaded -> quitAndInstall)', async () => {
    const adapter = new FakeAutoUpdater();
    const onBeforeQuit = vi.fn();
    let clock = 1000;

    const manager = new AppUpdateManager({
      currentVersion: '0.1.0',
      isPackaged: true,
      adapter,
      onBeforeQuitForInstall: onBeforeQuit,
      now: () => clock,
    });

    // Configures safe production defaults on the adapter (manual-triggered download for update UI)
    expect(adapter.autoDownload).toBe(false);
    expect(adapter.autoInstallOnAppQuit).toBe(true);
    expect(adapter.autoRunAppAfterInstall).toBe(true);
    expect(adapter.allowPrerelease).toBe(false);
    expect(adapter.allowDowngrade).toBe(false);
    expect(adapter.disableWebInstaller).toBe(true);

    const history: AppUpdateState['status'][] = [];
    const unsub = manager.onChange((s) => history.push(s.status));

    await manager.checkForUpdates({ manual: true });
    expect(adapter.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(manager.getState().status).toBe('checking');

    // Duplicate check while already checking is ignored
    await manager.checkForUpdates({ manual: true });
    expect(adapter.checkForUpdates).toHaveBeenCalledTimes(1);

    adapter.emit('update-available', {
      version: '0.2.0',
      releaseName: 'NavEasy 0.2.0',
      releaseDate: '2026-12-01T18:00:00.000Z',
      releaseNotes: '<p>Auto-update pronto!</p>',
      files: [{ url: 'NavEasy-0.2.0-win-x64.exe', size: 122_457_415 }],
    });
    expect(manager.getState()).toMatchObject({
      status: 'available',
      availableVersion: '0.2.0',
      releaseName: 'NavEasy 0.2.0',
      releaseNotes: 'Auto-update pronto!',
      downloadPercent: 0,
      totalBytes: 122_457_415,
    });

    // User clicks "Atualizar agora" -> explicit downloadUpdate starts downloading
    const dlRes = await manager.downloadUpdate();
    expect(dlRes).toEqual({ ok: true });
    expect(adapter.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(manager.getState().status).toBe('downloading');

    // Progress updates emit first event, throttle tiny rapid steps, and emit >=2% jumps
    clock = 1100;
    adapter.emit('download-progress', {
      percent: 12.4,
      bytesPerSecond: 2_500_000,
      transferred: 12_000_000,
      total: 100_000_000,
    });
    expect(manager.getState()).toMatchObject({
      status: 'downloading',
      downloadPercent: 12,
      bytesPerSecond: 2_500_000,
    });

    const countBeforeThrottled = history.length;
    clock = 1150;
    adapter.emit('download-progress', { percent: 13 });
    expect(history.length).toBe(countBeforeThrottled);

    clock = 1500;
    adapter.emit('download-progress', { percent: 55.6 });
    expect(manager.getState().downloadPercent).toBe(56);

    // Cannot install before download completes
    expect(manager.installAndRestart()).toEqual({ ok: false });

    adapter.emit('update-downloaded', {
      version: '0.2.0',
      releaseName: 'NavEasy 0.2.0',
    });
    expect(manager.getState()).toMatchObject({
      status: 'downloaded',
      availableVersion: '0.2.0',
      downloadPercent: 100,
    });

    // Install triggers cleanup callback and silent NSIS upgrade + auto relaunch
    expect(manager.installAndRestart()).toEqual({ ok: true });
    expect(onBeforeQuit).toHaveBeenCalledTimes(1);
    expect(adapter.quitAndInstall).toHaveBeenCalledWith(true, true);

    expect(history).toContain('checking');
    expect(history).toContain('available');
    expect(history).toContain('downloading');
    expect(history).toContain('downloaded');

    unsub();
    manager.dispose();
  });

  it('distinguishes manual checks from silent background checks on not-available and error', async () => {
    const adapter = new FakeAutoUpdater();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const manager = new AppUpdateManager({
      currentVersion: '0.1.0',
      isPackaged: true,
      adapter,
    });

    // Background check error -> quietly returns to idle without scary UI error
    adapter.checkForUpdates.mockRejectedValueOnce(
      new Error('net::ERR_INTERNET_DISCONNECTED'),
    );
    await manager.checkForUpdates({ manual: false });
    expect(manager.getState()).toMatchObject({
      status: 'idle',
      error: null,
    });
    expect(warnSpy).toHaveBeenCalled();

    // Manual check error -> surfaces clean translated error to user
    adapter.checkForUpdates.mockRejectedValueOnce(
      new Error('No published versions on GitHub'),
    );
    await manager.checkForUpdates({ manual: true });
    expect(manager.getState().status).toBe('error');
    expect(manager.getState().error).toContain('Nenhuma versão publicada ainda');

    // Manual check when up to date -> reports 'not-available'
    adapter.checkForUpdates.mockResolvedValueOnce({ updateInfo: { version: '0.1.0' } });
    await manager.checkForUpdates({ manual: true });
    adapter.emit('update-not-available', { version: '0.1.0' });
    expect(manager.getState().status).toBe('not-available');

    // Background check when up to date -> stays quietly 'idle'
    adapter.checkForUpdates.mockResolvedValueOnce({ updateInfo: { version: '0.1.0' } });
    await manager.checkForUpdates({ manual: false });
    adapter.emit('update-not-available', { version: '0.1.0' });
    expect(manager.getState().status).toBe('idle');

    manager.dispose();
  });

  it('runs scheduled background checks and cleans up timers on dispose', async () => {
    vi.useFakeTimers();
    const adapter = new FakeAutoUpdater();
    const manager = new AppUpdateManager({
      currentVersion: '0.1.0',
      isPackaged: true,
      adapter,
    });

    manager.startScheduledChecks({ initialDelayMs: 5_000, intervalMs: 60_000 });
    expect(adapter.checkForUpdates).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(adapter.checkForUpdates).toHaveBeenCalledTimes(1);
    adapter.emit('update-not-available', { version: '0.1.0' });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(adapter.checkForUpdates).toHaveBeenCalledTimes(2);
    adapter.emit('update-not-available', { version: '0.1.0' });

    manager.dispose();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(adapter.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('surfaces downloadUpdate errors while preserving availableVersion for retry', async () => {
    const adapter = new FakeAutoUpdater();
    const manager = new AppUpdateManager({
      currentVersion: '0.2.0',
      isPackaged: true,
      adapter,
    });

    await manager.checkForUpdates({ manual: false });
    adapter.emit('update-available', {
      version: '0.3.0',
      releaseName: 'NavEasy 0.3.0',
    });

    adapter.downloadUpdate.mockRejectedValueOnce(
      new Error('sha512 checksum mismatch'),
    );
    const failed = await manager.downloadUpdate();
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('SHA-512');
    expect(manager.getState()).toMatchObject({
      status: 'error',
      availableVersion: '0.3.0',
    });

    const retried = await manager.downloadUpdate();
    expect(retried).toEqual({ ok: true });
    expect(manager.getState().status).toBe('downloading');

    manager.dispose();
  });
});
