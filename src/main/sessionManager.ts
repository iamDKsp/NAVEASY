import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CreateProfileInput,
  HistoryItem,
  Profile,
  ProfileKind,
  ProxyConfig,
  SessionCookieItem,
  SessionCookieSameSite,
  SetSessionCookieInput,
} from '../shared/types';
import {
  isAllowedNavigationUrl,
  validateNavigationUrl,
  validateProfileInput,
  validateProxyConfig,
  validateSetCookieInput,
} from '../shared/ipc';

export interface ElectronProxyArg {
  mode?: 'direct' | 'auto_detect' | 'pac_script' | 'fixed_servers' | 'system';
  pacScript?: string;
  proxyRules?: string;
  proxyBypassRules?: string;
}

export interface SessionCookiesLike {
  get(filter: {
    url?: string;
    name?: string;
    domain?: string;
  }): Promise<
    Array<{
      name: string;
      value: string;
      domain?: string;
      path?: string;
      secure?: boolean;
      httpOnly?: boolean;
      sameSite?: string;
      expirationDate?: number;
      session?: boolean;
    }>
  >;
  set(details: {
    url: string;
    name?: string;
    value?: string;
    domain?: string;
    path?: string;
    secure?: boolean;
    httpOnly?: boolean;
    sameSite?: SessionCookieSameSite;
    expirationDate?: number;
  }): Promise<void>;
  remove(url: string, name: string): Promise<void>;
  flushStore?(): Promise<void>;
}

export interface SessionWebRequestLike {
  onBeforeSendHeaders(
    listener:
      | ((
          details: {
            url: string;
            requestHeaders: Record<string, string>;
          },
          callback: (response: {
            cancel?: boolean;
            requestHeaders?: Record<string, string>;
          }) => void,
        ) => void)
      | null,
  ): void;
}

export interface SessionLike {
  setProxy(config: ElectronProxyArg): Promise<void>;
  clearStorageData(options?: { storages?: string[] }): Promise<void>;
  clearCache(): Promise<void>;
  clearAuthCache?(): Promise<void>;
  clearHostResolverCache?(): Promise<void>;
  setUserAgent?(userAgent: string, acceptLanguages?: string): void;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  cookies?: SessionCookiesLike;
  webRequest?: SessionWebRequestLike;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

export interface ProfilePersistenceAdapter {
  load(): Profile[];
  save(profiles: Profile[]): void;
}

export interface SessionManagerOptions {
  /** File path where persistent profiles metadata JSON will be stored */
  storagePath?: string;
  /** Optional custom persistence adapter (overrides storagePath) */
  persistence?: ProfilePersistenceAdapter;
  /** Optional session factory for DI & unit tests (defaults to Electron session.fromPartition) */
  sessionFactory?: (partition: string) => SessionLike;
  /** Optional deterministic ID generator for tests */
  idGenerator?: () => string;
}

export const DEFAULT_PROFILE_ID = 'default';

const CLEAR_STORAGES = [
  'cookies',
  'filesystem',
  'indexdb',
  'localstorage',
  'shadercache',
  'serviceworkers',
  'cachestorage',
];

export function buildPartition(id: string, kind: ProfileKind): string {
  const cleanId = id.replace(/[^a-zA-Z0-9._-]/g, '-');
  // Ephemeral profiles MUST NOT have a `persist:` prefix so Electron keeps them strictly in RAM
  return kind === 'persist' ? `persist:${cleanId}` : `temp:${cleanId}`;
}

function defaultProxy(): ProxyConfig {
  return { mode: 'direct' };
}

function toElectronProxyConfig(proxy: ProxyConfig): ElectronProxyArg {
  switch (proxy.mode) {
    case 'fixed_servers':
      return {
        mode: 'fixed_servers',
        proxyRules: proxy.proxyRules ?? '',
        ...(proxy.proxyBypassRules
          ? { proxyBypassRules: proxy.proxyBypassRules }
          : {}),
      };
    case 'pac_script':
      return {
        mode: 'pac_script',
        pacScript: proxy.pacScript ?? '',
        ...(proxy.proxyBypassRules
          ? { proxyBypassRules: proxy.proxyBypassRules }
          : {}),
      };
    case 'system':
      return { mode: 'system' };
    case 'direct':
    default:
      return { mode: 'direct' };
  }
}

function normalizeCookieSameSite(raw?: string): SessionCookieSameSite {
  switch ((raw ?? '').toLowerCase()) {
    case 'strict':
      return 'strict';
    case 'lax':
      return 'lax';
    case 'no_restriction':
    case 'none':
      return 'no_restriction';
    default:
      return 'unspecified';
  }
}

function createJsonFilePersistence(filePath: string): ProfilePersistenceAdapter {
  return {
    load(): Profile[] {
      try {
        if (!fs.existsSync(filePath)) return [];
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const loaded: Profile[] = [];
        for (const item of parsed) {
          if (
            item &&
            typeof item === 'object' &&
            typeof (item as Profile).id === 'string' &&
            typeof (item as Profile).name === 'string' &&
            (item as Profile).kind === 'persist'
          ) {
            const p = item as Profile;
            const proxyCheck = validateProxyConfig(p.proxy ?? defaultProxy());
            loaded.push({
              id: p.id,
              name: p.name,
              kind: 'persist',
              partition: buildPartition(p.id, 'persist'),
              proxy: proxyCheck.ok ? proxyCheck.value : defaultProxy(),
              isDefault: p.id === DEFAULT_PROFILE_ID ? true : Boolean(p.isDefault),
              createdAt:
                typeof p.createdAt === 'number' && Number.isFinite(p.createdAt)
                  ? p.createdAt
                  : Date.now(),
            });
          }
        }
        return loaded;
      } catch {
        return [];
      }
    },
    save(profiles: Profile[]): void {
      // Strictly persist ONLY `persist:` profiles; ephemeral (`temp:`) profiles are NEVER written to disk
      const persistOnly = profiles.filter((p) => p.kind === 'persist');
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(filePath, JSON.stringify(persistOnly, null, 2), 'utf8');
    },
  };
}

function getDefaultElectronSessionFactory(): (partition: string) => SessionLike {
  return (partition: string): SessionLike => {
    // Lazy require keeps this module importable in Vitest/Node without Electron runtime
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as typeof import('electron');
    return electron.session.fromPartition(partition) as unknown as SessionLike;
  };
}

export class SessionManager {
  private readonly profiles = new Map<string, Profile>();
  private readonly sessions = new Map<string, SessionLike>();
  private readonly sessionProxyReady = new Map<string, Promise<void>>();
  private readonly sessionFactory: (partition: string) => SessionLike;
  private readonly persistence: ProfilePersistenceAdapter | null;
  private readonly idGenerator: () => string;
  private readonly listeners = new Set<
    (payload: { profiles: Profile[]; activeProfileId: string }) => void
  >();
  private readonly sessionCreatedListeners = new Set<
    (session: SessionLike, profile: Profile) => void
  >();
  private readonly notifiedSessions = new WeakSet<SessionLike>();
  private activeProfileId: string = DEFAULT_PROFILE_ID;

  constructor(options: SessionManagerOptions = {}) {
    this.sessionFactory =
      options.sessionFactory ?? getDefaultElectronSessionFactory();
    this.persistence =
      options.persistence ??
      (options.storagePath
        ? createJsonFilePersistence(options.storagePath)
        : null);
    this.idGenerator =
      options.idGenerator ?? (() => crypto.randomBytes(6).toString('hex'));

    this.hydrate();
  }

  private hydrate(): void {
    const stored = this.persistence ? this.persistence.load() : [];
    for (const profile of stored) {
      // Never hydrate non-persistent profiles
      if (profile.kind !== 'persist') continue;
      this.profiles.set(profile.id, {
        ...profile,
        partition: buildPartition(profile.id, 'persist'),
      });
    }

    if (!this.profiles.has(DEFAULT_PROFILE_ID)) {
      const def: Profile = {
        id: DEFAULT_PROFILE_ID,
        name: 'Padrão',
        kind: 'persist',
        partition: buildPartition(DEFAULT_PROFILE_ID, 'persist'),
        proxy: defaultProxy(),
        isDefault: true,
        createdAt: Date.now(),
      };
      this.profiles.set(def.id, def);
      this.savePersistentProfiles();
    }

    this.activeProfileId = DEFAULT_PROFILE_ID;
  }

  private savePersistentProfiles(): void {
    if (!this.persistence) return;
    const persistProfiles = Array.from(this.profiles.values()).filter(
      (p) => p.kind === 'persist',
    );
    this.persistence.save(persistProfiles);
  }

  private emitChange(): void {
    const payload = {
      profiles: this.listProfiles(),
      activeProfileId: this.activeProfileId,
    };
    for (const listener of this.listeners) {
      listener(payload);
    }
  }

  onChange(
    listener: (payload: {
      profiles: Profile[];
      activeProfileId: string;
    }) => void,
  ): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Registers a hook invoked once per instantiated isolated session (e.g. for
   * attaching `will-download` or default User-Agent without duplicate listeners).
   */
  onSessionCreated(
    listener: (session: SessionLike, profile: Profile) => void,
  ): () => void {
    this.sessionCreatedListeners.add(listener);
    // Notify immediately for any sessions already instantiated
    for (const profile of this.profiles.values()) {
      const ses = this.sessions.get(profile.partition);
      if (ses) {
        try {
          listener(ses, { ...profile, proxy: { ...profile.proxy } });
        } catch {
          // Isolate listener errors
        }
      }
    }
    return () => {
      this.sessionCreatedListeners.delete(listener);
    };
  }

  private notifySessionCreated(ses: SessionLike, profile: Profile): void {
    if (this.notifiedSessions.has(ses)) return;
    this.notifiedSessions.add(ses);
    const snapshot = { ...profile, proxy: { ...profile.proxy } };
    for (const listener of this.sessionCreatedListeners) {
      try {
        listener(ses, snapshot);
      } catch {
        // Isolate listener errors
      }
    }
  }

  listProfiles(): Profile[] {
    return Array.from(this.profiles.values()).map((p) => ({
      ...p,
      proxy: { ...p.proxy },
    }));
  }

  getProfile(profileId: string): Profile | undefined {
    const profile = this.profiles.get(profileId);
    return profile ? { ...profile, proxy: { ...profile.proxy } } : undefined;
  }

  getActiveProfileId(): string {
    return this.activeProfileId;
  }

  getActiveProfile(): Profile {
    const active = this.profiles.get(this.activeProfileId);
    if (!active) {
      throw new Error(`Active profile "${this.activeProfileId}" not found`);
    }
    return { ...active, proxy: { ...active.proxy } };
  }

  getSessionForProfile(profileId: string): SessionLike {
    const profile = this.profiles.get(profileId);
    if (!profile) {
      throw new Error(`Profile "${profileId}" does not exist`);
    }

    let ses = this.sessions.get(profile.partition);
    if (!ses) {
      ses = this.sessionFactory(profile.partition);
      this.sessions.set(profile.partition, ses);
      this.notifySessionCreated(ses, profile);
      // Track proxy initialization promise so callers can await ensureSessionReady()
      const proxyPromise = ses
        .setProxy(toElectronProxyConfig(profile.proxy))
        .catch(() => {
          // Proxy application failures are non-fatal during lazy init
        });
      this.sessionProxyReady.set(profile.partition, proxyPromise);
    }
    return ses;
  }

  /**
   * Returns the isolated session for `profileId` AFTER its configured proxy has been
   * applied via `ses.setProxy(...)`, eliminating startup proxy race conditions.
   */
  async ensureSessionReady(profileId: string): Promise<SessionLike> {
    const profile = this.profiles.get(profileId);
    if (!profile) {
      throw new Error(`Profile "${profileId}" does not exist`);
    }

    const ses = this.getSessionForProfile(profileId);
    const pendingProxy = this.sessionProxyReady.get(profile.partition);
    if (pendingProxy) {
      await pendingProxy;
    }
    return ses;
  }

  async createProfile(input: CreateProfileInput): Promise<Profile> {
    const validation = validateProfileInput(input);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    let id = this.idGenerator();
    while (this.profiles.has(id) || id === DEFAULT_PROFILE_ID) {
      id = `${id}-${crypto.randomBytes(2).toString('hex')}`;
    }

    const proxy = validation.value.proxy ?? defaultProxy();
    const partition = buildPartition(id, validation.value.kind);

    const profile: Profile = {
      id,
      name: validation.value.name,
      kind: validation.value.kind,
      partition,
      proxy,
      isDefault: false,
      createdAt: Date.now(),
    };

    this.profiles.set(profile.id, profile);

    // Initialize isolated session & apply its independent proxy immediately
    const ses = this.sessionFactory(profile.partition);
    this.sessions.set(profile.partition, ses);
    this.notifySessionCreated(ses, profile);
    const proxyPromise = ses.setProxy(toElectronProxyConfig(profile.proxy));
    this.sessionProxyReady.set(
      profile.partition,
      proxyPromise.catch(() => undefined),
    );
    await proxyPromise;

    if (profile.kind === 'persist') {
      this.savePersistentProfiles();
    }

    this.emitChange();
    return { ...profile, proxy: { ...profile.proxy } };
  }

  switchProfile(profileId: string): Profile {
    const profile = this.profiles.get(profileId);
    if (!profile) {
      throw new Error(`Profile "${profileId}" does not exist`);
    }
    this.activeProfileId = profile.id;
    // Ensure isolated session exists
    this.getSessionForProfile(profile.id);
    this.emitChange();
    return { ...profile, proxy: { ...profile.proxy } };
  }

  async setProfileProxy(
    profileId: string,
    rawProxy: ProxyConfig,
  ): Promise<Profile> {
    const profile = this.profiles.get(profileId);
    if (!profile) {
      throw new Error(`Profile "${profileId}" does not exist`);
    }

    const validation = validateProxyConfig(rawProxy);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    profile.proxy = validation.value;
    const ses = this.getSessionForProfile(profile.id);
    const proxyPromise = ses.setProxy(toElectronProxyConfig(profile.proxy));
    this.sessionProxyReady.set(
      profile.partition,
      proxyPromise.catch(() => undefined),
    );
    await proxyPromise;

    if (profile.kind === 'persist') {
      this.savePersistentProfiles();
    }

    this.emitChange();
    return { ...profile, proxy: { ...profile.proxy } };
  }

  async clearProfileData(profileId: string): Promise<void> {
    const profile = this.profiles.get(profileId);
    if (!profile) {
      throw new Error(`Profile "${profileId}" does not exist`);
    }

    const ses = await this.ensureSessionReady(profile.id);
    await ses.clearStorageData({ storages: CLEAR_STORAGES });
    await ses.clearCache();
    if (typeof ses.clearAuthCache === 'function') {
      await ses.clearAuthCache();
    }
    if (typeof ses.clearHostResolverCache === 'function') {
      await ses.clearHostResolverCache();
    }
  }

  async listCookies(
    profileId: string,
    filterUrl?: string,
  ): Promise<SessionCookieItem[]> {
    const ses = await this.ensureSessionReady(profileId);
    if (!ses.cookies) return [];

    let filter: { url?: string } = {};
    if (filterUrl && filterUrl.trim().length > 0) {
      const urlCheck = validateNavigationUrl(filterUrl, {
        allowBareLocalhost: true,
        allowBareDomains: true,
      });
      if (!urlCheck.ok) {
        throw new Error(urlCheck.error);
      }
      filter = { url: urlCheck.value };
    }

    const rawCookies = await ses.cookies.get(filter);
    return rawCookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain ?? '',
      path: c.path ?? '/',
      secure: Boolean(c.secure),
      httpOnly: Boolean(c.httpOnly),
      sameSite: normalizeCookieSameSite(c.sameSite),
      ...(typeof c.expirationDate === 'number'
        ? { expirationDate: c.expirationDate }
        : {}),
      ...(typeof c.session === 'boolean' ? { session: c.session } : {}),
    }));
  }

  async setCookie(
    profileId: string,
    rawInput: SetSessionCookieInput,
  ): Promise<void> {
    const validation = validateSetCookieInput(rawInput);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    const ses = await this.ensureSessionReady(profileId);
    if (!ses.cookies) {
      throw new Error('Session cookies API is unavailable');
    }

    const c = validation.value;
    await ses.cookies.set({
      url: c.url,
      name: c.name,
      value: c.value,
      ...(c.domain ? { domain: c.domain } : {}),
      ...(c.path ? { path: c.path } : {}),
      ...(c.secure !== undefined ? { secure: c.secure } : {}),
      ...(c.httpOnly !== undefined ? { httpOnly: c.httpOnly } : {}),
      ...(c.sameSite ? { sameSite: c.sameSite } : {}),
      ...(c.expirationDate !== undefined
        ? { expirationDate: c.expirationDate }
        : {}),
    });
  }

  async removeCookie(
    profileId: string,
    rawUrl: string,
    name: string,
  ): Promise<void> {
    const urlCheck = validateNavigationUrl(rawUrl, {
      allowBareLocalhost: true,
      allowBareDomains: true,
    });
    if (!urlCheck.ok) {
      throw new Error(urlCheck.error);
    }
    const cleanName = name.trim();
    if (!cleanName) {
      throw new Error('Cookie name cannot be empty');
    }

    const ses = await this.ensureSessionReady(profileId);
    if (!ses.cookies) {
      throw new Error('Session cookies API is unavailable');
    }

    await ses.cookies.remove(urlCheck.value, cleanName);
  }

  async deleteProfile(
    profileId: string,
  ): Promise<{ deleted: boolean; activeProfileId: string }> {
    const profile = this.profiles.get(profileId);
    if (!profile) {
      throw new Error(`Profile "${profileId}" does not exist`);
    }
    if (profile.isDefault || profile.id === DEFAULT_PROFILE_ID) {
      throw new Error('Cannot delete the default profile');
    }

    // Best-effort clear session data before removing
    const existingSession = this.sessions.get(profile.partition);
    if (existingSession) {
      try {
        await existingSession.clearStorageData({ storages: CLEAR_STORAGES });
        await existingSession.clearCache();
      } catch {
        // Ignore cleanup errors on delete
      }
      this.sessions.delete(profile.partition);
      this.sessionProxyReady.delete(profile.partition);
    }

    this.profiles.delete(profileId);

    if (this.activeProfileId === profileId) {
      this.activeProfileId = DEFAULT_PROFILE_ID;
    }

    if (profile.kind === 'persist') {
      this.savePersistentProfiles();
    }

    this.emitChange();
    return { deleted: true, activeProfileId: this.activeProfileId };
  }

  /**
   * Flushes Chromium's cookie SQLite stores for all instantiated persistent (`persist:`)
   * sessions so logins created right before app shutdown are guaranteed written to disk.
   */
  async flushPersistentSessions(): Promise<void> {
    const tasks: Array<Promise<void>> = [];
    for (const profile of this.profiles.values()) {
      if (profile.kind !== 'persist') continue;
      const ses = this.sessions.get(profile.partition);
      if (ses?.cookies && typeof ses.cookies.flushStore === 'function') {
        tasks.push(
          ses.cookies.flushStore().catch(() => {
            // Best-effort flush on quit
          }),
        );
      }
    }
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }
}

// ============================================================================
// Pure Isolated History Store & Download Filename Sanitizer (Vitest-friendly)
// ============================================================================

const MAX_HISTORY_PER_PROFILE = 500;
const MAX_HISTORY_TOTAL = 1500;

export function sanitizeDownloadFilename(rawName: string): string {
  const base = path.basename(rawName || 'download');
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'download';
  }
  return cleaned.slice(0, 180);
}

export class HistoryStore {
  private entries: HistoryItem[] = [];
  private readonly filePath: string | null;
  private readonly isPersistentProfile: (profileId: string) => boolean;

  constructor(
    filePath: string | null,
    isPersistentProfile: (profileId: string) => boolean,
  ) {
    this.filePath = filePath;
    this.isPersistentProfile = isPersistentProfile;
    this.load();
  }

  private load(): void {
    if (!this.filePath) return;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const loaded: HistoryItem[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Partial<HistoryItem>;
        if (
          typeof rec.id !== 'string' ||
          typeof rec.url !== 'string' ||
          typeof rec.profileId !== 'string'
        ) {
          continue;
        }
        // Strictly ignore any ephemeral profile records even if file was manually edited
        if (!this.isPersistentProfile(rec.profileId)) continue;
        if (!isAllowedNavigationUrl(rec.url)) continue;
        const safeFavicon =
          typeof rec.favicon === 'string' && isAllowedNavigationUrl(rec.favicon)
            ? rec.favicon
            : null;
        loaded.push({
          id: rec.id,
          url: rec.url,
          title:
            typeof rec.title === 'string' && rec.title.trim()
              ? rec.title.trim().slice(0, 256)
              : rec.url,
          favicon: safeFavicon,
          profileId: rec.profileId,
          visitedAt:
            typeof rec.visitedAt === 'number' && Number.isFinite(rec.visitedAt)
              ? rec.visitedAt
              : Date.now(),
          visitCount:
            typeof rec.visitCount === 'number' && rec.visitCount >= 1
              ? Math.floor(rec.visitCount)
              : 1,
        });
      }
      loaded.sort((a, b) => b.visitedAt - a.visitedAt);
      this.entries = loaded.slice(0, MAX_HISTORY_TOTAL);
    } catch {
      this.entries = [];
    }
  }

  private save(): void {
    if (!this.filePath) return;
    try {
      // Ephemeral (`temp:`) profile history MUST stay strictly in RAM and NEVER touch disk!
      const persistOnly = this.entries
        .filter((item) => this.isPersistentProfile(item.profileId))
        .slice(0, MAX_HISTORY_TOTAL);
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.filePath,
        JSON.stringify(persistOnly, null, 2),
        'utf8',
      );
    } catch (err) {
      console.error('[NavEasy] Failed to persist history:', err);
    }
  }

  private enforcePerProfileCap(profileId: string): void {
    let count = 0;
    const keep: HistoryItem[] = [];
    for (const item of this.entries) {
      if (item.profileId === profileId) {
        count += 1;
        if (count > MAX_HISTORY_PER_PROFILE) continue;
      }
      keep.push(item);
    }
    this.entries = keep;
  }

  recordVisit(input: {
    url: string;
    title: string;
    favicon?: string | null;
    profileId: string;
    isMetadataUpdate?: boolean;
  }): boolean {
    if (!isAllowedNavigationUrl(input.url)) return false;

    const cleanTitle = (input.title || input.url).trim().slice(0, 256);
    const safeFavicon =
      typeof input.favicon === 'string' && isAllowedNavigationUrl(input.favicon)
        ? input.favicon
        : null;

    const existingIdx = this.entries.findIndex(
      (item) => item.profileId === input.profileId && item.url === input.url,
    );

    if (input.isMetadataUpdate) {
      if (existingIdx === -1) return false;
      const existing = this.entries[existingIdx];
      let changed = false;
      if (cleanTitle && cleanTitle !== existing.title && cleanTitle !== existing.url) {
        existing.title = cleanTitle;
        changed = true;
      }
      if (safeFavicon && safeFavicon !== existing.favicon) {
        existing.favicon = safeFavicon;
        changed = true;
      }
      if (changed && this.isPersistentProfile(input.profileId)) {
        this.save();
      }
      return changed;
    }

    const now = Date.now();
    if (existingIdx !== -1) {
      const [existing] = this.entries.splice(existingIdx, 1);
      existing.visitedAt = now;
      existing.visitCount += 1;
      if (cleanTitle && cleanTitle !== input.url) {
        existing.title = cleanTitle;
      }
      if (safeFavicon) {
        existing.favicon = safeFavicon;
      }
      this.entries.unshift(existing);
    } else {
      this.entries.unshift({
        id: `hist-${crypto.randomBytes(4).toString('hex')}`,
        url: input.url,
        title: cleanTitle || input.url,
        favicon: safeFavicon,
        profileId: input.profileId,
        visitedAt: now,
        visitCount: 1,
      });
      this.enforcePerProfileCap(input.profileId);
    }

    if (this.isPersistentProfile(input.profileId)) {
      this.save();
    }
    return true;
  }

  list(options: {
    profileId: string;
    query?: string;
    limit?: number;
  }): HistoryItem[] {
    const q = options.query?.trim().toLowerCase() ?? '';
    const limit = Math.max(1, Math.min(500, options.limit ?? 200));
    const result: HistoryItem[] = [];
    for (const item of this.entries) {
      if (item.profileId !== options.profileId) continue;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.url.toLowerCase().includes(q)
      ) {
        continue;
      }
      result.push({ ...item });
      if (result.length >= limit) break;
    }
    return result;
  }

  remove(id: string): { removed: boolean; profileId?: string } {
    const idx = this.entries.findIndex((item) => item.id === id);
    if (idx === -1) return { removed: false };
    const [removed] = this.entries.splice(idx, 1);
    if (this.isPersistentProfile(removed.profileId)) {
      this.save();
    }
    return { removed: true, profileId: removed.profileId };
  }

  clearProfile(profileId: string): boolean {
    const before = this.entries.length;
    this.entries = this.entries.filter((item) => item.profileId !== profileId);
    const changed = this.entries.length !== before;
    if (changed && this.isPersistentProfile(profileId)) {
      this.save();
    }
    return changed;
  }
}
