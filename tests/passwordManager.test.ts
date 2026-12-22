import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createAesFallbackEncryption,
  generateStrongPassword,
  isOriginMatchForAutofill,
  normalizeOriginAndHost,
  parseCsvRows,
  PasswordManager,
} from '../src/main/passwordManager';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'naveasy-pw-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('PasswordManager (Encrypted Vault, Prompting, Autofill & Chrome CSV)', () => {
  it('encrypts passwords at rest (zero plaintext on disk) and survives restart', () => {
    const dir = createTempDir();
    const vaultPath = path.join(dir, 'naveasy-passwords.json');
    const keyPath = path.join(dir, '.vault.key');
    const enc1 = createAesFallbackEncryption(keyPath);

    const pm1 = new PasswordManager({
      storagePath: vaultPath,
      encryption: enc1,
      isPersistentProfile: (pid) => pid === 'default' || pid === 'work',
    });

    const created = pm1.addOrUpdateCredential({
      profileId: 'default',
      url: 'https://github.com/login',
      username: 'dev@teltech.com.br',
      password: 'SuperSecretPassword!99',
      note: 'Conta principal',
    });

    expect(created.origin).toBe('https://github.com');
    expect(created.host).toBe('github.com');
    expect(created.siteName).toBe('Github');
    expect(created.passwordLength).toBe('SuperSecretPassword!99'.length);

    // Verify plaintext NEVER appears in the persisted vault file
    const rawDisk = fs.readFileSync(vaultPath, 'utf8');
    expect(rawDisk).not.toContain('SuperSecretPassword!99');
    expect(rawDisk).toContain('aes1:');

    // Reload from disk with the same key and verify decryption + metadata
    const enc2 = createAesFallbackEncryption(keyPath);
    const pm2 = new PasswordManager({
      storagePath: vaultPath,
      encryption: enc2,
      isPersistentProfile: (pid) => pid === 'default' || pid === 'work',
    });

    const vault = pm2.getVaultSnapshot('default');
    expect(vault.items).toHaveLength(1);
    expect(vault.items[0].username).toBe('dev@teltech.com.br');
    expect(vault.items[0].note).toBe('Conta principal');

    const revealed = pm2.revealCredential(created.id);
    expect(revealed).toEqual({
      id: created.id,
      username: 'dev@teltech.com.br',
      password: 'SuperSecretPassword!99',
    });
  });

  it('strictly isolates credentials by profile and refuses to persist ephemeral profiles', () => {
    const dir = createTempDir();
    const vaultPath = path.join(dir, 'naveasy-passwords.json');
    const pm = new PasswordManager({
      storagePath: vaultPath,
      encryption: createAesFallbackEncryption(path.join(dir, '.key')),
      isPersistentProfile: (pid) => pid === 'default' || pid === 'staging',
    });

    const defCred = pm.addOrUpdateCredential({
      profileId: 'default',
      url: 'https://app.example.com/login',
      username: 'admin@default.test',
      password: 'DefaultPassword1!',
    });

    expect(() =>
      pm.addOrUpdateCredential({
        profileId: 'temp-ram-1',
        url: 'https://app.example.com/login',
        username: 'ghost@ram.test',
        password: 'RamPassword1!',
      }),
    ).toThrow(/efêmeros/i);

    // Ephemeral profile gets NO prompt on capture
    const tempPrompt = pm.handleCapturedSubmission({
      viewportId: 'vp-1',
      profileId: 'temp-ram-1',
      url: 'https://app.example.com/login',
      username: 'ghost@ram.test',
      password: 'RamPassword1!',
    });
    expect(tempPrompt).toBeNull();

    // Staging profile cannot query or autofill Default profile's credential
    expect(
      pm.querySuggestionsForOrigin('staging', 'https://app.example.com/login'),
    ).toHaveLength(0);
    expect(
      pm.getCredentialForAutofill(
        defCred.id,
        'staging',
        'https://app.example.com/login',
      ),
    ).toBeNull();

    // Wrong origin cannot autofill Default profile's credential
    expect(
      pm.getCredentialForAutofill(
        defCred.id,
        'default',
        'https://evil.example.com/login',
      ),
    ).toBeNull();
    expect(
      pm.getCredentialForAutofill(
        defCred.id,
        'default',
        'http://app.example.com/login',
      ),
    ).toBeNull();

    // Exact origin + matching profile succeeds
    const autofill = pm.getCredentialForAutofill(
      defCred.id,
      'default',
      'https://app.example.com/signin',
    );
    expect(autofill?.password).toBe('DefaultPassword1!');
  });

  it('handles save, update, duplicate suppression, multi-step username hints, and never-save list', () => {
    const dir = createTempDir();
    const pm = new PasswordManager({
      storagePath: path.join(dir, 'vault.json'),
      encryption: createAesFallbackEncryption(path.join(dir, '.key')),
      isPersistentProfile: (pid) => pid === 'default',
    });

    // Multi-step login: Step 1 records username hint, Step 2 submits password only
    pm.recordUsernameHint(
      'vp-1',
      'https://accounts.example.com/step1',
      'user@teltech.com.br',
    );
    const savePrompt = pm.handleCapturedSubmission({
      viewportId: 'vp-1',
      profileId: 'default',
      url: 'https://accounts.example.com/step2',
      username: '',
      password: 'InitialPassword#1',
    });

    expect(savePrompt).not.toBeNull();
    expect(savePrompt?.kind).toBe('save');
    expect(savePrompt?.username).toBe('user@teltech.com.br');

    // Accept save prompt
    const res1 = pm.resolvePrompt({
      promptId: savePrompt!.promptId,
      action: 'save',
    });
    expect(res1.ok).toBe(true);
    expect(res1.item?.username).toBe('user@teltech.com.br');

    // Re-submitting the EXACT same credentials must NOT prompt again
    const dupPrompt = pm.handleCapturedSubmission({
      viewportId: 'vp-1',
      profileId: 'default',
      url: 'https://accounts.example.com/login',
      username: 'user@teltech.com.br',
      password: 'InitialPassword#1',
    });
    expect(dupPrompt).toBeNull();

    // Submitting a NEW password for the same username triggers 'update' prompt
    const updatePrompt = pm.handleCapturedSubmission({
      viewportId: 'vp-1',
      profileId: 'default',
      url: 'https://accounts.example.com/login',
      username: 'user@teltech.com.br',
      password: 'UpdatedPassword#2',
    });
    expect(updatePrompt?.kind).toBe('update');
    expect(updatePrompt?.existingCredentialId).toBe(res1.item?.id);

    const res2 = pm.resolvePrompt({
      promptId: updatePrompt!.promptId,
      action: 'save',
    });
    expect(res2.ok).toBe(true);
    expect(pm.revealCredential(res1.item!.id)?.password).toBe('UpdatedPassword#2');

    // "Never save" blocks future prompts on that origin until removed
    const neverPrompt = pm.handleCapturedSubmission({
      viewportId: 'vp-1',
      profileId: 'default',
      url: 'https://bank.example.com/login',
      username: 'client',
      password: 'BankPassword!9',
    });
    expect(neverPrompt?.kind).toBe('save');
    pm.resolvePrompt({ promptId: neverPrompt!.promptId, action: 'never' });

    expect(pm.isNeverSaveOrigin('default', 'https://bank.example.com/other')).toBe(
      true,
    );
    expect(
      pm.handleCapturedSubmission({
        viewportId: 'vp-1',
        profileId: 'default',
        url: 'https://bank.example.com/login',
        username: 'client',
        password: 'BankPassword!9',
      }),
    ).toBeNull();

    const neverItem = pm.getVaultSnapshot('default').neverSave[0];
    expect(pm.removeNeverSaveSite(neverItem.id)).toBe(true);
    expect(pm.isNeverSaveOrigin('default', 'https://bank.example.com')).toBe(false);
  });

  it('imports and exports Chrome-compatible CSV cleanly (including quoted commas)', () => {
    const dir = createTempDir();
    const pm = new PasswordManager({
      storagePath: path.join(dir, 'vault.json'),
      encryption: createAesFallbackEncryption(path.join(dir, '.key')),
      isPersistentProfile: (pid) => pid === 'default',
    });

    const csv = [
      'name,url,username,password,note',
      'GitHub,https://github.com/login,dev@teltech.com,"p@ss,with""quotes""",Main repo',
      'Local Dev,http://localhost:3000/auth,admin,local1234,',
      'Bad Scheme,javascript:alert(1),x,y,',
    ].join('\n');

    const res = pm.importChromeCsv(csv, 'default');
    expect(res).toEqual({ ok: true, imported: 2, updated: 0, skipped: 1 });

    const items = pm.getVaultSnapshot('default').items;
    expect(items).toHaveLength(2);

    const gh = items.find((i) => i.host === 'github.com');
    expect(gh).toBeDefined();
    expect(pm.revealCredential(gh!.id)?.password).toBe('p@ss,with"quotes"');

    const exported = pm.exportChromeCsv('default');
    const parsedRows = parseCsvRows(exported);
    expect(parsedRows[0]).toEqual(['name', 'url', 'username', 'password', 'note']);
    expect(parsedRows.length).toBe(3);
  });

  it('matches safe HTTPS www. equivalence and generates strong passwords', () => {
    expect(
      isOriginMatchForAutofill('https://www.example.com', 'https://example.com'),
    ).toBe(true);
    expect(
      isOriginMatchForAutofill('https://app.example.com', 'https://example.com'),
    ).toBe(false);
    expect(
      isOriginMatchForAutofill('http://www.example.com', 'https://example.com'),
    ).toBe(false);

    expect(normalizeOriginAndHost('localhost:3000/login')).toMatchObject({
      origin: 'http://localhost:3000',
      host: 'localhost',
    });

    const pw = generateStrongPassword(20);
    expect(pw.length).toBe(20);
    expect(/[a-z]/.test(pw)).toBe(true);
    expect(/[A-Z]/.test(pw)).toBe(true);
    expect(/[0-9]/.test(pw)).toBe(true);
    expect(/[^a-zA-Z0-9]/.test(pw)).toBe(true);
  });
});
