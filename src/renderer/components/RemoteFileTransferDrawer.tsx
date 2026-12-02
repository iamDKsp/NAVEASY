import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Check,
  Download,
  File as FileIcon,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import type { RemoteFileEntry, RemoteFileListResult } from '@shared/types';
import type { RemoteTransferItem } from '../hooks/useRemoteAccess';
import { formatFileSize } from '../utils/remoteHelpers';

export interface RemoteFileTransferDrawerProps {
  permitted: boolean;
  fileList: RemoteFileListResult | null;
  loading: boolean;
  transfers: RemoteTransferItem[];
  onRefresh: (dirPath?: string) => void;
  onCreateFolder: (
    parentPath: string,
    name: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onDownloadFile: (entry: RemoteFileEntry) => void;
  onUploadFiles: (files: File[], targetDir?: string) => void;
  onCancelTransfer: (transferId: string) => void;
  onClose: () => void;
}

export const RemoteFileTransferDrawer: React.FC<
  RemoteFileTransferDrawerProps
> = ({
  permitted,
  fileList,
  loading,
  transfers,
  onRefresh,
  onCreateFolder,
  onDownloadFile,
  onUploadFiles,
  onCancelTransfer,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    if (permitted && !fileList && !loading) {
      onRefresh();
    }
  }, [permitted, fileList, loading, onRefresh]);

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fileList?.path || !newFolderName.trim()) return;
    setFolderError(null);
    const res = await onCreateFolder(fileList.path, newFolderName.trim());
    if (res.ok) {
      setNewFolderName('');
      setCreatingFolder(false);
    } else {
      setFolderError(res.error || 'Erro ao criar pasta.');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (!permitted) return;
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length > 0) {
      onUploadFiles(dropped, fileList?.path);
    }
  };

  return (
    <div
      className="flex h-full w-96 shrink-0 flex-col border-l border-line bg-surface text-xs"
      onDragOver={(e) => {
        e.preventDefault();
        if (permitted) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      {/* Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
        <div className="flex items-center gap-1.5 font-medium text-ink">
          <Folder className="h-3.5 w-3.5 text-accent-text" />
          <span>Transferência de Arquivos</span>
        </div>
        <div className="flex items-center gap-1">
          {permitted && (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-[11px] font-semibold text-accent-fg transition hover:bg-accent-hover"
                title="Enviar arquivos deste PC para o PC remoto"
              >
                <Upload className="h-3 w-3" />
                Enviar
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingFolder((v) => !v);
                  setFolderError(null);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink"
                title="Nova pasta no PC remoto"
              >
                <FolderPlus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => onRefresh(fileList?.path)}
                className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink"
                title="Atualizar pasta"
              >
                <RefreshCw
                  className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`}
                />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-ink-muted transition hover:bg-elevated hover:text-ink"
            title="Fechar gerenciador de arquivos"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          if (picked.length > 0) {
            onUploadFiles(picked, fileList?.path);
          }
          e.target.value = '';
        }}
      />

      {!permitted ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-ink-muted">
          <AlertCircle className="h-6 w-6 text-warn" />
          <div className="font-medium text-ink">
            Transferência de arquivos desativada
          </div>
          <p className="text-[11px] text-ink-subtle">
            O computador remoto restringiu a permissão de transferência de
            arquivos nesta sessão.
          </p>
        </div>
      ) : (
        <>
          {/* Shortcuts & Drives */}
          {fileList && (
            <div className="shrink-0 space-y-1.5 border-b border-line bg-canvas/70 px-2.5 py-2">
              <div className="flex flex-wrap gap-1">
                {fileList.shortcuts.map((sc) => (
                  <button
                    key={sc.path}
                    type="button"
                    onClick={() => onRefresh(sc.path)}
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                      fileList.path === sc.path
                        ? 'border-accent-border bg-accent-soft text-accent-text'
                        : 'border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink'
                    }`}
                  >
                    {sc.label}
                  </button>
                ))}
                {fileList.roots.map((root) => (
                  <button
                    key={root}
                    type="button"
                    onClick={() => onRefresh(root)}
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] transition ${
                      fileList.path === root
                        ? 'border-accent-border bg-accent-soft text-accent-text'
                        : 'border-line bg-surface text-ink-muted hover:bg-elevated hover:text-ink'
                    }`}
                  >
                    <HardDrive className="h-2.5 w-2.5" />
                    {root.replace(/\\$/, '')}
                  </button>
                ))}
              </div>

              {/* Current Path + Up Button */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!fileList.parentPath}
                  onClick={() => {
                    if (fileList.parentPath) onRefresh(fileList.parentPath);
                  }}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-line bg-surface text-ink-secondary transition hover:bg-elevated hover:text-ink disabled:opacity-35"
                  title="Pasta anterior"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <div
                  className="min-w-0 flex-1 truncate rounded border border-line bg-surface px-2 py-1 font-mono text-[10px] text-ink"
                  title={fileList.path}
                >
                  {fileList.path}
                </div>
              </div>

              {creatingFolder && (
                <form
                  onSubmit={handleCreateFolderSubmit}
                  className="flex items-center gap-1.5 pt-1"
                >
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Nome da nova pasta..."
                    autoFocus
                    className="h-7 flex-1 rounded border border-line bg-surface px-2 text-[11px] text-ink focus:border-accent focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="h-7 rounded bg-accent px-2.5 text-[11px] font-semibold text-accent-fg hover:bg-accent-hover"
                  >
                    Criar
                  </button>
                </form>
              )}

              {folderError && (
                <div className="text-[10px] text-err">{folderError}</div>
              )}
            </div>
          )}

          {/* Remote Entries List */}
          <div className="relative flex-1 overflow-y-auto p-1.5">
            {dragActive && (
              <div className="pointer-events-none absolute inset-2 z-10 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-accent bg-surface/95 text-center">
                <Upload className="mb-1.5 h-6 w-6 text-accent-text" />
                <span className="text-xs font-semibold text-ink">
                  Solte os arquivos para enviar
                </span>
                <span className="mt-0.5 text-[10px] text-ink-muted">
                  Destino: {fileList?.path || 'Pasta atual'}
                </span>
              </div>
            )}

            {loading && !fileList ? (
              <div className="flex h-40 items-center justify-center gap-2 text-ink-muted">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Carregando arquivos do PC remoto...</span>
              </div>
            ) : fileList && !fileList.ok ? (
              <div className="m-2 rounded-lg border border-err-border bg-err-bg p-3 text-[11px] text-err">
                {fileList.error || 'Erro ao listar pasta.'}
              </div>
            ) : (
              <div className="space-y-0.5">
                {fileList?.entries.map((entry) => (
                  <div
                    key={entry.path}
                    className="group flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition hover:bg-elevated"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (entry.isDir) {
                          onRefresh(entry.path);
                        } else {
                          onDownloadFile(entry);
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      {entry.isDir ? (
                        <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      ) : (
                        <FileIcon className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                      )}
                      <span className="truncate text-[11px] text-ink">
                        {entry.name}
                      </span>
                    </button>
                    {!entry.isDir && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-[10px] text-ink-subtle">
                          {formatFileSize(entry.size)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onDownloadFile(entry)}
                          className="rounded border border-line bg-canvas p-1 text-ink-secondary opacity-70 transition hover:bg-accent hover:text-accent-fg group-hover:opacity-100"
                          title="Baixar arquivo do PC remoto"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {fileList && fileList.ok && fileList.entries.length === 0 && (
                  <div className="py-10 text-center text-[11px] text-ink-subtle">
                    Pasta vazia. Arraste arquivos aqui para enviar.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Transfer Queue */}
          {transfers.length > 0 && (
            <div className="max-h-44 shrink-0 space-y-1.5 overflow-y-auto border-t border-line bg-canvas/80 p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Transferências ({transfers.length})
              </div>
              {transfers.map((tr) => {
                const pct =
                  tr.totalBytes > 0
                    ? Math.min(
                        100,
                        Math.round((tr.transferredBytes / tr.totalBytes) * 100),
                      )
                    : tr.status === 'done'
                      ? 100
                      : 0;
                return (
                  <div
                    key={tr.id}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {tr.direction === 'upload' ? (
                          <Upload className="h-3 w-3 shrink-0 text-accent-text" />
                        ) : (
                          <Download className="h-3 w-3 shrink-0 text-ok" />
                        )}
                        <span className="truncate text-[11px] font-medium text-ink">
                          {tr.fileName}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {tr.status === 'active' ? (
                          <>
                            <span className="font-mono text-[10px] text-ink-muted">
                              {pct}%
                            </span>
                            <button
                              type="button"
                              onClick={() => onCancelTransfer(tr.id)}
                              className="rounded p-0.5 text-ink-subtle hover:bg-err-bg hover:text-err"
                              title="Cancelar transferência"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </>
                        ) : tr.status === 'done' ? (
                          <Check className="h-3 w-3 text-ok" />
                        ) : (
                          <span className="text-[10px] text-err">
                            {tr.status === 'cancelled' ? 'Cancelado' : 'Erro'}
                          </span>
                        )}
                      </div>
                    </div>
                    {tr.status === 'active' && (
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-canvas">
                        <div
                          className="h-full bg-accent transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                    {tr.error && (
                      <div className="mt-1 text-[10px] text-err">
                        {tr.error}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
