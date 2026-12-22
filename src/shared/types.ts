// Shared domain types and cross-module contracts for NavEasy (v2).
// Pure TypeScript — zero runtime Electron or DOM dependencies so main, preload,
// renderer, and Vitest unit tests can all import this safely.

export type ViewportPresetId = 'mobile' | 'tablet' | 'desktop' | 'custom';

export type NetworkConditionPresetId =
  | 'online'
  | 'fast-3g'
  | 'slow-3g'
  | 'offline';

export interface NetworkConditionPreset {
  id: NetworkConditionPresetId;
  label: string;
  offline: boolean;
  /** Additional latency in milliseconds */
  latency: number;
  /** Download throughput in bytes/sec (-1 = unlimited) */
  downloadThroughput: number;
  /** Upload throughput in bytes/sec (-1 = unlimited) */
  uploadThroughput: number;
}

export const NETWORK_CONDITION_PRESETS: Record<
  NetworkConditionPresetId,
  NetworkConditionPreset
> = {
  online: {
    id: 'online',
    label: 'Online',
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  },
  'fast-3g': {
    id: 'fast-3g',
    label: 'Fast 3G',
    offline: false,
    latency: 150,
    downloadThroughput: Math.round((1.6 * 1024 * 1024) / 8),
    uploadThroughput: Math.round((750 * 1024) / 8),
  },
  'slow-3g': {
    id: 'slow-3g',
    label: 'Slow 3G',
    offline: false,
    latency: 400,
    downloadThroughput: Math.round((500 * 1024) / 8),
    uploadThroughput: Math.round((500 * 1024) / 8),
  },
  offline: {
    id: 'offline',
    label: 'Offline',
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  },
};

export interface ViewportPresetConfig {
  id: ViewportPresetId;
  label: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
  mobile: boolean;
  hasTouch: boolean;
  userAgent: string;
}

export const VIEWPORT_PRESETS: Record<
  Exclude<ViewportPresetId, 'custom'>,
  ViewportPresetConfig
> = {
  mobile: {
    id: 'mobile',
    label: 'Mobile',
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  tablet: {
    id: 'tablet',
    label: 'Tablet',
    width: 768,
    height: 1024,
    deviceScaleFactor: 2,
    mobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  desktop: {
    id: 'desktop',
    label: 'Desktop',
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
    hasTouch: false,
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
  },
};

export interface CreateViewportInput {
  preset: ViewportPresetId;
  label?: string;
  width?: number;
  height?: number;
  deviceScaleFactor?: number;
  mobile?: boolean;
  hasTouch?: boolean;
  userAgent?: string;
  initialUrl?: string;
  /** Optional isolated profile ID for this specific viewport (defaults to active profile) */
  profileId?: string;
  /** Optional fluid sizing mode (default true for single Desktop viewport) */
  fluidMode?: boolean;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  favicon?: string | null;
  isLoading: boolean;
  profileId: string;
  viewportIds: string[];
  activeViewportId: string | null;
  viewportCount: number;
  createdAt: number;
}

export interface CreateTabInput {
  url?: string;
  profileId?: string;
  preset?: ViewportPresetId;
}

export interface ViewportState {
  id: string;
  tabId: string;
  preset: ViewportPresetId;
  label: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
  mobile: boolean;
  hasTouch: boolean;
  userAgent: string;
  url: string;
  title: string;
  favicon?: string | null;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  profileId: string;
  partition: string;
  devtoolsOpen: boolean;
  lastError: string | null;
  /** True when the last main-frame navigation failed (allows renderer dark error screen) */
  loadFailed?: boolean;
  /** When true on single desktop viewport, bounds fill the stage slot cleanly at zoom=1 */
  fluidMode?: boolean;
  networkCondition?: NetworkConditionPresetId;
  cacheDisabled?: boolean;
}

export interface ViewportBoundsRect {
  viewportId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
  /** Visual scale factor (0.25..3) applied via webContents.setZoomFactor */
  zoomFactor?: number;
  /** When true, emulate the physical slot width/height instead of fixed preset dimensions */
  emulateSlotSize?: boolean;
}

export interface NavigationResult {
  ok: boolean;
  normalizedUrl?: string;
  error?: string;
}

export interface NavigationBlockedEvent {
  viewportId: string;
  url: string;
  reason: string;
  timestamp: number;
}

export type ShortcutAction =
  | 'focus-url'
  | 'reload'
  | 'back'
  | 'forward'
  | 'toggle-devtools'
  | 'toggle-inspector'
  | 'toggle-chrome'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'new-tab'
  | 'close-tab'
  | 'next-tab'
  | 'prev-tab'
  | 'select-tab-1'
  | 'select-tab-2'
  | 'select-tab-3'
  | 'select-tab-4'
  | 'select-tab-5'
  | 'select-tab-6'
  | 'select-tab-7'
  | 'select-tab-8'
  | 'select-tab-9';

export type ScreenshotMode = 'file' | 'clipboard';

export interface ScreenshotResult {
  ok: boolean;
  savedPath?: string;
  copiedToClipboard?: boolean;
  canceled?: boolean;
  error?: string;
}

export interface ExportResult {
  ok: boolean;
  savedPath?: string;
  canceled?: boolean;
  error?: string;
}

// ============================================================================
// Isolated Profiles, Proxy, Cookies & Web Storage
// ============================================================================

export type ProfileKind = 'persist' | 'temp';

export type ProxyMode = 'direct' | 'fixed_servers' | 'pac_script' | 'system';

export interface ProxyConfig {
  mode: ProxyMode;
  proxyRules?: string;
  pacScript?: string;
  proxyBypassRules?: string;
}

export interface Profile {
  id: string;
  name: string;
  kind: ProfileKind;
  /** Real Electron partition: `persist:<id>` for saved or `temp:<id>` (memory-only) for ephemeral */
  partition: string;
  proxy: ProxyConfig;
  isDefault?: boolean;
  createdAt: number;
}

export interface CreateProfileInput {
  name: string;
  kind: ProfileKind;
  proxy?: ProxyConfig;
}

export type SessionCookieSameSite =
  | 'unspecified'
  | 'no_restriction'
  | 'lax'
  | 'strict';

export interface SessionCookieItem {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: SessionCookieSameSite;
  expirationDate?: number;
  session?: boolean;
}

export interface SetSessionCookieInput {
  url: string;
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: SessionCookieSameSite;
  expirationDate?: number;
}

export type WebStorageKind = 'local' | 'session';

export interface StorageItem {
  key: string;
  value: string;
}

// ============================================================================
// Network / CDP / JWT / Console / Replay / Bookmarks
// ============================================================================

export interface NetworkHeader {
  name: string;
  value: string;
}

export interface JwtClaims {
  sub?: string;
  iss?: string;
  aud?: string | string[];
  exp?: number;
  iat?: number;
  nbf?: number;
}

export interface JwtDecodeResult {
  raw: string;
  valid: boolean;
  error?: string;
  source?: string;
  header: Record<string, unknown> | null;
  payload: Record<string, unknown> | null;
  signature: string;
  /** Always false: JWT signatures are never verified locally in NavEasy */
  signatureVerified: false;
  algorithm?: string;
  isAlgNone: boolean;
  isExpired: boolean;
  isNotYetValid: boolean;
  issuedAt: string | null;
  expiresAt: string | null;
  notBefore: string | null;
  claims: JwtClaims;
  warnings: string[];
}

export interface NetworkEntry {
  id: string;
  requestId: string;
  viewportId: string;
  profileId: string;
  url: string;
  method: string;
  resourceType: string;
  status?: number;
  statusText?: string;
  mimeType?: string;
  startedAt: number;
  durationMs?: number;
  encodedDataLength?: number;
  failed?: boolean;
  errorText?: string;
  requestHeaders: NetworkHeader[];
  responseHeaders: NetworkHeader[];
  requestPostData?: string;
  responseBodyPreview?: string;
  responseBodyTruncated?: boolean;
  responseBodyBase64?: boolean;
  mocked: boolean;
  mockRuleId?: string;
  mockRuleName?: string;
  jwts: JwtDecodeResult[];
}

export type ConsoleLevel =
  | 'log'
  | 'info'
  | 'warn'
  | 'error'
  | 'debug'
  | 'exception';

export interface ConsoleEntry {
  id: string;
  viewportId: string;
  profileId: string;
  level: ConsoleLevel;
  text: string;
  url?: string;
  lineNumber?: number;
  stackTrace?: string;
  timestamp: number;
}

export interface ReplayRequestInput {
  viewportId?: string;
  profileId?: string;
  url: string;
  method: string;
  headers?: NetworkHeader[];
  body?: string;
}

export interface ReplayRequestResult {
  ok: boolean;
  status?: number;
  statusText?: string;
  durationMs: number;
  responseHeaders: NetworkHeader[];
  responseBodyPreview?: string;
  responseBodyTruncated?: boolean;
  error?: string;
}

export interface BookmarkItem {
  id: string;
  label: string;
  url: string;
  desc?: string;
  /** Safe HTTP(S) favicon URL resolved from the site */
  faviconUrl?: string | null;
  /** Cached local data URL (`data:image/png;base64,...` or sanitized `data:image/svg+xml;base64,...`) */
  faviconDataUrl?: string | null;
  /** Cached local JPEG thumbnail (`data:image/jpeg;base64,...`) captured from the site */
  thumbnailDataUrl?: string | null;
  /** Epoch ms when the visual preview/favicon was last updated */
  previewUpdatedAt?: number;
}

export interface CreateBookmarkInput {
  label: string;
  url: string;
  desc?: string;
  /** Optional known HTTP(S) favicon URL from the active page */
  faviconUrl?: string;
  /** Optional viewport ID to immediately capture a page preview thumbnail from */
  sourceViewportId?: string;
}

// ============================================================================
// Everyday Web Browsing: Search Engines, History, Omnibox & Downloads (v2.3)
// ============================================================================

export type SearchEngineId = 'google' | 'duckduckgo' | 'bing' | 'brave';

export interface SearchEngineConfig {
  id: SearchEngineId;
  label: string;
  searchUrlTemplate: string;
  suggestUrlTemplate: string;
  homeUrl: string;
}

export const SEARCH_ENGINES: Record<SearchEngineId, SearchEngineConfig> = {
  google: {
    id: 'google',
    label: 'Google',
    searchUrlTemplate: 'https://www.google.com/search?q={query}',
    suggestUrlTemplate:
      'https://suggestqueries.google.com/complete/search?client=firefox&q={query}',
    homeUrl: 'https://www.google.com/',
  },
  duckduckgo: {
    id: 'duckduckgo',
    label: 'DuckDuckGo',
    searchUrlTemplate: 'https://duckduckgo.com/?q={query}',
    suggestUrlTemplate: 'https://duckduckgo.com/ac/?q={query}&type=list',
    homeUrl: 'https://duckduckgo.com/',
  },
  bing: {
    id: 'bing',
    label: 'Bing',
    searchUrlTemplate: 'https://www.bing.com/search?q={query}',
    suggestUrlTemplate: 'https://api.bing.com/osjson.aspx?query={query}',
    homeUrl: 'https://www.bing.com/',
  },
  brave: {
    id: 'brave',
    label: 'Brave',
    searchUrlTemplate: 'https://search.brave.com/search?q={query}',
    suggestUrlTemplate: 'https://search.brave.com/api/suggest?q={query}',
    homeUrl: 'https://search.brave.com/',
  },
};

export interface HistoryItem {
  id: string;
  url: string;
  title: string;
  favicon?: string | null;
  profileId: string;
  visitedAt: number;
  visitCount: number;
}

export interface OmniboxSuggestion {
  id: string;
  kind: 'history' | 'bookmark' | 'search' | 'url';
  label: string;
  url: string;
  sublabel?: string;
  engine?: SearchEngineId;
}

export type DownloadState =
  | 'progressing'
  | 'completed'
  | 'cancelled'
  | 'interrupted';

export interface DownloadItem {
  id: string;
  filename: string;
  url: string;
  savePath: string;
  totalBytes: number;
  receivedBytes: number;
  state: DownloadState;
  profileId: string;
  startedAt: number;
  completedAt?: number;
}

export interface AppSettings {
  searchEngine: SearchEngineId;
}

// ============================================================================
// Security Auditor (v2: TLS, Permissions-Policy, COOP/CORP, Server Leak, APIs)
// ============================================================================

export type SecurityCheckStatus = 'pass' | 'warn' | 'fail' | 'info';

export type SecurityGrade = 'A' | 'B' | 'C' | 'D' | 'F';

export type SecurityCheckId =
  | 'https'
  | 'tls'
  | 'csp'
  | 'hsts'
  | 'x-frame-options'
  | 'x-content-type-options'
  | 'referrer-policy'
  | 'permissions-policy'
  | 'coop'
  | 'corp'
  | 'server-leak'
  | 'cors'
  | 'api-security'
  | 'mixed-content'
  | 'cookies';

export interface TlsSecurityDetails {
  protocol: string;
  cipher: string;
  keyExchange?: string;
  keyExchangeGroup?: string;
  subjectName: string;
  issuer: string;
  sanList: string[];
  /** Certificate validFrom Unix timestamp in seconds */
  validFrom: number;
  /** Certificate validTo Unix timestamp in seconds */
  validTo: number;
  daysRemaining?: number;
  isExpired?: boolean;
  isExpiringSoon?: boolean;
  isWeakProtocol?: boolean;
}

export interface ApiSecurityFinding {
  url: string;
  method: string;
  status?: number;
  category: 'cors' | 'cookie' | 'header';
  severity: 'warn' | 'fail';
  title: string;
  detail: string;
  recommendation?: string;
}

export interface SecurityCheckItem {
  id: SecurityCheckId | string;
  title: string;
  status: SecurityCheckStatus;
  headerName?: string;
  headerValue?: string | null;
  summary: string;
  recommendation?: string;
  penalty?: number;
}

export interface CookieAuditItem {
  name: string;
  domain?: string;
  path?: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string | null;
  issues: string[];
  severity: 'pass' | 'warn' | 'fail';
}

export interface MixedContentItem {
  url: string;
  resourceType: string;
  category: 'active' | 'passive';
}

export interface SecurityAuditCookieInput {
  name: string;
  domain?: string;
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string | null;
}

export interface SecurityAuditSubresourceInput {
  url: string;
  resourceType?: string;
}

export interface SecurityAuditApiResponseInput {
  url: string;
  method?: string;
  status?: number;
  headers: Record<string, string | string[]> | NetworkHeader[];
  setCookieHeaders?: string[];
}

export interface SecurityAuditInput {
  url: string;
  viewportId?: string;
  headers: Record<string, string | string[]> | NetworkHeader[];
  cookies?: SecurityAuditCookieInput[];
  setCookieHeaders?: string[];
  subresources?: SecurityAuditSubresourceInput[];
  tls?: TlsSecurityDetails | null;
  apiResponses?: SecurityAuditApiResponseInput[];
}

export interface SecurityAuditReport {
  viewportId: string;
  url: string;
  origin: string;
  isHttps: boolean;
  isLocalhost?: boolean;
  auditedAt: number;
  score: number;
  grade: SecurityGrade;
  checks: SecurityCheckItem[];
  cookies: CookieAuditItem[];
  mixedContent: MixedContentItem[];
  tls?: TlsSecurityDetails | null;
  apiFindings?: ApiSecurityFinding[];
  summary: {
    pass: number;
    warn: number;
    fail: number;
    info: number;
  };
}

// ============================================================================
// Mock Engine & CDP Fetch (v2: Persistence, Auto-CORS, Reorder, Import/Export)
// ============================================================================

export type MockMatchType = 'substring' | 'glob' | 'regex';

export type MockHttpMethod =
  | 'ALL'
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'HEAD'
  | 'OPTIONS';

export interface MockRule {
  id: string;
  name: string;
  enabled: boolean;
  matchType: MockMatchType;
  urlPattern: string;
  method: MockHttpMethod;
  statusCode: number;
  delayMs: number;
  responseHeaders: NetworkHeader[];
  responseBody: string;
  /** When true, automatically injects CORS headers and answers OPTIONS preflight with 204 */
  autoCors?: boolean;
  viewportId?: string;
  profileId?: string;
  hitCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface CreateMockRuleInput {
  name: string;
  enabled?: boolean;
  matchType: MockMatchType;
  urlPattern: string;
  method: MockHttpMethod;
  statusCode: number;
  delayMs?: number;
  responseHeaders?: NetworkHeader[];
  responseBody: string;
  autoCors?: boolean;
  viewportId?: string;
  profileId?: string;
}

export interface UpdateMockRuleInput {
  id: string;
  patch: Partial<CreateMockRuleInput>;
}

export interface MockHitEvent {
  ruleId: string;
  ruleName: string;
  url: string;
  method: string;
  statusCode: number;
  viewportId: string;
  profileId: string;
  hitCount: number;
  timestamp: number;
}

export interface MockRulePersistenceAdapter {
  load(): MockRule[];
  save(rules: MockRule[]): void;
}

export interface MockEngineOptions {
  initialRules?: CreateMockRuleInput[];
  storagePath?: string;
  persistence?: MockRulePersistenceAdapter;
}

// ============================================================================
// CDP Debugger & Cross-Module Integration Contracts (@core <-> @network)
// ============================================================================

export interface CdpDebuggerLike {
  isAttached(): boolean;
  attach(protocolVersion?: string): void;
  detach(): void;
  sendCommand(
    method: string,
    commandParams?: Record<string, unknown>,
  ): Promise<unknown>;
  on(
    event: 'message',
    listener: (
      event: unknown,
      method: string,
      params: Record<string, unknown>,
    ) => void,
  ): unknown;
  on(
    event: 'detach',
    listener: (event: unknown, reason: string) => void,
  ): unknown;
  removeListener?(
    event: string,
    listener: (...args: unknown[]) => void,
  ): unknown;
}

export interface FetchRequestPausedParams {
  requestId: string;
  request: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    postData?: string;
  };
  frameId?: string;
  resourceType?: string;
}

export interface MockRequestContext {
  viewportId: string;
  profileId: string;
}

export interface MockFulfillPayload {
  requestId: string;
  responseCode: number;
  responseHeaders: NetworkHeader[];
  /** Base64-encoded response body required by CDP Fetch.fulfillRequest */
  body: string;
}

export interface MockMatchOutcome {
  matched: boolean;
  rule?: MockRule;
  fulfilled: boolean;
  statusCode?: number;
  /** Raw UTF-8 fulfilled response body for Network preview fallback */
  responseBody?: string;
  /** Fulfilled response headers (including injected Auto-CORS headers) */
  responseHeaders?: NetworkHeader[];
  error?: string;
}

export interface IMockEngine {
  listRules(): MockRule[];
  hasActiveRules(): boolean;
  addRule(input: CreateMockRuleInput): MockRule;
  updateRule(id: string, patch: Partial<CreateMockRuleInput>): MockRule;
  removeRule(id: string): boolean;
  toggleRule(id: string, enabled: boolean): MockRule;
  moveRule(id: string, direction: 'up' | 'down'): MockRule[];
  exportRulesJson(): string;
  importRulesJson(rawJson: string, mode: 'merge' | 'replace'): MockRule[];
  clearHits(): void;
  matchRequest(
    url: string,
    method: string,
    context?: Partial<MockRequestContext>,
  ): MockRule | null;
  buildFulfillPayload(
    requestId: string,
    rule: MockRule,
    requestHeaders?: Record<string, string>,
  ): MockFulfillPayload;
  handleRequestPaused(
    debuggerClient: CdpDebuggerLike,
    params: FetchRequestPausedParams,
    context: MockRequestContext,
  ): Promise<MockMatchOutcome>;
  onHit(listener: (hit: MockHitEvent) => void): () => void;
  onRulesChanged(listener: (rules: MockRule[]) => void): () => void;
}

export interface ICdpNetworkManager {
  attachViewport(
    viewportId: string,
    profileId: string,
    debuggerClient: CdpDebuggerLike,
  ): Promise<void>;
  ensureDomainsEnabled?(viewportId: string): Promise<void>;
  detachViewport(viewportId: string): void;
  sendCommand(
    viewportId: string,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<unknown>;
  syncFetchInterception(): Promise<void>;
  listEntries(viewportId?: string): NetworkEntry[];
  clearEntries(viewportId?: string): void;
  getSecurityReport(viewportId: string): SecurityAuditReport | null;
  clearSecurityReport?(viewportId?: string): void;
  reauditViewport(viewportId: string): Promise<SecurityAuditReport | null>;
  onNetworkEntry(listener: (entry: NetworkEntry) => void): () => void;
  onNetworkBatch?(listener: (entries: NetworkEntry[]) => void): () => void;
  onNetworkCleared(
    listener: (payload: { viewportId?: string }) => void,
  ): () => void;
  onSecurityReport(listener: (report: SecurityAuditReport) => void): () => void;
  onConsoleEntry?(listener: (entry: ConsoleEntry) => void): () => void;
  onConsoleCleared?(
    listener: (payload: { viewportId?: string }) => void,
  ): () => void;
  listConsoleEntries?(viewportId?: string): ConsoleEntry[];
  clearConsoleEntries?(viewportId?: string): void;
  setNetworkConditions?(
    viewportId: string | 'all',
    preset: NetworkConditionPresetId,
  ): Promise<void>;
  setCacheDisabled?(
    viewportId: string | 'all',
    disabled: boolean,
  ): Promise<void>;
  getNetworkCondition?(viewportId?: string): NetworkConditionPresetId;
  isCacheDisabled?(viewportId?: string): boolean;
  recordSyntheticEntry?(entry: Omit<NetworkEntry, 'id'>): NetworkEntry;
  dispose(): void;
}

// ============================================================================
// App Bootstrap State
// ============================================================================

export interface WindowState {
  isMaximized: boolean;
  isFullScreen: boolean;
}

export type AppTheme = 'dark' | 'light';

export interface AppPreferences {
  splashEnabled: boolean;
  splashSound: boolean;
  theme: AppTheme;
}

export type SplashMode = 'startup' | 'preview';

export interface SplashConfig {
  version: string;
  soundEnabled: boolean;
  mode: SplashMode;
  theme: AppTheme;
  autoPlay?: boolean;
}

export interface InstalledWebApp {
  id: string;
  name: string;
  url: string;
  profileId: string;
  iconUrl?: string | null;
  iconDataUrl?: string | null;
  iconPath?: string | null;
  desktopShortcutPath?: string | null;
  startMenuShortcutPath?: string | null;
  appUserModelId: string;
  createdAt: number;
  lastOpenedAt?: number;
}

export interface InstallWebAppInput {
  name: string;
  url: string;
  profileId?: string;
  iconUrl?: string | null;
  createDesktopShortcut?: boolean;
  createStartMenuShortcut?: boolean;
  openAfterInstall?: boolean;
}

// ============================================================================
// NavEasy Remote (Full-PC Remote Access — AnyDesk Pro Parity + Parallel Mode)
// ============================================================================

export type RemoteTargetKind = 'screen' | 'virtual-browser' | 'tab' | 'webapp';

export type RemoteClientProfile = 'desktop' | 'mobile';

export type RemoteQualityPreset = 'auto' | 'best' | 'speed';

export type RemoteViewMode = 'fit' | 'original' | 'stretch';

export interface RemoteActiveSessionInfo {
  sessionId: string;
  controllerLabel: string;
  connectedAt: number;
  privacyActive: boolean;
  hostInputBlocked: boolean;
  lockOnDisconnect: boolean;
}

export interface RemoteDisplayInfo {
  sourceId: string;
  displayId: string;
  name: string;
  primary: boolean;
  kind?: RemoteTargetKind;
  url?: string;
  physX: number;
  physY: number;
  physWidth: number;
  physHeight: number;
  scaleFactor: number;
}

export interface RemoteParallelFramePayload {
  sourceId: string;
  width: number;
  height: number;
  jpeg: Uint8Array;
  url?: string;
  title?: string;
}

export interface RemoteSavedPeer {
  id: string;
  deviceId: string;
  label: string;
  relayUrl?: string;
  favorite?: boolean;
  group?: string;
  notes?: string;
  lastConnectedAt?: number;
  createdAt: number;
}

export interface RemoteRecentSession {
  id: string;
  deviceId: string;
  label: string;
  relayUrl?: string;
  direction: 'outgoing' | 'incoming';
  startedAt: number;
  durationSec: number;
}

export interface RemoteStateSnapshot {
  deviceId: string;
  formattedDeviceId: string;
  deviceName: string;
  relayUrl: string;
  localRelayUrl: string | null;
  hostEnabled: boolean;
  independentCursor: boolean;
  hasPassword: boolean;
  activeSessionsCount: number;
  activeSessions: RemoteActiveSessionInfo[];
  savedPeers: RemoteSavedPeer[];
  recentSessions: RemoteRecentSession[];
}

export interface RemoteConfigUpdateInput {
  deviceName?: string;
  relayUrl?: string;
  hostEnabled?: boolean;
  independentCursor?: boolean;
  password?: string;
  regenerateDeviceId?: boolean;
}

export interface RemoteChallengePayload {
  sessionId: string;
  salt: string;
  iterations: number;
  nonce: string;
  hostName: string;
}

export type RemoteComboId =
  | 'win'
  | 'ctrl+c'
  | 'ctrl+v'
  | 'ctrl+x'
  | 'ctrl+a'
  | 'ctrl+z'
  | 'alt+tab'
  | 'alt+f4'
  | 'ctrl+shift+esc'
  | 'win+d'
  | 'win+r'
  | 'win+e'
  | 'win+l'
  | 'printscreen'
  | 'esc'
  | 'del';

export type RemoteSystemActionId =
  | 'lock-workstation'
  | 'open-task-manager'
  | 'restart-pc'
  | 'cancel-restart';

export interface RemoteSystemInfo {
  hostname: string;
  platform: string;
  osRelease: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  totalMemBytes: number;
  freeMemBytes: number;
  uptimeSec: number;
  localIps: string[];
  username: string;
  displaysCount: number;
}

export interface RemoteFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
}

export interface RemoteFileShortcut {
  label: string;
  path: string;
}

export interface RemoteFileListResult {
  ok: boolean;
  path: string;
  parentPath: string | null;
  entries: RemoteFileEntry[];
  roots: string[];
  shortcuts: RemoteFileShortcut[];
  error?: string;
}

export interface RemoteFileChunkReadResult {
  ok: boolean;
  dataBase64?: string;
  bytesRead?: number;
  totalSize?: number;
  eof?: boolean;
  error?: string;
}

export interface RemoteFileChunkWriteResult {
  ok: boolean;
  savedPath?: string;
  bytesWritten?: number;
  error?: string;
}

export interface RemoteChatMessage {
  id: string;
  sender: 'host' | 'controller';
  senderName: string;
  text: string;
  timestamp: number;
}

export type RemoteWhiteboardTool = 'pen' | 'arrow' | 'rect' | 'laser';

export interface RemoteWhiteboardStroke {
  id: string;
  tool: RemoteWhiteboardTool;
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

export interface RemoteViewerStats {
  rttMs: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  width: number;
  height: number;
  routeKind?: 'p2p' | 'turn' | 'relay';
  codec?: string | null;
  jitterMs?: number | null;
}

export type RemoteInputEvent =
  | { t: 'mm'; x: number; y: number; q?: number }
  | { t: 'md'; b: 0 | 1 | 2; x?: number; y?: number }
  | { t: 'mu'; b: 0 | 1 | 2; x?: number; y?: number }
  | { t: 'wh'; dx: number; dy: number }
  | { t: 'kd'; code: string; key?: string; mods?: number }
  | { t: 'ku'; code: string; key?: string }
  | { t: 'txt'; s: string }
  | { t: 'combo'; combo: RemoteComboId }
  | { t: 'rel' };

export type AppUpdateStatus =
  | 'idle'
  | 'unsupported'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface AppUpdateState {
  status: AppUpdateStatus;
  currentVersion: string;
  availableVersion: string | null;
  releaseName: string | null;
  releaseDate: string | null;
  releaseNotes: string | null;
  downloadPercent: number | null;
  bytesPerSecond: number | null;
  transferredBytes: number | null;
  totalBytes: number | null;
  checkedAt: number | null;
  error: string | null;
  isPackaged: boolean;
}

export type TowerViewMode = 'home-search' | 'tower-interactive';

export interface TowerRuntimeConfig {
  hubBaseUrl: string;
  hubWsUrl: string;
  hubPort: number;
  hookPort: number;
  bridgeConnected: boolean;
  hooksInstalled: boolean;
  pythonSdkAvailable: boolean;
  projectsConfigPath: string;
  embedded: boolean;
  hubReady: boolean;
  error?: string | null;
}

export interface TowerHookInstallResult {
  ok: boolean;
  installed: boolean;
  hookScriptPath: string;
  hooksConfigPath: string;
  error?: string;
}

// ============================================================================
// Password Manager & Chrome-Style Auto-Save / Auto-Fill
// ============================================================================

export type PasswordEncryptionMode = 'os-safe-storage' | 'aes-fallback';

export interface SavedPasswordItem {
  id: string;
  profileId: string;
  origin: string;
  host: string;
  url: string;
  siteName: string;
  username: string;
  passwordLength: number;
  note?: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
}

export interface SavedPasswordSecret {
  id: string;
  username: string;
  password: string;
}

export interface CreatePasswordInput {
  profileId?: string;
  url: string;
  siteName?: string;
  username: string;
  password: string;
  note?: string;
}

export interface UpdatePasswordInput {
  id: string;
  siteName?: string;
  url?: string;
  username?: string;
  password?: string;
  note?: string;
}

export interface NeverSaveSiteItem {
  id: string;
  profileId: string;
  origin: string;
  host: string;
  createdAt: number;
}

export interface PasswordManagerSettings {
  offerToSave: boolean;
  autoFillEnabled: boolean;
}

export interface PendingPasswordPrompt {
  promptId: string;
  kind: 'save' | 'update';
  viewportId: string;
  profileId: string;
  origin: string;
  host: string;
  url: string;
  siteName: string;
  username: string;
  password: string;
  existingCredentialId?: string;
  createdAt: number;
}

export interface AutofillCredentialSuggestion {
  id: string;
  username: string;
  siteName: string;
  host: string;
  origin: string;
}

export interface PasswordVaultSnapshot {
  items: SavedPasswordItem[];
  neverSave: NeverSaveSiteItem[];
  settings: PasswordManagerSettings;
  encryptionMode: PasswordEncryptionMode;
}

export interface PasswordImportResult {
  ok: boolean;
  imported: number;
  updated: number;
  skipped: number;
  error?: string;
}

export interface AppStateSnapshot {
  profiles: Profile[];
  activeProfileId: string;
  tabs: BrowserTab[];
  activeTabId: string | null;
  viewports: ViewportState[];
  activeViewportId: string | null;
  syncNavigation: boolean;
  syncScroll: boolean;
  mockRules: MockRule[];
  networkEntries: NetworkEntry[];
  consoleEntries: ConsoleEntry[];
  networkCondition: NetworkConditionPresetId;
  cacheDisabled: boolean;
  securityReports: Record<string, SecurityAuditReport>;
  bookmarks: BookmarkItem[];
  installedApps?: InstalledWebApp[];
  remoteState?: RemoteStateSnapshot;
  updateState?: AppUpdateState;
  passwords?: PasswordVaultSnapshot;
  searchEngine: SearchEngineId;
  history: HistoryItem[];
  downloads: DownloadItem[];
  windowState?: WindowState;
  preferences?: AppPreferences;
  appVersions: {
    app: string;
    electron: string;
    chrome: string;
    node: string;
  };
}
