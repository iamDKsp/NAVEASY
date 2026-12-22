// Encrypted Password Manager & Chrome-Style Credential Vault for NavEasy.
// Uses Electron safeStorage (Windows DPAPI / macOS Keychain / Linux Secret Service)
// with an AES-256-GCM fallback when OS keyring is unavailable.
// Strictly isolates credentials per profile and NEVER writes ephemeral (`temp:`) data to disk.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AutofillCredentialSuggestion,
  CreatePasswordInput,
  NeverSaveSiteItem,
  PasswordEncryptionMode,
  PasswordImportResult,
  PasswordManagerSettings,
  PasswordVaultSnapshot,
  PendingPasswordPrompt,
  SavedPasswordItem,
  SavedPasswordSecret,
  UpdatePasswordInput,
} from '../shared/types';
import {
  isAllowedNavigationUrl,
  validateNavigationUrl,
} from '../shared/ipc';

export interface PasswordEncryptionAdapter {
  mode: PasswordEncryptionMode;
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
}

export interface PasswordManagerOptions {
  storagePath?: string | null;
  fallbackKeyPath?: string | null;
  isPersistentProfile: (profileId: string) => boolean;
  encryption?: PasswordEncryptionAdapter;
  idGenerator?: () => string;
}

interface StoredCredentialRecord {
  id: string;
  profileId: string;
  origin: string;
  host: string;
  url: string;
  siteName: string;
  username: string;
  encryptedPassword: string;
  passwordLength: number;
  note?: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
}

interface StoredVaultFile {
  version: 1;
  encryptionMode: PasswordEncryptionMode;
  settings: PasswordManagerSettings;
  credentials: StoredCredentialRecord[];
  neverSave: NeverSaveSiteItem[];
}

interface TransientUsernameHint {
  origin: string;
  username: string;
  recordedAt: number;
}

const DEFAULT_SETTINGS: PasswordManagerSettings = {
  offerToSave: true,
  autoFillEnabled: true,
};

const MAX_CREDENTIALS_TOTAL = 2000;
const MAX_NEVER_SAVE_TOTAL = 500;
const USERNAME_HINT_TTL_MS = 3 * 60 * 1000;
const PROMPT_TTL_MS = 10 * 60 * 1000;

export function normalizeOriginAndHost(rawUrl: string): {
  url: string;
  origin: string;
  host: string;
  siteName: string;
} | null {
  const check = validateNavigationUrl(rawUrl, {
    allowBareLocalhost: true,
    allowBareDomains: true,
    allowSearchFallback: false,
  });
  if (!check.ok) return null;

  try {
    const parsed = new URL(check.value);
    const host = parsed.hostname.toLowerCase();
    const cleanHost = host.replace(/^www\./, '');
    const label = cleanHost.split('.')[0] || cleanHost;
    const siteName =
      label.length > 0
        ? label.charAt(0).toUpperCase() + label.slice(1)
        : parsed.host;
    return {
      url: parsed.toString(),
      origin: parsed.origin.toLowerCase(),
      host,
      siteName,
    };
  } catch {
    return null;
  }
}

/**
 * Checks whether a saved credential origin is eligible to autofill on `pageOrigin`.
 * - Exact origin match (same scheme + host + port) ALWAYS matches.
 * - On HTTPS, also allows safe `www.` equivalence (`https://example.com` <-> `https://www.example.com`).
 * - Never leaks credentials across HTTP <-> HTTPS or unrelated subdomains/shared hosts.
 */
export function isOriginMatchForAutofill(
  pageOrigin: string,
  savedOrigin: string,
): boolean {
  const normPage = pageOrigin.trim().toLowerCase();
  const normSaved = savedOrigin.trim().toLowerCase();
  if (!normPage || !normSaved) return false;
  if (normPage === normSaved) return true;

  try {
    const p = new URL(normPage);
    const s = new URL(normSaved);
    if (p.protocol !== 'https:' || s.protocol !== 'https:') return false;
    if (p.port !== s.port) return false;
    const pBare = p.hostname.toLowerCase().replace(/^www\./, '');
    const sBare = s.hostname.toLowerCase().replace(/^www\./, '');
    return pBare.length > 0 && pBare === sBare;
  } catch {
    return false;
  }
}

export function createAesFallbackEncryption(
  keyFilePath?: string | null,
): PasswordEncryptionAdapter {
  let key: Buffer | null = null;
  if (keyFilePath) {
    try {
      if (fs.existsSync(keyFilePath)) {
        const raw = fs.readFileSync(keyFilePath, 'utf8').trim();
        const buf = Buffer.from(raw, 'hex');
        if (buf.length === 32) {
          key = buf;
        }
      }
      if (!key) {
        key = crypto.randomBytes(32);
        const dir = path.dirname(keyFilePath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(keyFilePath, key.toString('hex'), {
          encoding: 'utf8',
          mode: 0o600,
        });
      }
    } catch {
      key = crypto.randomBytes(32);
    }
  } else {
    key = crypto.randomBytes(32);
  }

  const activeKey = key;

  return {
    mode: 'aes-fallback',
    encrypt(plaintext: string): string {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', activeKey, iv);
      const enc = Buffer.concat([
        cipher.update(plaintext, 'utf8'),
        cipher.final(),
      ]);
      const tag = cipher.getAuthTag();
      return `aes1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
    },
    decrypt(ciphertext: string): string {
      if (!ciphertext.startsWith('aes1:')) {
        throw new Error('Unsupported ciphertext format');
      }
      const parts = ciphertext.split(':');
      if (parts.length !== 4) {
        throw new Error('Malformed encrypted payload');
      }
      const iv = Buffer.from(parts[1], 'base64');
      const tag = Buffer.from(parts[2], 'base64');
      const data = Buffer.from(parts[3], 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', activeKey, iv);
      decipher.setAuthTag(tag);
      const dec = Buffer.concat([decipher.update(data), decipher.final()]);
      return dec.toString('utf8');
    },
  };
}

export function createElectronSafeStorageEncryption(
  fallbackKeyPath?: string | null,
): PasswordEncryptionAdapter {
  try {
    // Lazy require keeps this module importable in Vitest without Electron runtime
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as typeof import('electron');
    if (
      electron?.safeStorage &&
      typeof electron.safeStorage.isEncryptionAvailable === 'function' &&
      electron.safeStorage.isEncryptionAvailable()
    ) {
      return {
        mode: 'os-safe-storage',
        encrypt(plaintext: string): string {
          const buf = electron.safeStorage.encryptString(plaintext);
          return `safe1:${buf.toString('base64')}`;
        },
        decrypt(ciphertext: string): string {
          if (!ciphertext.startsWith('safe1:')) {
            throw new Error('Unexpected safeStorage ciphertext prefix');
          }
          const buf = Buffer.from(ciphertext.slice('safe1:'.length), 'base64');
          return electron.safeStorage.decryptString(buf);
        },
      };
    }
  } catch {
    // Fall back to local AES-256-GCM when outside Electron or keyring unavailable
  }

  return createAesFallbackEncryption(fallbackKeyPath);
}

/**
 * Generates a cryptographically strong random password containing upper, lower,
 * digits, and symbols (suitable for Chrome-style password creation).
 */
export function generateStrongPassword(length = 16): string {
  const safeLen = Math.max(12, Math.min(64, Math.round(length)));
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '!@#$%&*-_=+?';
  const all = lower + upper + digits + symbols;

  const pick = (alphabet: string): string => {
    const idx = crypto.randomInt(0, alphabet.length);
    return alphabet[idx];
  };

  const chars: string[] = [
    pick(lower),
    pick(upper),
    pick(digits),
    pick(symbols),
  ];

  while (chars.length < safeLen) {
    chars.push(pick(all));
  }

  // Fisher-Yates unbiased shuffle with crypto.randomInt
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

/**
 * Parses RFC 4180 CSV rows (supporting quoted commas, escaped quotes `""`, and multiline fields).
 */
export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

function escapeCsvCell(value: string): string {
  const safe = value ?? '';
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export class PasswordManager {
  private readonly storagePath: string | null;
  private readonly isPersistentProfile: (profileId: string) => boolean;
  private readonly encryption: PasswordEncryptionAdapter;
  private readonly idGenerator: () => string;

  private settings: PasswordManagerSettings = { ...DEFAULT_SETTINGS };
  private credentials: StoredCredentialRecord[] = [];
  private neverSave: NeverSaveSiteItem[] = [];

  private readonly pendingPrompts = new Map<string, PendingPasswordPrompt>();
  private readonly usernameHints = new Map<string, TransientUsernameHint>();

  private readonly changeListeners = new Set<
    (snapshot: PasswordVaultSnapshot) => void
  >();
  private readonly promptListeners = new Set<
    (prompt: PendingPasswordPrompt | null) => void
  >();

  constructor(options: PasswordManagerOptions) {
    this.storagePath = options.storagePath ?? null;
    this.isPersistentProfile = options.isPersistentProfile;
    this.encryption =
      options.encryption ??
      createElectronSafeStorageEncryption(options.fallbackKeyPath);
    this.idGenerator =
      options.idGenerator ?? (() => `pw-${crypto.randomBytes(6).toString('hex')}`);

    this.load();
  }

  private toPublicItem(rec: StoredCredentialRecord): SavedPasswordItem {
    return {
      id: rec.id,
      profileId: rec.profileId,
      origin: rec.origin,
      host: rec.host,
      url: rec.url,
      siteName: rec.siteName,
      username: rec.username,
      passwordLength: rec.passwordLength,
      ...(rec.note ? { note: rec.note } : {}),
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      ...(rec.lastUsedAt !== undefined ? { lastUsedAt: rec.lastUsedAt } : {}),
    };
  }

  private load(): void {
    if (!this.storagePath) return;
    try {
      if (!fs.existsSync(this.storagePath)) return;
      const raw = fs.readFileSync(this.storagePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredVaultFile>;
      if (!parsed || typeof parsed !== 'object') return;

      if (parsed.settings && typeof parsed.settings === 'object') {
        this.settings = {
          offerToSave:
            typeof parsed.settings.offerToSave === 'boolean'
              ? parsed.settings.offerToSave
              : DEFAULT_SETTINGS.offerToSave,
          autoFillEnabled:
            typeof parsed.settings.autoFillEnabled === 'boolean'
              ? parsed.settings.autoFillEnabled
              : DEFAULT_SETTINGS.autoFillEnabled,
        };
      }

      if (Array.isArray(parsed.credentials)) {
        const loaded: StoredCredentialRecord[] = [];
        for (const item of parsed.credentials) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Partial<StoredCredentialRecord>;
          if (
            typeof rec.id !== 'string' ||
            typeof rec.profileId !== 'string' ||
            typeof rec.url !== 'string' ||
            typeof rec.username !== 'string' ||
            typeof rec.encryptedPassword !== 'string'
          ) {
            continue;
          }
          if (!this.isPersistentProfile(rec.profileId)) continue;
          const norm = normalizeOriginAndHost(rec.url);
          if (!norm) continue;

          loaded.push({
            id: rec.id,
            profileId: rec.profileId,
            origin: norm.origin,
            host: norm.host,
            url: norm.url,
            siteName:
              typeof rec.siteName === 'string' && rec.siteName.trim()
                ? rec.siteName.trim().slice(0, 80)
                : norm.siteName,
            username: rec.username.slice(0, 256),
            encryptedPassword: rec.encryptedPassword,
            passwordLength:
              typeof rec.passwordLength === 'number' && rec.passwordLength > 0
                ? Math.min(1024, Math.floor(rec.passwordLength))
                : 8,
            ...(typeof rec.note === 'string' && rec.note.trim()
              ? { note: rec.note.trim().slice(0, 500) }
              : {}),
            createdAt:
              typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
                ? rec.createdAt
                : Date.now(),
            updatedAt:
              typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt)
                ? rec.updatedAt
                : Date.now(),
            ...(typeof rec.lastUsedAt === 'number' &&
            Number.isFinite(rec.lastUsedAt)
              ? { lastUsedAt: rec.lastUsedAt }
              : {}),
          });
        }
        this.credentials = loaded.slice(0, MAX_CREDENTIALS_TOTAL);
      }

      if (Array.isArray(parsed.neverSave)) {
        const loadedNever: NeverSaveSiteItem[] = [];
        for (const item of parsed.neverSave) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Partial<NeverSaveSiteItem>;
          if (
            typeof rec.id !== 'string' ||
            typeof rec.profileId !== 'string' ||
            typeof rec.origin !== 'string'
          ) {
            continue;
          }
          if (!this.isPersistentProfile(rec.profileId)) continue;
          const norm = normalizeOriginAndHost(rec.origin);
          if (!norm) continue;
          loadedNever.push({
            id: rec.id,
            profileId: rec.profileId,
            origin: norm.origin,
            host: norm.host,
            createdAt:
              typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
                ? rec.createdAt
                : Date.now(),
          });
        }
        this.neverSave = loadedNever.slice(0, MAX_NEVER_SAVE_TOTAL);
      }
    } catch {
      this.credentials = [];
      this.neverSave = [];
      this.settings = { ...DEFAULT_SETTINGS };
    }
  }

  private save(): void {
    if (!this.storagePath) return;
    try {
      // Strictly persist ONLY persistent profiles; ephemeral profiles NEVER touch disk!
      const payload: StoredVaultFile = {
        version: 1,
        encryptionMode: this.encryption.mode,
        settings: { ...this.settings },
        credentials: this.credentials
          .filter((c) => this.isPersistentProfile(c.profileId))
          .slice(0, MAX_CREDENTIALS_TOTAL),
        neverSave: this.neverSave
          .filter((n) => this.isPersistentProfile(n.profileId))
          .slice(0, MAX_NEVER_SAVE_TOTAL),
      };

      const dir = path.dirname(this.storagePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.storagePath,
        JSON.stringify(payload, null, 2),
        { encoding: 'utf8', mode: 0o600 },
      );
    } catch (err) {
      console.error('[NavEasy] Failed to persist password vault:', err);
    }
  }

  private decryptRecordPassword(rec: StoredCredentialRecord): string | null {
    try {
      return this.encryption.decrypt(rec.encryptedPassword);
    } catch {
      return null;
    }
  }

  private emitChanged(): void {
    const snap = this.getVaultSnapshot();
    for (const listener of this.changeListeners) {
      try {
        listener(snap);
      } catch {
        // Isolate listener failures
      }
    }
  }

  private emitPrompt(prompt: PendingPasswordPrompt | null): void {
    for (const listener of this.promptListeners) {
      try {
        listener(prompt ? { ...prompt } : null);
      } catch {
        // Isolate listener failures
      }
    }
  }

  onChange(listener: (snapshot: PasswordVaultSnapshot) => void): () => void {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  onPrompt(listener: (prompt: PendingPasswordPrompt | null) => void): () => void {
    this.promptListeners.add(listener);
    return () => {
      this.promptListeners.delete(listener);
    };
  }

  getSettings(): PasswordManagerSettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<PasswordManagerSettings>): PasswordManagerSettings {
    this.settings = {
      offerToSave:
        typeof patch.offerToSave === 'boolean'
          ? patch.offerToSave
          : this.settings.offerToSave,
      autoFillEnabled:
        typeof patch.autoFillEnabled === 'boolean'
          ? patch.autoFillEnabled
          : this.settings.autoFillEnabled,
    };
    this.save();
    this.emitChanged();
    return this.getSettings();
  }

  getVaultSnapshot(profileId?: string): PasswordVaultSnapshot {
    const items = this.credentials
      .filter((c) => !profileId || c.profileId === profileId)
      .sort((a, b) => (b.lastUsedAt ?? b.updatedAt) - (a.lastUsedAt ?? a.updatedAt))
      .map((c) => this.toPublicItem(c));

    const never = this.neverSave
      .filter((n) => !profileId || n.profileId === profileId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((n) => ({ ...n }));

    return {
      items,
      neverSave: never,
      settings: this.getSettings(),
      encryptionMode: this.encryption.mode,
    };
  }

  addOrUpdateCredential(
    input: CreatePasswordInput & { profileId: string },
  ): SavedPasswordItem {
    if (!this.isPersistentProfile(input.profileId)) {
      throw new Error(
        'Perfis efêmeros (RAM) não salvam senhas em disco. Use um perfil persistente.',
      );
    }

    const norm = normalizeOriginAndHost(input.url);
    if (!norm) {
      throw new Error('URL inválida para salvar senha');
    }
    const cleanUser = input.username.trim().slice(0, 256);
    if (!input.password) {
      throw new Error('A senha não pode estar vazia');
    }

    const now = Date.now();
    const existing = this.credentials.find(
      (c) =>
        c.profileId === input.profileId &&
        c.origin === norm.origin &&
        c.username.toLowerCase() === cleanUser.toLowerCase(),
    );

    const encryptedPassword = this.encryption.encrypt(input.password);
    const siteName = (input.siteName?.trim() || norm.siteName).slice(0, 80);
    const cleanNote = input.note?.trim().slice(0, 500) || undefined;

    // Remove origin from neverSave if user explicitly saves a credential for it
    this.neverSave = this.neverSave.filter(
      (n) => !(n.profileId === input.profileId && n.origin === norm.origin),
    );

    if (existing) {
      existing.url = norm.url;
      existing.siteName = siteName;
      existing.username = cleanUser;
      existing.encryptedPassword = encryptedPassword;
      existing.passwordLength = input.password.length;
      existing.note = cleanNote;
      existing.updatedAt = now;
      this.save();
      this.emitChanged();
      return this.toPublicItem(existing);
    }

    if (this.credentials.length >= MAX_CREDENTIALS_TOTAL) {
      throw new Error(
        `Limite máximo de senhas salvas (${MAX_CREDENTIALS_TOTAL}) atingido`,
      );
    }

    const created: StoredCredentialRecord = {
      id: this.idGenerator(),
      profileId: input.profileId,
      origin: norm.origin,
      host: norm.host,
      url: norm.url,
      siteName,
      username: cleanUser,
      encryptedPassword,
      passwordLength: input.password.length,
      ...(cleanNote ? { note: cleanNote } : {}),
      createdAt: now,
      updatedAt: now,
    };

    this.credentials.unshift(created);
    this.save();
    this.emitChanged();
    return this.toPublicItem(created);
  }

  updateCredential(input: UpdatePasswordInput): SavedPasswordItem {
    const rec = this.credentials.find((c) => c.id === input.id);
    if (!rec) {
      throw new Error('Credencial não encontrada');
    }

    if (input.url !== undefined) {
      const norm = normalizeOriginAndHost(input.url);
      if (!norm) {
        throw new Error('URL inválida');
      }
      rec.url = norm.url;
      rec.origin = norm.origin;
      rec.host = norm.host;
      if (input.siteName === undefined && !rec.siteName) {
        rec.siteName = norm.siteName;
      }
    }

    if (input.siteName !== undefined) {
      const clean = input.siteName.trim().slice(0, 80);
      if (clean) rec.siteName = clean;
    }

    if (input.username !== undefined) {
      rec.username = input.username.trim().slice(0, 256);
    }

    if (input.password !== undefined) {
      if (!input.password) {
        throw new Error('A senha não pode estar vazia');
      }
      rec.encryptedPassword = this.encryption.encrypt(input.password);
      rec.passwordLength = input.password.length;
    }

    if (input.note !== undefined) {
      const clean = input.note.trim().slice(0, 500);
      rec.note = clean || undefined;
    }

    rec.updatedAt = Date.now();
    this.save();
    this.emitChanged();
    return this.toPublicItem(rec);
  }

  removeCredential(id: string): boolean {
    const idx = this.credentials.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.credentials.splice(idx, 1);
    this.save();
    this.emitChanged();
    return true;
  }

  revealCredential(id: string): SavedPasswordSecret | null {
    const rec = this.credentials.find((c) => c.id === id);
    if (!rec) return null;
    const password = this.decryptRecordPassword(rec);
    if (password === null) return null;
    return {
      id: rec.id,
      username: rec.username,
      password,
    };
  }

  /**
   * Returns masked metadata ONLY (zero plaintext passwords) for autofill dropdowns.
   */
  querySuggestionsForOrigin(
    profileId: string,
    rawPageUrl: string,
  ): AutofillCredentialSuggestion[] {
    if (!this.settings.autoFillEnabled) return [];
    const norm = normalizeOriginAndHost(rawPageUrl);
    if (!norm) return [];

    return this.credentials
      .filter(
        (c) =>
          c.profileId === profileId &&
          isOriginMatchForAutofill(norm.origin, c.origin),
      )
      .sort((a, b) => (b.lastUsedAt ?? b.updatedAt) - (a.lastUsedAt ?? a.updatedAt))
      .map((c) => ({
        id: c.id,
        username: c.username,
        siteName: c.siteName,
        host: c.host,
        origin: c.origin,
      }));
  }

  /**
   * Strictly verifies that `credentialId` belongs to `profileId` AND matches `rawPageUrl`'s origin
   * before decrypting and releasing a single user-selected credential for autofill.
   */
  getCredentialForAutofill(
    credentialId: string,
    profileId: string,
    rawPageUrl: string,
  ): SavedPasswordSecret | null {
    const norm = normalizeOriginAndHost(rawPageUrl);
    if (!norm) return null;

    const rec = this.credentials.find((c) => c.id === credentialId);
    if (!rec) return null;
    if (rec.profileId !== profileId) return null;
    if (!isOriginMatchForAutofill(norm.origin, rec.origin)) return null;

    const password = this.decryptRecordPassword(rec);
    if (password === null) return null;

    rec.lastUsedAt = Date.now();
    this.save();
    this.emitChanged();

    return {
      id: rec.id,
      username: rec.username,
      password,
    };
  }

  isNeverSaveOrigin(profileId: string, rawUrl: string): boolean {
    const norm = normalizeOriginAndHost(rawUrl);
    if (!norm) return false;
    return this.neverSave.some(
      (n) => n.profileId === profileId && n.origin === norm.origin,
    );
  }

  addNeverSaveOrigin(profileId: string, rawUrl: string): NeverSaveSiteItem | null {
    if (!this.isPersistentProfile(profileId)) return null;
    const norm = normalizeOriginAndHost(rawUrl);
    if (!norm) return null;

    const existing = this.neverSave.find(
      (n) => n.profileId === profileId && n.origin === norm.origin,
    );
    if (existing) return { ...existing };

    const item: NeverSaveSiteItem = {
      id: `ns-${crypto.randomBytes(4).toString('hex')}`,
      profileId,
      origin: norm.origin,
      host: norm.host,
      createdAt: Date.now(),
    };
    this.neverSave.unshift(item);
    if (this.neverSave.length > MAX_NEVER_SAVE_TOTAL) {
      this.neverSave.length = MAX_NEVER_SAVE_TOTAL;
    }
    this.save();
    this.emitChanged();
    return { ...item };
  }

  removeNeverSaveSite(id: string): boolean {
    const idx = this.neverSave.findIndex((n) => n.id === id);
    if (idx === -1) return false;
    this.neverSave.splice(idx, 1);
    this.save();
    this.emitChanged();
    return true;
  }

  /**
   * Transient RAM-only multi-step username cache (e.g. Step 1 email -> Step 2 password).
   */
  recordUsernameHint(viewportId: string, rawUrl: string, username: string): void {
    const norm = normalizeOriginAndHost(rawUrl);
    const cleanUser = username.trim().slice(0, 256);
    if (!norm || !cleanUser) return;
    this.usernameHints.set(viewportId, {
      origin: norm.origin,
      username: cleanUser,
      recordedAt: Date.now(),
    });
  }

  getUsernameHint(viewportId: string, origin: string): string {
    const hint = this.usernameHints.get(viewportId);
    if (!hint) return '';
    if (Date.now() - hint.recordedAt > USERNAME_HINT_TTL_MS) {
      this.usernameHints.delete(viewportId);
      return '';
    }
    return isOriginMatchForAutofill(origin, hint.origin) ? hint.username : '';
  }

  clearViewportState(viewportId: string): void {
    this.usernameHints.delete(viewportId);
  }

  /**
   * Processes a captured credential submission from a viewport and decides whether
   * to emit a Chrome-style "Salvar senha?" or "Atualizar senha?" prompt.
   */
  handleCapturedSubmission(input: {
    viewportId: string;
    profileId: string;
    url: string;
    title?: string;
    username: string;
    password: string;
  }): PendingPasswordPrompt | null {
    if (!this.settings.offerToSave) return null;
    if (!this.isPersistentProfile(input.profileId)) return null;
    if (!input.password || input.password.length === 0 || input.password.length > 1024) {
      return null;
    }
    if (!isAllowedNavigationUrl(input.url)) return null;

    const norm = normalizeOriginAndHost(input.url);
    if (!norm) return null;

    if (this.isNeverSaveOrigin(input.profileId, norm.origin)) {
      return null;
    }

    const resolvedUsername = (
      input.username.trim() ||
      this.getUsernameHint(input.viewportId, norm.origin)
    ).slice(0, 256);

    // Check if an existing entry matches this origin + username
    const matchingForOrigin = this.credentials.filter(
      (c) =>
        c.profileId === input.profileId &&
        isOriginMatchForAutofill(norm.origin, c.origin),
    );

    const exactUserMatch = matchingForOrigin.find(
      (c) => c.username.toLowerCase() === resolvedUsername.toLowerCase(),
    );

    if (exactUserMatch) {
      const storedPw = this.decryptRecordPassword(exactUserMatch);
      if (storedPw === input.password) {
        // Identical credential already saved — silently touch lastUsedAt and do NOT prompt!
        exactUserMatch.lastUsedAt = Date.now();
        this.save();
        this.emitChanged();
        return null;
      }

      // Same username, new password -> Chrome-style "Atualizar senha?" prompt
      const prompt = this.registerPrompt({
        kind: 'update',
        viewportId: input.viewportId,
        profileId: input.profileId,
        origin: norm.origin,
        host: norm.host,
        url: norm.url,
        siteName: exactUserMatch.siteName || norm.siteName,
        username: resolvedUsername,
        password: input.password,
        existingCredentialId: exactUserMatch.id,
      });
      return prompt;
    }

    // If username is empty, check if ANY saved credential for this origin already has this exact password
    if (!resolvedUsername) {
      const samePw = matchingForOrigin.find(
        (c) => this.decryptRecordPassword(c) === input.password,
      );
      if (samePw) {
        samePw.lastUsedAt = Date.now();
        this.save();
        this.emitChanged();
        return null;
      }
    }

    const derivedSiteName = norm.siteName;
    return this.registerPrompt({
      kind: 'save',
      viewportId: input.viewportId,
      profileId: input.profileId,
      origin: norm.origin,
      host: norm.host,
      url: norm.url,
      siteName: derivedSiteName,
      username: resolvedUsername,
      password: input.password,
    });
  }

  private registerPrompt(
    data: Omit<PendingPasswordPrompt, 'promptId' | 'createdAt'>,
  ): PendingPasswordPrompt {
    const now = Date.now();
    // Prune expired prompts
    for (const [pid, existing] of this.pendingPrompts.entries()) {
      if (now - existing.createdAt > PROMPT_TTL_MS) {
        this.pendingPrompts.delete(pid);
      }
    }

    // Deduplicate rapid double-triggers (e.g. submit + button click + pagehide)
    for (const existing of this.pendingPrompts.values()) {
      if (
        existing.profileId === data.profileId &&
        existing.origin === data.origin &&
        existing.username.toLowerCase() === data.username.toLowerCase() &&
        existing.password === data.password
      ) {
        this.emitPrompt(existing);
        return { ...existing };
      }
    }

    const prompt: PendingPasswordPrompt = {
      ...data,
      promptId: `pwp-${crypto.randomBytes(5).toString('hex')}`,
      createdAt: now,
    };
    this.pendingPrompts.set(prompt.promptId, prompt);
    this.emitPrompt(prompt);
    return { ...prompt };
  }

  resolvePrompt(input: {
    promptId: string;
    action: 'save' | 'never' | 'dismiss';
    username?: string;
    password?: string;
    siteName?: string;
  }): { ok: boolean; item?: SavedPasswordItem } {
    const prompt = this.pendingPrompts.get(input.promptId);
    this.pendingPrompts.delete(input.promptId);
    this.emitPrompt(null);

    if (!prompt) {
      return { ok: false };
    }

    if (input.action === 'dismiss') {
      return { ok: true };
    }

    if (input.action === 'never') {
      this.addNeverSaveOrigin(prompt.profileId, prompt.origin);
      return { ok: true };
    }

    const finalUsername =
      input.username !== undefined ? input.username : prompt.username;
    const finalPassword =
      input.password !== undefined ? input.password : prompt.password;
    const finalSiteName =
      input.siteName !== undefined && input.siteName.trim()
        ? input.siteName.trim()
        : prompt.siteName;

    if (prompt.kind === 'update' && prompt.existingCredentialId) {
      try {
        const updated = this.updateCredential({
          id: prompt.existingCredentialId,
          username: finalUsername,
          password: finalPassword,
          siteName: finalSiteName,
        });
        return { ok: true, item: updated };
      } catch {
        // Fall through to addOrUpdate if credential was deleted meanwhile
      }
    }

    const saved = this.addOrUpdateCredential({
      profileId: prompt.profileId,
      url: prompt.url,
      siteName: finalSiteName,
      username: finalUsername,
      password: finalPassword,
    });
    return { ok: true, item: saved };
  }

  /**
   * Imports standard Chrome / Edge / Brave exported CSV (`name,url,username,password,note`).
   */
  importChromeCsv(csvText: string, profileId: string): PasswordImportResult {
    if (!this.isPersistentProfile(profileId)) {
      return {
        ok: false,
        imported: 0,
        updated: 0,
        skipped: 0,
        error: 'Selecione um perfil persistente para importar senhas.',
      };
    }

    const rows = parseCsvRows(csvText);
    if (rows.length < 2) {
      return {
        ok: false,
        imported: 0,
        updated: 0,
        skipped: 0,
        error: 'CSV vazio ou sem cabeçalho (esperado: name,url,username,password).',
      };
    }

    const header = rows[0].map((h) => h.trim().toLowerCase());
    const idxName = header.findIndex((h) => h === 'name' || h === 'site' || h === 'title');
    const idxUrl = header.findIndex((h) => h === 'url' || h === 'origin' || h === 'website');
    const idxUser = header.findIndex(
      (h) => h === 'username' || h === 'login' || h === 'email' || h === 'user',
    );
    const idxPass = header.findIndex((h) => h === 'password' || h === 'pass' || h === 'senha');
    const idxNote = header.findIndex((h) => h === 'note' || h === 'notes' || h === 'extra');

    if (idxUrl === -1 || idxPass === -1) {
      return {
        ok: false,
        imported: 0,
        updated: 0,
        skipped: 0,
        error: 'Cabeçalho CSV inválido: colunas "url" e "password" são obrigatórias.',
      };
    }

    let imported = 0;
    let updated = 0;
    let skipped = 0;
    const now = Date.now();

    for (let i = 1; i < rows.length; i += 1) {
      const cols = rows[i];
      const rawUrl = (cols[idxUrl] ?? '').trim();
      const rawPass = cols[idxPass] ?? '';
      const rawUser = idxUser >= 0 ? (cols[idxUser] ?? '').trim() : '';
      const rawName = idxName >= 0 ? (cols[idxName] ?? '').trim() : '';
      const rawNote = idxNote >= 0 ? (cols[idxNote] ?? '').trim() : '';

      if (!rawUrl || !rawPass || rawPass.length > 1024) {
        skipped += 1;
        continue;
      }

      const norm = normalizeOriginAndHost(rawUrl);
      if (!norm) {
        skipped += 1;
        continue;
      }

      const existing = this.credentials.find(
        (c) =>
          c.profileId === profileId &&
          c.origin === norm.origin &&
          c.username.toLowerCase() === rawUser.toLowerCase(),
      );

      if (existing) {
        existing.url = norm.url;
        existing.siteName = (rawName || existing.siteName || norm.siteName).slice(0, 80);
        existing.encryptedPassword = this.encryption.encrypt(rawPass);
        existing.passwordLength = rawPass.length;
        if (rawNote) existing.note = rawNote.slice(0, 500);
        existing.updatedAt = now;
        updated += 1;
      } else {
        if (this.credentials.length >= MAX_CREDENTIALS_TOTAL) {
          skipped += 1;
          continue;
        }
        this.credentials.push({
          id: this.idGenerator(),
          profileId,
          origin: norm.origin,
          host: norm.host,
          url: norm.url,
          siteName: (rawName || norm.siteName).slice(0, 80),
          username: rawUser.slice(0, 256),
          encryptedPassword: this.encryption.encrypt(rawPass),
          passwordLength: rawPass.length,
          ...(rawNote ? { note: rawNote.slice(0, 500) } : {}),
          createdAt: now,
          updatedAt: now,
        });
        imported += 1;
      }
    }

    if (imported > 0 || updated > 0) {
      this.save();
      this.emitChanged();
    }

    return { ok: true, imported, updated, skipped };
  }

  /**
   * Exports saved passwords for a profile in Chrome-compatible CSV format.
   */
  exportChromeCsv(profileId?: string): string {
    const lines = ['name,url,username,password,note'];
    const target = this.credentials.filter(
      (c) => !profileId || c.profileId === profileId,
    );
    for (const rec of target) {
      const pw = this.decryptRecordPassword(rec);
      if (pw === null) continue;
      lines.push(
        [
          escapeCsvCell(rec.siteName),
          escapeCsvCell(rec.url),
          escapeCsvCell(rec.username),
          escapeCsvCell(pw),
          escapeCsvCell(rec.note ?? ''),
        ].join(','),
      );
    }
    return lines.join('\n') + '\n';
  }

  deleteProfilePasswords(profileId: string): void {
    const beforeCreds = this.credentials.length;
    const beforeNever = this.neverSave.length;
    this.credentials = this.credentials.filter((c) => c.profileId !== profileId);
    this.neverSave = this.neverSave.filter((n) => n.profileId !== profileId);
    if (
      this.credentials.length !== beforeCreds ||
      this.neverSave.length !== beforeNever
    ) {
      this.save();
      this.emitChanged();
    }
  }
}
