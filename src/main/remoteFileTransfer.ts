import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  RemoteFileChunkReadResult,
  RemoteFileChunkWriteResult,
  RemoteFileEntry,
  RemoteFileListResult,
  RemoteFileShortcut,
} from '../shared/types';

export const MAX_REMOTE_FILE_BYTES = 100 * 1024 * 1024; // 100 MB safety cap
export const MAX_REMOTE_CHUNK_BYTES = 64 * 1024; // 64 KB per chunk
const MAX_LIST_ENTRIES = 500;
const INVALID_FILENAME_RE = /[<>:"/\\|?*\u0000-\u001f]/;

interface ActiveUpload {
  sessionId: string;
  transferId: string;
  targetDir: string;
  finalName: string;
  tempPath: string;
  expectedTotal: number;
  bytesWritten: number;
  createdAt: number;
}

export function sanitizeRemoteFileName(rawName: string): string | null {
  if (typeof rawName !== 'string') return null;
  const base = path.basename(rawName.trim());
  if (!base || base === '.' || base === '..') return null;
  if (base.length > 200) return null;
  if (INVALID_FILENAME_RE.test(base)) return null;
  return base;
}

function getAvailableRoots(): string[] {
  if (process.platform !== 'win32') {
    return ['/'];
  }
  const roots: string[] = [];
  for (let code = 67; code <= 90; code += 1) {
    const drive = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.existsSync(drive)) {
        roots.push(drive);
      }
    } catch {
      // Ignore inaccessible drives (e.g. empty optical/card reader)
    }
  }
  return roots.length > 0 ? roots : ['C:\\'];
}

function getDefaultShortcuts(): RemoteFileShortcut[] {
  const home = os.homedir();
  const candidates: Array<{ label: string; dir: string }> = [
    { label: 'Área de Trabalho', dir: path.join(home, 'Desktop') },
    { label: 'Downloads', dir: path.join(home, 'Downloads') },
    { label: 'Documentos', dir: path.join(home, 'Documents') },
    { label: 'Usuário', dir: home },
  ];
  const shortcuts: RemoteFileShortcut[] = [];
  for (const item of candidates) {
    try {
      if (fs.existsSync(item.dir) && fs.statSync(item.dir).isDirectory()) {
        shortcuts.push({ label: item.label, path: item.dir });
      }
    } catch {
      // Skip missing folders
    }
  }
  return shortcuts;
}

function resolveUniqueTargetPath(targetDir: string, fileName: string): string {
  const ext = path.extname(fileName);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;
  let candidate = path.join(targetDir, fileName);
  let counter = 1;
  while (fs.existsSync(candidate) && counter < 1000) {
    candidate = path.join(targetDir, `${stem} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

/**
 * AnyDesk-style Remote File Transfer manager for Host PC.
 * Strictly validates filenames, prevents path traversal, enforces chunk & file size caps,
 * and cleans up partial uploads automatically on cancel or disconnect.
 */
export class RemoteFileTransferManager {
  private readonly uploads = new Map<string, ActiveUpload>();

  private uploadKey(sessionId: string, transferId: string): string {
    return `${sessionId}::${transferId}`;
  }

  listDirectory(rawDirPath?: string): RemoteFileListResult {
    const roots = getAvailableRoots();
    const shortcuts = getDefaultShortcuts();

    let resolvedDir =
      typeof rawDirPath === 'string' && rawDirPath.trim()
        ? path.resolve(rawDirPath.trim())
        : shortcuts[0]?.path || os.homedir();

    // Ensure Windows drive roots like "C:" normalize to "C:\"
    if (process.platform === 'win32' && /^[a-zA-Z]:$/.test(resolvedDir)) {
      resolvedDir = `${resolvedDir}\\`;
    }

    try {
      const stat = fs.statSync(resolvedDir);
      if (!stat.isDirectory()) {
        return {
          ok: false,
          path: resolvedDir,
          parentPath: path.dirname(resolvedDir),
          entries: [],
          roots,
          shortcuts,
          error: 'O caminho informado não é uma pasta.',
        };
      }

      const dirents = fs.readdirSync(resolvedDir, { withFileTypes: true });
      const entries: RemoteFileEntry[] = [];

      for (const dirent of dirents) {
        if (entries.length >= MAX_LIST_ENTRIES) break;
        const fullPath = path.join(resolvedDir, dirent.name);
        try {
          const st = fs.statSync(fullPath);
          entries.push({
            name: dirent.name,
            path: fullPath,
            isDir: st.isDirectory(),
            size: st.isDirectory() ? 0 : st.size,
            mtimeMs: Math.round(st.mtimeMs),
          });
        } catch {
          // Skip protected/inaccessible system files (e.g. pagefile.sys, System Volume Information)
        }
      }

      entries.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      });

      const parentCandidate = path.dirname(resolvedDir);
      const parentPath =
        parentCandidate && parentCandidate !== resolvedDir
          ? parentCandidate
          : null;

      return {
        ok: true,
        path: resolvedDir,
        parentPath,
        entries,
        roots,
        shortcuts,
      };
    } catch (err) {
      return {
        ok: false,
        path: resolvedDir,
        parentPath: null,
        entries: [],
        roots,
        shortcuts,
        error:
          err instanceof Error
            ? err.message
            : 'Não foi possível abrir a pasta.',
      };
    }
  }

  createDirectory(
    parentPath: string,
    rawName: string,
  ): { ok: boolean; createdPath?: string; error?: string } {
    const safeName = sanitizeRemoteFileName(rawName);
    if (!safeName) {
      return { ok: false, error: 'Nome de pasta inválido.' };
    }
    const resolvedParent = path.resolve(parentPath);
    const target = path.join(resolvedParent, safeName);
    if (path.dirname(target) !== resolvedParent) {
      return { ok: false, error: 'Caminho de destino inválido.' };
    }
    try {
      fs.mkdirSync(target, { recursive: false });
      return { ok: true, createdPath: target };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Falha ao criar pasta.',
      };
    }
  }

  readFileChunk(
    rawFilePath: string,
    offset: number,
    length: number,
  ): RemoteFileChunkReadResult {
    if (typeof rawFilePath !== 'string' || !rawFilePath.trim()) {
      return { ok: false, error: 'Caminho do arquivo inválido.' };
    }
    const resolved = path.resolve(rawFilePath.trim());
    const safeOffset = Math.max(0, Math.floor(offset));
    const safeLen = Math.max(
      1,
      Math.min(MAX_REMOTE_CHUNK_BYTES, Math.floor(length)),
    );

    let fd: number | null = null;
    try {
      const stat = fs.statSync(resolved);
      if (!stat.isFile()) {
        return { ok: false, error: 'O item selecionado não é um arquivo.' };
      }
      if (stat.size > MAX_REMOTE_FILE_BYTES) {
        return {
          ok: false,
          error: `Arquivo excede o limite de ${Math.round(MAX_REMOTE_FILE_BYTES / (1024 * 1024))} MB.`,
        };
      }
      if (safeOffset >= stat.size) {
        return {
          ok: true,
          dataBase64: '',
          bytesRead: 0,
          totalSize: stat.size,
          eof: true,
        };
      }
      const toRead = Math.min(safeLen, stat.size - safeOffset);
      const buf = Buffer.allocUnsafe(toRead);
      fd = fs.openSync(resolved, 'r');
      const bytesRead = fs.readSync(fd, buf, 0, toRead, safeOffset);
      const slice = bytesRead === toRead ? buf : buf.subarray(0, bytesRead);
      return {
        ok: true,
        dataBase64: slice.toString('base64'),
        bytesRead,
        totalSize: stat.size,
        eof: safeOffset + bytesRead >= stat.size,
      };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Erro ao ler arquivo remoto.',
      };
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
      }
    }
  }

  writeUploadChunk(input: {
    sessionId: string;
    transferId: string;
    targetDir: string;
    fileName: string;
    offset: number;
    dataBase64: string;
    totalSize: number;
    done: boolean;
  }): RemoteFileChunkWriteResult {
    const safeName = sanitizeRemoteFileName(input.fileName);
    if (!safeName) {
      return { ok: false, error: 'Nome de arquivo inválido.' };
    }
    if (
      !Number.isFinite(input.totalSize) ||
      input.totalSize < 0 ||
      input.totalSize > MAX_REMOTE_FILE_BYTES
    ) {
      return {
        ok: false,
        error: `Arquivo excede o limite máximo de ${Math.round(MAX_REMOTE_FILE_BYTES / (1024 * 1024))} MB.`,
      };
    }

    const resolvedDir =
      input.targetDir && input.targetDir.trim()
        ? path.resolve(input.targetDir.trim())
        : getDefaultShortcuts()[0]?.path || os.homedir();

    const key = this.uploadKey(input.sessionId, input.transferId);
    let active = this.uploads.get(key);

    if (!active) {
      try {
        if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
          return { ok: false, error: 'Pasta de destino inexistente.' };
        }
      } catch {
        return { ok: false, error: 'Pasta de destino inacessível.' };
      }

      const token = crypto.randomBytes(6).toString('hex');
      const tempPath = path.join(resolvedDir, `.naveasy-upload-${token}.part`);
      active = {
        sessionId: input.sessionId,
        transferId: input.transferId,
        targetDir: resolvedDir,
        finalName: safeName,
        tempPath,
        expectedTotal: input.totalSize,
        bytesWritten: 0,
        createdAt: Date.now(),
      };
      this.uploads.set(key, active);
    }

    let chunkBuf: Buffer;
    try {
      chunkBuf = input.dataBase64
        ? Buffer.from(input.dataBase64, 'base64')
        : Buffer.alloc(0);
    } catch {
      this.cancelUpload(input.sessionId, input.transferId);
      return { ok: false, error: 'Bloco de dados corrompido.' };
    }

    if (chunkBuf.length > MAX_REMOTE_CHUNK_BYTES * 2) {
      this.cancelUpload(input.sessionId, input.transferId);
      return { ok: false, error: 'Bloco de envio acima do tamanho permitido.' };
    }

    if (active.bytesWritten + chunkBuf.length > MAX_REMOTE_FILE_BYTES) {
      this.cancelUpload(input.sessionId, input.transferId);
      return { ok: false, error: 'Limite de tamanho de arquivo excedido.' };
    }

    try {
      if (input.offset === 0 && !fs.existsSync(active.tempPath)) {
        fs.writeFileSync(active.tempPath, chunkBuf);
      } else {
        fs.appendFileSync(active.tempPath, chunkBuf);
      }
      active.bytesWritten += chunkBuf.length;

      if (input.done) {
        const finalPath = resolveUniqueTargetPath(
          active.targetDir,
          active.finalName,
        );
        fs.renameSync(active.tempPath, finalPath);
        this.uploads.delete(key);
        return {
          ok: true,
          savedPath: finalPath,
          bytesWritten: active.bytesWritten,
        };
      }

      return {
        ok: true,
        bytesWritten: active.bytesWritten,
      };
    } catch (err) {
      this.cancelUpload(input.sessionId, input.transferId);
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Erro ao gravar arquivo no destino.',
      };
    }
  }

  cancelUpload(sessionId: string, transferId: string): boolean {
    const key = this.uploadKey(sessionId, transferId);
    const active = this.uploads.get(key);
    if (!active) return false;
    this.uploads.delete(key);
    try {
      if (fs.existsSync(active.tempPath)) {
        fs.unlinkSync(active.tempPath);
      }
    } catch {}
    return true;
  }

  cleanupSession(sessionId: string): void {
    for (const [key, active] of this.uploads.entries()) {
      if (active.sessionId === sessionId) {
        this.uploads.delete(key);
        try {
          if (fs.existsSync(active.tempPath)) {
            fs.unlinkSync(active.tempPath);
          }
        } catch {}
      }
    }
  }

  dispose(): void {
    for (const active of this.uploads.values()) {
      try {
        if (fs.existsSync(active.tempPath)) {
          fs.unlinkSync(active.tempPath);
        }
      } catch {}
    }
    this.uploads.clear();
  }
}
