import path from 'node:path';
import { app, BrowserWindow, screen } from 'electron';

const OVERLAY_WIDTH = 140;
const OVERLAY_HEIGHT = 52;
const HOTSPOT_OFFSET_X = 8;
const HOTSPOT_OFFSET_Y = 8;

/**
 * Floating transparent click-through cursor window that renders a second,
 * independent Cobalt pointer ("Remoto") anywhere across multi-monitor setups
 * without stealing focus or moving the host user's physical mouse.
 */
export class RemoteCursorOverlay {
  private win: BrowserWindow | null = null;
  private ready = false;
  private visible = false;
  private lastMoveAt = 0;
  private hideIdleTimer: ReturnType<typeof setTimeout> | null = null;

  private ensureWindow(): BrowserWindow | null {
    if (this.win && !this.win.isDestroyed()) {
      return this.win;
    }

    const win = new BrowserWindow({
      width: OVERLAY_WIDTH,
      height: OVERLAY_HEIGHT,
      frame: false,
      transparent: true,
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
      paintWhenInitiallyHidden: true,
      title: 'NavEasy Remote Cursor',
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
      },
    });

    win.setIgnoreMouseEvents(true, { forward: false });
    win.setAlwaysOnTop(true, 'screen-saver');
    if (typeof win.setVisibleOnAllWorkspaces === 'function') {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }

    win.webContents.on('will-attach-webview', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());

    win.once('ready-to-show', () => {
      this.ready = true;
    });
    win.webContents.once('did-finish-load', () => {
      this.ready = true;
    });
    win.on('closed', () => {
      if (this.win === win) {
        this.win = null;
        this.ready = false;
        this.visible = false;
      }
    });

    const rendererDevUrl = process.env.ELECTRON_RENDERER_URL;
    if (!app.isPackaged && rendererDevUrl) {
      const devBase = rendererDevUrl.endsWith('/')
        ? rendererDevUrl
        : `${rendererDevUrl}/`;
      void win.loadURL(new URL('cursor-overlay.html', devBase).toString()).catch(() => {});
    } else {
      void win
        .loadFile(path.join(__dirname, '../renderer/cursor-overlay.html'))
        .catch(() => {});
    }

    this.win = win;
    return win;
  }

  private physicalToDip(physX: number, physY: number): { x: number; y: number } {
    if (
      process.platform === 'win32' &&
      typeof screen.screenToDipPoint === 'function'
    ) {
      try {
        return screen.screenToDipPoint({
          x: Math.round(physX),
          y: Math.round(physY),
        });
      } catch {
        // Fallback below
      }
    }
    const primary = screen.getPrimaryDisplay();
    const scale = primary?.scaleFactor || 1;
    return {
      x: Math.round(physX / scale),
      y: Math.round(physY / scale),
    };
  }

  moveToPhysical(physX: number, physY: number): void {
    const now = Date.now();
    if (now - this.lastMoveAt < 8) return;
    this.lastMoveAt = now;

    const win = this.ensureWindow();
    if (!win || win.isDestroyed()) return;

    const dip = this.physicalToDip(physX, physY);
    try {
      // Keep explicit width/height via setBounds to avoid Windows fractional-DPI (125%/150%) drift
      win.setBounds(
        {
          x: Math.round(dip.x - HOTSPOT_OFFSET_X),
          y: Math.round(dip.y - HOTSPOT_OFFSET_Y),
          width: OVERLAY_WIDTH,
          height: OVERLAY_HEIGHT,
        },
        false,
      );
      if (!this.visible && this.ready) {
        win.showInactive();
        win.setAlwaysOnTop(true, 'screen-saver');
        this.visible = true;
      }
    } catch {
      // Ignore transient DWM errors
    }

    if (this.hideIdleTimer) clearTimeout(this.hideIdleTimer);
    this.hideIdleTimer = setTimeout(() => {
      this.hide();
    }, 15_000);
    this.hideIdleTimer.unref();
  }

  pulseClick(): void {
    if (!this.win || this.win.isDestroyed() || !this.ready) return;
    void this.win.webContents
      .executeJavaScript('window.__pulse && window.__pulse()', false)
      .catch(() => {});
  }

  hide(): void {
    if (this.hideIdleTimer) {
      clearTimeout(this.hideIdleTimer);
      this.hideIdleTimer = null;
    }
    if (this.win && !this.win.isDestroyed() && this.visible) {
      try {
        this.win.hide();
      } catch {}
    }
    this.visible = false;
  }

  dispose(): void {
    if (this.hideIdleTimer) {
      clearTimeout(this.hideIdleTimer);
      this.hideIdleTimer = null;
    }
    if (this.win && !this.win.isDestroyed()) {
      try {
        this.win.destroy();
      } catch {}
    }
    this.win = null;
    this.ready = false;
    this.visible = false;
  }
}
