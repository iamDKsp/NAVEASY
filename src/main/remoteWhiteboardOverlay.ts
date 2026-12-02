import path from 'node:path';
import { app, BrowserWindow, screen } from 'electron';
import type { RemoteDisplayInfo, RemoteWhiteboardStroke } from '../shared/types';

/**
 * AnyDesk-style transparent click-through Whiteboard overlay on the Host PC.
 * Displays live annotations (pen, arrow, rectangle, fading laser) drawn by the
 * remote technician over the active monitor without blocking host or remote clicks.
 */
export class RemoteWhiteboardOverlay {
  private win: BrowserWindow | null = null;
  private ready = false;
  private activeDisplayId: string | null = null;
  private pendingStrokes: RemoteWhiteboardStroke[] = [];

  private resolveDisplayDipBounds(display?: RemoteDisplayInfo): Electron.Rectangle {
    const displays = screen.getAllDisplays();
    if (display) {
      const matched = displays.find(
        (d) => String(d.id) === String(display.displayId),
      );
      if (matched) return matched.bounds;
    }
    return screen.getPrimaryDisplay().bounds;
  }

  private ensureWindow(bounds: Electron.Rectangle, displayId: string): BrowserWindow | null {
    if (this.win && !this.win.isDestroyed()) {
      if (this.activeDisplayId !== displayId) {
        this.activeDisplayId = displayId;
        try {
          this.win.setBounds(bounds, false);
        } catch {}
      }
      return this.win;
    }

    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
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
      title: 'NavEasy Remote Whiteboard',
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

    const flushPending = () => {
      this.ready = true;
      if (win.isDestroyed()) return;
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
      while (this.pendingStrokes.length > 0) {
        const s = this.pendingStrokes.shift();
        if (s) this.pushStroke(win, s);
      }
    };

    win.once('ready-to-show', flushPending);
    win.webContents.once('did-finish-load', flushPending);

    win.on('closed', () => {
      if (this.win === win) {
        this.win = null;
        this.ready = false;
        this.activeDisplayId = null;
        this.pendingStrokes = [];
      }
    });

    const rendererDevUrl = process.env.ELECTRON_RENDERER_URL;
    if (!app.isPackaged && rendererDevUrl) {
      const devBase = rendererDevUrl.endsWith('/')
        ? rendererDevUrl
        : `${rendererDevUrl}/`;
      void win
        .loadURL(new URL('whiteboard-overlay.html', devBase).toString())
        .catch(() => {});
    } else {
      void win
        .loadFile(path.join(__dirname, '../renderer/whiteboard-overlay.html'))
        .catch(() => {});
    }

    this.win = win;
    this.activeDisplayId = displayId;
    return win;
  }

  private pushStroke(win: BrowserWindow, stroke: RemoteWhiteboardStroke): void {
    if (win.isDestroyed()) return;
    const payload = JSON.stringify(stroke);
    void win.webContents
      .executeJavaScript(`window.__addStroke && window.__addStroke(${payload})`, false)
      .catch(() => {});
  }

  addStroke(stroke: RemoteWhiteboardStroke, display?: RemoteDisplayInfo): void {
    const bounds = this.resolveDisplayDipBounds(display);
    const dispId = display?.displayId || 'primary';
    const win = this.ensureWindow(bounds, dispId);
    if (!win || win.isDestroyed()) return;
    if (!this.ready) {
      if (this.pendingStrokes.length < 64) {
        this.pendingStrokes.push(stroke);
      }
      return;
    }
    if (!win.isVisible()) {
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
    }
    this.pushStroke(win, stroke);
  }

  clear(): void {
    this.pendingStrokes = [];
    if (this.win && !this.win.isDestroyed()) {
      if (this.ready) {
        void this.win.webContents
          .executeJavaScript('window.__clearBoard && window.__clearBoard()', false)
          .catch(() => {});
      }
      try {
        this.win.hide();
      } catch {}
    }
  }

  dispose(): void {
    this.pendingStrokes = [];
    if (this.win && !this.win.isDestroyed()) {
      try {
        this.win.destroy();
      } catch {}
    }
    this.win = null;
    this.ready = false;
    this.activeDisplayId = null;
  }
}
