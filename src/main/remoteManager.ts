import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_REMOTE_PERMISSIONS,
  type RemoteAccessMode,
  type RemoteActiveSessionInfo,
  type RemoteChallengePayload,
  type RemoteConfigUpdateInput,
  type RemoteRecentSession,
  type RemoteSavedPeer,
  type RemoteSessionPermissions,
  type RemoteStateSnapshot,
} from '../shared/types';
import {
  DEFAULT_REMOTE_RELAY_URL,
  isLegacyRemoteRelayUrl,
  LEGACY_REMOTE_RELAY_URLS,
  normalizeRelayHttpUrl,
} from '../shared/remoteConfig';

export {
  DEFAULT_REMOTE_RELAY_URL,
  LEGACY_REMOTE_RELAY_URLS,
  normalizeRelayHttpUrl,
};

export const PBKDF2_ITERATIONS = 120_000;
const CHALLENGE_TTL_MS = 60_000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 60_000;
const MAX_SAVED_PEERS = 40;
const MAX_RECENT_SESSIONS = 20;

interface PersistedRemoteConfig {
  deviceId: string;
  deviceName: string;
  relayUrl: string;
  hostEnabled: boolean;
  accessMode: RemoteAccessMode;
  defaultPermissions: RemoteSessionPermissions;
  independentCursor: boolean;
  passwordSalt: string | null;
  passwordKeyHex: string | null;
  savedPeers: RemoteSavedPeer[];
  recentSessions: RemoteRecentSession[];
}

interface PendingChallenge {
  nonce: string;
  expiresAt: number;
  controllerLabel: string;
}

export function generateNumericDeviceId(): string {
  // 9 readable numeric digits (100000000..999999999)
  const n = crypto.randomInt(100_000_000, 1_000_000_000);
  return String(n);
}

export function formatDeviceId(deviceId: string): string {
  const clean = deviceId.replace(/[^a-z0-9]/gi, '');
  if (clean.length === 9) {
    return `${clean.slice(0, 3)} ${clean.slice(3, 6)} ${clean.slice(6, 9)}`;
  }
  return clean;
}

export function derivePasswordKeyHex(
  password: string,
  salt: string,
  iterations = PBKDF2_ITERATIONS,
): string {
  return crypto
    .pbkdf2Sync(password, salt, iterations, 32, 'sha256')
    .toString('hex');
}

export function computeChallengeHmacHex(
  keyHex: string,
  nonce: string,
): string {
  const keyBuf = Buffer.from(keyHex, 'hex');
  return crypto.createHmac('sha256', keyBuf).update(nonce, 'utf8').digest('hex');
}

function mergePermissions(
  base: RemoteSessionPermissions,
  patch?: Partial<RemoteSessionPermissions>,
): RemoteSessionPermissions {
  if (!patch) return { ...base };
  return {
    controlInput:
      typeof patch.controlInput === 'boolean'
        ? patch.controlInput
        : base.controlInput,
    clipboard:
      typeof patch.clipboard === 'boolean' ? patch.clipboard : base.clipboard,
    fileTransfer:
      typeof patch.fileTransfer === 'boolean'
        ? patch.fileTransfer
        : base.fileTransfer,
    audio: typeof patch.audio === 'boolean' ? patch.audio : base.audio,
    systemActions:
      typeof patch.systemActions === 'boolean'
        ? patch.systemActions
        : base.systemActions,
    privacyScreen:
      typeof patch.privacyScreen === 'boolean'
        ? patch.privacyScreen
        : base.privacyScreen,
    blockHostInput:
      typeof patch.blockHostInput === 'boolean'
        ? patch.blockHostInput
        : base.blockHostInput,
  };
}

export class RemoteManager {
  private readonly storagePath: string;
  private readonly defaultRelayUrl: string;
  private readonly deprecatedRelayUrls: readonly string[];
  private config: PersistedRemoteConfig;
  private readonly pendingChallenges = new Map<string, PendingChallenge>();
  private readonly authenticatedSessions = new Map<
    string,
    RemoteActiveSessionInfo
  >();
  private failedTimestamps: number[] = [];
  private localRelayUrl: string | null = null;
  private readonly listeners = new Set<(state: RemoteStateSnapshot) => void>();

  constructor(options: {
    storagePath: string;
    defaultRelayUrl?: string;
    deprecatedRelayUrls?: readonly string[];
    defaultDeviceName?: string;
  }) {
    this.storagePath = options.storagePath;
    this.defaultRelayUrl = options.defaultRelayUrl
      ? normalizeRelayHttpUrl(options.defaultRelayUrl)
      : '';
    this.deprecatedRelayUrls =
      options.deprecatedRelayUrls ?? LEGACY_REMOTE_RELAY_URLS;
    this.config = {
      deviceId: generateNumericDeviceId(),
      deviceName: (options.defaultDeviceName || os.hostname() || 'Meu PC').slice(
        0,
        48,
      ),
      relayUrl: this.defaultRelayUrl,
      hostEnabled: false,
      accessMode: 'unattended',
      defaultPermissions: { ...DEFAULT_REMOTE_PERMISSIONS },
      independentCursor: true,
      passwordSalt: null,
      passwordKeyHex: null,
      savedPeers: [],
      recentSessions: [],
    };
    this.load();
  }

  private resolvePersistedRelayUrl(rawUrl: string): {
    url: string;
    migrated: boolean;
  } {
    const cleanRelay = normalizeRelayHttpUrl(rawUrl);
    if (!cleanRelay) {
      return { url: '', migrated: false };
    }
    if (
      this.defaultRelayUrl &&
      isLegacyRemoteRelayUrl(cleanRelay, this.deprecatedRelayUrls) &&
      cleanRelay.toLowerCase() !== this.defaultRelayUrl.toLowerCase()
    ) {
      return { url: this.defaultRelayUrl, migrated: true };
    }
    return { url: cleanRelay, migrated: false };
  }

  onChange(listener: (state: RemoteStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getPublicState();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.storagePath)) {
        this.save();
        return;
      }
      const raw = fs.readFileSync(this.storagePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        this.save();
        return;
      }
      const rec = parsed as Partial<PersistedRemoteConfig>;
      let migrated = false;
      if (
        typeof rec.deviceId === 'string' &&
        /^[a-z0-9]{6,20}$/i.test(rec.deviceId)
      ) {
        this.config.deviceId = rec.deviceId.toLowerCase();
      }
      if (typeof rec.deviceName === 'string' && rec.deviceName.trim()) {
        this.config.deviceName = rec.deviceName.trim().slice(0, 48);
      }
      if (typeof rec.relayUrl === 'string') {
        const resolved = this.resolvePersistedRelayUrl(rec.relayUrl);
        if (resolved.url) {
          this.config.relayUrl = resolved.url;
        }
        if (resolved.migrated) {
          migrated = true;
        }
      }
      if (typeof rec.hostEnabled === 'boolean') {
        this.config.hostEnabled = rec.hostEnabled;
      }
      if (
        rec.accessMode === 'unattended' ||
        rec.accessMode === 'both' ||
        rec.accessMode === 'interactive'
      ) {
        this.config.accessMode = rec.accessMode;
      }
      if (rec.defaultPermissions && typeof rec.defaultPermissions === 'object') {
        this.config.defaultPermissions = mergePermissions(
          DEFAULT_REMOTE_PERMISSIONS,
          rec.defaultPermissions,
        );
      }
      if (typeof rec.independentCursor === 'boolean') {
        this.config.independentCursor = rec.independentCursor;
      }
      if (
        typeof rec.passwordSalt === 'string' &&
        rec.passwordSalt.length >= 16 &&
        typeof rec.passwordKeyHex === 'string' &&
        /^[a-f0-9]{64}$/i.test(rec.passwordKeyHex)
      ) {
        this.config.passwordSalt = rec.passwordSalt;
        this.config.passwordKeyHex = rec.passwordKeyHex;
      }
      if (Array.isArray(rec.savedPeers)) {
        this.config.savedPeers = rec.savedPeers
          .filter(
            (p): p is RemoteSavedPeer =>
              Boolean(p) &&
              typeof p === 'object' &&
              typeof p.id === 'string' &&
              typeof p.deviceId === 'string' &&
              typeof p.label === 'string',
          )
          .slice(0, MAX_SAVED_PEERS)
          .map((p) => {
            let peerRelay: string | undefined;
            if (typeof p.relayUrl === 'string' && p.relayUrl) {
              const resolved = this.resolvePersistedRelayUrl(p.relayUrl);
              if (resolved.url) peerRelay = resolved.url;
              if (resolved.migrated) migrated = true;
            }
            return {
              id: p.id,
              deviceId: p.deviceId.replace(/[^a-z0-9]/gi, '').toLowerCase(),
              label: p.label.slice(0, 48),
              ...(peerRelay ? { relayUrl: peerRelay } : {}),
              ...(typeof p.favorite === 'boolean'
                ? { favorite: p.favorite }
                : {}),
              ...(typeof p.group === 'string' && p.group.trim()
                ? { group: p.group.trim().slice(0, 32) }
                : {}),
              ...(typeof p.notes === 'string' && p.notes.trim()
                ? { notes: p.notes.trim().slice(0, 200) }
                : {}),
              ...(typeof p.lastConnectedAt === 'number'
                ? { lastConnectedAt: p.lastConnectedAt }
                : {}),
              createdAt:
                typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
            };
          });
      }
      if (Array.isArray(rec.recentSessions)) {
        this.config.recentSessions = rec.recentSessions
          .filter(
            (s): s is RemoteRecentSession =>
              Boolean(s) &&
              typeof s === 'object' &&
              typeof s.id === 'string' &&
              typeof s.deviceId === 'string' &&
              typeof s.label === 'string' &&
              (s.direction === 'outgoing' || s.direction === 'incoming'),
          )
          .slice(0, MAX_RECENT_SESSIONS)
          .map((s) => ({
            id: s.id,
            deviceId: s.deviceId.replace(/[^a-z0-9]/gi, '').toLowerCase(),
            label: s.label.slice(0, 48),
            ...(typeof s.relayUrl === 'string' && s.relayUrl
              ? { relayUrl: normalizeRelayHttpUrl(s.relayUrl) || undefined }
              : {}),
            direction: s.direction,
            startedAt: typeof s.startedAt === 'number' ? s.startedAt : Date.now(),
            durationSec:
              typeof s.durationSec === 'number' && s.durationSec >= 0
                ? Math.round(s.durationSec)
                : 0,
          }));
      }
      if (migrated) {
        this.save();
      }
    } catch {
      this.save();
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.storagePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.storagePath,
        JSON.stringify(this.config, null, 2),
        'utf8',
      );
    } catch (err) {
      console.error('[NavEasy Remote] Failed to persist remote config:', err);
    }
  }

  setLocalRelayUrl(url: string | null): void {
    this.localRelayUrl = url;
    this.emit();
  }

  getPublicState(): RemoteStateSnapshot {
    return {
      deviceId: this.config.deviceId,
      formattedDeviceId: formatDeviceId(this.config.deviceId),
      deviceName: this.config.deviceName,
      relayUrl: this.config.relayUrl,
      localRelayUrl: this.localRelayUrl,
      hostEnabled: this.config.hostEnabled,
      accessMode: this.config.accessMode,
      defaultPermissions: { ...this.config.defaultPermissions },
      independentCursor: this.config.independentCursor,
      hasPassword: Boolean(
        this.config.passwordSalt && this.config.passwordKeyHex,
      ),
      activeSessionsCount: this.authenticatedSessions.size,
      activeSessions: Array.from(this.authenticatedSessions.values()).map(
        (s) => ({
          ...s,
          permissions: { ...s.permissions },
        }),
      ),
      savedPeers: this.config.savedPeers.map((p) => ({ ...p })),
      recentSessions: this.config.recentSessions.map((r) => ({ ...r })),
    };
  }

  updateConfig(patch: RemoteConfigUpdateInput): RemoteStateSnapshot {
    if (typeof patch.deviceName === 'string' && patch.deviceName.trim()) {
      this.config.deviceName = patch.deviceName.trim().slice(0, 48);
    }
    if (typeof patch.relayUrl === 'string') {
      this.config.relayUrl = normalizeRelayHttpUrl(patch.relayUrl);
    }
    if (
      patch.accessMode === 'unattended' ||
      patch.accessMode === 'both' ||
      patch.accessMode === 'interactive'
    ) {
      this.config.accessMode = patch.accessMode;
    }
    if (patch.defaultPermissions) {
      this.config.defaultPermissions = mergePermissions(
        this.config.defaultPermissions,
        patch.defaultPermissions,
      );
    }
    if (typeof patch.password === 'string' && patch.password.length > 0) {
      if (patch.password.length < 6) {
        throw new Error('A senha pessoal deve ter pelo menos 6 caracteres');
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const keyHex = derivePasswordKeyHex(patch.password, salt);
      this.config.passwordSalt = salt;
      this.config.passwordKeyHex = keyHex;
      this.failedTimestamps = [];
    }
    if (typeof patch.hostEnabled === 'boolean') {
      const hasPassword = Boolean(
        this.config.passwordSalt && this.config.passwordKeyHex,
      );
      const allowsInteractive =
        this.config.accessMode === 'interactive' ||
        this.config.accessMode === 'both';
      if (patch.hostEnabled && !hasPassword && !allowsInteractive) {
        throw new Error(
          'Defina uma senha pessoal (ou ative a aprovação na tela) antes de ativar o Acesso Remoto',
        );
      }
      this.config.hostEnabled = patch.hostEnabled;
      if (!patch.hostEnabled) {
        this.authenticatedSessions.clear();
        this.pendingChallenges.clear();
      }
    }
    if (typeof patch.independentCursor === 'boolean') {
      this.config.independentCursor = patch.independentCursor;
    }
    if (patch.regenerateDeviceId) {
      this.config.deviceId = generateNumericDeviceId();
      this.authenticatedSessions.clear();
      this.pendingChallenges.clear();
    }

    this.save();
    this.emit();
    return this.getPublicState();
  }

  savePeer(input: {
    deviceId: string;
    label: string;
    relayUrl?: string;
    favorite?: boolean;
    group?: string;
    notes?: string;
  }): RemoteStateSnapshot {
    const cleanId = input.deviceId.replace(/[^a-z0-9]/gi, '').toLowerCase();
    const existingIdx = this.config.savedPeers.findIndex(
      (p) => p.deviceId === cleanId,
    );
    const prev = existingIdx >= 0 ? this.config.savedPeers[existingIdx] : null;
    const peer: RemoteSavedPeer = {
      id: prev ? prev.id : `peer-${crypto.randomBytes(4).toString('hex')}`,
      deviceId: cleanId,
      label: input.label.trim().slice(0, 48) || formatDeviceId(cleanId),
      ...(input.relayUrl
        ? { relayUrl: normalizeRelayHttpUrl(input.relayUrl) }
        : prev?.relayUrl
          ? { relayUrl: prev.relayUrl }
          : {}),
      favorite:
        typeof input.favorite === 'boolean'
          ? input.favorite
          : Boolean(prev?.favorite),
      ...(typeof input.group === 'string' && input.group.trim()
        ? { group: input.group.trim().slice(0, 32) }
        : prev?.group
          ? { group: prev.group }
          : {}),
      ...(typeof input.notes === 'string' && input.notes.trim()
        ? { notes: input.notes.trim().slice(0, 200) }
        : prev?.notes
          ? { notes: prev.notes }
          : {}),
      lastConnectedAt: Date.now(),
      createdAt: prev?.createdAt ?? Date.now(),
    };

    if (existingIdx >= 0) {
      this.config.savedPeers[existingIdx] = peer;
    } else {
      this.config.savedPeers.unshift(peer);
      if (this.config.savedPeers.length > MAX_SAVED_PEERS) {
        this.config.savedPeers.length = MAX_SAVED_PEERS;
      }
    }
    this.save();
    this.emit();
    return this.getPublicState();
  }

  toggleFavoritePeer(peerId: string): RemoteStateSnapshot {
    const target = this.config.savedPeers.find((p) => p.id === peerId);
    if (target) {
      target.favorite = !target.favorite;
      this.save();
      this.emit();
    }
    return this.getPublicState();
  }

  removePeer(peerId: string): RemoteStateSnapshot {
    this.config.savedPeers = this.config.savedPeers.filter(
      (p) => p.id !== peerId,
    );
    this.save();
    this.emit();
    return this.getPublicState();
  }

  recordRecentSession(input: {
    deviceId: string;
    label: string;
    relayUrl?: string;
    direction: 'outgoing' | 'incoming';
    durationSec: number;
  }): RemoteStateSnapshot {
    const cleanId = input.deviceId.replace(/[^a-z0-9]/gi, '').toLowerCase();
    const entry: RemoteRecentSession = {
      id: `rec-${crypto.randomBytes(4).toString('hex')}`,
      deviceId: cleanId || 'desconhecido',
      label: input.label.trim().slice(0, 48) || formatDeviceId(cleanId),
      ...(input.relayUrl
        ? { relayUrl: normalizeRelayHttpUrl(input.relayUrl) || undefined }
        : {}),
      direction: input.direction,
      startedAt: Date.now(),
      durationSec: Math.max(0, Math.round(input.durationSec)),
    };
    this.config.recentSessions.unshift(entry);
    if (this.config.recentSessions.length > MAX_RECENT_SESSIONS) {
      this.config.recentSessions.length = MAX_RECENT_SESSIONS;
    }

    // Update lastConnectedAt on matching saved peer if present
    const saved = this.config.savedPeers.find((p) => p.deviceId === cleanId);
    if (saved) {
      saved.lastConnectedAt = Date.now();
    }

    this.save();
    this.emit();
    return this.getPublicState();
  }

  private pruneRateLimit(now: number): void {
    this.failedTimestamps = this.failedTimestamps.filter(
      (ts) => now - ts < LOCKOUT_WINDOW_MS,
    );
  }

  createChallenge(
    sessionId: string,
    controllerLabel = 'Cliente Remoto',
  ): RemoteChallengePayload {
    const now = Date.now();
    this.pruneRateLimit(now);

    if (!this.config.hostEnabled) {
      throw new Error('Acesso remoto está desativado neste PC.');
    }

    const hasPassword = Boolean(
      this.config.passwordSalt && this.config.passwordKeyHex,
    );
    const allowPassword =
      hasPassword && this.config.accessMode !== 'interactive';
    const allowInteractive =
      this.config.accessMode === 'both' ||
      this.config.accessMode === 'interactive';

    if (!allowPassword && !allowInteractive) {
      throw new Error('Senha pessoal não configurada neste PC.');
    }
    if (this.failedTimestamps.length >= MAX_FAILED_ATTEMPTS) {
      throw new Error(
        'Muitas tentativas incorretas. Aguarde 1 minuto antes de tentar novamente.',
      );
    }

    // Prune expired pending challenges
    for (const [sid, ch] of this.pendingChallenges.entries()) {
      if (ch.expiresAt <= now) this.pendingChallenges.delete(sid);
    }

    const nonce = crypto.randomBytes(24).toString('hex');
    this.pendingChallenges.set(sessionId, {
      nonce,
      expiresAt: now + CHALLENGE_TTL_MS,
      controllerLabel: controllerLabel.trim().slice(0, 48) || 'Cliente Remoto',
    });

    return {
      sessionId,
      salt: allowPassword ? (this.config.passwordSalt ?? '') : '',
      iterations: PBKDF2_ITERATIONS,
      nonce,
      hostName: this.config.deviceName,
      accessMode: this.config.accessMode,
      allowInteractive,
      allowPassword,
    };
  }

  verifyChallenge(
    sessionId: string,
    proofHex: string,
    controllerLabel?: string,
  ): {
    ok: boolean;
    error?: string;
    permissions?: RemoteSessionPermissions;
  } {
    const now = Date.now();
    this.pruneRateLimit(now);

    if (!this.config.hostEnabled) {
      return { ok: false, error: 'Acesso remoto indisponível neste PC.' };
    }
    if (
      this.config.accessMode === 'interactive' ||
      !this.config.passwordKeyHex
    ) {
      return {
        ok: false,
        error:
          'Este PC exige aprovação manual na tela (use "Pedir aprovação").',
      };
    }
    if (this.failedTimestamps.length >= MAX_FAILED_ATTEMPTS) {
      return {
        ok: false,
        error: 'Muitas tentativas incorretas. Aguarde 1 minuto.',
      };
    }

    const pending = this.pendingChallenges.get(sessionId);
    // Single-use nonce: always consume immediately to prevent replay attacks!
    this.pendingChallenges.delete(sessionId);

    if (!pending || pending.expiresAt <= now) {
      return { ok: false, error: 'Desafio de autenticação expirado.' };
    }

    if (typeof proofHex !== 'string' || !/^[a-f0-9]{64}$/i.test(proofHex)) {
      this.failedTimestamps.push(now);
      return { ok: false, error: 'Senha incorreta.' };
    }

    const expectedHex = computeChallengeHmacHex(
      this.config.passwordKeyHex,
      pending.nonce,
    );
    const a = Buffer.from(expectedHex, 'hex');
    const b = Buffer.from(proofHex.toLowerCase(), 'hex');

    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      this.failedTimestamps.push(now);
      return { ok: false, error: 'Senha incorreta.' };
    }

    this.failedTimestamps = [];
    const permissions = { ...this.config.defaultPermissions };
    this.authenticatedSessions.set(sessionId, {
      sessionId,
      controllerLabel:
        (controllerLabel || pending.controllerLabel || 'Cliente Remoto').slice(
          0,
          48,
        ),
      authKind: 'password',
      connectedAt: now,
      permissions,
      privacyActive: false,
      hostInputBlocked: false,
      lockOnDisconnect: false,
    });
    this.emit();
    return { ok: true, permissions };
  }

  approveInteractiveSession(input: {
    sessionId: string;
    controllerLabel: string;
    permissions?: Partial<RemoteSessionPermissions>;
  }): {
    ok: boolean;
    error?: string;
    permissions?: RemoteSessionPermissions;
  } {
    if (!this.config.hostEnabled) {
      return { ok: false, error: 'Acesso remoto está desativado neste PC.' };
    }
    if (this.config.accessMode === 'unattended') {
      return {
        ok: false,
        error: 'Aprovação interativa está desativada neste PC.',
      };
    }
    this.pendingChallenges.delete(input.sessionId);
    const permissions = mergePermissions(
      this.config.defaultPermissions,
      input.permissions,
    );
    this.authenticatedSessions.set(input.sessionId, {
      sessionId: input.sessionId,
      controllerLabel:
        input.controllerLabel.trim().slice(0, 48) || 'Cliente Remoto',
      authKind: 'interactive',
      connectedAt: Date.now(),
      permissions,
      privacyActive: false,
      hostInputBlocked: false,
      lockOnDisconnect: false,
    });
    this.emit();
    return { ok: true, permissions };
  }

  updateSessionPermissions(
    sessionId: string,
    patch: Partial<RemoteSessionPermissions>,
  ): RemoteSessionPermissions | null {
    const sess = this.authenticatedSessions.get(sessionId);
    if (!sess) return null;
    sess.permissions = mergePermissions(sess.permissions, patch);
    if (!sess.permissions.privacyScreen) {
      sess.privacyActive = false;
    }
    if (!sess.permissions.blockHostInput) {
      sess.hostInputBlocked = false;
    }
    this.emit();
    return { ...sess.permissions };
  }

  setSessionFlags(
    sessionId: string,
    flags: {
      privacyActive?: boolean;
      hostInputBlocked?: boolean;
      lockOnDisconnect?: boolean;
    },
  ): RemoteActiveSessionInfo | null {
    const sess = this.authenticatedSessions.get(sessionId);
    if (!sess) return null;
    if (typeof flags.privacyActive === 'boolean') {
      sess.privacyActive = flags.privacyActive;
    }
    if (typeof flags.hostInputBlocked === 'boolean') {
      sess.hostInputBlocked = flags.hostInputBlocked;
    }
    if (typeof flags.lockOnDisconnect === 'boolean') {
      sess.lockOnDisconnect = flags.lockOnDisconnect;
    }
    this.emit();
    return { ...sess, permissions: { ...sess.permissions } };
  }

  getSession(sessionId: string): RemoteActiveSessionInfo | null {
    const sess = this.authenticatedSessions.get(sessionId);
    if (!sess) return null;
    return { ...sess, permissions: { ...sess.permissions } };
  }

  hasSessionPermission(
    sessionId: string,
    perm: keyof RemoteSessionPermissions,
  ): boolean {
    if (!this.config.hostEnabled) return false;
    const sess = this.authenticatedSessions.get(sessionId);
    if (!sess) return false;
    return Boolean(sess.permissions[perm]);
  }

  hasAnyPrivacyActive(): boolean {
    for (const s of this.authenticatedSessions.values()) {
      if (s.privacyActive) return true;
    }
    return false;
  }

  hasAnyHostInputBlocked(): boolean {
    for (const s of this.authenticatedSessions.values()) {
      if (s.hostInputBlocked) return true;
    }
    return false;
  }

  clearAllPrivacyFlags(): void {
    let changed = false;
    for (const s of this.authenticatedSessions.values()) {
      if (s.privacyActive) {
        s.privacyActive = false;
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  clearAllHostInputBlockedFlags(): void {
    let changed = false;
    for (const s of this.authenticatedSessions.values()) {
      if (s.hostInputBlocked) {
        s.hostInputBlocked = false;
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  isIndependentCursorEnabled(): boolean {
    return this.config.independentCursor;
  }

  isSessionAuthorized(sessionId: string): boolean {
    return (
      this.config.hostEnabled && this.authenticatedSessions.has(sessionId)
    );
  }

  hasAnyAuthorizedSession(): boolean {
    return this.config.hostEnabled && this.authenticatedSessions.size > 0;
  }

  endSession(sessionId: string): RemoteActiveSessionInfo | null {
    const existing = this.authenticatedSessions.get(sessionId) ?? null;
    const removed = this.authenticatedSessions.delete(sessionId);
    this.pendingChallenges.delete(sessionId);
    if (removed && existing) {
      const durationSec = Math.max(
        0,
        Math.round((Date.now() - existing.connectedAt) / 1000),
      );
      this.recordRecentSession({
        deviceId: existing.sessionId,
        label: existing.controllerLabel,
        direction: 'incoming',
        durationSec,
      });
    } else if (removed) {
      this.emit();
    }
    return existing;
  }

  endAllSessions(): RemoteActiveSessionInfo[] {
    const ended = Array.from(this.authenticatedSessions.values());
    this.authenticatedSessions.clear();
    this.pendingChallenges.clear();
    if (ended.length > 0) {
      this.emit();
    }
    return ended;
  }
}
