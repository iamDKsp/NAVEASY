import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { TowerHookInstallResult } from '../../shared/types';

const HOOK_KEY = 'teltech-tower';

export interface TowerHooksOptions {
  /** Bundled source script (resources/tower/antigravity-hook.mjs) */
  sourceHookScriptPath: string;
  /** Stable writable directory inside Electron userData/tower */
  userDataTowerDir: string;
  /** Injectable home directory for unit tests (defaults to os.homedir()) */
  homeDir?: string;
}

function resolvePaths(opts: TowerHooksOptions) {
  const homeDir = opts.homeDir || os.homedir();
  const configDir = path.join(homeDir, '.gemini', 'config');
  const hooksConfigPath = path.join(configDir, 'hooks.json');
  const hookScriptPath = path.join(
    path.resolve(opts.userDataTowerDir),
    'antigravity-hook.mjs',
  );
  return { configDir, hooksConfigPath, hookScriptPath };
}

function buildHookEntry(hookScriptPath: string) {
  const command = `node "${hookScriptPath}"`;
  const handler = { type: 'command', command, timeout: 3 };
  return {
    enabled: true,
    SessionStart: [handler],
    PreInvocation: [handler],
    PreToolUse: [
      {
        matcher: '*',
        hooks: [handler],
      },
    ],
    PostToolUse: [
      {
        matcher: '*',
        hooks: [handler],
      },
    ],
    PostInvocation: [handler],
    Stop: [handler],
  };
}

async function readHooksFile(
  hooksConfigPath: string,
): Promise<Record<string, unknown>> {
  try {
    const raw = (await fs.readFile(hooksConfigPath, 'utf-8')).trim();
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return {};
    }
    throw err;
  }
}

export async function getAntigravityHooksStatus(
  opts: TowerHooksOptions,
): Promise<TowerHookInstallResult> {
  const { hooksConfigPath, hookScriptPath } = resolvePaths(opts);
  try {
    const existing = await readHooksFile(hooksConfigPath);
    const entry = existing[HOOK_KEY] as { enabled?: boolean } | undefined;
    const installed = Boolean(entry && entry.enabled !== false);
    return {
      ok: true,
      installed,
      hookScriptPath,
      hooksConfigPath,
    };
  } catch (err) {
    return {
      ok: false,
      installed: false,
      hookScriptPath,
      hooksConfigPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Copies the bundled `antigravity-hook.mjs` into `userData/tower/` (a stable,
 * non-ASAR filesystem path that survives NavEasy updates) and registers it under
 * `"teltech-tower"` in `~/.gemini/config/hooks.json` without touching other keys.
 */
export async function installAntigravityHooks(
  opts: TowerHooksOptions,
): Promise<TowerHookInstallResult> {
  const { configDir, hooksConfigPath, hookScriptPath } = resolvePaths(opts);
  try {
    await fs.mkdir(path.dirname(hookScriptPath), { recursive: true });
    await fs.copyFile(opts.sourceHookScriptPath, hookScriptPath);

    await fs.mkdir(configDir, { recursive: true });
    const existing = await readHooksFile(hooksConfigPath);
    existing[HOOK_KEY] = buildHookEntry(hookScriptPath);
    await fs.writeFile(
      hooksConfigPath,
      `${JSON.stringify(existing, null, 2)}\n`,
      'utf-8',
    );

    return {
      ok: true,
      installed: true,
      hookScriptPath,
      hooksConfigPath,
    };
  } catch (err) {
    return {
      ok: false,
      installed: false,
      hookScriptPath,
      hooksConfigPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Removes `"teltech-tower"` from `~/.gemini/config/hooks.json` while preserving
 * any other user hooks cleanly.
 */
export async function uninstallAntigravityHooks(
  opts: TowerHooksOptions,
): Promise<TowerHookInstallResult> {
  const { hooksConfigPath, hookScriptPath } = resolvePaths(opts);
  try {
    const existing = await readHooksFile(hooksConfigPath);
    if (Object.prototype.hasOwnProperty.call(existing, HOOK_KEY)) {
      delete existing[HOOK_KEY];
      await fs.writeFile(
        hooksConfigPath,
        `${JSON.stringify(existing, null, 2)}\n`,
        'utf-8',
      );
    }

    return {
      ok: true,
      installed: false,
      hookScriptPath,
      hooksConfigPath,
    };
  } catch (err) {
    return {
      ok: false,
      installed: false,
      hookScriptPath,
      hooksConfigPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
