import path from 'node:path';
import { app, BrowserWindow, globalShortcut, screen } from 'electron';

const PRIVACY_ESCAPE_ACCELERATOR = 'CommandOrControl+Alt+Shift+P';

/**
 * AnyDesk-style Privacy Screen (Black Curtain) for the Host PC.
 * Uses Electron's `setContentProtection(true)` (Win32 `WDA_EXCLUDEFROMCAPTURE`)
 * so physical observers at the Host monitor see a solid black privacy curtain,
 * while `desktopCapturer` continues capturing the live desktop underneath cleanly
 * for the remote technician.
 */
export class RemotePrivacyOverlay {
  private windows: BrowserWindow[] = [];
  private active = false;
  private escapeRegistered = false;
  private onEmergencyExit?: () => void;

  setOnEmergencyExit(cb: () => void): void {
    this.onEmergencyExit = cb;
  }

  isActive(): boolean {
    return this.active;
  }

  setEnabled(enabled: boolean): boolean {
    if (enabled === this.active) return this.active;
    if (!enabled) {
      this.hideAll();
      return false;
    }
    this.showAll();
    return this.active;
  }

  private showAll(): void {
    this.hideAll();
    const displays = screen.getAllDisplays();
    const rendererDevUrl = process.env.ELECTRON_RENDERER_URL;

    for (const disp of displays) {
      const { x, y, width, height } = disp.bounds;
      const win = new BrowserWindow({
        x,
        y,
        width,
        height,
        frame: false,
        transparent: false,
        backgroundColor: '#020203',
        hasShadow: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        focusable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        show: false,
        title: 'NavEasy Privacy Screen',
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webSecurity: true,
          allowRunningInsecureContent: false,
          webviewTag: false,
        },
      });

      // Crucial: excludes this curtain from WGC/DXGI desktop capture while keeping it opaque on physical display!
      win.setContentProtection(true);
      win.setIgnoreMouseEvents(true, { forward: false });
      win.setAlwaysOnTop(true, 'screen-saver');
      if (typeof win.setVisibleOnAllWorkspaces === 'function') {
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }

      win.webContents.on('will-attach-webview', (e) => e.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (e) => e.preventDefault());

      win.once('ready-to-show', () => {
        if (!win.isDestroyed() && this.active) {
          win.showInactive();
          win.setAlwaysOnTop(true, 'screen-saver');
        }
      });

      if (!app.isPackaged && rendererDevUrl) {
        const devBase = rendererDevUrl.endsWith('/')
          ? rendererDevUrl
          : `${rendererDevUrl}/`;
        void win
          .loadURL(new URL('privacy-overlay.html', devBase).toString())
          .catch(() => {});
      } else {
        void win
          .loadFile(path.join(__dirname, '../renderer/privacy-overlay.html'))
          .catch(() => {});
      }

      this.windows.push(win);
    }

    this.active = true;

    try {
      if (!this.escapeRegistered) {
        this.escapeRegistered = globalShortcut.register(
          PRIVACY_ESCAPE_ACCELERATOR,
          () => {
            this.hideAll();
            this.onEmergencyExit?.();
          },
        );
      }
    } catch {
      this.escapeRegistered = false;
    }
  }

  hideAll(): void {
    this.active = false;
    if (this.escapeRegistered) {
      try {
        globalShortcut.unregister(PRIVACY_ESCAPE_ACCELERATOR);
      } catch {}
      this.escapeRegistered = false;
    }
    const existing = this.windows.splice(0, this.windows.length);
    for (const win of existing) {
      if (!win.isDestroyed()) {
        try {
          win.destroy();
        } catch {}
      }
    }
  }

  dispose(): void {
    this.hideAll();
  }
}
