import { BrowserWindow, type NativeImage, type Session, type WebContents } from 'electron';
import {
  isAllowedNavigationUrl,
  validateNavigationUrl,
} from '../shared/ipc';
import type {
  RemoteDisplayInfo,
  RemoteInputEvent,
  RemoteParallelFramePayload,
  SearchEngineId,
} from '../shared/types';
import { codeToVirtualKey } from './win32Input';

export const PARALLEL_VIRTUAL_SOURCE_ID = 'parallel:virtual';
export const PARALLEL_VP_PREFIX = 'parallel:vp:';
export const PARALLEL_WEBAPP_PREFIX = 'parallel:webapp:';

const VIRTUAL_WIDTH = 1280;
const VIRTUAL_HEIGHT = 720;
const MIN_FRAME_INTERVAL_MS = 30; // ~33 FPS
const HEARTBEAT_MS = 380;

export function isParallelSourceId(sourceId: string): boolean {
  return (
    sourceId === PARALLEL_VIRTUAL_SOURCE_ID ||
    sourceId.startsWith(PARALLEL_VP_PREFIX) ||
    sourceId.startsWith(PARALLEL_WEBAPP_PREFIX)
  );
}

interface CdpPointerState {
  x: number;
  y: number;
  buttonsMask: number;
  modifiers: number;
  lastClickAt: number;
  lastClickX: number;
  lastClickY: number;
  clickCount: number;
}

interface ActiveSurfaceStream {
  sourceId: string;
  wc: WebContents;
  mode: 'offscreen' | 'subscription';
  lastFrameAt: number;
  encoding: boolean;
  heartbeatTimer: ReturnType<typeof setInterval> | null;
  paintHandler?: (_event: Electron.Event, _dirty: Electron.Rectangle, image: NativeImage) => void;
  cleanup: () => void;
}

export interface RemoteParallelSurfaceHooks {
  getSessionForVirtual: () => Promise<Session>;
  getNativeDesktopUserAgent: () => string;
  getSearchEngine: () => SearchEngineId;
  listOpenTabs: () => Array<{
    viewportId: string;
    title: string;
    url: string;
    width: number;
    height: number;
    wc: WebContents;
  }>;
  listOpenWebApps: () => Array<{
    appId: string;
    name: string;
    url: string;
    wc: WebContents;
  }>;
  onFrame: (frame: RemoteParallelFramePayload) => void;
}

const CDP_BUTTON_NAMES: Record<0 | 1 | 2, 'left' | 'middle' | 'right'> = {
  0: 'left',
  1: 'middle',
  2: 'right',
};

const CDP_BUTTON_BITS: Record<0 | 1 | 2, number> = {
  0: 1,
  1: 4,
  2: 2,
};

function modifierBitForCode(code: string): number {
  if (code === 'AltLeft' || code === 'AltRight') return 1;
  if (code === 'ControlLeft' || code === 'ControlRight') return 2;
  if (code === 'MetaLeft' || code === 'MetaRight') return 4;
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 8;
  return 0;
}

/**
 * Pure helper mapping normalized [0..1] pointer coordinates to CSS pixels inside a target WebContents.
 */
export function mapNormalizedToSurfaceCss(
  nx: number,
  ny: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const cx = Math.max(0, Math.min(1, nx));
  const cy = Math.max(0, Math.min(1, ny));
  return {
    x: Math.round(cx * Math.max(1, width - 1)),
    y: Math.round(cy * Math.max(1, height - 1)),
  };
}

/**
 * Manages zero-interference parallel remote browser surfaces:
 *  - `parallel:virtual`: invisible offscreen Chromium browser (1280x720) in 2nd plane
 *  - `parallel:vp:<id>`: live NavEasy tab/viewport WebContentsView
 *  - `parallel:webapp:<id>`: open standalone Installed Web App window
 *
 * All mouse, drag, scroll, and keyboard events are injected directly via Chromium
 * DevTools Protocol (Input.dispatchMouseEvent / Input.dispatchKeyEvent / Input.insertText)
 * WITHOUT ever moving the host OS cursor or stealing host window focus.
 */
export class RemoteParallelSurfaceManager {
  private readonly hooks: RemoteParallelSurfaceHooks;
  private virtualWin: BrowserWindow | null = null;
  private readonly sessionTargets = new Map<string, string>();
  private readonly activeStreams = new Map<string, ActiveSurfaceStream>();
  private readonly pointerStates = new Map<string, CdpPointerState>();
  private readonly attachedDebuggers = new WeakSet<WebContents>();

  constructor(hooks: RemoteParallelSurfaceHooks) {
    this.hooks = hooks;
  }

  listTargets(): RemoteDisplayInfo[] {
    const virtualUrl =
      this.virtualWin && !this.virtualWin.isDestroyed()
        ? this.virtualWin.webContents.getURL() || 'https://www.google.com'
        : 'https://www.google.com';

    const targets: RemoteDisplayInfo[] = [
      {
        sourceId: PARALLEL_VIRTUAL_SOURCE_ID,
        displayId: 'parallel-virtual',
        name: '⚡ Navegador Paralelo (2º plano · 2º Mouse + Teclado 100% Independentes)',
        primary: false,
        kind: 'virtual-browser',
        url: virtualUrl,
        physX: 0,
        physY: 0,
        physWidth: VIRTUAL_WIDTH,
        physHeight: VIRTUAL_HEIGHT,
        scaleFactor: 1,
      },
    ];

    for (const tab of this.hooks.listOpenTabs()) {
      if (!tab.url || tab.wc.isDestroyed()) continue;
      const shortTitle = (tab.title || tab.url).slice(0, 42);
      targets.push({
        sourceId: `${PARALLEL_VP_PREFIX}${tab.viewportId}`,
        displayId: `vp-${tab.viewportId}`,
        name: `⚡ Aba NavEasy: ${shortTitle}`,
        primary: false,
        kind: 'tab',
        url: tab.url,
        physX: 0,
        physY: 0,
        physWidth: Math.max(320, tab.width || 1280),
        physHeight: Math.max(240, tab.height || 720),
        scaleFactor: 1,
      });
    }

    for (const appItem of this.hooks.listOpenWebApps()) {
      if (appItem.wc.isDestroyed()) continue;
      targets.push({
        sourceId: `${PARALLEL_WEBAPP_PREFIX}${appItem.appId}`,
        displayId: `webapp-${appItem.appId}`,
        name: `⚡ App: ${appItem.name.slice(0, 40)}`,
        primary: false,
        kind: 'webapp',
        url: appItem.url,
        physX: 0,
        physY: 0,
        physWidth: 1280,
        physHeight: 840,
        scaleFactor: 1,
      });
    }

    return targets;
  }

  private async ensureVirtualWindow(): Promise<BrowserWindow> {
    if (this.virtualWin && !this.virtualWin.isDestroyed()) {
      return this.virtualWin;
    }

    const ses = await this.hooks.getSessionForVirtual();
    const nativeUa = this.hooks.getNativeDesktopUserAgent();
    ses.setUserAgent?.(nativeUa);

    const win = new BrowserWindow({
      width: VIRTUAL_WIDTH,
      height: VIRTUAL_HEIGHT,
      show: false,
      title: 'NavEasy Parallel Session',
      webPreferences: {
        session: ses,
        offscreen: true,
        backgroundThrottling: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
      },
    });

    win.webContents.setUserAgent(nativeUa);
    win.webContents.setFrameRate(30);
    win.webContents.on('will-attach-webview', (e) => e.preventDefault());
    win.webContents.on('will-navigate', (e, targetUrl) => {
      if (!isAllowedNavigationUrl(targetUrl)) {
        e.preventDefault();
      }
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isAllowedNavigationUrl(url) && !win.isDestroyed()) {
        void win.loadURL(url).catch(() => {});
      }
      return { action: 'deny' };
    });

    win.on('closed', () => {
      if (this.virtualWin === win) {
        this.virtualWin = null;
      }
    });

    this.virtualWin = win;
    await win.loadURL('https://www.google.com').catch(() => {});
    return win;
  }

  private async resolveWebContents(
    sourceId: string,
    createVirtualIfNeeded: boolean,
  ): Promise<{ wc: WebContents; isOffscreen: boolean } | null> {
    if (sourceId === PARALLEL_VIRTUAL_SOURCE_ID) {
      if (!createVirtualIfNeeded && (!this.virtualWin || this.virtualWin.isDestroyed())) {
        return null;
      }
      const win = await this.ensureVirtualWindow();
      return win.isDestroyed() ? null : { wc: win.webContents, isOffscreen: true };
    }

    if (sourceId.startsWith(PARALLEL_VP_PREFIX)) {
      const vpId = sourceId.slice(PARALLEL_VP_PREFIX.length);
      const found = this.hooks
        .listOpenTabs()
        .find((t) => t.viewportId === vpId);
      if (!found || found.wc.isDestroyed()) return null;
      return { wc: found.wc, isOffscreen: false };
    }

    if (sourceId.startsWith(PARALLEL_WEBAPP_PREFIX)) {
      const appId = sourceId.slice(PARALLEL_WEBAPP_PREFIX.length);
      const found = this.hooks
        .listOpenWebApps()
        .find((a) => a.appId === appId);
      if (!found || found.wc.isDestroyed()) return null;
      return { wc: found.wc, isOffscreen: false };
    }

    return null;
  }

  private async getSurfaceCssSize(
    sourceId: string,
    wc: WebContents,
  ): Promise<{ width: number; height: number }> {
    if (sourceId === PARALLEL_VIRTUAL_SOURCE_ID) {
      return { width: VIRTUAL_WIDTH, height: VIRTUAL_HEIGHT };
    }
    try {
      const dims = (await wc.executeJavaScript(
        '({ w: Math.max(1, window.innerWidth), h: Math.max(1, window.innerHeight) })',
        false,
      )) as { w: number; h: number };
      if (dims && dims.w > 10 && dims.h > 10) {
        return { width: dims.w, height: dims.h };
      }
    } catch {
      // Fallback below
    }
    return { width: VIRTUAL_WIDTH, height: VIRTUAL_HEIGHT };
  }

  private ensureCdpAttached(wc: WebContents): boolean {
    if (wc.isDestroyed()) return false;
    if (wc.debugger.isAttached()) return true;
    try {
      wc.debugger.attach('1.3');
      this.attachedDebuggers.add(wc);
      return true;
    } catch {
      return wc.debugger.isAttached();
    }
  }

  private emitImageFrame(stream: ActiveSurfaceStream, image: NativeImage): void {
    const now = Date.now();
    if (stream.encoding || now - stream.lastFrameAt < MIN_FRAME_INTERVAL_MS) {
      return;
    }
    if (stream.wc.isDestroyed() || image.isEmpty()) return;

    stream.encoding = true;
    stream.lastFrameAt = now;
    try {
      const origSize = image.getSize();
      if (origSize.width < 16 || origSize.height < 16) return;
      const targetImg =
        origSize.width > VIRTUAL_WIDTH
          ? image.resize({ width: VIRTUAL_WIDTH, quality: 'good' })
          : image;
      const size = targetImg.getSize();
      const jpegBuf = targetImg.toJPEG(74);
      this.hooks.onFrame({
        sourceId: stream.sourceId,
        width: size.width,
        height: size.height,
        jpeg: new Uint8Array(
          jpegBuf.buffer,
          jpegBuf.byteOffset,
          jpegBuf.byteLength,
        ),
        url: stream.wc.getURL() || undefined,
        title: stream.wc.getTitle() || undefined,
      });
    } catch {
      // Ignore transient frame encode errors
    } finally {
      stream.encoding = false;
    }
  }

  async startStream(
    sessionId: string,
    sourceId: string,
  ): Promise<{
    ok: boolean;
    width?: number;
    height?: number;
    url?: string;
    title?: string;
  }> {
    this.stopSessionStream(sessionId);

    const resolved = await this.resolveWebContents(sourceId, true);
    if (!resolved) {
      return { ok: false };
    }
    const { wc, isOffscreen } = resolved;
    this.sessionTargets.set(sessionId, sourceId);

    if (!this.activeStreams.has(sourceId)) {
      const stream: ActiveSurfaceStream = {
        sourceId,
        wc,
        mode: isOffscreen ? 'offscreen' : 'subscription',
        lastFrameAt: 0,
        encoding: false,
        heartbeatTimer: null,
        cleanup: () => {},
      };

      if (isOffscreen) {
        const paintHandler = (
          _ev: Electron.Event,
          _dirty: Electron.Rectangle,
          img: NativeImage,
        ) => {
          this.emitImageFrame(stream, img);
        };
        stream.paintHandler = paintHandler;
        wc.on('paint', paintHandler);
        stream.cleanup = () => {
          if (!wc.isDestroyed()) {
            wc.off('paint', paintHandler);
          }
        };
      } else {
        try {
          wc.beginFrameSubscription(false, (img) => {
            this.emitImageFrame(stream, img);
          });
        } catch {
          // Heartbeat capturePage fallback handles it
        }
        stream.cleanup = () => {
          if (!wc.isDestroyed()) {
            try {
              wc.endFrameSubscription();
            } catch {}
          }
        };
      }

      // Gentle heartbeat ensures immediate first frame & updates even on static pages
      stream.heartbeatTimer = setInterval(() => {
        if (wc.isDestroyed()) {
          this.stopStreamBySource(sourceId);
          return;
        }
        if (Date.now() - stream.lastFrameAt >= HEARTBEAT_MS - 40) {
          void wc
            .capturePage()
            .then((img) => {
              this.emitImageFrame(stream, img);
            })
            .catch(() => {});
        }
      }, HEARTBEAT_MS);
      stream.heartbeatTimer.unref();

      this.activeStreams.set(sourceId, stream);
    }

    // Push an immediate first frame so remote video renders without delay
    const active = this.activeStreams.get(sourceId);
    if (active) {
      void wc
        .capturePage()
        .then((img) => {
          active.lastFrameAt = 0;
          this.emitImageFrame(active, img);
        })
        .catch(() => {});
    }

    const size = await this.getSurfaceCssSize(sourceId, wc);
    return {
      ok: true,
      width: size.width,
      height: size.height,
      url: wc.getURL() || undefined,
      title: wc.getTitle() || undefined,
    };
  }

  private stopStreamBySource(sourceId: string): void {
    const stream = this.activeStreams.get(sourceId);
    if (!stream) return;
    this.activeStreams.delete(sourceId);
    if (stream.heartbeatTimer) {
      clearInterval(stream.heartbeatTimer);
      stream.heartbeatTimer = null;
    }
    try {
      stream.cleanup();
    } catch {}
  }

  stopSessionStream(sessionId: string): void {
    const prevSource = this.sessionTargets.get(sessionId);
    if (!prevSource) return;
    this.sessionTargets.delete(sessionId);

    // Keep source streaming only if another active session still watches it
    const stillUsed = Array.from(this.sessionTargets.values()).includes(prevSource);
    if (!stillUsed) {
      this.stopStreamBySource(prevSource);
    }
  }

  async navigate(
    sourceId: string,
    action: { type: 'url'; url: string } | { type: 'back' | 'forward' | 'reload' },
  ): Promise<{ ok: boolean; url?: string }> {
    const resolved = await this.resolveWebContents(
      sourceId,
      sourceId === PARALLEL_VIRTUAL_SOURCE_ID,
    );
    if (!resolved || resolved.wc.isDestroyed()) {
      return { ok: false };
    }
    const { wc } = resolved;

    if (action.type === 'back') {
      if (wc.navigationHistory?.canGoBack()) {
        wc.navigationHistory.goBack();
      } else if (wc.canGoBack()) {
        wc.goBack();
      }
      return { ok: true, url: wc.getURL() };
    }
    if (action.type === 'forward') {
      if (wc.navigationHistory?.canGoForward()) {
        wc.navigationHistory.goForward();
      } else if (wc.canGoForward()) {
        wc.goForward();
      }
      return { ok: true, url: wc.getURL() };
    }
    if (action.type === 'reload') {
      wc.reload();
      return { ok: true, url: wc.getURL() };
    }
    if (action.type !== 'url') {
      return { ok: false };
    }

    const validated = validateNavigationUrl(action.url, {
      allowBareLocalhost: true,
      allowBareDomains: true,
      allowSearchFallback: true,
      searchEngine: this.hooks.getSearchEngine(),
    });
    if (!validated.ok) {
      return { ok: false };
    }
    await wc.loadURL(validated.value).catch(() => {});
    return { ok: true, url: validated.value };
  }

  private getOrCreatePointerState(sourceId: string): CdpPointerState {
    let st = this.pointerStates.get(sourceId);
    if (!st) {
      st = {
        x: 640,
        y: 360,
        buttonsMask: 0,
        modifiers: 0,
        lastClickAt: 0,
        lastClickX: 0,
        lastClickY: 0,
        clickCount: 1,
      };
      this.pointerStates.set(sourceId, st);
    }
    return st;
  }

  async injectInput(
    sourceId: string,
    event: RemoteInputEvent,
  ): Promise<boolean> {
    const resolved = await this.resolveWebContents(sourceId, false);
    if (!resolved || resolved.wc.isDestroyed()) return false;
    const { wc } = resolved;
    if (!this.ensureCdpAttached(wc)) return false;

    const st = this.getOrCreatePointerState(sourceId);

    try {
      switch (event.t) {
        case 'mm': {
          const size = await this.getSurfaceCssSize(sourceId, wc);
          const pos = mapNormalizedToSurfaceCss(
            event.x,
            event.y,
            size.width,
            size.height,
          );
          st.x = pos.x;
          st.y = pos.y;
          await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: st.x,
            y: st.y,
            buttons: st.buttonsMask,
            modifiers: st.modifiers,
          });
          return true;
        }

        case 'md': {
          if (typeof event.x === 'number' && typeof event.y === 'number') {
            const size = await this.getSurfaceCssSize(sourceId, wc);
            const pos = mapNormalizedToSurfaceCss(
              event.x,
              event.y,
              size.width,
              size.height,
            );
            st.x = pos.x;
            st.y = pos.y;
          }
          const now = Date.now();
          const nearPrev =
            Math.abs(st.x - st.lastClickX) <= 8 &&
            Math.abs(st.y - st.lastClickY) <= 8;
          if (now - st.lastClickAt <= 450 && nearPrev) {
            st.clickCount = Math.min(3, st.clickCount + 1);
          } else {
            st.clickCount = 1;
          }
          st.lastClickAt = now;
          st.lastClickX = st.x;
          st.lastClickY = st.y;
          st.buttonsMask |= CDP_BUTTON_BITS[event.b];

          await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mousePressed',
            x: st.x,
            y: st.y,
            button: CDP_BUTTON_NAMES[event.b],
            buttons: st.buttonsMask,
            clickCount: st.clickCount,
            modifiers: st.modifiers,
          });
          return true;
        }

        case 'mu': {
          if (typeof event.x === 'number' && typeof event.y === 'number') {
            const size = await this.getSurfaceCssSize(sourceId, wc);
            const pos = mapNormalizedToSurfaceCss(
              event.x,
              event.y,
              size.width,
              size.height,
            );
            st.x = pos.x;
            st.y = pos.y;
          }
          st.buttonsMask &= ~CDP_BUTTON_BITS[event.b];
          await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x: st.x,
            y: st.y,
            button: CDP_BUTTON_NAMES[event.b],
            buttons: st.buttonsMask,
            clickCount: st.clickCount,
            modifiers: st.modifiers,
          });
          return true;
        }

        case 'wh': {
          await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            x: st.x,
            y: st.y,
            deltaX: Math.max(-1200, Math.min(1200, Math.round(event.dx))),
            deltaY: Math.max(-1200, Math.min(1200, Math.round(event.dy))),
            modifiers: st.modifiers,
          });
          return true;
        }

        case 'rel': {
          st.modifiers = 0;
          return true;
        }

        case 'kd':
        case 'ku': {
          if (event.t === 'kd' && typeof event.mods === 'number') {
            // Keep CDP modifier bitmask in sync with live controller flags
            // event.mods: 1=Shift, 2=Ctrl, 4=Alt, 8=Meta -> CDP: 1=Alt, 2=Ctrl, 4=Meta, 8=Shift
            st.modifiers =
              ((event.mods & 4) ? 1 : 0) |
              ((event.mods & 2) ? 2 : 0) |
              ((event.mods & 8) ? 4 : 0) |
              ((event.mods & 1) ? 8 : 0);
          }
          const modBit = modifierBitForCode(event.code);
          if (modBit) {
            if (event.t === 'kd') st.modifiers |= modBit;
            else st.modifiers &= ~modBit;
          }
          const mapped = codeToVirtualKey(event.code);
          const vk = mapped?.vk ?? 0;
          const keyStr = event.key || event.code;
          const isPrintable =
            event.t === 'kd' &&
            typeof event.key === 'string' &&
            event.key.length === 1 &&
            (st.modifiers & (1 | 2 | 4)) === 0;

          if (event.t === 'kd') {
            await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
              type: isPrintable ? 'keyDown' : 'rawKeyDown',
              code: event.code,
              key: keyStr,
              windowsVirtualKeyCode: vk,
              nativeVirtualKeyCode: vk,
              modifiers: st.modifiers,
              ...(isPrintable
                ? { text: event.key, unmodifiedText: event.key }
                : {}),
            });
          } else {
            await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
              type: 'keyUp',
              code: event.code,
              key: keyStr,
              windowsVirtualKeyCode: vk,
              nativeVirtualKeyCode: vk,
              modifiers: st.modifiers,
            });
          }
          return true;
        }

        case 'txt': {
          if (!event.s) return false;
          await wc.debugger.sendCommand('Input.insertText', {
            text: event.s.slice(0, 1024),
          });
          return true;
        }

        case 'combo': {
          if (event.combo === 'ctrl+c') {
            wc.copy();
            return true;
          }
          if (event.combo === 'ctrl+v') {
            wc.paste();
            return true;
          }
          if (event.combo === 'ctrl+x') {
            wc.cut();
            return true;
          }
          if (event.combo === 'ctrl+a') {
            wc.selectAll();
            return true;
          }
          if (event.combo === 'ctrl+z') {
            wc.undo();
            return true;
          }
          if (event.combo === 'esc') {
            await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
              type: 'rawKeyDown',
              code: 'Escape',
              key: 'Escape',
              windowsVirtualKeyCode: 27,
            });
            await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
              type: 'keyUp',
              code: 'Escape',
              key: 'Escape',
              windowsVirtualKeyCode: 27,
            });
            return true;
          }
          if (event.combo === 'del') {
            await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
              type: 'rawKeyDown',
              code: 'Delete',
              key: 'Delete',
              windowsVirtualKeyCode: 46,
            });
            await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
              type: 'keyUp',
              code: 'Delete',
              key: 'Delete',
              windowsVirtualKeyCode: 46,
            });
            return true;
          }
          return false;
        }

        default:
          return false;
      }
    } catch {
      return false;
    }
  }

  dispose(): void {
    for (const sourceId of Array.from(this.activeStreams.keys())) {
      this.stopStreamBySource(sourceId);
    }
    this.sessionTargets.clear();
    this.pointerStates.clear();

    if (this.virtualWin && !this.virtualWin.isDestroyed()) {
      try {
        if (
          this.attachedDebuggers.has(this.virtualWin.webContents) &&
          this.virtualWin.webContents.debugger.isAttached()
        ) {
          this.virtualWin.webContents.debugger.detach();
        }
      } catch {}
      try {
        this.virtualWin.destroy();
      } catch {}
    }
    this.virtualWin = null;
  }
}
