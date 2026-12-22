#!/usr/bin/env node
// Official NavEasy v2.3 E2E Smoke, Latency, Everyday Browsing & Visual Layout Verification Runner (`npm run test:e2e`).
// Launches the real Electron 45 binary against the built production bundles (`out/`)
// and two local HTTP servers (cross-origin!) to verify:
// 1. Frameless integrated Opera-style Titlebar + TabBar (window controls, drag region, IPC windowState)
// 2. Zero-latency instant tab creation (`createTab < 300ms`) & close (`closeTab < 200ms`)
// 3. Zero-cutoff exact-aspect-ratio layout & 4-border pixel-edge check on Fluid Desktop,
//    Side-by-Side Desktop (1440x900) + Mobile (390x844), and cross-origin zoom persistence
// 4. URL scheme allowlist + smart address-bar normalization (bare IPv4, missing // typo)
// 5. Per-viewport multi-profile isolation (persist: vs temp:, zero cookie leakage)
// 6. CDP Fetch Auto-CORS + OPTIONS 204 mock interception & JSON disk persistence
// 7. Unified Console capture & Security Audit (localhost awareness + API CORS findings)
// 8. Real multi-tab lifecycle (create, switch, duplicate, target="_blank" -> new tab, close-last-tab recovery)
// 9. v2.3 Everyday Browsing: Start Page search box + multi-search engine persistence,
//    native Chromium Desktop User-Agent (zero Electron/naveasy tokens), live Omnibox autocomplete,
//    profile-isolated History (persist: on disk vs temp: strictly RAM-only), and real will-download Manager

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const MAIN_BUNDLE = path.join(PROJECT_ROOT, 'out', 'main', 'index.js');

if (!fs.existsSync(MAIN_BUNDLE)) {
  console.error(
    `[e2e-smoke] Missing built main bundle at ${MAIN_BUNDLE}. Run "npm run build" first.`,
  );
  process.exit(1);
}

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
if (typeof electronBinary !== 'string' || !fs.existsSync(electronBinary)) {
  console.error('[e2e-smoke] Could not resolve Electron binary path.');
  process.exit(1);
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'naveasy-e2e-'));
const tempUserData = path.join(tempRoot, 'userData');
const tempDownloads = path.join(tempRoot, 'downloads');
fs.mkdirSync(tempDownloads, { recursive: true });
const resultFile = path.join(tempRoot, 'result.json');
const harnessFile = path.join(tempRoot, 'harness.cjs');

const harnessSource = `'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const PROJECT_ROOT = ${JSON.stringify(PROJECT_ROOT)};
const USER_DATA = ${JSON.stringify(tempUserData)};
const DOWNLOADS_DIR = ${JSON.stringify(tempDownloads)};
const RESULT_FILE = ${JSON.stringify(resultFile)};

app.setPath('userData', USER_DATA);
app.setPath('downloads', DOWNLOADS_DIR);

let mockEndpointHitOnServer = 0;
let mockOptionsHitOnServer = 0;

const LAYOUT_PROBE_HTML = \`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>LAYOUT_PROBE</title>
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #101018;
      }
      #frame {
        box-sizing: border-box;
        width: 100vw;
        height: 100vh;
        border: 10px solid #00ff00;
        background: #101018;
      }
    </style>
  </head>
  <body><div id="frame"></div></body>
</html>\`;

function startPrimaryServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];

      if (urlPath === '/layout-probe') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(LAYOUT_PROBE_HTML);
        return;
      }

      if (urlPath === '/blank-opener') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(\`<!doctype html><html><head><title>Blank Opener</title></head><body><a id="open-link" href="/blank-target" target="_blank">Open Blank</a></body></html>\`);
        return;
      }

      if (urlPath === '/blank-target') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(\`<!doctype html><html><head><title>Blank Target Opened</title></head><body>Opened in new tab</body></html>\`);
        return;
      }

      if (urlPath === '/default-only-page') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(\`<!doctype html><html><head><title>Default Secret Page</title></head><body>default-history-marker</body></html>\`);
        return;
      }

      if (urlPath === '/ephemeral-only-page') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(\`<!doctype html><html><head><title>Ephemeral Secret Page</title></head><body>ephemeral-history-marker</body></html>\`);
        return;
      }

      if (urlPath === '/download-test') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="naveasy-test.txt"',
        });
        res.end('NavEasy v2.3 download OK');
        return;
      }

      if (urlPath === '/login-test') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(\`<!doctype html>
<html>
  <head><title>Login Test</title></head>
  <body>
    <form id="login-form" action="/login-ok" method="GET">
      <input id="user" name="email" type="email" autocomplete="username" />
      <input id="pass" name="password" type="password" autocomplete="current-password" />
      <button id="submit-btn" type="submit">Entrar</button>
    </form>
  </body>
</html>\`);
        return;
      }

      if (urlPath === '/login-ok') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(\`<!doctype html><html><head><title>Logged In</title></head><body>OK</body></html>\`);
        return;
      }

      if (urlPath === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; connect-src *; frame-ancestors 'none'",
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'strict-origin-when-cross-origin',
          'X-Powered-By': 'Express/4.19.2',
          'Set-Cookie': 'sid=smoke123; HttpOnly; SameSite=Lax',
        });
        res.end(\`<!doctype html>
<html>
  <head><title>Smoke Origin</title></head>
  <body>
    <div id="status">loading</div>
    <script>
      console.error('NAVEASY_SMOKE_CONSOLE_ERR');
      Promise.all([
        fetch('/api/real').then(r => r.json()),
        fetch('/api/bad-cors').then(r => r.json()),
        fetch('/api/mock-me', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Trigger-Preflight': '1' },
          body: JSON.stringify({ ping: true })
        }).then(async r => ({ status: r.status, cors: r.headers.get('access-control-allow-origin'), body: await r.json() })),
        fetch('/api/mock-me', {
          method: 'OPTIONS',
          headers: { 'Origin': 'https://client.example.test', 'Access-Control-Request-Method': 'POST' }
        }).then(r => ({ status: r.status, cors: r.headers.get('access-control-allow-origin') }))
      ]).then(([realData, badCorsData, mockPost, mockOpt]) => {
        document.getElementById('status').textContent = JSON.stringify({ realData, badCorsData, mockPost, mockOpt });
        const ok = Boolean(
          realData && realData.real === true &&
          mockPost && mockPost.status === 200 && mockPost.body && mockPost.body.mockedByCdp === true &&
          mockOpt && mockOpt.status === 204
        );
        document.title = 'DONE:' + ok;
      }).catch(err => {
        document.title = 'ERR:' + String(err);
      });
    </script>
  </body>
</html>\`);
        return;
      }

      if (urlPath === '/echo-cookies') {
        const cookieHeader = req.headers.cookie || '';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(\`<!doctype html><html><head><title>COOKIES:\${cookieHeader}</title></head><body>\${cookieHeader}</body></html>\`);
        return;
      }

      if (urlPath === '/api/real') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ real: true }));
        return;
      }

      if (urlPath === '/api/bad-cors') {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Credentials': 'true',
        });
        res.end(JSON.stringify({ risky: true }));
        return;
      }

      if (urlPath === '/api/mock-me') {
        if (req.method === 'OPTIONS') {
          mockOptionsHitOnServer += 1;
        } else {
          mockEndpointHitOnServer += 1;
        }
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ mockedByCdp: false, error: 'server-hit' }));
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });

    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function startSecondaryOriginServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/layout-probe') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(LAYOUT_PROBE_HTML);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('origin-2');
    });

    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function isSplashWin(w) {
  try {
    if (w.isDestroyed()) return false;
    const title = w.getTitle() || '';
    const url = w.webContents ? w.webContents.getURL() || '' : '';
    return title === 'NavEasy Splash' || url.includes('splash.html');
  } catch {
    return false;
  }
}

function waitForMainWindow(timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    let sawSplash = false;
    const poll = () => {
      const wins = BrowserWindow.getAllWindows();
      if (wins.some((w) => isSplashWin(w))) {
        sawSplash = true;
      }
      const mainWin = wins.find((w) => !isSplashWin(w));
      if (mainWin) {
        resolve({ win: mainWin, sawSplash });
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error('Timed out waiting for main BrowserWindow'));
        return;
      }
      setTimeout(poll, 30);
    };
    poll();
  });
}

async function waitForSplashTransition(mainWin, timeoutMs = 7500) {
  const deadline = Date.now() + timeoutMs;
  let sawSplash = BrowserWindow.getAllWindows().some((w) => isSplashWin(w));
  let firstVisibleAt = null;
  let lastVisibleAt = null;
  let sawPlayingClass = false;
  while (Date.now() < deadline) {
    const splashWin = BrowserWindow.getAllWindows().find((w) => isSplashWin(w));
    const hasSplash = Boolean(splashWin);
    if (hasSplash) {
      sawSplash = true;
      if (splashWin.isVisible()) {
        const now = Date.now();
        if (firstVisibleAt === null) firstVisibleAt = now;
        lastVisibleAt = now;
        if (!sawPlayingClass) {
          try {
            sawPlayingClass = await splashWin.webContents.executeJavaScript(
              \`Boolean(document.getElementById('splash-stage')?.classList.contains('is-playing'))\`,
            );
          } catch {}
        }
      }
    }
    if (mainWin.isVisible() && !hasSplash) {
      const splashVisibleMs =
        firstVisibleAt !== null && lastVisibleAt !== null
          ? Math.max(0, lastVisibleAt - firstVisibleAt)
          : 0;
      return {
        sawSplash,
        sawPlayingClass,
        splashVisibleMs,
        mainVisible: true,
        splashClosed: true,
      };
    }
    await sleep(60);
  }
  const splashVisibleMs =
    firstVisibleAt !== null && lastVisibleAt !== null
      ? Math.max(0, lastVisibleAt - firstVisibleAt)
      : 0;
  return {
    sawSplash,
    sawPlayingClass,
    splashVisibleMs,
    mainVisible: mainWin.isVisible(),
    splashClosed: !BrowserWindow.getAllWindows().some((w) => isSplashWin(w)),
  };
}

function waitForFinishLoad(wc, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    if (!wc.isLoading() && wc.getURL()) {
      resolve();
      return;
    }
    const timer = setTimeout(() => reject(new Error('Timed out waiting for did-finish-load')), timeoutMs);
    wc.once('did-finish-load', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isGreenEdgePixel(bitmap, w, h, x, y) {
  const cx = Math.max(0, Math.min(w - 1, Math.round(x)));
  const cy = Math.max(0, Math.min(h - 1, Math.round(y)));
  const offset = (cy * w + cx) * 4;
  // Electron NativeImage.toBitmap() is BGRA on Windows/macOS/Linux
  const b = bitmap[offset];
  const g = bitmap[offset + 1];
  const r = bitmap[offset + 2];
  return g >= 160 && g > r + 60 && g > b + 60;
}

async function inspectAttachedView(view, winContentBounds) {
  const bounds = view.getBounds();
  const wc = view.webContents;
  const zoomFactor = Number(wc.getZoomFactor().toFixed(4));
  const url = wc.getURL();
  const dom = await wc.executeJavaScript(\`(() => {
    const frame = document.getElementById('frame');
    const rect = frame ? frame.getBoundingClientRect() : null;
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      dpr: window.devicePixelRatio,
      userAgent: navigator.userAgent,
      mq480: window.matchMedia('(max-width: 480px)').matches,
      mq900: window.matchMedia('(max-width: 900px)').matches,
      frameW: rect ? Math.round(rect.width) : 0,
      frameH: rect ? Math.round(rect.height) : 0,
    };
  })()\`);

  const img = await wc.capturePage();
  const size = img.getSize();
  const bitmap = img.toBitmap();
  const edges = { top: false, bottom: false, left: false, right: false };
  if (size.width >= 20 && size.height >= 20 && bitmap.length >= size.width * size.height * 4) {
    // Check 1..4px inward on all 4 edges for the #00ff00 full-viewport border
    for (let d = 1; d <= 4; d++) {
      if (isGreenEdgePixel(bitmap, size.width, size.height, size.width / 2, d)) edges.top = true;
      if (isGreenEdgePixel(bitmap, size.width, size.height, size.width / 2, size.height - 1 - d)) edges.bottom = true;
      if (isGreenEdgePixel(bitmap, size.width, size.height, d, size.height / 2)) edges.left = true;
      if (isGreenEdgePixel(bitmap, size.width, size.height, size.width - 1 - d, size.height / 2)) edges.right = true;
    }
  }

  const fitsWindow =
    bounds.x >= 0 &&
    bounds.y >= 0 &&
    bounds.x + bounds.width <= winContentBounds.width + 2 &&
    bounds.y + bounds.height <= winContentBounds.height + 2;

  return {
    url,
    bounds,
    zoomFactor,
    captureSize: size,
    allFourBordersVisible: edges.top && edges.bottom && edges.left && edges.right,
    edges,
    fitsWindow,
    ...dom,
  };
}

const launchStarted = Date.now();
require(path.join(PROJECT_ROOT, 'out', 'main', 'index.js'));

let currentStage = 'startup';
const hardTimeout = setTimeout(() => {
  fs.writeFileSync(
    RESULT_FILE,
    JSON.stringify({ pass: false, error: \`Global timeout after 60s at stage: \${currentStage}\` }, null, 2),
  );
  app.exit(1);
}, 60000);
hardTimeout.unref();

app.whenReady().then(async () => {
  currentStage = 'servers';
  const [{ server: server1, port: port1 }, { server: server2, port: port2 }] =
    await Promise.all([startPrimaryServer(), startSecondaryOriginServer()]);

  const baseUrl = \`http://127.0.0.1:\${port1}/\`;
  const layoutProbeUrl1 = \`http://127.0.0.1:\${port1}/layout-probe\`;
  const layoutProbeUrl2 = \`http://127.0.0.1:\${port2}/layout-probe\`;
  const echoCookiesUrl = \`http://127.0.0.1:\${port1}/echo-cookies\`;
  const bareLoopbackUrl = \`127.0.0.1:\${port1}/api/real\`;
  const typoLoopbackUrl = \`http:127.0.0.1:\${port1}/echo-cookies\`;
  const blankOpenerUrl = \`http://127.0.0.1:\${port1}/blank-opener\`;
  const blankTargetUrl = \`http://127.0.0.1:\${port1}/blank-target\`;
  const defaultOnlyPageUrl = \`http://127.0.0.1:\${port1}/default-only-page\`;
  const ephemeralOnlyPageUrl = \`http://127.0.0.1:\${port1}/ephemeral-only-page\`;
  const downloadTestUrl = \`http://127.0.0.1:\${port1}/download-test\`;
  const loginTestUrl = \`http://127.0.0.1:\${port1}/login-test\`;

  try {
    currentStage = 'wait-main-window';
    const { win, sawSplash: sawSplashEarly } = await waitForMainWindow(10000);
    currentStage = 'wait-splash';
    const splashCheck = await waitForSplashTransition(win, 7500);
    splashCheck.sawSplash = splashCheck.sawSplash || sawSplashEarly;
    currentStage = 'wait-finish-load';
    await waitForFinishLoad(win.webContents, 10000);
    const loadMs = Date.now() - launchStarted;
    await sleep(300);

    // Verify frameless window chrome geometry (titleBarStyle: 'hidden' -> content height ~ window height!)
    const outerWinBounds = win.getBounds();
    const innerContentBounds = win.getContentBounds();
    const framelessHeightDelta = Math.abs(outerWinBounds.height - innerContentBounds.height);

    // =========================================================================
    // PHASE 1: Frameless Titlebar + Instant Empty Tab Latency + Fluid Desktop
    // =========================================================================
    currentStage = 'phase1-bootInfo';
    const bootInfo = await win.webContents.executeJavaScript(\`(async () => {
      const title = document.title;
      const rootEl = document.getElementById('root');
      const rootLen = rootEl ? rootEl.innerHTML.length : 0;
      const hasBridge = typeof window.naveasy === 'object' && window.naveasy !== null;
      if (!hasBridge) throw new Error('window.naveasy bridge missing');

      const initialState = await window.naveasy.getInitialState();
      const windowState = await window.naveasy.getWindowState();
      const tabElementsCount = document.querySelectorAll('[role="tab"]').length;

      // Frameless integrated titlebar, splash brand menu & v2.3 Start Page / TopBar checks
      const hasBrandMenuBtn = Boolean(document.querySelector('[data-brand-menu-trigger="true"]'));
      const hasMinBtn = Boolean(document.querySelector('[data-window-control="minimize"]'));
      const hasMaxBtn = Boolean(document.querySelector('[data-window-control="maximize"]'));
      const hasCloseBtn = Boolean(document.querySelector('[data-window-control="close"]'));
      const hasCreateTabBtn = Boolean(document.querySelector('[data-tab-action="create"]'));
      const hasStartSearchForm = Boolean(document.querySelector('[data-start-search-form="true"]'));
      const hasStartSearchInput = Boolean(document.querySelector('[data-start-search-input="true"]'));
      const hasHistoryActionBtn = Boolean(document.querySelector('[data-topbar-action="history"]'));
      const hasDownloadsActionBtn = Boolean(document.querySelector('[data-topbar-action="downloads"]'));
      const dragEl = document.querySelector('.app-drag-region');
      const dragRegionStyle = dragEl
        ? window.getComputedStyle(dragEl).getPropertyValue('-webkit-app-region').trim()
        : '';

      // Preferences & Theme (Dark B / Light D) persistence round-trip
      const hasThemeToggleBtn = Boolean(document.querySelector('[data-theme-toggle="true"]'));
      const initialPrefs = initialState.preferences || null;
      const updatedPrefs = await window.naveasy.updatePreferences({ splashSound: false, theme: 'light' });
      await new Promise((r) => setTimeout(r, 60));
      const domThemeAfterLight = document.documentElement.dataset.theme;
      const restoredPrefs = await window.naveasy.updatePreferences({ splashSound: true, theme: 'dark' });
      await new Promise((r) => setTimeout(r, 60));
      const domThemeAfterDark = document.documentElement.dataset.theme;

      // Discreet Top-Menu Collapse (Focus Mode) round-trip
      const chromeToggleBtn = document.querySelector('[data-chrome-toggle="true"]');
      const chromeShellEl = document.querySelector('[data-chrome-shell="true"]');
      const chromeExpandedHeight = chromeShellEl ? Math.round(chromeShellEl.getBoundingClientRect().height) : 0;
      let chromeCollapsedAttr = null;
      let chromeCollapsedHeight = -1;
      let chromeToggleVisibleWhenCollapsed = false;
      let chromeRestoredAttr = null;
      let chromeRestoredHeight = 0;
      if (chromeToggleBtn && chromeShellEl) {
        chromeToggleBtn.click();
        await new Promise((r) => setTimeout(r, 320));
        chromeCollapsedAttr = chromeShellEl.getAttribute('data-chrome-collapsed');
        chromeCollapsedHeight = Math.round(chromeShellEl.getBoundingClientRect().height);
        chromeToggleVisibleWhenCollapsed = chromeToggleBtn.getBoundingClientRect().height >= 10;
        chromeToggleBtn.click();
        await new Promise((r) => setTimeout(r, 320));
        chromeRestoredAttr = chromeShellEl.getAttribute('data-chrome-collapsed');
        chromeRestoredHeight = Math.round(chromeShellEl.getBoundingClientRect().height);
      }

      // Verify TopBar "Telas" dropdown opens UNCLIPPED & CLICKABLE (even after collapse/expand!)
      const screensBtn = document.querySelector('[data-topbar-action="screens"]');
      const chromeInnerEl = document.querySelector('.chrome-collapse-inner');
      let screensMenuCheck = {
        hasBtn: Boolean(screensBtn),
        innerOverflow: chromeInnerEl ? window.getComputedStyle(chromeInnerEl).overflow : '',
        popoverRendered: false,
        popoverHeight: 0,
        popoverHitTestable: false,
      };
      if (screensBtn) {
        screensBtn.click();
        await new Promise((r) => setTimeout(r, 80));
        const pop = document.querySelector('[data-screens-popover="true"]');
        if (pop) {
          const r = pop.getBoundingClientRect();
          const hitEl = document.elementFromPoint(Math.round(r.left + 40), Math.round(r.top + 50));
          screensMenuCheck = {
            hasBtn: true,
            innerOverflow: chromeInnerEl ? window.getComputedStyle(chromeInnerEl).overflow : '',
            popoverRendered: true,
            popoverHeight: Math.round(r.height),
            popoverHitTestable: Boolean(hitEl && pop.contains(hitEl)),
          };
        }
        screensBtn.click();
        await new Promise((r) => setTimeout(r, 60));
      }

      // Verify Start Page Favorites Drawer starts minimized with mini dock & expands/switches cleanly
      const bmContainer = document.querySelector('[data-start-bookmarks="true"]');
      const bmToggleBtn = document.querySelector('[data-bookmarks-toggle="true"]');
      const bmInitiallyCollapsed = bmContainer?.getAttribute('data-bookmarks-expanded') === 'false';
      const bmMiniDockCount = document.querySelectorAll('[data-bookmark-mini-item]').length;
      let bmExpandedOk = false;
      let bmPreviewCardsCount = 0;
      let bmIconsModeOk = false;
      let bmCollapsedBackOk = false;
      if (bmToggleBtn && bmContainer) {
        bmToggleBtn.click();
        await new Promise((r) => setTimeout(r, 340));
        bmExpandedOk = bmContainer.getAttribute('data-bookmarks-expanded') === 'true';
        bmPreviewCardsCount = document.querySelectorAll('[data-bookmarks-grid="preview"] [data-bookmark-card]').length;
        const iconsModeBtn = document.querySelector('[data-bookmarks-view="icons"]');
        const previewModeBtn = document.querySelector('[data-bookmarks-view="preview"]');
        if (iconsModeBtn) {
          iconsModeBtn.click();
          await new Promise((r) => setTimeout(r, 80));
          bmIconsModeOk = document.querySelectorAll('[data-bookmarks-grid="icons"] [data-bookmark-card]').length >= 1;
        }
        if (previewModeBtn) {
          previewModeBtn.click();
          await new Promise((r) => setTimeout(r, 60));
        }
        bmToggleBtn.click();
        await new Promise((r) => setTimeout(r, 340));
        bmCollapsedBackOk = bmContainer.getAttribute('data-bookmarks-expanded') === 'false';
      }

      // v2.3 Search engine switch (persisted to userData/naveasy-settings.json, verified on disk right below!)
      const initialSearchEngine = initialState.searchEngine || null;
      const switchedEngineRes = await window.naveasy.setSearchEngine('duckduckgo');
      const stateAfterEngineSwitch = await window.naveasy.getInitialState();

      // Benchmark instant empty tab create + close latency (3 rapid cycles!)
      const createEmptyLatenciesMs = [];
      const closeEmptyLatenciesMs = [];
      for (let i = 0; i < 3; i++) {
        const tCreate0 = performance.now();
        const created = await window.naveasy.createTab();
        createEmptyLatenciesMs.push(Math.round((performance.now() - tCreate0) * 10) / 10);

        const tClose0 = performance.now();
        await window.naveasy.closeTab(created.tab.id);
        closeEmptyLatenciesMs.push(Math.round((performance.now() - tClose0) * 10) / 10);
      }

      const defaultVp = initialState.viewports[0];
      if (!defaultVp) throw new Error('No initial default viewport');
      await window.naveasy.navigate({ url: \${JSON.stringify(layoutProbeUrl1)}, viewportId: defaultVp.id, sync: false });

      return {
        title,
        rootLen,
        hasBridge,
        electronVersion: initialState.appVersions.electron,
        chromeVersion: initialState.appVersions.chrome,
        initialTabCount: initialState.tabs.length,
        tabElementsCount,
        initialViewportCount: initialState.viewports.length,
        tab1Id: initialState.activeTabId,
        defaultVpId: defaultVp.id,
        defaultProfileId: defaultVp.profileId,
        windowState,
        hasBrandMenuBtn,
        hasStartSearchForm,
        hasStartSearchInput,
        hasHistoryActionBtn,
        hasDownloadsActionBtn,
        initialSearchEngine,
        switchedEngine: switchedEngineRes ? switchedEngineRes.searchEngine : null,
        searchEngineInState: stateAfterEngineSwitch.searchEngine || null,
        initialPrefs,
        updatedPrefs,
        restoredPrefs,
        hasThemeToggleBtn,
        domThemeAfterLight,
        domThemeAfterDark,
        chromeCollapseCheck: {
          hasToggle: Boolean(chromeToggleBtn),
          expandedHeight: chromeExpandedHeight,
          collapsedAttr: chromeCollapsedAttr,
          collapsedHeight: chromeCollapsedHeight,
          toggleVisibleWhenCollapsed: chromeToggleVisibleWhenCollapsed,
          restoredAttr: chromeRestoredAttr,
          restoredHeight: chromeRestoredHeight,
        },
        screensMenuCheck,
        startBookmarksCheck: {
          hasToggle: Boolean(bmToggleBtn),
          initiallyCollapsed: bmInitiallyCollapsed,
          miniDockCount: bmMiniDockCount,
          expandedOk: bmExpandedOk,
          previewCardsCount: bmPreviewCardsCount,
          iconsModeOk: bmIconsModeOk,
          collapsedBackOk: bmCollapsedBackOk,
        },
        hasMinBtn,
        hasMaxBtn,
        hasCloseBtn,
        hasCreateTabBtn,
        dragRegionStyle,
        createEmptyLatenciesMs,
        closeEmptyLatenciesMs,
        maxCreateEmptyTabMs: Math.max(...createEmptyLatenciesMs),
        maxCloseEmptyTabMs: Math.max(...closeEmptyLatenciesMs),
      };
    })()\`);

    // Verify searchEngine persisted to userData/naveasy-settings.json on disk, then restore 'google'
    const settingsFilePath = path.join(USER_DATA, 'naveasy-settings.json');
    let persistedSearchEngine = null;
    if (fs.existsSync(settingsFilePath)) {
      try {
        const parsedSettings = JSON.parse(fs.readFileSync(settingsFilePath, 'utf8'));
        persistedSearchEngine = parsedSettings && parsedSettings.searchEngine ? parsedSettings.searchEngine : null;
      } catch {
        persistedSearchEngine = null;
      }
    }
    await win.webContents.executeJavaScript(\`window.naveasy.setSearchEngine('google')\`);

    let fluidProbe = null;
    for (let i = 0; i < 35; i++) {
      await sleep(120);
      const children = win.contentView.children;
      if (children.length === 1 && children[0].webContents && !children[0].webContents.isLoading() && children[0].webContents.getURL() === layoutProbeUrl1 && children[0].getBounds().width > 200) {
        await sleep(120);
        fluidProbe = await inspectAttachedView(children[0], win.getContentBounds());
        if (fluidProbe.innerWidth > 200 && fluidProbe.allFourBordersVisible) break;
      }
    }

    // =========================================================================
    // PHASE 2: Side-by-Side Desktop (1440x900) + Mobile (390x844) Zero-Cutoff
    //          AND Cross-Origin Zoom Persistence Verification
    // =========================================================================
    currentStage = 'phase2-side-by-side';
    const mobileCreateInfo = await win.webContents.executeJavaScript(\`(async () => {
      const t0 = performance.now();
      const mobileVp = await window.naveasy.createViewport({ preset: 'mobile', initialUrl: \${JSON.stringify(layoutProbeUrl1)} });
      const createViewportMs = Math.round((performance.now() - t0) * 10) / 10;
      return { mobileVpId: mobileVp.id, origW: mobileVp.width, origH: mobileVp.height, createViewportMs };
    })()\`);

    let desktopSideProbe = null;
    let mobileSideProbe = null;
    for (let i = 0; i < 40; i++) {
      await sleep(140);
      const children = win.contentView.children;
      if (children.length === 2) {
        const ready = children.every(
          (c) => c.webContents && !c.webContents.isLoading() && c.webContents.getURL() === layoutProbeUrl1 && c.getBounds().width > 80 && c.webContents.getZoomFactor() < 0.99,
        );
        if (ready) {
          await sleep(150);
          const winBounds = win.getContentBounds();
          const probes = await Promise.all(children.map((c) => inspectAttachedView(c, winBounds)));
          // Desktop is wider than tall; Mobile is taller than wide
          desktopSideProbe = probes.find((p) => p.bounds.width > p.bounds.height) || null;
          mobileSideProbe = probes.find((p) => p.bounds.height > p.bounds.width) || null;
          if (
            desktopSideProbe &&
            mobileSideProbe &&
            desktopSideProbe.allFourBordersVisible &&
            mobileSideProbe.allFourBordersVisible
          ) {
            break;
          }
        }
      }
    }

    // Navigate Mobile viewport to a DIFFERENT origin (port2) to prove zoomFactor never resets!
    await win.webContents.executeJavaScript(\`(async () => {
      await window.naveasy.navigate({ url: \${JSON.stringify(layoutProbeUrl2)}, viewportId: \${JSON.stringify(mobileCreateInfo.mobileVpId)}, sync: false });
    })()\`);

    let mobileCrossOriginProbe = null;
    for (let i = 0; i < 30; i++) {
      await sleep(140);
      const mobileView = win.contentView.children.find(
        (c) => c.webContents && c.webContents.getURL() === layoutProbeUrl2 && !c.webContents.isLoading(),
      );
      if (mobileView) {
        await sleep(150);
        mobileCrossOriginProbe = await inspectAttachedView(mobileView, win.getContentBounds());
        if (mobileCrossOriginProbe.allFourBordersVisible && mobileCrossOriginProbe.zoomFactor < 0.99) break;
      }
    }

    // Verify Draggable, Moldable & Quick-Arrange Containers (Desktop + Mobile)
    const arrangeCheck = await win.webContents.executeJavaScript(\`(async () => {
      const dragHandlesCount = document.querySelectorAll('[data-viewport-drag-handle]').length;
      const resizeCornersCount = document.querySelectorAll('[data-viewport-resize="corner"]').length;
      const colBtn = document.querySelector('[data-stage-arrange="column"]');
      const rowBtn = document.querySelector('[data-stage-arrange="row"]');
      const gridBtn = document.querySelector('[data-stage-arrange="grid"]');

      let stackedVertically = false;
      let restoredSideBySide = false;
      if (colBtn && rowBtn) {
        colBtn.click();
        await new Promise((r) => setTimeout(r, 120));
        const colCards = Array.from(document.querySelectorAll('[data-viewport-card]')).map((el) => el.getBoundingClientRect());
        if (colCards.length === 2) {
          stackedVertically = colCards[1].top >= colCards[0].bottom - 1;
        }
        rowBtn.click();
        await new Promise((r) => setTimeout(r, 120));
        const rowCards = Array.from(document.querySelectorAll('[data-viewport-card]')).map((el) => el.getBoundingClientRect());
        if (rowCards.length === 2) {
          restoredSideBySide = rowCards[1].left >= rowCards[0].right - 1;
        }
      }

      return {
        dragHandlesCount,
        resizeCornersCount,
        hasRowBtn: Boolean(rowBtn),
        hasColBtn: Boolean(colBtn),
        hasGridBtn: Boolean(gridBtn),
        stackedVertically,
        restoredSideBySide,
      };
    })()\`);

    // =========================================================================
    // PHASE 3: Rotate, URL Security, Smart Normalization, Isolation, Auto-CORS
    //          Mock + Persistence, Console & Security Audit
    // =========================================================================
    currentStage = 'phase3-coreResults';
    const coreResults = await win.webContents.executeJavaScript(\`(async () => {
      const defaultVpId = \${JSON.stringify(bootInfo.defaultVpId)};
      const mobileVpId = \${JSON.stringify(mobileCreateInfo.mobileVpId)};
      const origW = \${mobileCreateInfo.origW};
      const origH = \${mobileCreateInfo.origH};

      // Rotate Portrait <-> Landscape
      const rotated = await window.naveasy.rotateViewport(mobileVpId);

      // URL security: disallowed schemes blocked; bare IPv4 & missing-// typo accepted
      const blockedFile = await window.naveasy.navigate({ url: 'file:///etc/passwd', viewportId: mobileVpId });
      const blockedJs = await window.naveasy.navigate({ url: 'javascript:alert(1)', viewportId: mobileVpId });
      const blockedData = await window.naveasy.navigate({ url: 'data:text/html,<h1>x</h1>', viewportId: mobileVpId });
      const blockedChrome = await window.naveasy.navigate({ url: 'chrome://settings', viewportId: mobileVpId });
      const blockedDevtools = await window.naveasy.navigate({ url: 'devtools://devtools/bundled/inspector.html', viewportId: mobileVpId });
      const bareReplay = await window.naveasy.replayRequest({ url: \${JSON.stringify(bareLoopbackUrl)}, method: 'GET', viewportId: defaultVpId });
      const typoNav = await window.naveasy.navigate({ url: \${JSON.stringify(typoLoopbackUrl)}, viewportId: defaultVpId, sync: false });

      // Per-viewport multi-profile isolation (cookie in temp profile must NOT leak to default profile)
      const tempProfile = await window.naveasy.createProfile({ name: 'E2E RAM', kind: 'temp' });
      const reassignedVp = await window.naveasy.setViewportProfile(mobileVpId, tempProfile.id);
      await window.naveasy.setCookie(tempProfile.id, {
        url: \${JSON.stringify(baseUrl)},
        name: 'isolated_secret',
        value: 'only_in_temp',
        httpOnly: true,
        sameSite: 'lax'
      });

      await window.naveasy.navigate({ url: \${JSON.stringify(echoCookiesUrl)}, viewportId: defaultVpId, sync: false });
      await window.naveasy.navigate({ url: \${JSON.stringify(echoCookiesUrl)}, viewportId: mobileVpId, sync: false });
      await new Promise((r) => setTimeout(r, 450));

      const isolationState = await window.naveasy.getInitialState();
      const defaultVpCookiesTitle = (isolationState.viewports.find(v => v.id === defaultVpId) || {}).title || '';
      const tempVpCookiesTitle = (isolationState.viewports.find(v => v.id === mobileVpId) || {}).title || '';

      // v2.3 Profile-Isolated History & Live Omnibox Autocomplete
      const defaultProfileId = \${JSON.stringify(bootInfo.defaultProfileId)};
      await window.naveasy.addBookmark({
        label: 'NavEasy Smoke Bookmark',
        url: 'https://example.com/smoke',
      });
      await window.naveasy.navigate({ url: \${JSON.stringify(defaultOnlyPageUrl)}, viewportId: defaultVpId, sync: false });
      await window.naveasy.navigate({ url: \${JSON.stringify(ephemeralOnlyPageUrl)}, viewportId: mobileVpId, sync: false });

      let defaultHistoryList = [];
      let tempHistoryList = [];
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 120));
        [defaultHistoryList, tempHistoryList] = await Promise.all([
          window.naveasy.listHistory({ profileId: defaultProfileId, limit: 50 }),
          window.naveasy.listHistory({ profileId: tempProfile.id, limit: 50 }),
        ]);
        const hasDefault = defaultHistoryList.some(
          (h) => h.url === \${JSON.stringify(defaultOnlyPageUrl)} && h.title === 'Default Secret Page',
        );
        const hasTemp = tempHistoryList.some(
          (h) => h.url === \${JSON.stringify(ephemeralOnlyPageUrl)} && h.title === 'Ephemeral Secret Page',
        );
        if (hasDefault && hasTemp) break;
      }

      const [
        omniboxBookmark,
        omniboxDefaultHist,
        omniboxLeakCheck,
        omniboxTempHist,
        omniboxForbidden,
      ] = await Promise.all([
        window.naveasy.getOmniboxSuggestions('Smoke Bookmark', defaultProfileId),
        window.naveasy.getOmniboxSuggestions('Default Secret', defaultProfileId),
        window.naveasy.getOmniboxSuggestions('Ephemeral Secret', defaultProfileId),
        window.naveasy.getOmniboxSuggestions('Ephemeral Secret', tempProfile.id),
        window.naveasy.getOmniboxSuggestions('file:///etc/passwd', defaultProfileId),
      ]);

      // Persistent Auto-CORS mock rule + navigate to main test page
      const rule = await window.naveasy.addMockRule({
        name: 'E2E Auto-CORS Mock',
        enabled: true,
        matchType: 'substring',
        urlPattern: '/api/mock-me',
        method: 'POST',
        statusCode: 200,
        delayMs: 0,
        autoCors: true,
        responseHeaders: [{ name: 'X-Smoke-Mock', value: 'true' }],
        responseBody: JSON.stringify({ mockedByCdp: true, source: 'naveasy-v2' })
      });

      const navRes = await window.naveasy.navigate({ url: \${JSON.stringify(baseUrl)}, viewportId: defaultVpId, sync: false });

      let entries = [];
      let consoleEntries = [];
      let rules = [];
      let report = null;
      let vpTitle = '';

      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 150));
        entries = await window.naveasy.listNetworkEntries(defaultVpId);
        consoleEntries = await window.naveasy.listConsoleEntries(defaultVpId);
        rules = await window.naveasy.listMockRules();
        report = await window.naveasy.getSecurityReport(defaultVpId);
        const st = await window.naveasy.getInitialState();
        vpTitle = (st.viewports.find(v => v.id === defaultVpId) || {}).title || '';
        const hasMock = entries.some(e => e.url.includes('/api/mock-me') && e.mocked);
        const hasReal = entries.some(e => e.url.includes('/api/real') && e.status === 200);
        const hasConsole = consoleEntries.some(c => c.text.includes('NAVEASY_SMOKE_CONSOLE_ERR'));
        const hasFreshReport = Boolean(
          report &&
          report.url === \${JSON.stringify(baseUrl)} &&
          Array.isArray(report.apiFindings) &&
          report.apiFindings.length > 0
        );
        if (hasMock && hasReal && hasConsole && hasFreshReport && vpTitle.startsWith('DONE:')) break;
      }

      if (!report || report.url !== \${JSON.stringify(baseUrl)}) {
        report = await window.naveasy.reauditViewport(defaultVpId);
      }

      const updatedRule = rules.find(r => r.id === rule.id);
      const mockedPost = entries.find(e => e.url.includes('/api/mock-me') && e.method === 'POST');
      const realEntry = entries.find(e => e.url.includes('/api/real'));

      // v2.6 Installed Web Apps (Site as App) & NavEasy Remote checks
      const hasInstallAppBtn = Boolean(document.querySelector('[data-topbar-action="install-app"]'));
      const installedApp = await window.naveasy.installWebApp({
        name: 'NavEasy Smoke App',
        url: \${JSON.stringify(baseUrl)},
        profileId: defaultProfileId,
        createDesktopShortcut: false,
        createStartMenuShortcut: false,
        openAfterInstall: false,
      });
      const appsAfterInstall = await window.naveasy.listWebApps();
      const uninstallRes = await window.naveasy.uninstallWebApp(installedApp.id);
      const appsAfterUninstall = await window.naveasy.listWebApps();

      const remoteInitState = await window.naveasy.remoteGetState();
      const remoteDisplays = await window.naveasy.remoteListDisplays();
      const remoteConfigured = await window.naveasy.remoteUpdateConfig({
        password: 'SmokePassword123',
        hostEnabled: true,
        independentCursor: false,
      });
      const remoteRestoredCursor = await window.naveasy.remoteUpdateConfig({
        independentCursor: true,
      });

      // Verify v2.7 Parallel Mode end-to-end with real challenge-response auth + offscreen browser!
      const challenge = await window.naveasy.remoteCreateChallenge('rs-e2e-parallel');
      const enc = new TextEncoder();
      const pbkdfKey = await crypto.subtle.importKey('raw', enc.encode('SmokePassword123'), 'PBKDF2', false, ['deriveBits']);
      const derivedBits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(challenge.salt), iterations: challenge.iterations, hash: 'SHA-256' }, pbkdfKey, 256);
      const hmacKey = await crypto.subtle.importKey('raw', derivedBits, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const sigBuf = await crypto.subtle.sign('HMAC', hmacKey, enc.encode(challenge.nonce));
      const proofHex = Array.from(new Uint8Array(sigBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      const authRes = await window.naveasy.remoteVerifyChallenge('rs-e2e-parallel', proofHex);

      let parallelFrameCount = 0;
      const unsubFrame = window.naveasy.onRemoteParallelFrame((frame) => {
        if (frame && frame.sourceId === 'parallel:virtual' && frame.jpeg && frame.jpeg.byteLength > 200) {
          parallelFrameCount += 1;
        }
      });
      const parallelStart = await window.naveasy.remoteStartParallelStream('rs-e2e-parallel', 'parallel:virtual');
      const parallelNav = await window.naveasy.remoteParallelNavigate('rs-e2e-parallel', 'parallel:virtual', { type: 'url', url: \${JSON.stringify(layoutProbeUrl1)} });
      const parallelInputOk = await window.naveasy.remoteInjectInput('rs-e2e-parallel', 'parallel:virtual', { t: 'mm', x: 0.5, y: 0.5 });
      const remoteSysInfoRes = await window.naveasy.remoteGetSystemInfo('rs-e2e-parallel');
      const remoteFsListRes = await window.naveasy.remoteFsList('rs-e2e-parallel');
      await new Promise((r) => setTimeout(r, 450));
      unsubFrame();
      await window.naveasy.remoteStopParallelStream('rs-e2e-parallel');
      await window.naveasy.remoteEndSession('rs-e2e-parallel');
      await window.naveasy.remoteUpdateConfig({ hostEnabled: false });

      const localRelayStart = await window.naveasy.remoteStartLocalRelay();
      const localRelayStop = await window.naveasy.remoteStopLocalRelay();

      return {
        rotatedSwapped: rotated.width === origH && rotated.height === origW,
        blockedFileOk: blockedFile.ok,
        blockedJsOk: blockedJs.ok,
        blockedDataOk: blockedData.ok,
        blockedChromeOk: blockedChrome.ok,
        blockedDevtoolsOk: blockedDevtools.ok,
        bareReplayStatus: bareReplay.status,
        typoNavOk: typoNav.ok,
        typoNormalizedUrl: typoNav.normalizedUrl,
        reassignedPartition: reassignedVp.partition,
        defaultVpCookiesTitle,
        tempVpCookiesTitle,
        navOk: navRes.ok,
        vpTitle,
        hasAboutBlankEntry: entries.some(e => e.url === 'about:blank'),
        realEntryStatus: realEntry ? realEntry.status : null,
        mockedPostFound: Boolean(mockedPost && mockedPost.mocked),
        mockRuleHitCount: updatedRule ? updatedRule.hitCount : 0,
        consoleErrorCaptured: consoleEntries.some(c => c.level === 'error' && c.text.includes('NAVEASY_SMOKE_CONSOLE_ERR')),
        reportUrl: report ? report.url : null,
        reportScore: report ? report.score : null,
        reportGrade: report ? report.grade : null,
        reportIsLocalhost: report ? Boolean(report.isLocalhost) : false,
        reportChecksCount: report ? report.checks.length : 0,
        reportApiFindingsCount: report && Array.isArray(report.apiFindings) ? report.apiFindings.length : 0,
        v26WebAppsAndRemote: {
          hasInstallAppBtn,
          installedId: installedApp ? installedApp.id : null,
          installedCount: appsAfterInstall.length,
          hasIconDataUrl: Boolean(installedApp && installedApp.iconDataUrl && installedApp.iconDataUrl.startsWith('data:image/png;base64,')),
          uninstalledOk: Boolean(uninstallRes && uninstallRes.ok),
          countAfterUninstall: appsAfterUninstall.length,
          remoteDeviceIdValid: Boolean(remoteInitState && /^[0-9]{9}$/.test(remoteInitState.deviceId)),
          remoteHasDefaultRelay: Boolean(remoteInitState && remoteInitState.relayUrl && remoteInitState.relayUrl.startsWith('https://')),
          remoteIndependentCursorDefault: Boolean(remoteInitState && remoteInitState.independentCursor === true),
          remoteIndependentCursorToggled: Boolean(remoteConfigured && remoteConfigured.independentCursor === false && remoteRestoredCursor && remoteRestoredCursor.independentCursor === true),
          remoteDisplaysCount: Array.isArray(remoteDisplays) ? remoteDisplays.length : 0,
          remoteHasVirtualBrowserTarget: Array.isArray(remoteDisplays) && remoteDisplays.some((d) => d.sourceId === 'parallel:virtual' && d.kind === 'virtual-browser'),
          remoteHasTabParallelTarget: Array.isArray(remoteDisplays) && remoteDisplays.some((d) => typeof d.sourceId === 'string' && d.sourceId.startsWith('parallel:vp:')),
          remoteFirstDisplayPhysW: remoteDisplays[0] ? remoteDisplays[0].physWidth : 0,
          remotePasswordConfigured: Boolean(remoteConfigured && remoteConfigured.hasPassword),
          parallelAuthOk: Boolean(authRes && authRes.ok),
          parallelStartedOk: Boolean(parallelStart && parallelStart.ok),
          parallelNavOk: Boolean(parallelNav && parallelNav.ok),
          parallelInputOk: Boolean(parallelInputOk && parallelInputOk.ok),
          parallelFrameCount,
          anyDeskSysInfoOk: Boolean(remoteSysInfoRes && remoteSysInfoRes.ok && remoteSysInfoRes.info && remoteSysInfoRes.info.cpuCores >= 1),
          anyDeskFsListOk: Boolean(remoteFsListRes && remoteFsListRes.ok && Array.isArray(remoteFsListRes.roots) && remoteFsListRes.roots.length >= 1),
          localRelayStartedUrl: localRelayStart ? localRelayStart.url : null,
          localRelayStoppedOk: Boolean(localRelayStop && localRelayStop.ok),
        },
        v23HistoryAndOmnibox: {
          defaultHasDefaultPage: defaultHistoryList.some((h) => h.url === \${JSON.stringify(defaultOnlyPageUrl)}),
          defaultHasEphemeralLeak: defaultHistoryList.some((h) => h.url === \${JSON.stringify(ephemeralOnlyPageUrl)}),
          tempHasEphemeralPage: tempHistoryList.some((h) => h.url === \${JSON.stringify(ephemeralOnlyPageUrl)}),
          tempHasDefaultLeak: tempHistoryList.some((h) => h.url === \${JSON.stringify(defaultOnlyPageUrl)}),
          omniboxBookmarkMatched: omniboxBookmark.some((s) => s.kind === 'bookmark' && s.url === 'https://example.com/smoke'),
          omniboxDefaultHistMatched: omniboxDefaultHist.some((s) => s.kind === 'history' && s.url === \${JSON.stringify(defaultOnlyPageUrl)}),
          omniboxEphemeralLeakedToDefault: omniboxLeakCheck.some((s) => s.url === \${JSON.stringify(ephemeralOnlyPageUrl)}),
          omniboxTempHistMatched: omniboxTempHist.some((s) => s.kind === 'history' && s.url === \${JSON.stringify(ephemeralOnlyPageUrl)}),
          omniboxForbiddenCount: omniboxForbidden.length,
        },
      };
    })()\`);

    // Verify History disk persistence (persist: on disk, temp: NEVER written to disk!)
    const historyFilePath = path.join(USER_DATA, 'naveasy-history.json');
    const historyDiskCheck = {
      exists: fs.existsSync(historyFilePath),
      hasDefaultPage: false,
      hasEphemeralLeak: false,
    };
    if (historyDiskCheck.exists) {
      const rawHistory = fs.readFileSync(historyFilePath, 'utf8');
      historyDiskCheck.hasDefaultPage = rawHistory.includes(defaultOnlyPageUrl);
      historyDiskCheck.hasEphemeralLeak = rawHistory.includes(ephemeralOnlyPageUrl);
    }

    // =========================================================================
    // PHASE 3B: Real Download Manager (will-download -> tempDownloads -> clear)
    // =========================================================================
    currentStage = 'phase3b-downloads';
    const downloadView = win.contentView.children.find(
      (c) => c.webContents && c.webContents.getURL() === baseUrl,
    );
    const downloadCheck = {
      triggered: false,
      completed: false,
      filename: null,
      savePathInTempDir: false,
      fileExistsOnDisk: false,
      fileContentMatches: false,
      clearedAfterClearDownloads: false,
    };
    if (downloadView && downloadView.webContents) {
      downloadCheck.triggered = true;
      downloadView.webContents.downloadURL(downloadTestUrl);

      let completedItem = null;
      for (let i = 0; i < 35; i++) {
        await sleep(120);
        const dlList = await win.webContents.executeJavaScript(\`window.naveasy.listDownloads()\`);
        const found = Array.isArray(dlList)
          ? dlList.find((d) => d.filename === 'naveasy-test.txt' && d.state === 'completed')
          : null;
        if (found) {
          completedItem = found;
          break;
        }
      }

      if (completedItem) {
        downloadCheck.completed = true;
        downloadCheck.filename = completedItem.filename;
        const resolvedDownloadsDir = path.resolve(DOWNLOADS_DIR).toLowerCase();
        const resolvedSavePath = path.resolve(completedItem.savePath || '').toLowerCase();
        downloadCheck.savePathInTempDir = resolvedSavePath.startsWith(resolvedDownloadsDir);
        downloadCheck.fileExistsOnDisk = Boolean(completedItem.savePath && fs.existsSync(completedItem.savePath));
        if (downloadCheck.fileExistsOnDisk) {
          downloadCheck.fileContentMatches =
            fs.readFileSync(completedItem.savePath, 'utf8') === 'NavEasy v2.3 download OK';
        }
        await win.webContents.executeJavaScript(\`window.naveasy.clearDownloads()\`);
        const afterClear = await win.webContents.executeJavaScript(\`window.naveasy.listDownloads()\`);
        downloadCheck.clearedAfterClearDownloads =
          Array.isArray(afterClear) && !afterClear.some((d) => d.id === completedItem.id);
      }
    }

    // =========================================================================
    // PHASE 4: Real Multi-Tab Lifecycle + Latency + target="_blank" -> New Tab
    // =========================================================================
    currentStage = 'phase4-tabs';
    const tabCreateRes = await win.webContents.executeJavaScript(\`(async () => {
      const t0 = performance.now();
      const created = await window.naveasy.createTab({ url: \${JSON.stringify(blankOpenerUrl)} });
      const createUrlTabMs = Math.round((performance.now() - t0) * 10) / 10;
      return {
        tab2Id: created.tab.id,
        createUrlTabMs,
        tabsCountAfterCreate: created.tabs.length,
        activeTabIdAfterCreate: created.activeTabId,
        tab2ViewportCount: created.viewports.length,
      };
    })()\`);

    await sleep(350);
    const attachedChildrenOnTab2 = win.contentView.children.length;

    // Switch back to Tab 1 and verify Tab 1 still has its 2 viewports intact
    const switchToTab1Res = await win.webContents.executeJavaScript(\`(async () => {
      const st = await window.naveasy.switchTab(\${JSON.stringify(bootInfo.tab1Id)});
      return {
        activeTabId: st.activeTabId,
        tab1ViewportCount: st.viewports.length,
        tab1Urls: st.viewports.map(v => v.url),
      };
    })()\`);

    // Switch back to Tab 2 and trigger target="_blank" inside its WebContentsView!
    await win.webContents.executeJavaScript(\`(async () => {
      await window.naveasy.switchTab(\${JSON.stringify(tabCreateRes.tab2Id)});
    })()\`);

    let openerView = null;
    for (let i = 0; i < 35; i++) {
      await sleep(120);
      openerView = win.contentView.children.find(
        (c) => c.webContents && c.webContents.getURL() === blankOpenerUrl && !c.webContents.isLoading(),
      );
      if (openerView) break;
    }

    if (openerView) {
      await openerView.webContents.executeJavaScript(
        \`document.getElementById('open-link').click();\`,
        true,
      );
    }

    let blankTabCheck = {
      tabsCountAfterBlank: 0,
      blankTabUrl: '',
      tab2StillOpener: false,
      domTabElementsCount: 0,
    };
    for (let i = 0; i < 30; i++) {
      await sleep(120);
      blankTabCheck = await win.webContents.executeJavaScript(\`(async () => {
        const st = await window.naveasy.getInitialState();
        const active = st.tabs.find(t => t.id === st.activeTabId);
        const tab2 = st.tabs.find(t => t.id === \${JSON.stringify(tabCreateRes.tab2Id)});
        return {
          tabsCountAfterBlank: st.tabs.length,
          blankTabUrl: active ? active.url : '',
          tab2StillOpener: Boolean(tab2 && tab2.url === \${JSON.stringify(blankOpenerUrl)}),
          domTabElementsCount: document.querySelectorAll('[role="tab"]').length,
        };
      })()\`);
      if (blankTabCheck.tabsCountAfterBlank === 3 && blankTabCheck.blankTabUrl === blankTargetUrl) {
        break;
      }
    }

    // Duplicate Tab 2, then close ALL tabs one by one measuring closeTab latency on heavy tabs!
    const tabFinalRes = await win.webContents.executeJavaScript(\`(async () => {
      const tDup0 = performance.now();
      const dup = await window.naveasy.duplicateTab(\${JSON.stringify(tabCreateRes.tab2Id)});
      const duplicateTabMs = Math.round((performance.now() - tDup0) * 10) / 10;
      const tabsCountAfterDuplicate = dup.tabs.length;
      const duplicatedUrl = dup.tab.url;

      let state = dup;
      const closeLoadedLatenciesMs = [];
      const idsToClose = state.tabs.map(t => t.id);
      for (const id of idsToClose) {
        const tC0 = performance.now();
        state = await window.naveasy.closeTab(id);
        closeLoadedLatenciesMs.push(Math.round((performance.now() - tC0) * 10) / 10);
      }

      return {
        duplicateTabMs,
        tabsCountAfterDuplicate,
        duplicatedUrl,
        closeLoadedLatenciesMs,
        maxCloseLoadedTabMs: Math.max(...closeLoadedLatenciesMs),
        tabsCountAfterClosingAll: state.tabs.length,
        freshTabIsDifferent: !idsToClose.includes(state.activeTabId),
      };
    })()\`);

    // =========================================================================
    // PHASE 5: Chrome-Style Password Manager (Auto-Save Bar, Encrypted Vault & Autofill)
    // =========================================================================
    currentStage = 'phase5-passwords';
    const passwordCheck = {
      hasTopBarPasswordsBtn: false,
      promptBarAppeared: false,
      savedCount: 0,
      revealedMatches: false,
      vaultFileExists: false,
      vaultHasZeroPlaintext: false,
      autofillPopulatedUser: '',
      autofillPopulatedPass: '',
    };

    passwordCheck.hasTopBarPasswordsBtn = await win.webContents.executeJavaScript(
      \`Boolean(document.querySelector('[data-topbar-action="passwords"]'))\`,
    );

    const pwTabState = await win.webContents.executeJavaScript(\`(async () => {
      const st = await window.naveasy.getInitialState();
      const vpId = st.activeViewportId || (st.viewports[0] && st.viewports[0].id);
      await window.naveasy.navigate({ url: \${JSON.stringify(loginTestUrl)}, viewportId: vpId, sync: false });
      return { vpId };
    })()\`);

    let loginView = null;
    for (let i = 0; i < 30; i++) {
      await sleep(120);
      loginView = win.contentView.children.find(
        (c) => c.webContents && !c.webContents.isLoading() && c.webContents.getURL().startsWith(loginTestUrl),
      );
      if (loginView) break;
    }

    if (loginView) {
      await sleep(150);
      await loginView.webContents.executeJavaScript(\`(() => {
        const u = document.getElementById('user');
        const p = document.getElementById('pass');
        const btn = document.getElementById('submit-btn');
        u.value = 'e2e@teltech.com.br';
        u.dispatchEvent(new Event('input', { bubbles: true }));
        p.value = 'E2eVaultSecret#2026';
        p.dispatchEvent(new Event('input', { bubbles: true }));
        btn.click();
      })()\`);

      for (let i = 0; i < 25; i++) {
        await sleep(100);
        const hasBar = await win.webContents.executeJavaScript(
          \`Boolean(document.querySelector('[data-save-password-bar="true"]'))\`,
        );
        if (hasBar) {
          passwordCheck.promptBarAppeared = true;
          break;
        }
      }

      if (passwordCheck.promptBarAppeared) {
        await win.webContents.executeJavaScript(\`(() => {
          const saveBtn = document.querySelector('[data-password-prompt-action="save"]');
          if (saveBtn) saveBtn.click();
        })()\`);
        await sleep(250);
      }

      const vaultCheck = await win.webContents.executeJavaScript(\`(async () => {
        const vault = await window.naveasy.getPasswordVault();
        const item = vault.items.find((i) => i.username === 'e2e@teltech.com.br');
        const secret = item ? await window.naveasy.revealPassword(item.id) : null;
        return {
          count: vault.items.length,
          id: item ? item.id : null,
          revealedMatches: Boolean(secret && secret.password === 'E2eVaultSecret#2026'),
        };
      })()\`);

      passwordCheck.savedCount = vaultCheck.count;
      passwordCheck.revealedMatches = vaultCheck.revealedMatches;

      const vaultDiskPath = path.join(USER_DATA, 'naveasy-passwords.json');
      if (fs.existsSync(vaultDiskPath)) {
        passwordCheck.vaultFileExists = true;
        const rawVault = fs.readFileSync(vaultDiskPath, 'utf8');
        passwordCheck.vaultHasZeroPlaintext = !rawVault.includes('E2eVaultSecret#2026');
      }

      if (vaultCheck.id && pwTabState.vpId) {
        await win.webContents.executeJavaScript(\`window.naveasy.navigate({ url: \${JSON.stringify(loginTestUrl)}, viewportId: \${JSON.stringify(pwTabState.vpId)}, sync: false })\`);
        let refillView = null;
        for (let i = 0; i < 30; i++) {
          await sleep(120);
          refillView = win.contentView.children.find(
            (c) => c.webContents && !c.webContents.isLoading() && c.webContents.getURL().startsWith(loginTestUrl),
          );
          if (refillView) break;
        }
        if (refillView) {
          await sleep(180);
          await win.webContents.executeJavaScript(\`window.naveasy.fillPasswordInViewport(\${JSON.stringify(vaultCheck.id)}, \${JSON.stringify(pwTabState.vpId)})\`);
          await sleep(220);
          const filledVals = await refillView.webContents.executeJavaScript(\`(() => ({
            u: document.getElementById('user')?.value || '',
            p: document.getElementById('pass')?.value || '',
          }))()\`);
          passwordCheck.autofillPopulatedUser = filledVals.u;
          passwordCheck.autofillPopulatedPass = filledVals.p;
        }
      }
    }

    const mocksFilePath = path.join(USER_DATA, 'naveasy-mocks.json');
    let persistedMockCount = 0;
    if (fs.existsSync(mocksFilePath)) {
      const parsed = JSON.parse(fs.readFileSync(mocksFilePath, 'utf8'));
      persistedMockCount = Array.isArray(parsed)
        ? parsed.length
        : Array.isArray(parsed && parsed.rules)
          ? parsed.rules.length
          : 0;
    }

    const summary = {
      loadMs,
      splashCheck,
      framelessHeightDelta,
      persistedSearchEngine,
      historyDiskCheck,
      downloadCheck,
      passwordCheck,
      bootInfo,
      fluidProbe,
      mobileCreateInfo,
      desktopSideProbe,
      mobileSideProbe,
      mobileCrossOriginProbe,
      arrangeCheck,
      coreResults,
      mockEndpointHitOnServer,
      mockOptionsHitOnServer,
      persistedMockCount,
      tabs: {
        ...tabCreateRes,
        attachedChildrenOnTab2,
        switchToTab1Res,
        blankTabCheck,
        tabFinalRes,
      },
    };

    const failures = [];
    // Startup Splash Screen (Option 1 — Opera-style floating transparent window) checks
    if (!splashCheck.sawSplash) {
      failures.push('Startup splash window was not shown on boot');
    }
    if (!splashCheck.sawPlayingClass) {
      failures.push(\`Startup splash never entered .is-playing state while visible: \${JSON.stringify(splashCheck)}\`);
    }
    if (splashCheck.splashVisibleMs < 800) {
      failures.push(\`Startup splash stayed visible too briefly (\${splashCheck.splashVisibleMs}ms < 800ms): \${JSON.stringify(splashCheck)}\`);
    }
    if (!splashCheck.mainVisible || !splashCheck.splashClosed) {
      failures.push(\`Startup splash did not transition cleanly to main window: \${JSON.stringify(splashCheck)}\`);
    }
    if (!bootInfo.hasBrandMenuBtn) {
      failures.push('NavEasy brand menu trigger missing in TabBar');
    }
    if (!bootInfo.hasThemeToggleBtn) {
      failures.push('Theme toggle button missing in TabBar');
    }
    if (!bootInfo.initialPrefs || bootInfo.initialPrefs.splashEnabled !== true || bootInfo.initialPrefs.splashSound !== true || bootInfo.initialPrefs.theme !== 'dark') {
      failures.push(\`Unexpected initial preferences: \${JSON.stringify(bootInfo.initialPrefs)}\`);
    }
    if (bootInfo.updatedPrefs?.splashSound !== false || bootInfo.updatedPrefs?.theme !== 'light' || bootInfo.restoredPrefs?.splashSound !== true || bootInfo.restoredPrefs?.theme !== 'dark') {
      failures.push(\`Preferences update round-trip failed: \${JSON.stringify({ updated: bootInfo.updatedPrefs, restored: bootInfo.restoredPrefs })}\`);
    }
    if (bootInfo.domThemeAfterLight !== 'light' || bootInfo.domThemeAfterDark !== 'dark') {
      failures.push(\`DOM data-theme did not sync on theme switch: light=\${bootInfo.domThemeAfterLight}, dark=\${bootInfo.domThemeAfterDark}\`);
    }
    const cc = bootInfo.chromeCollapseCheck || {};
    if (!cc.hasToggle || cc.expandedHeight < 60 || cc.collapsedAttr !== 'true' || cc.collapsedHeight > 4 || !cc.toggleVisibleWhenCollapsed || cc.restoredAttr !== 'false' || cc.restoredHeight < 60) {
      failures.push(\`Top-menu collapse (Focus Mode) check failed: \${JSON.stringify(cc)}\`);
    }
    const sm = bootInfo.screensMenuCheck || {};
    if (!sm.hasBtn || sm.innerOverflow !== 'visible' || !sm.popoverRendered || sm.popoverHeight < 150 || !sm.popoverHitTestable) {
      failures.push(\`TopBar "Telas" popover unclipped/clickable check failed: \${JSON.stringify(sm)}\`);
    }
    if (!arrangeCheck || arrangeCheck.dragHandlesCount !== 2 || arrangeCheck.resizeCornersCount !== 2 || !arrangeCheck.hasRowBtn || !arrangeCheck.hasColBtn || !arrangeCheck.hasGridBtn || !arrangeCheck.stackedVertically || !arrangeCheck.restoredSideBySide) {
      failures.push(\`Arrangeable/moldable viewport containers check failed: \${JSON.stringify(arrangeCheck)}\`);
    }
    const v26 = coreResults.v26WebAppsAndRemote || {};
    if (!v26.hasInstallAppBtn || !v26.installedId || v26.installedCount !== 1 || !v26.hasIconDataUrl || !v26.uninstalledOk || v26.countAfterUninstall !== 0) {
      failures.push(\`v2.6 Site-as-App (WebApps) check failed: \${JSON.stringify(v26)}\`);
    }
    if (!v26.remoteDeviceIdValid || !v26.remoteHasDefaultRelay || !v26.remoteIndependentCursorDefault || !v26.remoteIndependentCursorToggled || v26.remoteDisplaysCount < 2 || !v26.remoteHasVirtualBrowserTarget || !v26.remoteHasTabParallelTarget || v26.remoteFirstDisplayPhysW < 200 || !v26.remotePasswordConfigured || !v26.parallelAuthOk || !v26.parallelStartedOk || !v26.parallelNavOk || !v26.parallelInputOk || v26.parallelFrameCount < 1 || !v26.anyDeskSysInfoOk || !v26.anyDeskFsListOk || !v26.localRelayStartedUrl || !v26.localRelayStoppedOk) {
      failures.push(\`v2.6/v2.7/AnyDesk NavEasy Remote check failed: \${JSON.stringify(v26)}\`);
    }

    // Boot, Frameless Titlebar & Instant Tab Latency checks
    if (bootInfo.title !== 'NavEasy — Dev & Security Browser') failures.push(\`Unexpected title: \${bootInfo.title}\`);
    if (bootInfo.rootLen < 500) failures.push(\`#root unexpectedly small: \${bootInfo.rootLen}\`);
    if (!bootInfo.hasBridge) failures.push('Missing window.naveasy bridge');
    if (bootInfo.initialTabCount !== 1 || bootInfo.tabElementsCount !== 1) {
      failures.push(\`Expected 1 initial tab in state & TabBar DOM (state=\${bootInfo.initialTabCount}, dom=\${bootInfo.tabElementsCount})\`);
    }
    if (!bootInfo.hasMinBtn || !bootInfo.hasMaxBtn || !bootInfo.hasCloseBtn || !bootInfo.hasCreateTabBtn) {
      failures.push('Integrated frameless window controls or + tab button missing in TabBar');
    }
    if (bootInfo.dragRegionStyle !== 'drag') {
      failures.push(\`Expected .app-drag-region to have -webkit-app-region: drag, got "\${bootInfo.dragRegionStyle}"\`);
    }
    if (typeof bootInfo.windowState?.isMaximized !== 'boolean' || typeof bootInfo.windowState?.isFullScreen !== 'boolean') {
      failures.push(\`Invalid getWindowState() response: \${JSON.stringify(bootInfo.windowState)}\`);
    }
    if (framelessHeightDelta > 16) {
      failures.push(\`Expected frameless hidden titlebar (outer-content height delta <= 16px), got \${framelessHeightDelta}px\`);
    }
    if (bootInfo.maxCreateEmptyTabMs >= 300) {
      failures.push(\`createTab() too slow: \${bootInfo.maxCreateEmptyTabMs}ms (limit < 300ms)\`);
    }
    if (bootInfo.maxCloseEmptyTabMs >= 200) {
      failures.push(\`closeTab() too slow on empty tab: \${bootInfo.maxCloseEmptyTabMs}ms (limit < 200ms)\`);
    }
    if (tabCreateRes.createUrlTabMs >= 300) {
      failures.push(\`createTab({ url }) blocked instead of non-blocking: \${tabCreateRes.createUrlTabMs}ms (limit < 300ms)\`);
    }
    if (tabFinalRes.maxCloseLoadedTabMs >= 200) {
      failures.push(\`closeTab() too slow on loaded tab: \${tabFinalRes.maxCloseLoadedTabMs}ms (limit < 200ms)\`);
    }

    // Issue 1: Zero-cutoff layout & 4-border pixel-edge checks
    if (!fluidProbe) {
      failures.push('Fluid Desktop layout probe did not load');
    } else {
      if (Math.abs(fluidProbe.zoomFactor - 1) > 0.01) failures.push(\`Fluid Desktop zoom expected 1, got \${fluidProbe.zoomFactor}\`);
      if (Math.abs(fluidProbe.innerWidth - fluidProbe.bounds.width) > 3) failures.push(\`Fluid Desktop innerWidth mismatch (\${fluidProbe.innerWidth} vs bounds \${fluidProbe.bounds.width})\`);
      if (Math.abs(fluidProbe.innerHeight - fluidProbe.bounds.height) > 3) failures.push(\`Fluid Desktop innerHeight mismatch (\${fluidProbe.innerHeight} vs bounds \${fluidProbe.bounds.height})\`);
      if (!fluidProbe.fitsWindow) failures.push('Fluid Desktop WebContentsView overflows host window');
      if (!fluidProbe.allFourBordersVisible) failures.push(\`Fluid Desktop borders cut off: \${JSON.stringify(fluidProbe.edges)}\`);
    }

    if (mobileCreateInfo.createViewportMs >= 300) {
      failures.push(\`createViewport too slow: \${mobileCreateInfo.createViewportMs}ms\`);
    }
    if (!desktopSideProbe || !mobileSideProbe) {
      failures.push('Side-by-side Desktop + Mobile layout probes failed to attach/scale');
    } else {
      if (Math.abs(desktopSideProbe.innerWidth - 1440) > 6 || Math.abs(desktopSideProbe.innerHeight - 900) > 6) {
        failures.push(\`Side-by-side Desktop 1440x900 viewport mismatch: \${desktopSideProbe.innerWidth}x\${desktopSideProbe.innerHeight} (zoom=\${desktopSideProbe.zoomFactor})\`);
      }
      if (desktopSideProbe.mq900 !== false) failures.push('Desktop 1440x900 wrongly matched max-width:900px');
      if (!desktopSideProbe.fitsWindow) failures.push('Side-by-side Desktop overflows host window');
      if (!desktopSideProbe.allFourBordersVisible) failures.push(\`Side-by-side Desktop borders cut off: \${JSON.stringify(desktopSideProbe.edges)}\`);

      if (Math.abs(mobileSideProbe.innerWidth - 390) > 6 || Math.abs(mobileSideProbe.innerHeight - 844) > 6) {
        failures.push(\`Side-by-side Mobile 390x844 viewport mismatch: \${mobileSideProbe.innerWidth}x\${mobileSideProbe.innerHeight} (zoom=\${mobileSideProbe.zoomFactor})\`);
      }
      if (mobileSideProbe.mq480 !== true) failures.push('Mobile 390x844 did not match max-width:480px');
      if (!mobileSideProbe.fitsWindow) failures.push('Side-by-side Mobile overflows host window');
      if (!mobileSideProbe.allFourBordersVisible) failures.push(\`Side-by-side Mobile borders cut off: \${JSON.stringify(mobileSideProbe.edges)}\`);
    }

    if (!mobileCrossOriginProbe) {
      failures.push('Cross-origin Mobile probe failed to load');
    } else {
      if (mobileCrossOriginProbe.zoomFactor >= 0.99) {
        failures.push(\`Cross-origin navigation reset Mobile zoomFactor to \${mobileCrossOriginProbe.zoomFactor}\`);
      }
      if (Math.abs(mobileCrossOriginProbe.innerWidth - 390) > 6 || Math.abs(mobileCrossOriginProbe.innerHeight - 844) > 6) {
        failures.push(\`Cross-origin Mobile viewport drifted to \${mobileCrossOriginProbe.innerWidth}x\${mobileCrossOriginProbe.innerHeight}\`);
      }
      if (!mobileCrossOriginProbe.allFourBordersVisible) {
        failures.push(\`Cross-origin Mobile borders cut off: \${JSON.stringify(mobileCrossOriginProbe.edges)}\`);
      }
    }

    // Core v2 & Issue 3 checks
    if (!coreResults.rotatedSwapped) failures.push('rotateViewport did not swap width <-> height');
    if (coreResults.blockedFileOk !== false) failures.push('file:// URL was not blocked');
    if (coreResults.blockedJsOk !== false) failures.push('javascript: URL was not blocked');
    if (coreResults.blockedDataOk !== false) failures.push('data: URL was not blocked');
    if (coreResults.blockedChromeOk !== false) failures.push('chrome:// URL was not blocked');
    if (coreResults.blockedDevtoolsOk !== false) failures.push('devtools:// URL was not blocked');
    if (coreResults.bareReplayStatus !== 200) failures.push(\`Replay on bare IPv4 loopback failed (status=\${coreResults.bareReplayStatus})\`);
    if (!coreResults.typoNavOk || coreResults.typoNormalizedUrl !== echoCookiesUrl) {
      failures.push(\`Missing-slash typo normalization failed: \${JSON.stringify(coreResults.typoNormalizedUrl)}\`);
    }
    if (!String(coreResults.reassignedPartition).startsWith('temp:')) failures.push(\`Expected temp: partition, got \${coreResults.reassignedPartition}\`);
    if (!coreResults.tempVpCookiesTitle.includes('isolated_secret=only_in_temp')) failures.push(\`Temp profile viewport missing isolated cookie: \${coreResults.tempVpCookiesTitle}\`);
    if (coreResults.defaultVpCookiesTitle.includes('isolated_secret')) failures.push(\`ISOLATION BREACH: temp cookie leaked into default profile: \${coreResults.defaultVpCookiesTitle}\`);
    if (!coreResults.navOk) failures.push('Navigation failed');
    if (coreResults.hasAboutBlankEntry) failures.push('about:blank leaked into CDP network entries');
    if (coreResults.realEntryStatus !== 200) failures.push(\`Real API not captured (status=\${coreResults.realEntryStatus})\`);
    if (!coreResults.mockedPostFound || coreResults.mockRuleHitCount < 1) failures.push('CDP Fetch mock did not intercept/fulfill POST');
    if (mockEndpointHitOnServer !== 0 || mockOptionsHitOnServer !== 0) {
      failures.push(\`Mocked route leaked to server (POST=\${mockEndpointHitOnServer}, OPTIONS=\${mockOptionsHitOnServer})\`);
    }
    if (coreResults.vpTitle !== 'DONE:true') failures.push(\`Page did not receive Auto-CORS mock + OPTIONS 204 (title=\${coreResults.vpTitle})\`);
    if (persistedMockCount < 1) failures.push('Mock rule was not persisted to userData/naveasy-mocks.json');
    if (!coreResults.consoleErrorCaptured) failures.push('Unified console did not capture console.error');
    if (coreResults.reportChecksCount < 10) failures.push(\`SecurityAuditReport incomplete (checks=\${coreResults.reportChecksCount})\`);
    if (coreResults.reportApiFindingsCount < 1) failures.push('API CORS misconfiguration (/api/bad-cors) not reported in apiFindings');
    if (!coreResults.reportIsLocalhost) failures.push('SecurityAuditReport did not flag isLocalhost=true for 127.0.0.1');

    // Issue 2: Multi-Tab checks
    if (tabCreateRes.tabsCountAfterCreate !== 2) failures.push(\`Expected 2 tabs after createTab, got \${tabCreateRes.tabsCountAfterCreate}\`);
    if (attachedChildrenOnTab2 > 1) failures.push(\`Inactive tab views stayed attached when switching to Tab 2 (children=\${attachedChildrenOnTab2})\`);
    if (switchToTab1Res.tab1ViewportCount !== 2) failures.push(\`Tab 1 lost its viewports after switching back (count=\${switchToTab1Res.tab1ViewportCount})\`);
    if (blankTabCheck.tabsCountAfterBlank !== 3 || blankTabCheck.blankTabUrl !== blankTargetUrl || !blankTabCheck.tab2StillOpener) {
      failures.push(\`target="_blank" did not open a new tab cleanly: \${JSON.stringify(blankTabCheck)}\`);
    }
    if (blankTabCheck.domTabElementsCount !== 3) {
      failures.push(\`TabBar DOM did not render 3 tabs (found \${blankTabCheck.domTabElementsCount})\`);
    }
    if (tabFinalRes.tabsCountAfterDuplicate !== 4 || tabFinalRes.duplicatedUrl !== blankOpenerUrl) {
      failures.push(\`duplicateTab failed: \${JSON.stringify(tabFinalRes)}\`);
    }
    if (tabFinalRes.tabsCountAfterClosingAll !== 1 || !tabFinalRes.freshTabIsDifferent) {
      failures.push(\`Closing last tab did not auto-open a fresh tab: \${JSON.stringify(tabFinalRes)}\`);
    }

    // v2.3 Everyday Browsing checks
    if (!bootInfo.hasStartSearchForm || !bootInfo.hasStartSearchInput) {
      failures.push('Start Page Web Search Box missing ([data-start-search-form]/[data-start-search-input])');
    }
    const sbm = bootInfo.startBookmarksCheck || {};
    if (!sbm.hasToggle || !sbm.initiallyCollapsed || sbm.miniDockCount < 1 || !sbm.expandedOk || sbm.previewCardsCount < 1 || !sbm.iconsModeOk || !sbm.collapsedBackOk) {
      failures.push(\`Start Page minimized/expandable bookmarks drawer check failed: \${JSON.stringify(sbm)}\`);
    }
    if (!bootInfo.hasHistoryActionBtn || !bootInfo.hasDownloadsActionBtn) {
      failures.push('TopBar History or Downloads button missing ([data-topbar-action="history"|"downloads"])');
    }
    if (bootInfo.initialSearchEngine !== 'google') {
      failures.push(\`Expected default searchEngine "google", got \${JSON.stringify(bootInfo.initialSearchEngine)}\`);
    }
    if (bootInfo.switchedEngine !== 'duckduckgo' || bootInfo.searchEngineInState !== 'duckduckgo') {
      failures.push(\`setSearchEngine("duckduckgo") failed: \${JSON.stringify({ switched: bootInfo.switchedEngine, state: bootInfo.searchEngineInState })}\`);
    }
    if (persistedSearchEngine !== 'duckduckgo') {
      failures.push(\`Search engine did not persist to userData/naveasy-settings.json (got \${JSON.stringify(persistedSearchEngine)})\`);
    }
    if (!fluidProbe || typeof fluidProbe.userAgent !== 'string') {
      failures.push('Fluid Desktop User-Agent missing');
    } else {
      const expectedChromeToken = \`Chrome/\${bootInfo.chromeVersion}\`;
      if (!fluidProbe.userAgent.includes(expectedChromeToken)) {
        failures.push(\`Desktop User-Agent missing live \${expectedChromeToken}: \${fluidProbe.userAgent}\`);
      }
      if (/electron\\//i.test(fluidProbe.userAgent) || /naveasy\\//i.test(fluidProbe.userAgent)) {
        failures.push(\`Desktop User-Agent leaked Electron/NavEasy token: \${fluidProbe.userAgent}\`);
      }
    }
    const v23 = coreResults.v23HistoryAndOmnibox || {};
    if (!v23.defaultHasDefaultPage || v23.defaultHasEphemeralLeak) {
      failures.push(\`Default profile history isolation failed: \${JSON.stringify(v23)}\`);
    }
    if (!v23.tempHasEphemeralPage || v23.tempHasDefaultLeak) {
      failures.push(\`Ephemeral profile history isolation failed: \${JSON.stringify(v23)}\`);
    }
    if (!v23.omniboxBookmarkMatched) {
      failures.push('Omnibox failed to return matching bookmark suggestion');
    }
    if (!v23.omniboxDefaultHistMatched) {
      failures.push('Omnibox failed to return matching default-profile history suggestion');
    }
    if (v23.omniboxEphemeralLeakedToDefault) {
      failures.push('PRIVACY BREACH: Ephemeral profile history leaked into default profile Omnibox suggestions');
    }
    if (!v23.omniboxTempHistMatched) {
      failures.push('Omnibox failed to return ephemeral-profile history suggestion for temp profile');
    }
    if (v23.omniboxForbiddenCount !== 0) {
      failures.push(\`Omnibox did not return [] for forbidden scheme file:// (got \${v23.omniboxForbiddenCount})\`);
    }
    if (!historyDiskCheck.exists || !historyDiskCheck.hasDefaultPage) {
      failures.push(\`Persistent profile history was not saved to userData/naveasy-history.json: \${JSON.stringify(historyDiskCheck)}\`);
    }
    if (historyDiskCheck.hasEphemeralLeak) {
      failures.push('PRIVACY BREACH: Ephemeral profile history leaked to userData/naveasy-history.json on disk!');
    }
    if (
      !downloadCheck.triggered ||
      !downloadCheck.completed ||
      !downloadCheck.savePathInTempDir ||
      !downloadCheck.fileExistsOnDisk ||
      !downloadCheck.fileContentMatches ||
      !downloadCheck.clearedAfterClearDownloads
    ) {
      failures.push(\`Real Download Manager (will-download) verification failed: \${JSON.stringify(downloadCheck)}\`);
    }
    if (
      !passwordCheck.hasTopBarPasswordsBtn ||
      !passwordCheck.promptBarAppeared ||
      passwordCheck.savedCount < 1 ||
      !passwordCheck.revealedMatches ||
      !passwordCheck.vaultFileExists ||
      !passwordCheck.vaultHasZeroPlaintext ||
      passwordCheck.autofillPopulatedUser !== 'e2e@teltech.com.br' ||
      passwordCheck.autofillPopulatedPass !== 'E2eVaultSecret#2026'
    ) {
      failures.push(\`Chrome-style Password Manager E2E verification failed: \${JSON.stringify(passwordCheck)}\`);
    }

    fs.writeFileSync(
      RESULT_FILE,
      JSON.stringify({ pass: failures.length === 0, summary, failures }, null, 2),
      'utf8',
    );

    server1.close();
    server2.close();
    app.exit(failures.length === 0 ? 0 : 1);
  } catch (err) {
    fs.writeFileSync(
      RESULT_FILE,
      JSON.stringify({ pass: false, error: String(err && err.stack ? err.stack : err) }, null, 2),
      'utf8',
    );
    server1.close();
    server2.close();
    app.exit(1);
  }
});
`;

fs.writeFileSync(harnessFile, harnessSource, 'utf8');

const child = spawn(electronBinary, [harnessFile], {
  cwd: PROJECT_ROOT,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...process.env,
    ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
  },
});

let stderrBuf = '';
child.stderr.on('data', (chunk) => {
  stderrBuf += chunk.toString();
});

const killTimer = setTimeout(() => {
  console.error('[e2e-smoke] Timed out after 65s — terminating Electron process');
  child.kill('SIGKILL');
}, 65000);
killTimer.unref();

child.on('close', (code) => {
  clearTimeout(killTimer);
  let parsed = null;
  if (fs.existsSync(resultFile)) {
    try {
      parsed = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    } catch {
      parsed = null;
    }
  }

  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors on Windows
  }

  if (parsed && parsed.pass && code === 0) {
    console.log('[e2e-smoke] PASS', JSON.stringify(parsed.summary, null, 2));
    process.exit(0);
  } else {
    console.error(
      '[e2e-smoke] FAIL',
      JSON.stringify(parsed ?? { exitCode: code, stderr: stderrBuf.slice(-1500) }, null, 2),
    );
    process.exit(1);
  }
});
