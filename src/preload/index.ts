import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, type NavEasyApi } from '../shared/ipc';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => {
    cb(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: NavEasyApi = {
  // Bootstrap & Preferences
  getInitialState: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INITIAL_STATE),
  updatePreferences: (patch) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_UPDATE_PREFERENCES, patch),
  replaySplash: () => ipcRenderer.invoke(IPC_CHANNELS.APP_REPLAY_SPLASH),

  // Frameless Window Controls
  minimizeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
  toggleMaximizeWindow: () =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE),
  closeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE),
  getWindowState: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_GET_STATE),

  // Browser Tabs
  createTab: (input) => ipcRenderer.invoke(IPC_CHANNELS.TAB_CREATE, input),
  switchTab: (tabId) => ipcRenderer.invoke(IPC_CHANNELS.TAB_SWITCH, tabId),
  closeTab: (tabId) => ipcRenderer.invoke(IPC_CHANNELS.TAB_CLOSE, tabId),
  duplicateTab: (tabId) =>
    ipcRenderer.invoke(IPC_CHANNELS.TAB_DUPLICATE, tabId),

  // Viewports & Navigation
  createViewport: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_CREATE, input),
  closeViewport: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_CLOSE, viewportId),
  setActiveViewport: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_SET_ACTIVE, viewportId),
  updateViewportPreset: (viewportId, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_UPDATE_PRESET, {
      viewportId,
      input,
    }),
  rotateViewport: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_ROTATE, viewportId),
  setViewportProfile: (viewportId, profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_SET_PROFILE, {
      viewportId,
      profileId,
    }),
  setViewportFluidMode: (viewportId, fluidMode) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_SET_FLUID_MODE, {
      viewportId,
      fluidMode,
    }),
  navigate: (input) => ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_NAVIGATE, input),
  goBack: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_GO_BACK, viewportId),
  goForward: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_GO_FORWARD, viewportId),
  reload: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_RELOAD, viewportId),
  stop: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_STOP, viewportId),
  setSyncNavigation: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_SET_SYNC, enabled),
  setSyncScroll: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_SET_SYNC_SCROLL, enabled),
  updateViewportBounds: (bounds) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_UPDATE_BOUNDS, bounds),
  setViewsSuspended: (suspended) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_SET_SUSPENDED, suspended),
  openDevTools: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_OPEN_DEVTOOLS, viewportId),
  closeDevTools: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_CLOSE_DEVTOOLS, viewportId),
  captureScreenshot: (viewportId, mode) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIEWPORT_CAPTURE_SCREENSHOT, {
      viewportId,
      mode,
    }),

  // Isolated Profiles & Proxy
  listProfiles: () => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_LIST),
  createProfile: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROFILE_CREATE, input),
  switchProfile: (profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROFILE_SWITCH, profileId),
  deleteProfile: (profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROFILE_DELETE, profileId),
  setProfileProxy: (profileId, proxy) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROFILE_SET_PROXY, { profileId, proxy }),
  clearProfileData: (profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROFILE_CLEAR_DATA, profileId),

  // Network / CDP / JWT / Throttling / Replay / HAR
  listNetworkEntries: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.NETWORK_LIST, viewportId),
  clearNetworkEntries: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.NETWORK_CLEAR, viewportId),
  setNetworkConditions: (preset, viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.NETWORK_SET_CONDITIONS, {
      preset,
      viewportId: viewportId ?? 'all',
    }),
  setCacheDisabled: (disabled, viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.NETWORK_SET_CACHE_DISABLED, {
      disabled,
      viewportId: viewportId ?? 'all',
    }),
  replayRequest: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.NETWORK_REPLAY, input),
  exportHar: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.NETWORK_EXPORT_HAR, viewportId),
  decodeJwt: (token) => ipcRenderer.invoke(IPC_CHANNELS.JWT_DECODE, token),

  // Security Audit
  getSecurityReport: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.SECURITY_GET_REPORT, viewportId),
  reauditViewport: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.SECURITY_REAUDIT, viewportId),
  exportSecurityReport: (viewportId, format) =>
    ipcRenderer.invoke(IPC_CHANNELS.SECURITY_EXPORT_REPORT, {
      viewportId,
      format,
    }),

  // Mock Engine
  listMockRules: () => ipcRenderer.invoke(IPC_CHANNELS.MOCK_LIST),
  addMockRule: (input) => ipcRenderer.invoke(IPC_CHANNELS.MOCK_ADD, input),
  updateMockRule: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.MOCK_UPDATE, input),
  removeMockRule: (ruleId) =>
    ipcRenderer.invoke(IPC_CHANNELS.MOCK_REMOVE, ruleId),
  toggleMockRule: (ruleId, enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.MOCK_TOGGLE, { ruleId, enabled }),
  moveMockRule: (id, direction) =>
    ipcRenderer.invoke(IPC_CHANNELS.MOCK_MOVE, { id, direction }),
  exportMockRulesJson: () =>
    ipcRenderer.invoke(IPC_CHANNELS.MOCK_EXPORT_JSON),
  importMockRulesJson: (rawJson, mode) =>
    ipcRenderer.invoke(IPC_CHANNELS.MOCK_IMPORT_JSON, { rawJson, mode }),
  clearMockHits: () => ipcRenderer.invoke(IPC_CHANNELS.MOCK_CLEAR_HITS),

  // Unified Console
  listConsoleEntries: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONSOLE_LIST, viewportId),
  clearConsoleEntries: (viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONSOLE_CLEAR, viewportId),

  // Cookies & Web Storage
  listCookies: (profileId, filterUrl) =>
    ipcRenderer.invoke(IPC_CHANNELS.COOKIES_LIST, { profileId, filterUrl }),
  setCookie: (profileId, cookie) =>
    ipcRenderer.invoke(IPC_CHANNELS.COOKIES_SET, { profileId, cookie }),
  removeCookie: (profileId, url, name) =>
    ipcRenderer.invoke(IPC_CHANNELS.COOKIES_REMOVE, { profileId, url, name }),
  getWebStorage: (viewportId, kind) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORAGE_GET, { viewportId, kind }),
  setWebStorage: (viewportId, kind, key, value) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORAGE_SET, {
      viewportId,
      kind,
      key,
      value,
    }),
  removeWebStorage: (viewportId, kind, key) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORAGE_REMOVE, { viewportId, kind, key }),
  clearWebStorage: (viewportId, kind) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORAGE_CLEAR, { viewportId, kind }),

  // Bookmarks
  listBookmarks: () => ipcRenderer.invoke(IPC_CHANNELS.BOOKMARKS_LIST),
  addBookmark: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.BOOKMARKS_ADD, input),
  removeBookmark: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.BOOKMARKS_REMOVE, id),

  // Search Engine, Omnibox, History & Downloads (v2.3)
  setSearchEngine: (engine) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SET_SEARCH_ENGINE, engine),
  getOmniboxSuggestions: (query, profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.OMNIBOX_SUGGEST, { query, profileId }),
  listHistory: (options) =>
    ipcRenderer.invoke(IPC_CHANNELS.HISTORY_LIST, options),
  clearHistory: (profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.HISTORY_CLEAR, profileId),
  removeHistoryItem: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.HISTORY_REMOVE, id),
  listDownloads: () => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_LIST),
  cancelDownload: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_CANCEL, id),
  showDownloadInFolder: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_SHOW_IN_FOLDER, id),
  clearDownloads: () => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_CLEAR),

  // Installed Web Apps (Site as App)
  listWebApps: () => ipcRenderer.invoke(IPC_CHANNELS.WEBAPPS_LIST),
  installWebApp: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.WEBAPPS_INSTALL, input),
  launchWebApp: (appId) =>
    ipcRenderer.invoke(IPC_CHANNELS.WEBAPPS_LAUNCH, appId),
  uninstallWebApp: (appId) =>
    ipcRenderer.invoke(IPC_CHANNELS.WEBAPPS_UNINSTALL, appId),

  // NavEasy Remote (Full-PC AnyDesk Parity + Parallel Mode)
  remoteGetState: () => ipcRenderer.invoke(IPC_CHANNELS.REMOTE_GET_STATE),
  remoteUpdateConfig: (patch) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_UPDATE_CONFIG, patch),
  remoteListDisplays: () =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_LIST_DISPLAYS),
  remoteCreateChallenge: (sessionId, controllerLabel) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_CREATE_CHALLENGE, {
      sessionId,
      controllerLabel,
    }),
  remoteVerifyChallenge: (sessionId, proofHex, controllerLabel) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_VERIFY_CHALLENGE, {
      sessionId,
      proofHex,
      controllerLabel,
    }),
  remoteSetSessionFlags: (sessionId, flags) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_SET_SESSION_FLAGS, {
      sessionId,
      flags,
    }),
  remoteEndSession: (sessionId) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_END_SESSION, sessionId),
  remoteInjectInput: (sessionId, sourceId, event) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_INJECT_INPUT, {
      sessionId,
      sourceId,
      event,
    }),
  remoteInjectInputFast: (sessionId, sourceId, event) => {
    ipcRenderer.send(IPC_CHANNELS.REMOTE_INJECT_INPUT_FAST, {
      sessionId,
      sourceId,
      event,
    });
  },
  remoteWriteClipboard: (sessionId, text) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_CLIPBOARD_WRITE, {
      sessionId,
      text,
    }),
  remoteReadClipboard: (sessionId) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_CLIPBOARD_READ, sessionId),
  remoteLocalClipboardRead: () =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_LOCAL_CLIPBOARD_READ),
  remoteLocalClipboardWrite: (text) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_LOCAL_CLIPBOARD_WRITE, text),
  remoteSystemAction: (sessionId, action) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_SYSTEM_ACTION, {
      sessionId,
      action,
    }),
  remoteGetSystemInfo: (sessionId) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_GET_SYSTEM_INFO, sessionId),
  remoteSetPrivacyScreen: (sessionId, enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_SET_PRIVACY_SCREEN, {
      sessionId,
      enabled,
    }),
  remoteSetBlockHostInput: (sessionId, blocked) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_SET_BLOCK_HOST_INPUT, {
      sessionId,
      blocked,
    }),
  remoteWhiteboardOp: (sessionId, sourceId, op) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_WHITEBOARD_OP, {
      sessionId,
      sourceId,
      op,
    }),
  remoteFsList: (sessionId, dirPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_FS_LIST, { sessionId, dirPath }),
  remoteFsMkdir: (sessionId, parentPath, name) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_FS_MKDIR, {
      sessionId,
      parentPath,
      name,
    }),
  remoteFsReadChunk: (sessionId, filePath, offset, length) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_FS_READ_CHUNK, {
      sessionId,
      filePath,
      offset,
      length,
    }),
  remoteFsWriteChunk: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_FS_WRITE_CHUNK, input),
  remoteFsCancelUpload: (sessionId, transferId) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_FS_CANCEL_UPLOAD, {
      sessionId,
      transferId,
    }),
  remoteSavePeer: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_SAVE_PEER, input),
  remoteRemovePeer: (peerId) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_REMOVE_PEER, peerId),
  remoteToggleFavoritePeer: (peerId) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_TOGGLE_FAVORITE_PEER, peerId),
  remoteRecordRecentSession: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_RECORD_RECENT_SESSION, input),
  remoteNotifyHostAttention: (reason) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_NOTIFY_HOST_ATTENTION, reason),
  remoteStartLocalRelay: () =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_START_LOCAL_RELAY),
  remoteStopLocalRelay: () =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_STOP_LOCAL_RELAY),
  remoteStartParallelStream: (sessionId, sourceId) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_START_PARALLEL_STREAM, {
      sessionId,
      sourceId,
    }),
  remoteStopParallelStream: (sessionId) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_STOP_PARALLEL_STREAM, sessionId),
  remoteParallelNavigate: (sessionId, sourceId, action) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOTE_PARALLEL_NAVIGATE, {
      sessionId,
      sourceId,
      action,
    }),

  // Auto-Updater
  getUpdateState: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_GET_STATE),
  checkForUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_CHECK),
  downloadUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_DOWNLOAD),
  installUpdateAndRestart: () =>
    ipcRenderer.invoke(IPC_CHANNELS.UPDATE_INSTALL),

  // Embedded TelTech Tower Hub & Bridge
  getTowerRuntimeConfig: () =>
    ipcRenderer.invoke(IPC_CHANNELS.TOWER_GET_RUNTIME_CONFIG),
  installTowerHooks: () =>
    ipcRenderer.invoke(IPC_CHANNELS.TOWER_INSTALL_HOOKS),
  uninstallTowerHooks: () =>
    ipcRenderer.invoke(IPC_CHANNELS.TOWER_UNINSTALL_HOOKS),

  // Password Manager (Encrypted Vault, Auto-Save Prompt & Autofill)
  getPasswordVault: (profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_GET_VAULT, profileId),
  addPassword: (input) => ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_ADD, input),
  updatePassword: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_UPDATE, input),
  removePassword: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_REMOVE, id),
  revealPassword: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_REVEAL, id),
  copyPassword: (id) => ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_COPY, id),
  fillPasswordInViewport: (credentialId, viewportId) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_FILL_IN_VIEWPORT, {
      credentialId,
      viewportId,
    }),
  addNeverSaveSite: (url, profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_ADD_NEVER_SAVE, {
      url,
      profileId,
    }),
  removeNeverSaveSite: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_REMOVE_NEVER_SAVE, id),
  updatePasswordSettings: (patch) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_UPDATE_SETTINGS, patch),
  resolvePasswordPrompt: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_PROMPT_RESOLVE, input),
  importPasswordsCsv: (csvText, profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_IMPORT_CSV, {
      csvText,
      profileId,
    }),
  exportPasswordsCsv: (profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_EXPORT_CSV, profileId),
  generateStrongPassword: (length) =>
    ipcRenderer.invoke(IPC_CHANNELS.PASSWORDS_GENERATE, length),

  // Subscriptions
  onViewportsChanged: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_VIEWPORTS_CHANGED, cb),
  onProfilesChanged: (cb) => subscribe(IPC_CHANNELS.EVENT_PROFILES_CHANGED, cb),
  onNetworkEntry: (cb) => subscribe(IPC_CHANNELS.EVENT_NETWORK_ENTRY, cb),
  onNetworkBatch: (cb) => subscribe(IPC_CHANNELS.EVENT_NETWORK_BATCH, cb),
  onNetworkCleared: (cb) => subscribe(IPC_CHANNELS.EVENT_NETWORK_CLEARED, cb),
  onSecurityReport: (cb) => subscribe(IPC_CHANNELS.EVENT_SECURITY_REPORT, cb),
  onMockRulesChanged: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_MOCK_RULES_CHANGED, cb),
  onMockHit: (cb) => subscribe(IPC_CHANNELS.EVENT_MOCK_HIT, cb),
  onNavigationBlocked: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_NAVIGATION_BLOCKED, cb),
  onConsoleEntry: (cb) => subscribe(IPC_CHANNELS.EVENT_CONSOLE_ENTRY, cb),
  onConsoleCleared: (cb) => subscribe(IPC_CHANNELS.EVENT_CONSOLE_CLEARED, cb),
  onShortcut: (cb) => subscribe(IPC_CHANNELS.EVENT_SHORTCUT, cb),
  onBookmarksChanged: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_BOOKMARKS_CHANGED, cb),
  onWindowState: (cb) => subscribe(IPC_CHANNELS.EVENT_WINDOW_STATE, cb),
  onPreferencesChanged: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_PREFERENCES_CHANGED, cb),
  onSettingsChanged: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_SETTINGS_CHANGED, cb),
  onHistoryChanged: (cb) => subscribe(IPC_CHANNELS.EVENT_HISTORY_CHANGED, cb),
  onDownloadsChanged: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_DOWNLOADS_CHANGED, cb),
  onWebAppsChanged: (cb) => subscribe(IPC_CHANNELS.EVENT_WEBAPPS_CHANGED, cb),
  onRemoteStateChanged: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_REMOTE_STATE_CHANGED, cb),
  onRemoteParallelFrame: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_REMOTE_PARALLEL_FRAME, cb),
  onRemoteHostClipboard: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_REMOTE_HOST_CLIPBOARD, cb),
  onRemoteSecurityEscape: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_REMOTE_SECURITY_ESCAPE, cb),
  onUpdateStateChanged: (cb) => subscribe(IPC_CHANNELS.EVENT_UPDATE_STATE, cb),
  onTowerStatus: (cb) => subscribe(IPC_CHANNELS.EVENT_TOWER_STATUS, cb),
  onPasswordsChanged: (cb) =>
    subscribe(IPC_CHANNELS.EVENT_PASSWORDS_CHANGED, cb),
  onPasswordPrompt: (cb) => subscribe(IPC_CHANNELS.EVENT_PASSWORD_PROMPT, cb),
};

contextBridge.exposeInMainWorld('naveasy', api);
