// Strict IPC channel constants, runtime payload validators, URL scheme allowlist,
// and the window.naveasy preload API contract (v2).
// Pure TypeScript — zero Electron runtime dependencies so tests & renderer can import safely.

import {
  SEARCH_ENGINES,
  type AppPreferences,
  type AppSettings,
  type AppStateSnapshot,
  type AppTheme,
  type AppUpdateState,
  type BookmarkItem,
  type BrowserTab,
  type ConsoleEntry,
  type CreateBookmarkInput,
  type CreateMockRuleInput,
  type CreatePasswordInput,
  type CreateProfileInput,
  type CreateTabInput,
  type CreateViewportInput,
  type DownloadItem,
  type ExportResult,
  type HistoryItem,
  type InstalledWebApp,
  type InstallWebAppInput,
  type JwtDecodeResult,
  type MockHitEvent,
  type MockHttpMethod,
  type MockMatchType,
  type MockRule,
  type NavigationBlockedEvent,
  type NavigationResult,
  type NetworkConditionPresetId,
  type NetworkEntry,
  type NetworkHeader,
  type OmniboxSuggestion,
  type PasswordImportResult,
  type PasswordManagerSettings,
  type PasswordVaultSnapshot,
  type PendingPasswordPrompt,
  type Profile,
  type ProfileKind,
  type ProxyConfig,
  type ProxyMode,
  type RemoteChallengePayload,
  type RemoteComboId,
  type RemoteConfigUpdateInput,
  type RemoteDisplayInfo,
  type RemoteFileChunkReadResult,
  type RemoteFileChunkWriteResult,
  type RemoteFileListResult,
  type RemoteInputEvent,
  type RemoteParallelFramePayload,
  type RemoteStateSnapshot,
  type RemoteSystemActionId,
  type RemoteSystemInfo,
  type RemoteWhiteboardStroke,
  type ReplayRequestInput,
  type ReplayRequestResult,
  type SavedPasswordItem,
  type SavedPasswordSecret,
  type ScreenshotMode,
  type ScreenshotResult,
  type SearchEngineId,
  type SecurityAuditReport,
  type SessionCookieItem,
  type SessionCookieSameSite,
  type SetSessionCookieInput,
  type ShortcutAction,
  type SplashConfig,
  type StorageItem,
  type TowerHookInstallResult,
  type TowerRuntimeConfig,
  type UpdateMockRuleInput,
  type UpdatePasswordInput,
  type ViewportBoundsRect,
  type ViewportPresetId,
  type ViewportState,
  type WebStorageKind,
  type WindowState,
} from './types';

export const IPC_CHANNELS = {
  // Bootstrap & Preferences
  APP_GET_INITIAL_STATE: 'naveasy:app:get-initial-state',
  APP_UPDATE_PREFERENCES: 'naveasy:app:update-preferences',
  APP_REPLAY_SPLASH: 'naveasy:app:replay-splash',

  // Startup Splash Window (isolated sender)
  SPLASH_GET_CONFIG: 'naveasy:splash:get-config',
  SPLASH_FINISHED: 'naveasy:splash:finished',

  // Frameless Window Controls
  WINDOW_MINIMIZE: 'naveasy:window:minimize',
  WINDOW_TOGGLE_MAXIMIZE: 'naveasy:window:toggle-maximize',
  WINDOW_CLOSE: 'naveasy:window:close',
  WINDOW_GET_STATE: 'naveasy:window:get-state',

  // Browser Tabs
  TAB_CREATE: 'naveasy:tab:create',
  TAB_SWITCH: 'naveasy:tab:switch',
  TAB_CLOSE: 'naveasy:tab:close',
  TAB_DUPLICATE: 'naveasy:tab:duplicate',

  // Viewports & Navigation
  VIEWPORT_CREATE: 'naveasy:viewport:create',
  VIEWPORT_CLOSE: 'naveasy:viewport:close',
  VIEWPORT_SET_ACTIVE: 'naveasy:viewport:set-active',
  VIEWPORT_UPDATE_PRESET: 'naveasy:viewport:update-preset',
  VIEWPORT_ROTATE: 'naveasy:viewport:rotate',
  VIEWPORT_SET_PROFILE: 'naveasy:viewport:set-profile',
  VIEWPORT_SET_FLUID_MODE: 'naveasy:viewport:set-fluid-mode',
  VIEWPORT_NAVIGATE: 'naveasy:viewport:navigate',
  VIEWPORT_GO_BACK: 'naveasy:viewport:go-back',
  VIEWPORT_GO_FORWARD: 'naveasy:viewport:go-forward',
  VIEWPORT_RELOAD: 'naveasy:viewport:reload',
  VIEWPORT_STOP: 'naveasy:viewport:stop',
  VIEWPORT_SET_SYNC: 'naveasy:viewport:set-sync',
  VIEWPORT_SET_SYNC_SCROLL: 'naveasy:viewport:set-sync-scroll',
  VIEWPORT_UPDATE_BOUNDS: 'naveasy:viewport:update-bounds',
  VIEWPORT_SET_SUSPENDED: 'naveasy:viewport:set-suspended',
  VIEWPORT_OPEN_DEVTOOLS: 'naveasy:viewport:open-devtools',
  VIEWPORT_CLOSE_DEVTOOLS: 'naveasy:viewport:close-devtools',
  VIEWPORT_CAPTURE_SCREENSHOT: 'naveasy:viewport:capture-screenshot',

  // Profiles & Proxy
  PROFILE_LIST: 'naveasy:profile:list',
  PROFILE_CREATE: 'naveasy:profile:create',
  PROFILE_SWITCH: 'naveasy:profile:switch',
  PROFILE_DELETE: 'naveasy:profile:delete',
  PROFILE_SET_PROXY: 'naveasy:profile:set-proxy',
  PROFILE_CLEAR_DATA: 'naveasy:profile:clear-data',

  // Network / CDP / JWT / Throttling / Replay / HAR
  NETWORK_LIST: 'naveasy:network:list',
  NETWORK_CLEAR: 'naveasy:network:clear',
  NETWORK_SET_CONDITIONS: 'naveasy:network:set-conditions',
  NETWORK_SET_CACHE_DISABLED: 'naveasy:network:set-cache-disabled',
  NETWORK_REPLAY: 'naveasy:network:replay',
  NETWORK_EXPORT_HAR: 'naveasy:network:export-har',
  JWT_DECODE: 'naveasy:jwt:decode',

  // Security Audit
  SECURITY_GET_REPORT: 'naveasy:security:get-report',
  SECURITY_REAUDIT: 'naveasy:security:reaudit',
  SECURITY_EXPORT_REPORT: 'naveasy:security:export-report',

  // Mock Engine
  MOCK_LIST: 'naveasy:mock:list',
  MOCK_ADD: 'naveasy:mock:add',
  MOCK_UPDATE: 'naveasy:mock:update',
  MOCK_REMOVE: 'naveasy:mock:remove',
  MOCK_TOGGLE: 'naveasy:mock:toggle',
  MOCK_MOVE: 'naveasy:mock:move',
  MOCK_EXPORT_JSON: 'naveasy:mock:export-json',
  MOCK_IMPORT_JSON: 'naveasy:mock:import-json',
  MOCK_CLEAR_HITS: 'naveasy:mock:clear-hits',

  // Unified Console
  CONSOLE_LIST: 'naveasy:console:list',
  CONSOLE_CLEAR: 'naveasy:console:clear',

  // Cookies & Web Storage
  COOKIES_LIST: 'naveasy:cookies:list',
  COOKIES_SET: 'naveasy:cookies:set',
  COOKIES_REMOVE: 'naveasy:cookies:remove',
  STORAGE_GET: 'naveasy:storage:get',
  STORAGE_SET: 'naveasy:storage:set',
  STORAGE_REMOVE: 'naveasy:storage:remove',
  STORAGE_CLEAR: 'naveasy:storage:clear',

  // Bookmarks
  BOOKMARKS_LIST: 'naveasy:bookmarks:list',
  BOOKMARKS_ADD: 'naveasy:bookmarks:add',
  BOOKMARKS_REMOVE: 'naveasy:bookmarks:remove',

  // Search Engine, Omnibox, History & Downloads (v2.3)
  SETTINGS_SET_SEARCH_ENGINE: 'naveasy:settings:set-search-engine',
  OMNIBOX_SUGGEST: 'naveasy:omnibox:suggest',
  HISTORY_LIST: 'naveasy:history:list',
  HISTORY_CLEAR: 'naveasy:history:clear',
  HISTORY_REMOVE: 'naveasy:history:remove',
  DOWNLOAD_LIST: 'naveasy:download:list',
  DOWNLOAD_CANCEL: 'naveasy:download:cancel',
  DOWNLOAD_SHOW_IN_FOLDER: 'naveasy:download:show-in-folder',
  DOWNLOAD_CLEAR: 'naveasy:download:clear',

  // Installed Web Apps (Site as App / PWA)
  WEBAPPS_LIST: 'naveasy:webapps:list',
  WEBAPPS_INSTALL: 'naveasy:webapps:install',
  WEBAPPS_LAUNCH: 'naveasy:webapps:launch',
  WEBAPPS_UNINSTALL: 'naveasy:webapps:uninstall',

  // NavEasy Remote (Full-PC AnyDesk Parity + Parallel Mode)
  REMOTE_GET_STATE: 'naveasy:remote:get-state',
  REMOTE_UPDATE_CONFIG: 'naveasy:remote:update-config',
  REMOTE_LIST_DISPLAYS: 'naveasy:remote:list-displays',
  REMOTE_CREATE_CHALLENGE: 'naveasy:remote:create-challenge',
  REMOTE_VERIFY_CHALLENGE: 'naveasy:remote:verify-challenge',
  REMOTE_SET_SESSION_FLAGS: 'naveasy:remote:set-session-flags',
  REMOTE_END_SESSION: 'naveasy:remote:end-session',
  REMOTE_INJECT_INPUT: 'naveasy:remote:inject-input',
  REMOTE_INJECT_INPUT_FAST: 'naveasy:remote:inject-input-fast',
  REMOTE_CLIPBOARD_WRITE: 'naveasy:remote:clipboard-write',
  REMOTE_CLIPBOARD_READ: 'naveasy:remote:clipboard-read',
  REMOTE_LOCAL_CLIPBOARD_READ: 'naveasy:remote:local-clipboard-read',
  REMOTE_LOCAL_CLIPBOARD_WRITE: 'naveasy:remote:local-clipboard-write',
  REMOTE_SYSTEM_ACTION: 'naveasy:remote:system-action',
  REMOTE_GET_SYSTEM_INFO: 'naveasy:remote:get-system-info',
  REMOTE_SET_PRIVACY_SCREEN: 'naveasy:remote:set-privacy-screen',
  REMOTE_SET_BLOCK_HOST_INPUT: 'naveasy:remote:set-block-host-input',
  REMOTE_WHITEBOARD_OP: 'naveasy:remote:whiteboard-op',
  REMOTE_FS_LIST: 'naveasy:remote:fs-list',
  REMOTE_FS_MKDIR: 'naveasy:remote:fs-mkdir',
  REMOTE_FS_READ_CHUNK: 'naveasy:remote:fs-read-chunk',
  REMOTE_FS_WRITE_CHUNK: 'naveasy:remote:fs-write-chunk',
  REMOTE_FS_CANCEL_UPLOAD: 'naveasy:remote:fs-cancel-upload',
  REMOTE_SAVE_PEER: 'naveasy:remote:save-peer',
  REMOTE_REMOVE_PEER: 'naveasy:remote:remove-peer',
  REMOTE_TOGGLE_FAVORITE_PEER: 'naveasy:remote:toggle-favorite-peer',
  REMOTE_RECORD_RECENT_SESSION: 'naveasy:remote:record-recent-session',
  REMOTE_NOTIFY_HOST_ATTENTION: 'naveasy:remote:notify-host-attention',
  REMOTE_START_LOCAL_RELAY: 'naveasy:remote:start-local-relay',
  REMOTE_STOP_LOCAL_RELAY: 'naveasy:remote:stop-local-relay',
  REMOTE_START_PARALLEL_STREAM: 'naveasy:remote:start-parallel-stream',
  REMOTE_STOP_PARALLEL_STREAM: 'naveasy:remote:stop-parallel-stream',
  REMOTE_PARALLEL_NAVIGATE: 'naveasy:remote:parallel-navigate',

  // Auto-Updater (GitHub Releases via electron-updater)
  UPDATE_GET_STATE: 'naveasy:update:get-state',
  UPDATE_CHECK: 'naveasy:update:check',
  UPDATE_DOWNLOAD: 'naveasy:update:download',
  UPDATE_INSTALL: 'naveasy:update:install',

  // Embedded TelTech Tower Hub & Bridge
  TOWER_GET_RUNTIME_CONFIG: 'naveasy:tower:get-runtime-config',
  TOWER_INSTALL_HOOKS: 'naveasy:tower:install-hooks',
  TOWER_UNINSTALL_HOOKS: 'naveasy:tower:uninstall-hooks',

  // Password Manager (Encrypted Vault, Auto-Save Prompt & Autofill)
  PASSWORDS_GET_VAULT: 'naveasy:passwords:get-vault',
  PASSWORDS_ADD: 'naveasy:passwords:add',
  PASSWORDS_UPDATE: 'naveasy:passwords:update',
  PASSWORDS_REMOVE: 'naveasy:passwords:remove',
  PASSWORDS_REVEAL: 'naveasy:passwords:reveal',
  PASSWORDS_COPY: 'naveasy:passwords:copy',
  PASSWORDS_FILL_IN_VIEWPORT: 'naveasy:passwords:fill-in-viewport',
  PASSWORDS_ADD_NEVER_SAVE: 'naveasy:passwords:add-never-save',
  PASSWORDS_REMOVE_NEVER_SAVE: 'naveasy:passwords:remove-never-save',
  PASSWORDS_UPDATE_SETTINGS: 'naveasy:passwords:update-settings',
  PASSWORDS_PROMPT_RESOLVE: 'naveasy:passwords:prompt-resolve',
  PASSWORDS_IMPORT_CSV: 'naveasy:passwords:import-csv',
  PASSWORDS_EXPORT_CSV: 'naveasy:passwords:export-csv',
  PASSWORDS_GENERATE: 'naveasy:passwords:generate',

  // Internal Sandboxed Viewport Autofill Channels (strictly verified to managed WebContentsView)
  PASSWORD_INTERNAL_QUERY: 'naveasy:pw-internal:query',
  PASSWORD_INTERNAL_FILL: 'naveasy:pw-internal:fill',
  PASSWORD_INTERNAL_CAPTURE: 'naveasy:pw-internal:capture',
  PASSWORD_INTERNAL_USERNAME_HINT: 'naveasy:pw-internal:username-hint',
  PASSWORD_INTERNAL_APPLY_FILL: 'naveasy:pw-internal:apply-fill',

  // Events (Main -> Renderer)
  EVENT_VIEWPORTS_CHANGED: 'naveasy:event:viewports-changed',
  EVENT_PROFILES_CHANGED: 'naveasy:event:profiles-changed',
  EVENT_NETWORK_ENTRY: 'naveasy:event:network-entry',
  EVENT_NETWORK_BATCH: 'naveasy:event:network-batch',
  EVENT_NETWORK_CLEARED: 'naveasy:event:network-cleared',
  EVENT_SECURITY_REPORT: 'naveasy:event:security-report',
  EVENT_MOCK_RULES_CHANGED: 'naveasy:event:mock-rules-changed',
  EVENT_MOCK_HIT: 'naveasy:event:mock-hit',
  EVENT_NAVIGATION_BLOCKED: 'naveasy:event:navigation-blocked',
  EVENT_CONSOLE_ENTRY: 'naveasy:event:console-entry',
  EVENT_CONSOLE_CLEARED: 'naveasy:event:console-cleared',
  EVENT_SHORTCUT: 'naveasy:event:shortcut',
  EVENT_BOOKMARKS_CHANGED: 'naveasy:event:bookmarks-changed',
  EVENT_WINDOW_STATE: 'naveasy:event:window-state',
  EVENT_PREFERENCES_CHANGED: 'naveasy:event:preferences-changed',
  EVENT_SPLASH_PLAY: 'naveasy:event:splash-play',
  EVENT_SPLASH_MAIN_READY: 'naveasy:event:splash-main-ready',
  EVENT_SETTINGS_CHANGED: 'naveasy:event:settings-changed',
  EVENT_HISTORY_CHANGED: 'naveasy:event:history-changed',
  EVENT_DOWNLOADS_CHANGED: 'naveasy:event:downloads-changed',
  EVENT_WEBAPPS_CHANGED: 'naveasy:event:webapps-changed',
  EVENT_REMOTE_STATE_CHANGED: 'naveasy:event:remote-state-changed',
  EVENT_REMOTE_PARALLEL_FRAME: 'naveasy:event:remote-parallel-frame',
  EVENT_REMOTE_HOST_CLIPBOARD: 'naveasy:event:remote-host-clipboard',
  EVENT_REMOTE_SECURITY_ESCAPE: 'naveasy:event:remote-security-escape',
  EVENT_UPDATE_STATE: 'naveasy:event:update-state',
  EVENT_TOWER_STATUS: 'naveasy:event:tower-status',
  EVENT_PASSWORDS_CHANGED: 'naveasy:event:passwords-changed',
  EVENT_PASSWORD_PROMPT: 'naveasy:event:password-prompt',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

// ============================================================================
// Validation Helpers
// ============================================================================

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

const MAX_URL_LENGTH = 8192;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const BARE_LOCALHOST_RE =
  /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?(\/.*|\?.*|#.*)?$/i;
const BARE_IPV4_RE =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(:\d{1,5})?([/?#].*)?$/;
const SINGLE_LABEL_PORT_RE =
  /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?:\d{1,5}([/?#].*)?$/;
const BARE_DOMAIN_RE =
  /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}(:\d{1,5})?([/?#].*)?$/;
const MISSING_SLASH_HTTP_RE = /^(https?):(?!\/\/)(.+)$/i;
const EXPLICIT_SCHEME_SLASH_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const FORBIDDEN_SCHEME_PREFIX_RE =
  /^(?:file|javascript|data|chrome|chrome-extension|devtools|about|vbscript|ftp|ftps|blob|ws|wss|mailto|tel|view-source|filesystem):/i;
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

const VALID_PRESETS = new Set<ViewportPresetId>([
  'mobile',
  'tablet',
  'desktop',
  'custom',
]);
const VALID_PROFILE_KINDS = new Set<ProfileKind>(['persist', 'temp']);
const VALID_PROXY_MODES = new Set<ProxyMode>([
  'direct',
  'fixed_servers',
  'pac_script',
  'system',
]);
const VALID_MOCK_MATCH_TYPES = new Set<MockMatchType>([
  'substring',
  'glob',
  'regex',
]);
const VALID_MOCK_METHODS = new Set<MockHttpMethod>([
  'ALL',
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);
const VALID_REPLAY_METHODS = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);
const VALID_NETWORK_CONDITIONS = new Set<NetworkConditionPresetId>([
  'online',
  'fast-3g',
  'slow-3g',
  'offline',
]);
const VALID_COOKIE_SAME_SITE = new Set<SessionCookieSameSite>([
  'unspecified',
  'no_restriction',
  'lax',
  'strict',
]);
const VALID_STORAGE_KINDS = new Set<WebStorageKind>(['local', 'session']);
const VALID_SEARCH_ENGINES = new Set<SearchEngineId>([
  'google',
  'duckduckgo',
  'bing',
  'brave',
]);

/**
 * Builds a search URL for the chosen search engine (defaulting cleanly to Google).
 */
export function buildSearchUrl(
  query: string,
  engine: SearchEngineId = 'google',
): string {
  const cfg = SEARCH_ENGINES[engine] ?? SEARCH_ENGINES.google;
  return cfg.searchUrlTemplate.replace('{query}', encodeURIComponent(query.trim()));
}

/**
 * Produces a clean native Chromium desktop User-Agent string with ZERO `Electron/`
 * or `naveasy/` tokens while preserving the exact live `Chrome/<version>` version.
 */
export function buildNativeDesktopUserAgent(
  rawFallbackUa?: string,
  chromeVersion?: string,
): string {
  const cleanChromeVer =
    typeof chromeVersion === 'string' && /^\d+(?:\.\d+){1,3}$/.test(chromeVersion.trim())
      ? chromeVersion.trim()
      : undefined;

  if (typeof rawFallbackUa === 'string' && rawFallbackUa.trim().length > 0) {
    let cleaned = rawFallbackUa
      .replace(/\s*Electron\/[^\s]+/gi, '')
      .replace(/\s*naveasy\/[^\s]+/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    if (cleanChromeVer) {
      if (/Chrome\/[^\s]+/i.test(cleaned)) {
        cleaned = cleaned.replace(/Chrome\/[^\s]+/i, `Chrome/${cleanChromeVer}`);
      } else if (/Safari\/[^\s]+/i.test(cleaned)) {
        cleaned = cleaned.replace(
          /Safari\/[^\s]+/i,
          `Chrome/${cleanChromeVer} $&`,
        );
      } else {
        cleaned = `${cleaned} Chrome/${cleanChromeVer} Safari/537.36`;
      }
    }

    if (cleaned.length > 0 && /Chrome\/[^\s]+/i.test(cleaned)) {
      return cleaned;
    }
  }

  const ver = cleanChromeVer ?? '136.0.0.0';
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${ver} Safari/537.36`;
}

const PROTECTED_AUTH_HOSTS = new Set([
  'accounts.google.com',
  'accounts.youtube.com',
  'myaccount.google.com',
  'login.microsoftonline.com',
  'login.live.com',
  'appleid.apple.com',
  'idmsa.apple.com',
]);

/**
 * Returns true for sensitive identity-provider hosts where an attached CDP debugger
 * (`Runtime.enable` / `Network.enable`) would either trigger anti-automation login
 * rejections (e.g. Google `/v3/signin/rejected`) or expose credentials in DevTools logs.
 */
export function isProtectedAuthUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (PROTECTED_AUTH_HOSTS.has(host)) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Returns true when a URL looks like a third-party OAuth/SSO popup flow that
 * commonly depends on `window.opener` / `postMessage` back to the initiating tab.
 */
export function isOAuthPopupUrl(rawUrl: string): boolean {
  if (isProtectedAuthUrl(rawUrl)) return true;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const p = parsed.pathname.toLowerCase();
    if (
      host.endsWith('.auth0.com') ||
      host.endsWith('.okta.com') ||
      host === 'id.atlassian.com' ||
      host === 'auth.atlassian.com'
    ) {
      return true;
    }
    if (
      p.includes('/oauth') ||
      p.includes('/authorize') ||
      p.includes('/signin') ||
      p.includes('/login/oauth') ||
      p.includes('/saml')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Builds Chrome's standard reduced desktop User-Agent (`Chrome/<major>.0.0.0`)
 * used by real Google Chrome on auth endpoints.
 */
export function buildReducedChromeUserAgent(
  chromeVersion?: string,
  platform: string = typeof process !== 'undefined' ? process.platform : 'win32',
): string {
  const majorMatch =
    typeof chromeVersion === 'string'
      ? /^(\d+)/.exec(chromeVersion.trim())
      : null;
  const major = majorMatch ? majorMatch[1] : '136';
  const osToken =
    platform === 'darwin'
      ? 'Macintosh; Intel Mac OS X 10_15_7'
      : platform === 'linux'
        ? 'X11; Linux x86_64'
        : 'Windows NT 10.0; Win64; x64';
  return `Mozilla/5.0 (${osToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/**
 * Builds coherent `Sec-CH-UA` Client Hints headers matching real Google Chrome
 * for the live Chromium version.
 */
export function buildChromeClientHintsHeaders(
  chromeVersion?: string,
  platform: string = typeof process !== 'undefined' ? process.platform : 'win32',
): {
  secChUa: string;
  secChUaFullVersionList: string;
  secChUaPlatform: string;
  secChUaMobile: string;
} {
  const cleanFull =
    typeof chromeVersion === 'string' &&
    /^\d+(?:\.\d+){1,3}$/.test(chromeVersion.trim())
      ? chromeVersion.trim()
      : '136.0.0.0';
  const major = cleanFull.split('.')[0] || '136';
  const platLabel =
    platform === 'darwin'
      ? '"macOS"'
      : platform === 'linux'
        ? '"Linux"'
        : '"Windows"';

  return {
    secChUa: `"Chromium";v="${major}", "Google Chrome";v="${major}", "Not:A-Brand";v="99"`,
    secChUaFullVersionList: `"Chromium";v="${cleanFull}", "Google Chrome";v="${cleanFull}", "Not:A-Brand";v="99.0.0.0"`,
    secChUaPlatform: platLabel,
    secChUaMobile: '?0',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function validateId(
  raw: unknown,
  fieldName = 'id',
): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: `${fieldName} must be a string` };
  }
  if (CONTROL_CHARS_RE.test(raw)) {
    return { ok: false, error: `${fieldName} contains control characters` };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 128) {
    return { ok: false, error: `${fieldName} must be between 1 and 128 chars` };
  }
  if (!/^[a-zA-Z0-9._:-]+$/.test(trimmed)) {
    return { ok: false, error: `${fieldName} contains invalid characters` };
  }
  return { ok: true, value: trimmed };
}

/**
 * Strict URL allowlist policy for NavEasy (v2.1):
 * - Allows ONLY `http://` and `https://` final protocols.
 * - ALWAYS rejects dangerous schemes (`file:`, `javascript:`, `data:`, `chrome:`, `devtools:`,
 *   `about:`, `vbscript:`, `ftp:`, `blob:`, `ws:`, `wss:`, `mailto:`, `view-source:`, `filesystem:`)
 *   and unknown `scheme://` URLs.
 * - Fixes missing double-slash typos (`https:google.com` -> `https://google.com`).
 * - Normalizes bare localhost/loopback, valid IPv4 (`192.168.1.10:3000`), and single-label
 *   hosts with explicit port (`intranet:8080`) to `http://...` when `allowBareLocalhost` is true.
 * - Normalizes valid bare domains (`google.com`, `sub.domain.dev:8443/path?q=a b`) to `https://...`
 *   (safely encoding spaces in path/query) when `allowBareDomains` is true.
 * - When `allowSearchFallback: true` (address bar only; default `false`), plain search queries
 *   without forbidden schemes normalize to `https://www.google.com/search?q=...`.
 */
export function validateNavigationUrl(
  rawUrl: unknown,
  options?: {
    allowBareLocalhost?: boolean;
    allowBareDomains?: boolean;
    allowSearchFallback?: boolean;
    searchEngine?: SearchEngineId;
  },
): ValidationResult<string> {
  if (typeof rawUrl !== 'string') {
    return { ok: false, error: 'URL must be a string' };
  }
  if (CONTROL_CHARS_RE.test(rawUrl)) {
    return { ok: false, error: 'URL contains forbidden control characters' };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'URL cannot be empty' };
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    return { ok: false, error: `URL exceeds maximum length (${MAX_URL_LENGTH})` };
  }

  // Reject known dangerous schemes immediately before any normalization or search fallback
  if (FORBIDDEN_SCHEME_PREFIX_RE.test(trimmed)) {
    return {
      ok: false,
      error:
        'Disallowed URL scheme. Only http://, https://, and valid domains/localhost are permitted.',
    };
  }

  // Reject unknown explicit `scheme://` protocols (anything other than http:// or https://)
  if (EXPLICIT_SCHEME_SLASH_RE.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return {
      ok: false,
      error:
        'Disallowed URL scheme. Only http://, https://, and valid domains/localhost are permitted.',
    };
  }

  const allowBareLocalhost = options?.allowBareLocalhost ?? true;
  const allowBareDomains = options?.allowBareDomains ?? true;
  const allowSearchFallback = options?.allowSearchFallback ?? false;

  let candidate = trimmed;
  let hadExplicitHttpScheme = /^https?:\/\//i.test(candidate);

  // Repair missing double-slash typos like `https:google.com` or `http:localhost:3000`
  if (!hadExplicitHttpScheme) {
    const missingSlashMatch = MISSING_SLASH_HTTP_RE.exec(candidate);
    if (missingSlashMatch) {
      const rest = missingSlashMatch[2].replace(/^\/+/, '');
      if (rest.length > 0) {
        candidate = `${missingSlashMatch[1].toLowerCase()}://${rest}`;
        hadExplicitHttpScheme = true;
      }
    }
  }

  let matchedLocalOrHost = false;
  if (!hadExplicitHttpScheme) {
    if (
      allowBareLocalhost &&
      (BARE_LOCALHOST_RE.test(candidate) ||
        BARE_IPV4_RE.test(candidate) ||
        SINGLE_LABEL_PORT_RE.test(candidate))
    ) {
      candidate = `http://${candidate}`;
      matchedLocalOrHost = true;
    } else if (allowBareDomains && BARE_DOMAIN_RE.test(candidate)) {
      candidate = `https://${candidate}`;
      matchedLocalOrHost = true;
    }
  }

  if (!/^https?:\/\//i.test(candidate)) {
    if (allowSearchFallback && !hadExplicitHttpScheme && !matchedLocalOrHost) {
      return {
        ok: true,
        value: buildSearchUrl(trimmed, options?.searchEngine ?? 'google'),
      };
    }
    return {
      ok: false,
      error:
        'Disallowed URL scheme. Only http://, https://, and valid domains/localhost are permitted.',
    };
  }

  // Reject whitespace inside the authority/host part while encoding spaces in path/query/hash
  const afterScheme = candidate.replace(/^https?:\/\//i, '');
  const delimIdx = afterScheme.search(/[/?#]/);
  const authorityPart =
    delimIdx === -1 ? afterScheme : afterScheme.slice(0, delimIdx);
  if (/\s/.test(authorityPart)) {
    return { ok: false, error: 'URL host cannot contain whitespace' };
  }
  if (delimIdx !== -1) {
    const rest = afterScheme.slice(delimIdx);
    if (/\s/.test(rest)) {
      // Only permit spaces in path/query when bare-domain/address-bar normalization is allowed
      if (!allowBareDomains && !allowSearchFallback) {
        return { ok: false, error: 'URL cannot contain whitespace' };
      }
      const schemePrefix = candidate.slice(0, candidate.indexOf('://') + 3);
      candidate = `${schemePrefix}${authorityPart}${rest.replace(/ /g, '%20')}`;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'Invalid URL syntax' };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return {
      ok: false,
      error: `Scheme "${parsed.protocol}" is not allowed. Only http: and https: are permitted.`,
    };
  }

  if (!parsed.hostname) {
    return { ok: false, error: 'URL must include a valid host' };
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return { ok: false, error: 'URL port must be between 1 and 65535' };
    }
  }

  return { ok: true, value: parsed.toString() };
}

/**
 * Strictly validates full http(s):// URLs for Electron navigation hooks
 * (`will-navigate`, `will-redirect`, `setWindowOpenHandler`) — disables bare-host and search normalization.
 */
export function isAllowedNavigationUrl(rawUrl: string): boolean {
  return validateNavigationUrl(rawUrl, {
    allowBareLocalhost: false,
    allowBareDomains: false,
    allowSearchFallback: false,
  }).ok;
}

export function validateProxyConfig(raw: unknown): ValidationResult<ProxyConfig> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Proxy config must be an object' };
  }

  const mode = raw.mode;
  if (typeof mode !== 'string' || !VALID_PROXY_MODES.has(mode as ProxyMode)) {
    return {
      ok: false,
      error: 'Proxy mode must be direct, fixed_servers, pac_script, or system',
    };
  }

  let proxyRules: string | undefined;
  if (raw.proxyRules !== undefined) {
    if (typeof raw.proxyRules !== 'string') {
      return { ok: false, error: 'proxyRules must be a string' };
    }
    if (CONTROL_CHARS_RE.test(raw.proxyRules)) {
      return { ok: false, error: 'proxyRules contains control characters' };
    }
    proxyRules = raw.proxyRules.trim();
  }

  let pacScript: string | undefined;
  if (raw.pacScript !== undefined) {
    if (typeof raw.pacScript !== 'string') {
      return { ok: false, error: 'pacScript must be a string' };
    }
    if (CONTROL_CHARS_RE.test(raw.pacScript)) {
      return { ok: false, error: 'pacScript contains control characters' };
    }
    pacScript = raw.pacScript.trim();
  }

  let proxyBypassRules: string | undefined;
  if (raw.proxyBypassRules !== undefined) {
    if (typeof raw.proxyBypassRules !== 'string') {
      return { ok: false, error: 'proxyBypassRules must be a string' };
    }
    if (CONTROL_CHARS_RE.test(raw.proxyBypassRules)) {
      return { ok: false, error: 'proxyBypassRules contains control characters' };
    }
    if (raw.proxyBypassRules.length > 2048) {
      return { ok: false, error: 'proxyBypassRules exceeds maximum length (2048)' };
    }
    proxyBypassRules = raw.proxyBypassRules.trim();
  }

  if (mode === 'fixed_servers') {
    if (!proxyRules || proxyRules.length === 0 || proxyRules.length > 2048) {
      return {
        ok: false,
        error: 'fixed_servers mode requires non-empty proxyRules (<= 2048 chars)',
      };
    }
  }

  if (mode === 'pac_script') {
    if (!pacScript) {
      return { ok: false, error: 'pac_script mode requires a pacScript URL' };
    }
    const pacUrlCheck = validateNavigationUrl(pacScript, {
      allowBareLocalhost: true,
      allowBareDomains: false,
    });
    if (!pacUrlCheck.ok) {
      return {
        ok: false,
        error: `Invalid pacScript URL: ${pacUrlCheck.error}`,
      };
    }
    return {
      ok: true,
      value: {
        mode: 'pac_script',
        pacScript: pacUrlCheck.value,
        proxyBypassRules: proxyBypassRules || undefined,
      },
    };
  }

  return {
    ok: true,
    value: {
      mode: mode as ProxyMode,
      proxyRules: mode === 'fixed_servers' ? proxyRules : undefined,
      proxyBypassRules: proxyBypassRules || undefined,
    },
  };
}

export function validateProfileInput(
  raw: unknown,
): ValidationResult<CreateProfileInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Profile input must be an object' };
  }

  if (typeof raw.name !== 'string') {
    return { ok: false, error: 'Profile name must be a string' };
  }
  if (CONTROL_CHARS_RE.test(raw.name)) {
    return { ok: false, error: 'Profile name contains invalid control characters' };
  }
  const name = raw.name.trim();
  if (name.length < 1 || name.length > 64) {
    return { ok: false, error: 'Profile name must be between 1 and 64 characters' };
  }

  const kind = raw.kind;
  if (typeof kind !== 'string' || !VALID_PROFILE_KINDS.has(kind as ProfileKind)) {
    return { ok: false, error: 'Profile kind must be "persist" or "temp"' };
  }

  let proxy: ProxyConfig | undefined;
  if (raw.proxy !== undefined) {
    const proxyRes = validateProxyConfig(raw.proxy);
    if (!proxyRes.ok) return proxyRes;
    proxy = proxyRes.value;
  }

  return {
    ok: true,
    value: {
      name,
      kind: kind as ProfileKind,
      proxy,
    },
  };
}

export function validateCreateViewportInput(
  raw: unknown,
): ValidationResult<CreateViewportInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Viewport input must be an object' };
  }

  const preset = raw.preset;
  if (
    typeof preset !== 'string' ||
    !VALID_PRESETS.has(preset as ViewportPresetId)
  ) {
    return {
      ok: false,
      error: 'Viewport preset must be mobile, tablet, desktop, or custom',
    };
  }

  let label: string | undefined;
  if (raw.label !== undefined) {
    if (
      typeof raw.label !== 'string' ||
      CONTROL_CHARS_RE.test(raw.label) ||
      raw.label.trim().length > 64
    ) {
      return { ok: false, error: 'Viewport label must be a string <= 64 chars' };
    }
    label = raw.label.trim() || undefined;
  }

  let width: number | undefined;
  if (raw.width !== undefined) {
    if (!isFiniteNumber(raw.width) || raw.width < 200 || raw.width > 4096) {
      return { ok: false, error: 'Viewport width must be between 200 and 4096' };
    }
    width = Math.round(raw.width);
  }

  let height: number | undefined;
  if (raw.height !== undefined) {
    if (!isFiniteNumber(raw.height) || raw.height < 200 || raw.height > 4096) {
      return { ok: false, error: 'Viewport height must be between 200 and 4096' };
    }
    height = Math.round(raw.height);
  }

  let deviceScaleFactor: number | undefined;
  if (raw.deviceScaleFactor !== undefined) {
    if (
      !isFiniteNumber(raw.deviceScaleFactor) ||
      raw.deviceScaleFactor < 0.5 ||
      raw.deviceScaleFactor > 4
    ) {
      return {
        ok: false,
        error: 'deviceScaleFactor must be between 0.5 and 4',
      };
    }
    deviceScaleFactor = Number(raw.deviceScaleFactor.toFixed(2));
  }

  if (preset === 'custom' && (width === undefined || height === undefined)) {
    return {
      ok: false,
      error: 'Custom viewport preset requires explicit width and height',
    };
  }

  let userAgent: string | undefined;
  if (raw.userAgent !== undefined) {
    if (
      typeof raw.userAgent !== 'string' ||
      raw.userAgent.length > 512 ||
      CONTROL_CHARS_RE.test(raw.userAgent)
    ) {
      return { ok: false, error: 'Invalid userAgent string' };
    }
    userAgent = raw.userAgent.trim() || undefined;
  }

  let initialUrl: string | undefined;
  if (raw.initialUrl !== undefined && raw.initialUrl !== '') {
    const urlRes = validateNavigationUrl(raw.initialUrl);
    if (!urlRes.ok) return urlRes;
    initialUrl = urlRes.value;
  }

  let profileId: string | undefined;
  if (raw.profileId !== undefined && raw.profileId !== '') {
    const pfRes = validateId(raw.profileId, 'profileId');
    if (!pfRes.ok) return pfRes;
    profileId = pfRes.value;
  }

  return {
    ok: true,
    value: {
      preset: preset as ViewportPresetId,
      label,
      width,
      height,
      deviceScaleFactor,
      mobile: typeof raw.mobile === 'boolean' ? raw.mobile : undefined,
      hasTouch: typeof raw.hasTouch === 'boolean' ? raw.hasTouch : undefined,
      userAgent,
      initialUrl,
      profileId,
      fluidMode: typeof raw.fluidMode === 'boolean' ? raw.fluidMode : undefined,
    },
  };
}

export function validateViewportBounds(
  raw: unknown,
): ValidationResult<ViewportBoundsRect[]> {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Viewport bounds payload must be an array' };
  }
  if (raw.length > 16) {
    return { ok: false, error: 'Too many viewport bounds entries (max 16)' };
  }

  const sanitized: ViewportBoundsRect[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      return { ok: false, error: 'Each viewport bounds entry must be an object' };
    }
    const idCheck = validateId(item.viewportId, 'viewportId');
    if (!idCheck.ok) return idCheck;

    if (
      !isFiniteNumber(item.x) ||
      !isFiniteNumber(item.y) ||
      !isFiniteNumber(item.width) ||
      !isFiniteNumber(item.height)
    ) {
      return {
        ok: false,
        error: 'Viewport bounds x, y, width, height must be finite numbers',
      };
    }

    if (
      item.x < -10000 ||
      item.x > 20000 ||
      item.y < -10000 ||
      item.y > 20000 ||
      item.width < 0 ||
      item.width > 10000 ||
      item.height < 0 ||
      item.height > 10000
    ) {
      return { ok: false, error: 'Viewport bounds dimensions out of range' };
    }

    if (typeof item.visible !== 'boolean') {
      return { ok: false, error: 'Viewport bounds visible must be a boolean' };
    }

    let zoomFactor: number | undefined;
    if (item.zoomFactor !== undefined) {
      if (
        !isFiniteNumber(item.zoomFactor) ||
        item.zoomFactor < 0.25 ||
        item.zoomFactor > 3
      ) {
        return {
          ok: false,
          error: 'Viewport bounds zoomFactor must be between 0.25 and 3',
        };
      }
      zoomFactor = Number(item.zoomFactor.toFixed(3));
    }

    let emulateSlotSize: boolean | undefined;
    if (item.emulateSlotSize !== undefined) {
      if (typeof item.emulateSlotSize !== 'boolean') {
        return {
          ok: false,
          error: 'Viewport bounds emulateSlotSize must be a boolean',
        };
      }
      emulateSlotSize = item.emulateSlotSize;
    }

    const rect: ViewportBoundsRect = {
      viewportId: idCheck.value,
      x: Math.round(item.x),
      y: Math.round(item.y),
      width: Math.round(item.width),
      height: Math.round(item.height),
      visible: item.visible,
    };
    if (zoomFactor !== undefined) rect.zoomFactor = zoomFactor;
    if (emulateSlotSize !== undefined) rect.emulateSlotSize = emulateSlotSize;
    sanitized.push(rect);
  }

  return { ok: true, value: sanitized };
}

function validateHeadersArray(
  raw: unknown,
): ValidationResult<NetworkHeader[]> {
  if (raw === undefined) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Headers must be an array' };
  }
  if (raw.length > 64) {
    return { ok: false, error: 'Headers cannot exceed 64 entries' };
  }
  const result: NetworkHeader[] = [];
  for (const h of raw) {
    if (!isRecord(h) || typeof h.name !== 'string' || typeof h.value !== 'string') {
      return {
        ok: false,
        error: 'Each header must have string name and value',
      };
    }
    if (CONTROL_CHARS_RE.test(h.name) || CONTROL_CHARS_RE.test(h.value)) {
      return { ok: false, error: `Header "${h.name}" contains control characters` };
    }
    const name = h.name.trim();
    const value = h.value;
    if (name.length === 0 || name.length > 128 || /[:\s]/.test(name)) {
      return { ok: false, error: `Invalid header name: "${h.name}"` };
    }
    if (value.length > 8192) {
      return { ok: false, error: `Invalid header value for "${name}"` };
    }
    result.push({ name, value });
  }
  return { ok: true, value: result };
}

export function validateMockRuleInput(
  raw: unknown,
): ValidationResult<CreateMockRuleInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Mock rule input must be an object' };
  }

  if (typeof raw.name !== 'string') {
    return { ok: false, error: 'Mock rule name must be a string' };
  }
  const name = raw.name.trim();
  if (name.length < 1 || name.length > 128) {
    return { ok: false, error: 'Mock rule name must be between 1 and 128 chars' };
  }

  const matchType = raw.matchType;
  if (
    typeof matchType !== 'string' ||
    !VALID_MOCK_MATCH_TYPES.has(matchType as MockMatchType)
  ) {
    return {
      ok: false,
      error: 'Mock matchType must be substring, glob, or regex',
    };
  }

  if (typeof raw.urlPattern !== 'string') {
    return { ok: false, error: 'urlPattern must be a string' };
  }
  const urlPattern = raw.urlPattern.trim();
  if (urlPattern.length < 1 || urlPattern.length > 512) {
    return {
      ok: false,
      error: 'urlPattern must be between 1 and 512 characters',
    };
  }
  if (matchType === 'regex') {
    if (urlPattern.length > 256) {
      return {
        ok: false,
        error: 'Regex urlPattern cannot exceed 256 characters',
      };
    }
    try {
      new RegExp(urlPattern, 'i');
    } catch {
      return { ok: false, error: 'Invalid regular expression in urlPattern' };
    }
  }

  const rawMethod =
    typeof raw.method === 'string' ? raw.method.toUpperCase().trim() : '';
  if (!VALID_MOCK_METHODS.has(rawMethod as MockHttpMethod)) {
    return {
      ok: false,
      error:
        'Mock HTTP method must be ALL, GET, POST, PUT, PATCH, DELETE, HEAD, or OPTIONS',
    };
  }

  if (
    !isFiniteNumber(raw.statusCode) ||
    !Number.isInteger(raw.statusCode) ||
    raw.statusCode < 100 ||
    raw.statusCode > 599
  ) {
    return {
      ok: false,
      error: 'Mock statusCode must be an integer between 100 and 599',
    };
  }

  let delayMs = 0;
  if (raw.delayMs !== undefined) {
    if (!isFiniteNumber(raw.delayMs) || raw.delayMs < 0 || raw.delayMs > 30000) {
      return {
        ok: false,
        error: 'Mock delayMs must be between 0 and 30000 ms',
      };
    }
    delayMs = Math.round(raw.delayMs);
  }

  const headersRes = validateHeadersArray(raw.responseHeaders);
  if (!headersRes.ok) return headersRes;

  if (typeof raw.responseBody !== 'string') {
    return { ok: false, error: 'Mock responseBody must be a string' };
  }
  if (raw.responseBody.length > 2 * 1024 * 1024) {
    return {
      ok: false,
      error: 'Mock responseBody exceeds maximum size (2 MB)',
    };
  }

  let autoCors: boolean | undefined;
  if (raw.autoCors !== undefined) {
    if (typeof raw.autoCors !== 'boolean') {
      return { ok: false, error: 'autoCors must be a boolean' };
    }
    autoCors = raw.autoCors;
  }

  let viewportId: string | undefined;
  if (raw.viewportId !== undefined && raw.viewportId !== '') {
    const vpRes = validateId(raw.viewportId, 'viewportId');
    if (!vpRes.ok) return vpRes;
    viewportId = vpRes.value;
  }

  let profileId: string | undefined;
  if (raw.profileId !== undefined && raw.profileId !== '') {
    const pfRes = validateId(raw.profileId, 'profileId');
    if (!pfRes.ok) return pfRes;
    profileId = pfRes.value;
  }

  return {
    ok: true,
    value: {
      name,
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
      matchType: matchType as MockMatchType,
      urlPattern,
      method: rawMethod as MockHttpMethod,
      statusCode: raw.statusCode,
      delayMs,
      responseHeaders: headersRes.value,
      responseBody: raw.responseBody,
      ...(autoCors !== undefined ? { autoCors } : {}),
      viewportId,
      profileId,
    },
  };
}

export function validateMockRulePatch(
  raw: unknown,
): ValidationResult<UpdateMockRuleInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Mock rule update payload must be an object' };
  }
  const idRes = validateId(raw.id, 'id');
  if (!idRes.ok) return idRes;

  if (!isRecord(raw.patch)) {
    return { ok: false, error: 'Mock rule patch must be an object' };
  }

  const p = raw.patch;
  const patch: Partial<CreateMockRuleInput> = {};

  if (p.name !== undefined) {
    if (
      typeof p.name !== 'string' ||
      p.name.trim().length < 1 ||
      p.name.trim().length > 128
    ) {
      return { ok: false, error: 'Mock rule name must be 1-128 characters' };
    }
    patch.name = p.name.trim();
  }

  if (p.enabled !== undefined) {
    if (typeof p.enabled !== 'boolean') {
      return { ok: false, error: 'enabled must be boolean' };
    }
    patch.enabled = p.enabled;
  }

  if (p.autoCors !== undefined) {
    if (typeof p.autoCors !== 'boolean') {
      return { ok: false, error: 'autoCors must be boolean' };
    }
    patch.autoCors = p.autoCors;
  }

  if (p.matchType !== undefined) {
    if (
      typeof p.matchType !== 'string' ||
      !VALID_MOCK_MATCH_TYPES.has(p.matchType as MockMatchType)
    ) {
      return { ok: false, error: 'Invalid matchType' };
    }
    patch.matchType = p.matchType as MockMatchType;
  }

  if (p.urlPattern !== undefined) {
    if (
      typeof p.urlPattern !== 'string' ||
      p.urlPattern.trim().length < 1 ||
      p.urlPattern.trim().length > 512
    ) {
      return { ok: false, error: 'urlPattern must be 1-512 characters' };
    }
    if (patch.matchType === 'regex') {
      if (p.urlPattern.trim().length > 256) {
        return { ok: false, error: 'Regex urlPattern exceeds 256 chars' };
      }
      try {
        new RegExp(p.urlPattern.trim(), 'i');
      } catch {
        return { ok: false, error: 'Invalid regular expression in urlPattern' };
      }
    }
    patch.urlPattern = p.urlPattern.trim();
  }

  if (p.method !== undefined) {
    const upper =
      typeof p.method === 'string' ? p.method.toUpperCase().trim() : '';
    if (!VALID_MOCK_METHODS.has(upper as MockHttpMethod)) {
      return { ok: false, error: 'Invalid HTTP method' };
    }
    patch.method = upper as MockHttpMethod;
  }

  if (p.statusCode !== undefined) {
    if (
      !isFiniteNumber(p.statusCode) ||
      !Number.isInteger(p.statusCode) ||
      p.statusCode < 100 ||
      p.statusCode > 599
    ) {
      return { ok: false, error: 'statusCode must be integer 100-599' };
    }
    patch.statusCode = p.statusCode;
  }

  if (p.delayMs !== undefined) {
    if (!isFiniteNumber(p.delayMs) || p.delayMs < 0 || p.delayMs > 30000) {
      return { ok: false, error: 'delayMs must be between 0 and 30000' };
    }
    patch.delayMs = Math.round(p.delayMs);
  }

  if (p.responseHeaders !== undefined) {
    const headersRes = validateHeadersArray(p.responseHeaders);
    if (!headersRes.ok) return headersRes;
    patch.responseHeaders = headersRes.value;
  }

  if (p.responseBody !== undefined) {
    if (
      typeof p.responseBody !== 'string' ||
      p.responseBody.length > 2 * 1024 * 1024
    ) {
      return { ok: false, error: 'Invalid responseBody' };
    }
    patch.responseBody = p.responseBody;
  }

  if (p.viewportId !== undefined) {
    if (p.viewportId === '') {
      patch.viewportId = undefined;
    } else {
      const vpRes = validateId(p.viewportId, 'viewportId');
      if (!vpRes.ok) return vpRes;
      patch.viewportId = vpRes.value;
    }
  }

  if (p.profileId !== undefined) {
    if (p.profileId === '') {
      patch.profileId = undefined;
    } else {
      const pfRes = validateId(p.profileId, 'profileId');
      if (!pfRes.ok) return pfRes;
      patch.profileId = pfRes.value;
    }
  }

  return { ok: true, value: { id: idRes.value, patch } };
}

export function validateJwtInput(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'JWT token must be a string' };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'JWT token cannot be empty' };
  }
  if (trimmed.length > 16384) {
    return { ok: false, error: 'JWT token exceeds maximum allowed size (16 KB)' };
  }
  return { ok: true, value: trimmed };
}

export function validateNetworkConditionPreset(
  raw: unknown,
): ValidationResult<NetworkConditionPresetId> {
  if (
    typeof raw !== 'string' ||
    !VALID_NETWORK_CONDITIONS.has(raw as NetworkConditionPresetId)
  ) {
    return {
      ok: false,
      error: 'Network condition must be online, fast-3g, slow-3g, or offline',
    };
  }
  return { ok: true, value: raw as NetworkConditionPresetId };
}

export function validateScreenshotMode(
  raw: unknown,
): ValidationResult<ScreenshotMode> {
  if (raw !== 'file' && raw !== 'clipboard') {
    return { ok: false, error: 'Screenshot mode must be "file" or "clipboard"' };
  }
  return { ok: true, value: raw };
}

export function validateReplayRequestInput(
  raw: unknown,
): ValidationResult<ReplayRequestInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Replay request payload must be an object' };
  }

  const urlRes = validateNavigationUrl(raw.url, {
    allowBareLocalhost: true,
    allowBareDomains: true,
  });
  if (!urlRes.ok) return urlRes;

  const method =
    typeof raw.method === 'string' ? raw.method.toUpperCase().trim() : '';
  if (!VALID_REPLAY_METHODS.has(method)) {
    return {
      ok: false,
      error: 'Replay HTTP method must be GET, POST, PUT, PATCH, DELETE, HEAD, or OPTIONS',
    };
  }

  const headersRes = validateHeadersArray(raw.headers);
  if (!headersRes.ok) return headersRes;

  let body: string | undefined;
  if (raw.body !== undefined && raw.body !== null) {
    if (typeof raw.body !== 'string') {
      return { ok: false, error: 'Replay body must be a string' };
    }
    if (raw.body.length > 2 * 1024 * 1024) {
      return { ok: false, error: 'Replay body exceeds maximum size (2 MB)' };
    }
    body = raw.body;
  }

  let viewportId: string | undefined;
  if (raw.viewportId !== undefined && raw.viewportId !== null && raw.viewportId !== '') {
    const vpRes = validateId(raw.viewportId, 'viewportId');
    if (!vpRes.ok) return vpRes;
    viewportId = vpRes.value;
  }

  let profileId: string | undefined;
  if (raw.profileId !== undefined && raw.profileId !== null && raw.profileId !== '') {
    const pfRes = validateId(raw.profileId, 'profileId');
    if (!pfRes.ok) return pfRes;
    profileId = pfRes.value;
  }

  return {
    ok: true,
    value: {
      viewportId,
      profileId,
      url: urlRes.value,
      method,
      headers: headersRes.value,
      body,
    },
  };
}

export function validateMockMoveInput(
  raw: unknown,
): ValidationResult<{ id: string; direction: 'up' | 'down' }> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Mock move payload must be an object' };
  }
  const idRes = validateId(raw.id, 'id');
  if (!idRes.ok) return idRes;
  if (raw.direction !== 'up' && raw.direction !== 'down') {
    return { ok: false, error: 'direction must be "up" or "down"' };
  }
  return { ok: true, value: { id: idRes.value, direction: raw.direction } };
}

export function validateMockImportInput(
  raw: unknown,
): ValidationResult<{ rawJson: string; mode: 'merge' | 'replace' }> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Mock import payload must be an object' };
  }
  if (typeof raw.rawJson !== 'string' || raw.rawJson.trim().length === 0) {
    return { ok: false, error: 'rawJson must be a non-empty JSON string' };
  }
  if (raw.rawJson.length > 5 * 1024 * 1024) {
    return { ok: false, error: 'rawJson exceeds maximum size (5 MB)' };
  }
  if (raw.mode !== 'merge' && raw.mode !== 'replace') {
    return { ok: false, error: 'import mode must be "merge" or "replace"' };
  }
  return { ok: true, value: { rawJson: raw.rawJson, mode: raw.mode } };
}

export function validateSetCookieInput(
  raw: unknown,
): ValidationResult<SetSessionCookieInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Cookie payload must be an object' };
  }
  const urlRes = validateNavigationUrl(raw.url, {
    allowBareLocalhost: true,
    allowBareDomains: true,
  });
  if (!urlRes.ok) return urlRes;

  if (typeof raw.name !== 'string' || CONTROL_CHARS_RE.test(raw.name)) {
    return { ok: false, error: 'Cookie name must be a valid string' };
  }
  const name = raw.name.trim();
  if (name.length === 0 || name.length > 256 || /[=;\s]/.test(name)) {
    return { ok: false, error: 'Invalid cookie name' };
  }

  if (typeof raw.value !== 'string' || CONTROL_CHARS_RE.test(raw.value)) {
    return { ok: false, error: 'Cookie value must be a valid string' };
  }
  if (raw.value.length > 4096) {
    return { ok: false, error: 'Cookie value exceeds 4096 characters' };
  }

  let domain: string | undefined;
  if (raw.domain !== undefined && raw.domain !== '') {
    if (
      typeof raw.domain !== 'string' ||
      CONTROL_CHARS_RE.test(raw.domain) ||
      raw.domain.length > 255
    ) {
      return { ok: false, error: 'Invalid cookie domain' };
    }
    domain = raw.domain.trim();
  }

  let path: string | undefined;
  if (raw.path !== undefined && raw.path !== '') {
    if (
      typeof raw.path !== 'string' ||
      CONTROL_CHARS_RE.test(raw.path) ||
      raw.path.length > 1024
    ) {
      return { ok: false, error: 'Invalid cookie path' };
    }
    path = raw.path.trim();
  }

  let sameSite: SessionCookieSameSite | undefined;
  if (raw.sameSite !== undefined) {
    if (
      typeof raw.sameSite !== 'string' ||
      !VALID_COOKIE_SAME_SITE.has(raw.sameSite as SessionCookieSameSite)
    ) {
      return {
        ok: false,
        error: 'Cookie sameSite must be unspecified, no_restriction, lax, or strict',
      };
    }
    sameSite = raw.sameSite as SessionCookieSameSite;
  }

  let expirationDate: number | undefined;
  if (raw.expirationDate !== undefined) {
    if (!isFiniteNumber(raw.expirationDate) || raw.expirationDate < 0) {
      return { ok: false, error: 'Cookie expirationDate must be a positive number' };
    }
    expirationDate = raw.expirationDate;
  }

  return {
    ok: true,
    value: {
      url: urlRes.value,
      name,
      value: raw.value,
      domain,
      path,
      secure: typeof raw.secure === 'boolean' ? raw.secure : undefined,
      httpOnly: typeof raw.httpOnly === 'boolean' ? raw.httpOnly : undefined,
      sameSite,
      expirationDate,
    },
  };
}

export function validateRemoveCookieInput(
  raw: unknown,
): ValidationResult<{ profileId: string; url: string; name: string }> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Remove cookie payload must be an object' };
  }
  const pfRes = validateId(raw.profileId, 'profileId');
  if (!pfRes.ok) return pfRes;
  const urlRes = validateNavigationUrl(raw.url, {
    allowBareLocalhost: true,
    allowBareDomains: true,
  });
  if (!urlRes.ok) return urlRes;
  if (
    typeof raw.name !== 'string' ||
    raw.name.trim().length === 0 ||
    raw.name.length > 256 ||
    CONTROL_CHARS_RE.test(raw.name)
  ) {
    return { ok: false, error: 'Invalid cookie name' };
  }
  return {
    ok: true,
    value: {
      profileId: pfRes.value,
      url: urlRes.value,
      name: raw.name.trim(),
    },
  };
}

export function validateWebStorageKind(
  raw: unknown,
): ValidationResult<WebStorageKind> {
  if (typeof raw !== 'string' || !VALID_STORAGE_KINDS.has(raw as WebStorageKind)) {
    return { ok: false, error: 'Storage kind must be "local" or "session"' };
  }
  return { ok: true, value: raw as WebStorageKind };
}

export function validateWebStorageSetInput(
  raw: unknown,
): ValidationResult<{
  viewportId: string;
  kind: WebStorageKind;
  key: string;
  value: string;
}> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Web storage set payload must be an object' };
  }
  const vpRes = validateId(raw.viewportId, 'viewportId');
  if (!vpRes.ok) return vpRes;
  const kindRes = validateWebStorageKind(raw.kind);
  if (!kindRes.ok) return kindRes;
  if (typeof raw.key !== 'string' || raw.key.length === 0 || raw.key.length > 512) {
    return { ok: false, error: 'Storage key must be 1-512 characters' };
  }
  if (typeof raw.value !== 'string' || raw.value.length > 256 * 1024) {
    return { ok: false, error: 'Storage value must be a string <= 256 KB' };
  }
  return {
    ok: true,
    value: {
      viewportId: vpRes.value,
      kind: kindRes.value,
      key: raw.key,
      value: raw.value,
    },
  };
}

export function validateWebStorageRemoveInput(
  raw: unknown,
): ValidationResult<{
  viewportId: string;
  kind: WebStorageKind;
  key: string;
}> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Web storage remove payload must be an object' };
  }
  const vpRes = validateId(raw.viewportId, 'viewportId');
  if (!vpRes.ok) return vpRes;
  const kindRes = validateWebStorageKind(raw.kind);
  if (!kindRes.ok) return kindRes;
  if (typeof raw.key !== 'string' || raw.key.length === 0 || raw.key.length > 512) {
    return { ok: false, error: 'Storage key must be 1-512 characters' };
  }
  return {
    ok: true,
    value: {
      viewportId: vpRes.value,
      kind: kindRes.value,
      key: raw.key,
    },
  };
}

export function validateBookmarkInput(
  raw: unknown,
): ValidationResult<CreateBookmarkInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Bookmark input must be an object' };
  }
  if (typeof raw.label !== 'string' || CONTROL_CHARS_RE.test(raw.label)) {
    return { ok: false, error: 'Bookmark label must be a valid string' };
  }
  const label = raw.label.trim();
  if (label.length < 1 || label.length > 64) {
    return { ok: false, error: 'Bookmark label must be 1-64 characters' };
  }

  const urlRes = validateNavigationUrl(raw.url, {
    allowBareLocalhost: true,
    allowBareDomains: true,
  });
  if (!urlRes.ok) return urlRes;

  let desc: string | undefined;
  if (raw.desc !== undefined && raw.desc !== '') {
    if (typeof raw.desc !== 'string' || CONTROL_CHARS_RE.test(raw.desc)) {
      return { ok: false, error: 'Bookmark description must be a valid string' };
    }
    const trimmedDesc = raw.desc.trim();
    if (trimmedDesc.length > 120) {
      return { ok: false, error: 'Bookmark description must be <= 120 chars' };
    }
    desc = trimmedDesc || undefined;
  }

  let faviconUrl: string | undefined;
  if (raw.faviconUrl !== undefined && raw.faviconUrl !== null && raw.faviconUrl !== '') {
    if (
      typeof raw.faviconUrl !== 'string' ||
      !isAllowedNavigationUrl(raw.faviconUrl.trim())
    ) {
      return { ok: false, error: 'Bookmark faviconUrl must be a valid http(s) URL' };
    }
    faviconUrl = raw.faviconUrl.trim();
  }

  let sourceViewportId: string | undefined;
  if (
    raw.sourceViewportId !== undefined &&
    raw.sourceViewportId !== null &&
    raw.sourceViewportId !== ''
  ) {
    const vpRes = validateId(raw.sourceViewportId, 'sourceViewportId');
    if (!vpRes.ok) return vpRes;
    sourceViewportId = vpRes.value;
  }

  return {
    ok: true,
    value: {
      label,
      url: urlRes.value,
      ...(desc ? { desc } : {}),
      ...(faviconUrl ? { faviconUrl } : {}),
      ...(sourceViewportId ? { sourceViewportId } : {}),
    },
  };
}

export function validateCreateTabInput(
  raw: unknown,
): ValidationResult<CreateTabInput> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: {} };
  }
  if (!isRecord(raw)) {
    return { ok: false, error: 'Tab input must be an object' };
  }

  let url: string | undefined;
  if (raw.url !== undefined && raw.url !== '') {
    const urlRes = validateNavigationUrl(raw.url, {
      allowBareLocalhost: true,
      allowBareDomains: true,
    });
    if (!urlRes.ok) return urlRes;
    url = urlRes.value;
  }

  let profileId: string | undefined;
  if (raw.profileId !== undefined && raw.profileId !== '') {
    const pfRes = validateId(raw.profileId, 'profileId');
    if (!pfRes.ok) return pfRes;
    profileId = pfRes.value;
  }

  let preset: ViewportPresetId | undefined;
  if (raw.preset !== undefined) {
    if (
      typeof raw.preset !== 'string' ||
      !VALID_PRESETS.has(raw.preset as ViewportPresetId)
    ) {
      return {
        ok: false,
        error: 'Tab preset must be mobile, tablet, desktop, or custom',
      };
    }
    preset = raw.preset as ViewportPresetId;
  }

  return {
    ok: true,
    value: {
      ...(url ? { url } : {}),
      ...(profileId ? { profileId } : {}),
      ...(preset ? { preset } : {}),
    },
  };
}

export function validateSearchEngineId(
  raw: unknown,
): ValidationResult<SearchEngineId> {
  if (
    typeof raw !== 'string' ||
    !VALID_SEARCH_ENGINES.has(raw as SearchEngineId)
  ) {
    return {
      ok: false,
      error: 'Search engine must be google, duckduckgo, bing, or brave',
    };
  }
  return { ok: true, value: raw as SearchEngineId };
}

export function validateOmniboxQuery(
  raw: unknown,
): ValidationResult<{ query: string; profileId?: string }> {
  if (typeof raw === 'string') {
    if (CONTROL_CHARS_RE.test(raw)) {
      return { ok: false, error: 'Omnibox query contains control characters' };
    }
    const query = raw.trim();
    if (query.length > 512) {
      return { ok: false, error: 'Omnibox query exceeds 512 characters' };
    }
    return { ok: true, value: { query } };
  }

  if (!isRecord(raw)) {
    return { ok: false, error: 'Omnibox payload must be a string or object' };
  }
  if (typeof raw.query !== 'string' || CONTROL_CHARS_RE.test(raw.query)) {
    return { ok: false, error: 'Omnibox query must be a valid string' };
  }
  const query = raw.query.trim();
  if (query.length > 512) {
    return { ok: false, error: 'Omnibox query exceeds 512 characters' };
  }

  let profileId: string | undefined;
  if (raw.profileId !== undefined && raw.profileId !== null && raw.profileId !== '') {
    const pfRes = validateId(raw.profileId, 'profileId');
    if (!pfRes.ok) return pfRes;
    profileId = pfRes.value;
  }

  return { ok: true, value: { query, ...(profileId ? { profileId } : {}) } };
}

export function validateHistoryQuery(
  raw: unknown,
): ValidationResult<{ profileId?: string; query?: string; limit?: number }> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: {} };
  }
  if (!isRecord(raw)) {
    return { ok: false, error: 'History filter payload must be an object' };
  }

  let profileId: string | undefined;
  if (raw.profileId !== undefined && raw.profileId !== null && raw.profileId !== '') {
    const pfRes = validateId(raw.profileId, 'profileId');
    if (!pfRes.ok) return pfRes;
    profileId = pfRes.value;
  }

  let query: string | undefined;
  if (raw.query !== undefined && raw.query !== null && raw.query !== '') {
    if (typeof raw.query !== 'string' || CONTROL_CHARS_RE.test(raw.query)) {
      return { ok: false, error: 'History search query must be a valid string' };
    }
    if (raw.query.length > 256) {
      return { ok: false, error: 'History search query exceeds 256 characters' };
    }
    query = raw.query.trim();
  }

  let limit: number | undefined;
  if (raw.limit !== undefined && raw.limit !== null) {
    if (!isFiniteNumber(raw.limit) || raw.limit < 1 || raw.limit > 500) {
      return { ok: false, error: 'History limit must be between 1 and 500' };
    }
    limit = Math.round(raw.limit);
  }

  return {
    ok: true,
    value: {
      ...(profileId ? { profileId } : {}),
      ...(query ? { query } : {}),
      ...(limit !== undefined ? { limit } : {}),
    },
  };
}

export function validateSecurityExportInput(
  raw: unknown,
): ValidationResult<{ viewportId: string; format: 'markdown' | 'json' }> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Security export payload must be an object' };
  }
  const vpRes = validateId(raw.viewportId, 'viewportId');
  if (!vpRes.ok) return vpRes;
  if (raw.format !== 'markdown' && raw.format !== 'json') {
    return { ok: false, error: 'Security export format must be "markdown" or "json"' };
  }
  return { ok: true, value: { viewportId: vpRes.value, format: raw.format } };
}

// ============================================================================
// Renderer Preload API Contract (`window.naveasy`)
// ============================================================================

export interface NavigateRequest {
  url: string;
  viewportId?: string;
  sync?: boolean;
}

export interface TabStateUpdate {
  tabs: BrowserTab[];
  activeTabId: string | null;
  viewports: ViewportState[];
  activeViewportId: string | null;
}

export function validatePreferencesPatch(
  raw: unknown,
): ValidationResult<Partial<AppPreferences>> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Preferences patch must be an object' };
  }

  const allowedKeys = new Set(['splashEnabled', 'splashSound', 'theme']);
  const keys = Object.keys(raw);
  if (keys.length === 0) {
    return { ok: false, error: 'Preferences patch cannot be empty' };
  }

  const patch: Partial<AppPreferences> = {};
  for (const key of keys) {
    if (!allowedKeys.has(key)) {
      return { ok: false, error: `Unknown preference key: "${key}"` };
    }
    const val = raw[key];
    if (key === 'theme') {
      if (val !== 'dark' && val !== 'light') {
        return {
          ok: false,
          error: 'Preference "theme" must be "dark" or "light"',
        };
      }
      patch.theme = val as AppTheme;
      continue;
    }
    if (typeof val !== 'boolean') {
      return { ok: false, error: `Preference "${key}" must be a boolean` };
    }
    if (key === 'splashEnabled') patch.splashEnabled = val;
    if (key === 'splashSound') patch.splashSound = val;
  }

  return { ok: true, value: patch };
}

export function validateInstallWebAppInput(
  raw: unknown,
): ValidationResult<InstallWebAppInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Install web app payload must be an object' };
  }

  if (typeof raw.name !== 'string') {
    return { ok: false, error: 'App name must be a string' };
  }
  const cleanName = raw.name.replace(CONTROL_CHARS_RE, '').trim().slice(0, 64);
  if (cleanName.length === 0) {
    return { ok: false, error: 'App name cannot be empty' };
  }

  const urlCheck = validateNavigationUrl(raw.url, {
    allowBareLocalhost: true,
    allowBareDomains: true,
  });
  if (!urlCheck.ok) {
    return { ok: false, error: `Invalid app URL: ${urlCheck.error}` };
  }

  let profileId: string | undefined;
  if (raw.profileId !== undefined && raw.profileId !== null) {
    const pidCheck = validateId(raw.profileId, 'profileId');
    if (!pidCheck.ok) return pidCheck;
    profileId = pidCheck.value;
  }

  let iconUrl: string | null | undefined;
  if (raw.iconUrl !== undefined && raw.iconUrl !== null && raw.iconUrl !== '') {
    const iconCheck = validateNavigationUrl(raw.iconUrl, {
      allowBareLocalhost: false,
      allowBareDomains: false,
    });
    if (!iconCheck.ok) {
      return { ok: false, error: `Invalid app icon URL: ${iconCheck.error}` };
    }
    iconUrl = iconCheck.value;
  }

  if (
    raw.createDesktopShortcut !== undefined &&
    typeof raw.createDesktopShortcut !== 'boolean'
  ) {
    return { ok: false, error: 'createDesktopShortcut must be a boolean' };
  }
  if (
    raw.createStartMenuShortcut !== undefined &&
    typeof raw.createStartMenuShortcut !== 'boolean'
  ) {
    return { ok: false, error: 'createStartMenuShortcut must be a boolean' };
  }
  if (
    raw.openAfterInstall !== undefined &&
    typeof raw.openAfterInstall !== 'boolean'
  ) {
    return { ok: false, error: 'openAfterInstall must be a boolean' };
  }

  return {
    ok: true,
    value: {
      name: cleanName,
      url: urlCheck.value,
      ...(profileId ? { profileId } : {}),
      ...(iconUrl ? { iconUrl } : {}),
      createDesktopShortcut: raw.createDesktopShortcut ?? true,
      createStartMenuShortcut: raw.createStartMenuShortcut ?? true,
      openAfterInstall: raw.openAfterInstall ?? true,
    },
  };
}

const VALID_REMOTE_COMBOS = new Set<RemoteComboId>([
  'win',
  'ctrl+c',
  'ctrl+v',
  'ctrl+x',
  'ctrl+a',
  'ctrl+z',
  'alt+tab',
  'alt+f4',
  'ctrl+shift+esc',
  'win+d',
  'win+r',
  'win+e',
  'win+l',
  'printscreen',
  'esc',
  'del',
]);

const VALID_REMOTE_SYSTEM_ACTIONS = new Set<RemoteSystemActionId>([
  'lock-workstation',
  'open-task-manager',
  'restart-pc',
  'cancel-restart',
]);

export function validateRemoteSystemAction(
  raw: unknown,
): ValidationResult<RemoteSystemActionId> {
  if (
    typeof raw !== 'string' ||
    !VALID_REMOTE_SYSTEM_ACTIONS.has(raw as RemoteSystemActionId)
  ) {
    return { ok: false, error: 'Invalid remote system action' };
  }
  return { ok: true, value: raw as RemoteSystemActionId };
}

export function validateRemoteWhiteboardStroke(
  raw: unknown,
): ValidationResult<RemoteWhiteboardStroke> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Whiteboard stroke must be an object' };
  }
  const idRes = validateId(raw.id, 'stroke.id');
  if (!idRes.ok) return idRes;
  const tool = raw.tool;
  if (
    tool !== 'pen' &&
    tool !== 'arrow' &&
    tool !== 'rect' &&
    tool !== 'laser'
  ) {
    return { ok: false, error: 'Invalid whiteboard tool' };
  }
  if (
    typeof raw.color !== 'string' ||
    !/^#[0-9a-fA-F]{6}$/.test(raw.color)
  ) {
    return { ok: false, error: 'Invalid whiteboard color' };
  }
  if (!isFiniteNumber(raw.width) || raw.width < 1 || raw.width > 24) {
    return { ok: false, error: 'Invalid whiteboard stroke width' };
  }
  if (
    !Array.isArray(raw.points) ||
    raw.points.length === 0 ||
    raw.points.length > 512
  ) {
    return { ok: false, error: 'Invalid whiteboard stroke points' };
  }
  const points: Array<{ x: number; y: number }> = [];
  for (const pt of raw.points) {
    if (!isRecord(pt) || !isFiniteNumber(pt.x) || !isFiniteNumber(pt.y)) {
      return { ok: false, error: 'Invalid whiteboard point coordinates' };
    }
    points.push({
      x: Math.max(0, Math.min(1, pt.x)),
      y: Math.max(0, Math.min(1, pt.y)),
    });
  }
  return {
    ok: true,
    value: {
      id: idRes.value,
      tool,
      color: raw.color,
      width: Math.round(raw.width),
      points,
    },
  };
}

export function validateRemoteConfigUpdate(
  raw: unknown,
): ValidationResult<RemoteConfigUpdateInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Remote config update must be an object' };
  }
  const out: RemoteConfigUpdateInput = {};

  if (raw.deviceName !== undefined) {
    if (typeof raw.deviceName !== 'string') {
      return { ok: false, error: 'deviceName must be a string' };
    }
    const clean = raw.deviceName.replace(CONTROL_CHARS_RE, '').trim().slice(0, 48);
    if (!clean) return { ok: false, error: 'deviceName cannot be empty' };
    out.deviceName = clean;
  }

  if (raw.relayUrl !== undefined) {
    if (typeof raw.relayUrl !== 'string') {
      return { ok: false, error: 'relayUrl must be a string' };
    }
    const trimmed = raw.relayUrl.trim();
    if (trimmed.length > 0) {
      const normalizedHttp = trimmed
        .replace(/^wss:\/\//i, 'https://')
        .replace(/^ws:\/\//i, 'http://');
      const check = validateNavigationUrl(normalizedHttp, {
        allowBareLocalhost: true,
        allowBareDomains: true,
      });
      if (!check.ok) {
        return { ok: false, error: `Invalid relayUrl: ${check.error}` };
      }
      out.relayUrl = check.value.replace(/\/+$/, '');
    } else {
      out.relayUrl = '';
    }
  }

  if (raw.hostEnabled !== undefined) {
    if (typeof raw.hostEnabled !== 'boolean') {
      return { ok: false, error: 'hostEnabled must be a boolean' };
    }
    out.hostEnabled = raw.hostEnabled;
  }

  if (raw.independentCursor !== undefined) {
    if (typeof raw.independentCursor !== 'boolean') {
      return { ok: false, error: 'independentCursor must be a boolean' };
    }
    out.independentCursor = raw.independentCursor;
  }

  if (raw.password !== undefined) {
    if (typeof raw.password !== 'string') {
      return { ok: false, error: 'password must be a string' };
    }
    if (raw.password.length > 0 && raw.password.length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters' };
    }
    if (raw.password.length > 128) {
      return { ok: false, error: 'Password is too long' };
    }
    out.password = raw.password;
  }

  if (raw.regenerateDeviceId !== undefined) {
    if (typeof raw.regenerateDeviceId !== 'boolean') {
      return { ok: false, error: 'regenerateDeviceId must be a boolean' };
    }
    out.regenerateDeviceId = raw.regenerateDeviceId;
  }

  return { ok: true, value: out };
}

export function validateRemoteInputPayload(
  raw: unknown,
): ValidationResult<{
  sessionId: string;
  sourceId: string;
  event: RemoteInputEvent;
}> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Remote input payload must be an object' };
  }
  const sidRes = validateId(raw.sessionId, 'sessionId');
  if (!sidRes.ok) return sidRes;
  if (
    typeof raw.sourceId !== 'string' ||
    raw.sourceId.length === 0 ||
    raw.sourceId.length > 128
  ) {
    return { ok: false, error: 'Invalid display sourceId' };
  }
  const ev = raw.event;
  if (!isRecord(ev) || typeof ev.t !== 'string') {
    return { ok: false, error: 'Invalid remote input event' };
  }

  switch (ev.t) {
    case 'mm':
      if (!isFiniteNumber(ev.x) || !isFiniteNumber(ev.y)) {
        return { ok: false, error: 'Invalid mouse coordinates' };
      }
      return {
        ok: true,
        value: {
          sessionId: sidRes.value,
          sourceId: raw.sourceId,
          event: {
            t: 'mm',
            x: ev.x,
            y: ev.y,
            ...(isFiniteNumber(ev.q) && ev.q >= 0 ? { q: Math.trunc(ev.q) } : {}),
          },
        },
      };

    case 'md':
    case 'mu':
      if (ev.b !== 0 && ev.b !== 1 && ev.b !== 2) {
        return { ok: false, error: 'Invalid mouse button' };
      }
      return {
        ok: true,
        value: {
          sessionId: sidRes.value,
          sourceId: raw.sourceId,
          event: {
            t: ev.t,
            b: ev.b,
            ...(isFiniteNumber(ev.x) ? { x: ev.x } : {}),
            ...(isFiniteNumber(ev.y) ? { y: ev.y } : {}),
          },
        },
      };

    case 'wh':
      if (!isFiniteNumber(ev.dx) || !isFiniteNumber(ev.dy)) {
        return { ok: false, error: 'Invalid wheel delta' };
      }
      return {
        ok: true,
        value: {
          sessionId: sidRes.value,
          sourceId: raw.sourceId,
          event: { t: 'wh', dx: ev.dx, dy: ev.dy },
        },
      };

    case 'kd':
    case 'ku':
      if (typeof ev.code !== 'string' || ev.code.length === 0 || ev.code.length > 32) {
        return { ok: false, error: 'Invalid key code' };
      }
      return {
        ok: true,
        value: {
          sessionId: sidRes.value,
          sourceId: raw.sourceId,
          event:
            ev.t === 'kd'
              ? {
                  t: 'kd',
                  code: ev.code,
                  ...(typeof ev.key === 'string' && ev.key.length <= 16
                    ? { key: ev.key }
                    : {}),
                  ...(isFiniteNumber(ev.mods) && ev.mods >= 0 && ev.mods <= 15
                    ? { mods: Math.trunc(ev.mods) }
                    : {}),
                }
              : {
                  t: 'ku',
                  code: ev.code,
                  ...(typeof ev.key === 'string' && ev.key.length <= 16
                    ? { key: ev.key }
                    : {}),
                },
        },
      };

    case 'txt':
      if (typeof ev.s !== 'string' || ev.s.length > 1024) {
        return { ok: false, error: 'Invalid text input' };
      }
      return {
        ok: true,
        value: {
          sessionId: sidRes.value,
          sourceId: raw.sourceId,
          event: { t: 'txt', s: ev.s },
        },
      };

    case 'combo':
      if (!VALID_REMOTE_COMBOS.has(ev.combo as RemoteComboId)) {
        return { ok: false, error: 'Invalid shortcut combo' };
      }
      return {
        ok: true,
        value: {
          sessionId: sidRes.value,
          sourceId: raw.sourceId,
          event: { t: 'combo', combo: ev.combo as RemoteComboId },
        },
      };

    case 'rel':
      return {
        ok: true,
        value: {
          sessionId: sidRes.value,
          sourceId: raw.sourceId,
          event: { t: 'rel' },
        },
      };

    default:
      return { ok: false, error: `Unknown remote event type: ${ev.t}` };
  }
}

// ============================================================================
// Password Manager Validators
// ============================================================================

export function validateCreatePasswordInput(
  raw: unknown,
): ValidationResult<CreatePasswordInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Password payload must be an object' };
  }

  let profileId: string | undefined;
  if (raw.profileId !== undefined && raw.profileId !== null) {
    const pid = validateId(raw.profileId, 'profileId');
    if (!pid.ok) return pid;
    profileId = pid.value;
  }

  const urlCheck = validateNavigationUrl(raw.url, {
    allowBareLocalhost: true,
    allowBareDomains: true,
    allowSearchFallback: false,
  });
  if (!urlCheck.ok) {
    return { ok: false, error: `URL inválida: ${urlCheck.error}` };
  }

  if (typeof raw.username !== 'string') {
    return { ok: false, error: 'Usuário deve ser texto' };
  }
  const username = raw.username.replace(CONTROL_CHARS_RE, '').trim();
  if (username.length > 256) {
    return { ok: false, error: 'Usuário excede 256 caracteres' };
  }

  if (typeof raw.password !== 'string') {
    return { ok: false, error: 'Senha deve ser texto' };
  }
  if (raw.password.length === 0) {
    return { ok: false, error: 'A senha não pode estar vazia' };
  }
  if (raw.password.length > 1024) {
    return { ok: false, error: 'A senha excede o limite de 1024 caracteres' };
  }

  let siteName: string | undefined;
  if (raw.siteName !== undefined && raw.siteName !== null) {
    if (typeof raw.siteName !== 'string') {
      return { ok: false, error: 'Nome do site deve ser texto' };
    }
    const cleanSite = raw.siteName.replace(CONTROL_CHARS_RE, '').trim().slice(0, 80);
    if (cleanSite) siteName = cleanSite;
  }

  let note: string | undefined;
  if (raw.note !== undefined && raw.note !== null) {
    if (typeof raw.note !== 'string') {
      return { ok: false, error: 'Observação deve ser texto' };
    }
    const cleanNote = raw.note.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 500);
    if (cleanNote) note = cleanNote;
  }

  return {
    ok: true,
    value: {
      ...(profileId ? { profileId } : {}),
      url: urlCheck.value,
      ...(siteName ? { siteName } : {}),
      username,
      password: raw.password,
      ...(note ? { note } : {}),
    },
  };
}

export function validateUpdatePasswordInput(
  raw: unknown,
): ValidationResult<UpdatePasswordInput> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Password update payload must be an object' };
  }

  const idCheck = validateId(raw.id, 'id');
  if (!idCheck.ok) return idCheck;

  const out: UpdatePasswordInput = { id: idCheck.value };

  if (raw.url !== undefined) {
    const urlCheck = validateNavigationUrl(raw.url, {
      allowBareLocalhost: true,
      allowBareDomains: true,
      allowSearchFallback: false,
    });
    if (!urlCheck.ok) {
      return { ok: false, error: `URL inválida: ${urlCheck.error}` };
    }
    out.url = urlCheck.value;
  }

  if (raw.siteName !== undefined) {
    if (typeof raw.siteName !== 'string') {
      return { ok: false, error: 'Nome do site deve ser texto' };
    }
    out.siteName = raw.siteName.replace(CONTROL_CHARS_RE, '').trim().slice(0, 80);
  }

  if (raw.username !== undefined) {
    if (typeof raw.username !== 'string') {
      return { ok: false, error: 'Usuário deve ser texto' };
    }
    const cleanUser = raw.username.replace(CONTROL_CHARS_RE, '').trim();
    if (cleanUser.length > 256) {
      return { ok: false, error: 'Usuário excede 256 caracteres' };
    }
    out.username = cleanUser;
  }

  if (raw.password !== undefined) {
    if (typeof raw.password !== 'string') {
      return { ok: false, error: 'Senha deve ser texto' };
    }
    if (raw.password.length === 0) {
      return { ok: false, error: 'A senha não pode estar vazia' };
    }
    if (raw.password.length > 1024) {
      return { ok: false, error: 'A senha excede o limite de 1024 caracteres' };
    }
    out.password = raw.password;
  }

  if (raw.note !== undefined) {
    if (typeof raw.note !== 'string') {
      return { ok: false, error: 'Observação deve ser texto' };
    }
    out.note = raw.note
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .trim()
      .slice(0, 500);
  }

  return { ok: true, value: out };
}

export function validatePasswordSettingsPatch(
  raw: unknown,
): ValidationResult<Partial<PasswordManagerSettings>> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Password settings patch must be an object' };
  }
  const patch: Partial<PasswordManagerSettings> = {};
  if (raw.offerToSave !== undefined) {
    if (typeof raw.offerToSave !== 'boolean') {
      return { ok: false, error: 'offerToSave must be a boolean' };
    }
    patch.offerToSave = raw.offerToSave;
  }
  if (raw.autoFillEnabled !== undefined) {
    if (typeof raw.autoFillEnabled !== 'boolean') {
      return { ok: false, error: 'autoFillEnabled must be a boolean' };
    }
    patch.autoFillEnabled = raw.autoFillEnabled;
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, error: 'Password settings patch cannot be empty' };
  }
  return { ok: true, value: patch };
}

export function validatePasswordPromptResolution(raw: unknown): ValidationResult<{
  promptId: string;
  action: 'save' | 'never' | 'dismiss';
  username?: string;
  password?: string;
  siteName?: string;
}> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Prompt resolution payload must be an object' };
  }
  const pid = validateId(raw.promptId, 'promptId');
  if (!pid.ok) return pid;

  if (raw.action !== 'save' && raw.action !== 'never' && raw.action !== 'dismiss') {
    return { ok: false, error: 'action must be save, never, or dismiss' };
  }

  let username: string | undefined;
  if (raw.username !== undefined) {
    if (typeof raw.username !== 'string' || raw.username.length > 256) {
      return { ok: false, error: 'Invalid username' };
    }
    username = raw.username.replace(CONTROL_CHARS_RE, '').trim();
  }

  let password: string | undefined;
  if (raw.password !== undefined) {
    if (
      typeof raw.password !== 'string' ||
      raw.password.length === 0 ||
      raw.password.length > 1024
    ) {
      return { ok: false, error: 'Invalid password' };
    }
    password = raw.password;
  }

  let siteName: string | undefined;
  if (raw.siteName !== undefined) {
    if (typeof raw.siteName !== 'string') {
      return { ok: false, error: 'Invalid siteName' };
    }
    siteName = raw.siteName.replace(CONTROL_CHARS_RE, '').trim().slice(0, 80);
  }

  return {
    ok: true,
    value: {
      promptId: pid.value,
      action: raw.action,
      ...(username !== undefined ? { username } : {}),
      ...(password !== undefined ? { password } : {}),
      ...(siteName !== undefined ? { siteName } : {}),
    },
  };
}

export function validatePasswordImportCsvInput(
  raw: unknown,
): ValidationResult<{ csvText: string; profileId?: string }> {
  if (!isRecord(raw)) {
    return { ok: false, error: 'CSV import payload must be an object' };
  }
  if (typeof raw.csvText !== 'string' || raw.csvText.trim().length === 0) {
    return { ok: false, error: 'Conteúdo CSV não pode estar vazio' };
  }
  if (raw.csvText.length > 5 * 1024 * 1024) {
    return { ok: false, error: 'Arquivo CSV excede o limite de 5 MB' };
  }
  let profileId: string | undefined;
  if (raw.profileId !== undefined && raw.profileId !== null) {
    const pid = validateId(raw.profileId, 'profileId');
    if (!pid.ok) return pid;
    profileId = pid.value;
  }
  return {
    ok: true,
    value: {
      csvText: raw.csvText,
      ...(profileId ? { profileId } : {}),
    },
  };
}

export interface NavEasyApi {
  // Bootstrap & Preferences
  getInitialState(): Promise<AppStateSnapshot>;
  updatePreferences(patch: Partial<AppPreferences>): Promise<AppPreferences>;
  replaySplash(): Promise<{ ok: boolean }>;

  // Frameless Window Controls
  minimizeWindow(): Promise<{ ok: boolean }>;
  toggleMaximizeWindow(): Promise<WindowState>;
  closeWindow(): Promise<{ ok: boolean }>;
  getWindowState(): Promise<WindowState>;

  // Browser Tabs
  createTab(
    input?: CreateTabInput,
  ): Promise<TabStateUpdate & { tab: BrowserTab }>;
  switchTab(tabId: string): Promise<TabStateUpdate>;
  closeTab(tabId: string): Promise<TabStateUpdate & { ok: boolean }>;
  duplicateTab(
    tabId: string,
  ): Promise<TabStateUpdate & { tab: BrowserTab }>;

  // Viewports & Navigation
  createViewport(input: CreateViewportInput): Promise<ViewportState>;
  closeViewport(viewportId: string): Promise<{ ok: boolean }>;
  setActiveViewport(viewportId: string): Promise<{ ok: boolean }>;
  updateViewportPreset(
    viewportId: string,
    input: CreateViewportInput,
  ): Promise<ViewportState>;
  rotateViewport(viewportId: string): Promise<ViewportState>;
  setViewportProfile(
    viewportId: string,
    profileId: string,
  ): Promise<ViewportState>;
  setViewportFluidMode(
    viewportId: string,
    fluidMode: boolean,
  ): Promise<ViewportState>;
  navigate(input: NavigateRequest): Promise<NavigationResult>;
  goBack(viewportId?: string): Promise<{ ok: boolean }>;
  goForward(viewportId?: string): Promise<{ ok: boolean }>;
  reload(viewportId?: string): Promise<{ ok: boolean }>;
  stop(viewportId?: string): Promise<{ ok: boolean }>;
  setSyncNavigation(enabled: boolean): Promise<{ syncNavigation: boolean }>;
  setSyncScroll(enabled: boolean): Promise<{ syncScroll: boolean }>;
  updateViewportBounds(bounds: ViewportBoundsRect[]): Promise<{ ok: boolean }>;
  setViewsSuspended(suspended: boolean): Promise<{ suspended: boolean }>;
  openDevTools(viewportId: string): Promise<{ ok: boolean }>;
  closeDevTools(viewportId: string): Promise<{ ok: boolean }>;
  captureScreenshot(
    viewportId: string,
    mode: ScreenshotMode,
  ): Promise<ScreenshotResult>;

  // Isolated Profiles & Proxy
  listProfiles(): Promise<Profile[]>;
  createProfile(input: CreateProfileInput): Promise<Profile>;
  switchProfile(
    profileId: string,
  ): Promise<{ activeProfileId: string; viewports: ViewportState[] }>;
  deleteProfile(
    profileId: string,
  ): Promise<{ ok: boolean; activeProfileId: string }>;
  setProfileProxy(profileId: string, proxy: ProxyConfig): Promise<Profile>;
  clearProfileData(profileId: string): Promise<{ ok: boolean }>;

  // Network / CDP / JWT / Throttling / Replay / HAR
  listNetworkEntries(viewportId?: string): Promise<NetworkEntry[]>;
  clearNetworkEntries(viewportId?: string): Promise<{ ok: boolean }>;
  setNetworkConditions(
    preset: NetworkConditionPresetId,
    viewportId?: string | 'all',
  ): Promise<{ preset: NetworkConditionPresetId }>;
  setCacheDisabled(
    disabled: boolean,
    viewportId?: string | 'all',
  ): Promise<{ cacheDisabled: boolean }>;
  replayRequest(input: ReplayRequestInput): Promise<ReplayRequestResult>;
  exportHar(viewportId?: string): Promise<ExportResult>;
  decodeJwt(token: string): Promise<JwtDecodeResult>;

  // Security Audit
  getSecurityReport(viewportId: string): Promise<SecurityAuditReport | null>;
  reauditViewport(viewportId: string): Promise<SecurityAuditReport | null>;
  exportSecurityReport(
    viewportId: string,
    format: 'markdown' | 'json',
  ): Promise<ExportResult>;

  // Mock Rules
  listMockRules(): Promise<MockRule[]>;
  addMockRule(input: CreateMockRuleInput): Promise<MockRule>;
  updateMockRule(input: UpdateMockRuleInput): Promise<MockRule>;
  removeMockRule(ruleId: string): Promise<{ ok: boolean }>;
  toggleMockRule(ruleId: string, enabled: boolean): Promise<MockRule>;
  moveMockRule(
    id: string,
    direction: 'up' | 'down',
  ): Promise<MockRule[]>;
  exportMockRulesJson(): Promise<ExportResult & { json?: string }>;
  importMockRulesJson(
    rawJson: string,
    mode: 'merge' | 'replace',
  ): Promise<MockRule[]>;
  clearMockHits(): Promise<{ ok: boolean }>;

  // Unified Console
  listConsoleEntries(viewportId?: string): Promise<ConsoleEntry[]>;
  clearConsoleEntries(viewportId?: string): Promise<{ ok: boolean }>;

  // Cookies & Web Storage
  listCookies(
    profileId: string,
    filterUrl?: string,
  ): Promise<SessionCookieItem[]>;
  setCookie(
    profileId: string,
    cookie: SetSessionCookieInput,
  ): Promise<{ ok: boolean }>;
  removeCookie(
    profileId: string,
    url: string,
    name: string,
  ): Promise<{ ok: boolean }>;
  getWebStorage(
    viewportId: string,
    kind: WebStorageKind,
  ): Promise<StorageItem[]>;
  setWebStorage(
    viewportId: string,
    kind: WebStorageKind,
    key: string,
    value: string,
  ): Promise<{ ok: boolean }>;
  removeWebStorage(
    viewportId: string,
    kind: WebStorageKind,
    key: string,
  ): Promise<{ ok: boolean }>;
  clearWebStorage(
    viewportId: string,
    kind: WebStorageKind,
  ): Promise<{ ok: boolean }>;

  // Bookmarks
  listBookmarks(): Promise<BookmarkItem[]>;
  addBookmark(input: CreateBookmarkInput): Promise<BookmarkItem>;
  removeBookmark(id: string): Promise<{ ok: boolean }>;

  // Search Engine, Omnibox, History & Downloads (v2.3)
  setSearchEngine(
    engine: SearchEngineId,
  ): Promise<{ searchEngine: SearchEngineId }>;
  getOmniboxSuggestions(
    query: string,
    profileId?: string,
  ): Promise<OmniboxSuggestion[]>;
  listHistory(options?: {
    profileId?: string;
    query?: string;
    limit?: number;
  }): Promise<HistoryItem[]>;
  clearHistory(profileId?: string): Promise<{ ok: boolean }>;
  removeHistoryItem(id: string): Promise<{ ok: boolean }>;
  listDownloads(): Promise<DownloadItem[]>;
  cancelDownload(id: string): Promise<{ ok: boolean }>;
  showDownloadInFolder(id: string): Promise<{ ok: boolean }>;
  clearDownloads(): Promise<{ ok: boolean }>;

  // Installed Web Apps (Site as App)
  listWebApps(): Promise<InstalledWebApp[]>;
  installWebApp(input: InstallWebAppInput): Promise<InstalledWebApp>;
  launchWebApp(appId: string): Promise<{ ok: boolean }>;
  uninstallWebApp(appId: string): Promise<{ ok: boolean }>;

  // NavEasy Remote (Full-PC AnyDesk Parity + Parallel Mode)
  remoteGetState(): Promise<RemoteStateSnapshot>;
  remoteUpdateConfig(
    patch: RemoteConfigUpdateInput,
  ): Promise<RemoteStateSnapshot>;
  remoteListDisplays(): Promise<RemoteDisplayInfo[]>;
  remoteCreateChallenge(
    sessionId: string,
    controllerLabel?: string,
  ): Promise<RemoteChallengePayload>;
  remoteVerifyChallenge(
    sessionId: string,
    proofHex: string,
    controllerLabel?: string,
  ): Promise<{ ok: boolean; error?: string }>;
  remoteSetSessionFlags(
    sessionId: string,
    flags: { lockOnDisconnect?: boolean },
  ): Promise<{ ok: boolean }>;
  remoteEndSession(sessionId?: string): Promise<{ ok: boolean }>;
  remoteInjectInput(
    sessionId: string,
    sourceId: string,
    event: RemoteInputEvent,
  ): Promise<{ ok: boolean }>;
  remoteInjectInputFast?(
    sessionId: string,
    sourceId: string,
    event: RemoteInputEvent,
  ): void;
  remoteWriteClipboard(sessionId: string, text: string): Promise<{ ok: boolean }>;
  remoteReadClipboard(sessionId: string): Promise<{ ok: boolean; text?: string }>;
  remoteLocalClipboardRead(): Promise<{ ok: boolean; text: string }>;
  remoteLocalClipboardWrite(text: string): Promise<{ ok: boolean }>;
  remoteSystemAction(
    sessionId: string,
    action: RemoteSystemActionId,
  ): Promise<{ ok: boolean; message?: string; error?: string }>;
  remoteGetSystemInfo(
    sessionId: string,
  ): Promise<{ ok: boolean; info?: RemoteSystemInfo; error?: string }>;
  remoteSetPrivacyScreen(
    sessionId: string,
    enabled: boolean,
  ): Promise<{ ok: boolean; enabled: boolean; error?: string }>;
  remoteSetBlockHostInput(
    sessionId: string,
    blocked: boolean,
  ): Promise<{ ok: boolean; blocked: boolean; error?: string }>;
  remoteWhiteboardOp(
    sessionId: string,
    sourceId: string,
    op:
      | { type: 'stroke'; stroke: RemoteWhiteboardStroke }
      | { type: 'clear' },
  ): Promise<{ ok: boolean }>;
  remoteFsList(
    sessionId: string,
    dirPath?: string,
  ): Promise<RemoteFileListResult>;
  remoteFsMkdir(
    sessionId: string,
    parentPath: string,
    name: string,
  ): Promise<{ ok: boolean; createdPath?: string; error?: string }>;
  remoteFsReadChunk(
    sessionId: string,
    filePath: string,
    offset: number,
    length: number,
  ): Promise<RemoteFileChunkReadResult>;
  remoteFsWriteChunk(input: {
    sessionId: string;
    transferId: string;
    targetDir: string;
    fileName: string;
    offset: number;
    dataBase64: string;
    totalSize: number;
    done: boolean;
  }): Promise<RemoteFileChunkWriteResult>;
  remoteFsCancelUpload(
    sessionId: string,
    transferId: string,
  ): Promise<{ ok: boolean }>;
  remoteSavePeer(input: {
    deviceId: string;
    label: string;
    relayUrl?: string;
    favorite?: boolean;
    group?: string;
    notes?: string;
  }): Promise<RemoteStateSnapshot>;
  remoteRemovePeer(peerId: string): Promise<RemoteStateSnapshot>;
  remoteToggleFavoritePeer(peerId: string): Promise<RemoteStateSnapshot>;
  remoteRecordRecentSession(input: {
    deviceId: string;
    label: string;
    relayUrl?: string;
    direction: 'outgoing' | 'incoming';
    durationSec: number;
  }): Promise<RemoteStateSnapshot>;
  remoteNotifyHostAttention(reason?: string): Promise<{ ok: boolean }>;
  remoteStartLocalRelay(): Promise<{ ok: boolean; url: string | null }>;
  remoteStopLocalRelay(): Promise<{ ok: boolean }>;
  remoteStartParallelStream(
    sessionId: string,
    sourceId: string,
  ): Promise<{ ok: boolean; width?: number; height?: number; url?: string; title?: string }>;
  remoteStopParallelStream(sessionId: string): Promise<{ ok: boolean }>;
  remoteParallelNavigate(
    sessionId: string,
    sourceId: string,
    action: { type: 'url'; url: string } | { type: 'back' | 'forward' | 'reload' },
  ): Promise<{ ok: boolean; url?: string }>;

  // Auto-Updater
  getUpdateState(): Promise<AppUpdateState>;
  checkForUpdates(): Promise<AppUpdateState>;
  downloadUpdate(): Promise<{ ok: boolean; error?: string }>;
  installUpdateAndRestart(): Promise<{ ok: boolean }>;

  // Embedded TelTech Tower Hub & Bridge
  getTowerRuntimeConfig(): Promise<TowerRuntimeConfig>;
  installTowerHooks(): Promise<TowerHookInstallResult>;
  uninstallTowerHooks(): Promise<TowerHookInstallResult>;

  // Password Manager (Encrypted Vault, Auto-Save Prompt & Autofill)
  getPasswordVault(profileId?: string): Promise<PasswordVaultSnapshot>;
  addPassword(input: CreatePasswordInput): Promise<SavedPasswordItem>;
  updatePassword(input: UpdatePasswordInput): Promise<SavedPasswordItem>;
  removePassword(id: string): Promise<{ ok: boolean }>;
  revealPassword(id: string): Promise<SavedPasswordSecret | null>;
  copyPassword(id: string): Promise<{ ok: boolean }>;
  fillPasswordInViewport(
    credentialId: string,
    viewportId?: string,
  ): Promise<{ ok: boolean; error?: string }>;
  addNeverSaveSite(url: string, profileId?: string): Promise<{ ok: boolean }>;
  removeNeverSaveSite(id: string): Promise<{ ok: boolean }>;
  updatePasswordSettings(
    patch: Partial<PasswordManagerSettings>,
  ): Promise<PasswordManagerSettings>;
  resolvePasswordPrompt(input: {
    promptId: string;
    action: 'save' | 'never' | 'dismiss';
    username?: string;
    password?: string;
    siteName?: string;
  }): Promise<{ ok: boolean; item?: SavedPasswordItem }>;
  importPasswordsCsv(
    csvText: string,
    profileId?: string,
  ): Promise<PasswordImportResult>;
  exportPasswordsCsv(profileId?: string): Promise<ExportResult>;
  generateStrongPassword(length?: number): Promise<string>;

  // Subscriptions (each returns unsubscribe cleanup function)
  onViewportsChanged(cb: (payload: TabStateUpdate) => void): () => void;
  onProfilesChanged(
    cb: (payload: { profiles: Profile[]; activeProfileId: string }) => void,
  ): () => void;
  onNetworkEntry(cb: (entry: NetworkEntry) => void): () => void;
  onNetworkBatch(cb: (entries: NetworkEntry[]) => void): () => void;
  onNetworkCleared(
    cb: (payload: { viewportId?: string }) => void,
  ): () => void;
  onSecurityReport(cb: (report: SecurityAuditReport) => void): () => void;
  onMockRulesChanged(cb: (rules: MockRule[]) => void): () => void;
  onMockHit(cb: (hit: MockHitEvent) => void): () => void;
  onNavigationBlocked(
    cb: (payload: NavigationBlockedEvent) => void,
  ): () => void;
  onConsoleEntry(cb: (entry: ConsoleEntry) => void): () => void;
  onConsoleCleared(
    cb: (payload: { viewportId?: string }) => void,
  ): () => void;
  onShortcut(
    cb: (payload: { action: ShortcutAction; viewportId?: string }) => void,
  ): () => void;
  onBookmarksChanged(cb: (bookmarks: BookmarkItem[]) => void): () => void;
  onWindowState(cb: (state: WindowState) => void): () => void;
  onPreferencesChanged(cb: (prefs: AppPreferences) => void): () => void;
  onSettingsChanged(cb: (settings: AppSettings) => void): () => void;
  onHistoryChanged(cb: (history: HistoryItem[]) => void): () => void;
  onDownloadsChanged(cb: (downloads: DownloadItem[]) => void): () => void;
  onWebAppsChanged(cb: (apps: InstalledWebApp[]) => void): () => void;
  onRemoteStateChanged(cb: (state: RemoteStateSnapshot) => void): () => void;
  onRemoteParallelFrame(
    cb: (frame: RemoteParallelFramePayload) => void,
  ): () => void;
  onRemoteHostClipboard(cb: (payload: { text: string }) => void): () => void;
  onRemoteSecurityEscape(
    cb: (payload: { kind: 'privacy' | 'input-unblock' }) => void,
  ): () => void;
  onUpdateStateChanged(cb: (state: AppUpdateState) => void): () => void;
  onTowerStatus(callback: (config: TowerRuntimeConfig) => void): () => void;
  onPasswordsChanged(cb: (vault: PasswordVaultSnapshot) => void): () => void;
  onPasswordPrompt(
    cb: (prompt: PendingPasswordPrompt | null) => void,
  ): () => void;
}

export interface NavEasySplashApi {
  getConfig(): Promise<SplashConfig>;
  notifyFinished(): Promise<{ ok: boolean }>;
  onPlay(cb: () => void): () => void;
  onMainReady(cb: () => void): () => void;
}

declare global {
  interface Window {
    naveasy?: NavEasyApi;
    naveasySplash?: NavEasySplashApi;
  }
}
