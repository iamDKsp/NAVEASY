import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clipboard,
  Eraser,
  EyeOff,
  Folder,
  Keyboard,
  Lock,
  MessageSquare,
  Power,
  Shield,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import type {
  RemoteActiveSessionInfo,
  RemoteChatMessage,
  RemoteSessionPermissions,
} from '@shared/types';
import type { IncomingRemoteRequest } from '../hooks/useRemoteAccess';
import { formatSessionDuration } from '../utils/remoteHelpers';
import { RemoteChatDrawer } from './RemoteChatDrawer';

const PERM_ITEMS: Array<{
  key: keyof RemoteSessionPermissions;
  label: string;
  shortLabel: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: 'controlInput',
    label: 'Controlar mouse e teclado',
    shortLabel: 'Mouse/Teclado',
    Icon: Keyboard,
  },
  {
    key: 'clipboard',
    label: 'Sincronizar área de transferência',
    shortLabel: 'Clipboard',
    Icon: Clipboard,
  },
  {
    key: 'fileTransfer',
    label: 'Transferência de arquivos',
    shortLabel: 'Arquivos',
    Icon: Folder,
  },
  {
    key: 'audio',
    label: 'Ouvir áudio do sistema',
    shortLabel: 'Áudio',
    Icon: Volume2,
  },
  {
    key: 'systemActions',
    label: 'Ações de sistema (Bloquear / TaskMgr / Reiniciar)',
    shortLabel: 'Sistema',
    Icon: Zap,
  },
  {
    key: 'privacyScreen',
    label: 'Permitir Modo Privacidade (tela preta)',
    shortLabel: 'Privacidade',
    Icon: EyeOff,
  },
  {
    key: 'blockHostInput',
    label: 'Permitir bloquear entrada local',
    shortLabel: 'Bloquear local',
    Icon: Lock,
  },
];

// ============================================================================
// 1. AnyDesk-Style Incoming Session Accept / Reject Dialog (Host side)
// ============================================================================

export interface IncomingRemoteRequestModalProps {
  request: IncomingRemoteRequest;
  defaultPermissions: RemoteSessionPermissions;
  onAccept: (
    sessionId: string,
    permissions: Partial<RemoteSessionPermissions>,
  ) => void;
  onReject: (sessionId: string) => void;
}

export const IncomingRemoteRequestModal: React.FC<
  IncomingRemoteRequestModalProps
> = ({ request, defaultPermissions, onAccept, onReject }) => {
  const [perms, setPerms] = useState<RemoteSessionPermissions>({
    ...defaultPermissions,
  });
  const [remainingSec, setRemainingSec] = useState(() =>
    Math.max(0, Math.ceil((request.expiresAt - Date.now()) / 1000)),
  );

  useEffect(() => {
    setPerms({ ...defaultPermissions });
  }, [defaultPermissions, request.sessionId]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRemainingSec(
        Math.max(0, Math.ceil((request.expiresAt - Date.now()) / 1000)),
      );
    }, 500);
    return () => window.clearInterval(timer);
  }, [request.expiresAt]);

  const totalSec = Math.max(
    1,
    Math.round((request.expiresAt - request.receivedAt) / 1000),
  );
  const progressPct = Math.max(0, Math.min(100, (remainingSec / totalSec) * 100));

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center modal-backdrop p-4 backdrop-blur-[2px]">
      <div
        data-remote-incoming-modal="true"
        className="surface-modal w-full max-w-md overflow-hidden rounded-xl border border-line-strong bg-surface shadow-2xl"
      >
        <div className="border-b border-line px-5 py-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-ok-border bg-ok-bg text-ok">
                <Shield className="h-4 w-4" />
              </span>
              <div>
                <h3 className="font-brand text-sm font-bold text-ink">
                  Solicitação de Acesso Remoto
                </h3>
                <p className="text-[11px] text-ink-muted">
                  <strong className="text-ink">{request.controllerLabel}</strong>{' '}
                  deseja conectar a este PC
                </p>
              </div>
            </div>
            <span className="rounded-md border border-line bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink-muted">
              {remainingSec}s
            </span>
          </div>
          <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-canvas">
            <div
              className="h-full bg-ok transition-all duration-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className="space-y-2.5 px-5 py-4">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Permissões desta sessão
            </span>
            <button
              type="button"
              onClick={() =>
                setPerms((p) => ({ ...p, controlInput: !p.controlInput }))
              }
              className="text-[10px] font-medium text-accent-text hover:underline"
            >
              {perms.controlInput
                ? 'Trocar para Somente Visualização'
                : 'Liberar Controle Total'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-1.5">
            {PERM_ITEMS.map(({ key, label, Icon }) => {
              const checked = perms[key];
              return (
                <label
                  key={key}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                    checked
                      ? 'border-line-strong bg-canvas text-ink'
                      : 'border-line bg-canvas/40 text-ink-muted'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                    <span>{label}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setPerms((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 rounded accent-accent"
                  />
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line bg-canvas/60 px-5 py-3">
          <button
            type="button"
            onClick={() => onReject(request.sessionId)}
            className="flex items-center gap-1.5 rounded-lg border border-err-border bg-err-bg px-3.5 py-1.5 text-xs font-semibold text-err transition hover:opacity-90"
          >
            <X className="h-3.5 w-3.5" />
            Recusar
          </button>
          <button
            type="button"
            onClick={() => onAccept(request.sessionId, perms)}
            className="flex items-center gap-1.5 rounded-lg bg-ok px-4 py-1.5 text-xs font-semibold text-black transition hover:opacity-90"
          >
            <Check className="h-3.5 w-3.5" />
            Aceitar Conexão
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 2. AnyDesk-Style Floating Host Active Session Dock (Permissions + Chat)
// ============================================================================

export interface HostActiveSessionDockProps {
  sessions: RemoteActiveSessionInfo[];
  chats: Record<string, RemoteChatMessage[]>;
  unreadMap: Record<string, number>;
  onUpdatePermissions: (
    sessionId: string,
    patch: Partial<RemoteSessionPermissions>,
  ) => void;
  onSendChat: (sessionId: string, text: string) => void;
  onMarkChatRead: (sessionId: string) => void;
  onClearWhiteboard: (sessionId: string) => void;
  onKickSession: (sessionId: string) => void;
  onClose?: () => void;
}

export const HostActiveSessionDock: React.FC<HostActiveSessionDockProps> = ({
  sessions,
  chats,
  unreadMap,
  onUpdatePermissions,
  onSendChat,
  onMarkChatRead,
  onClearWhiteboard,
  onKickSession,
  onClose,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [chatOpen, setChatOpen] = useState(true);
  const [nowTs, setNowTs] = useState(() => Date.now());

  const active = sessions[0];

  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);

  useEffect(() => {
    if (active && chatOpen) {
      onMarkChatRead(active.sessionId);
    }
  }, [active, chatOpen, onMarkChatRead]);

  if (!active) return null;

  const elapsedSec = Math.max(
    0,
    Math.floor((nowTs - active.connectedAt) / 1000),
  );
  const unread = unreadMap[active.sessionId] ?? 0;
  const sessionMsgs = chats[active.sessionId] ?? [];

  return (
    <div
      data-remote-host-dock="true"
      className="fixed bottom-9 right-3 z-40 w-80 overflow-hidden rounded-xl border border-warn-border bg-surface shadow-2xl"
    >
      {/* Compact Header Bar */}
      <div className="flex items-center justify-between gap-2 bg-warn-bg px-3 py-2 text-xs">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-warn" />
          <div className="min-w-0">
            <div className="truncate font-semibold text-warn">
              {active.controllerLabel} conectado
            </div>
            <div className="font-mono text-[10px] text-ink-muted">
              {formatSessionDuration(elapsedSec)}
              {active.privacyActive ? ' · Privacidade' : ''}
              {active.hostInputBlocked ? ' · Local bloqueado' : ''}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setChatOpen((v) => !v);
              if (!chatOpen) onMarkChatRead(active.sessionId);
            }}
            className="relative flex h-6 w-6 items-center justify-center rounded-md border border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink"
            title="Chat da sessão"
          >
            <MessageSquare className="h-3 w-3" />
            {unread > 0 && (
              <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-err px-1 text-[9px] font-bold text-white">
                {unread}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink"
            title="Permissões ao vivo"
          >
            {expanded ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronUp className="h-3 w-3" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onKickSession(active.sessionId)}
            className="flex h-6 items-center gap-1 rounded-md border border-err-border bg-err-bg px-2 text-[10px] font-semibold text-err hover:opacity-90"
            title="Encerrar sessão remota imediatamente"
          >
            <Power className="h-3 w-3" />
            Sair
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink"
              title="Minimizar painel para o rodapé"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Expandable Live Permissions */}
      {expanded && (
        <div className="space-y-2 border-t border-line bg-surface p-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Permissões ao vivo
            </span>
            <button
              type="button"
              onClick={() => onClearWhiteboard(active.sessionId)}
              className="flex items-center gap-1 text-[10px] text-ink-secondary hover:text-ink"
              title="Limpar desenhos do quadro branco na tela"
            >
              <Eraser className="h-3 w-3" />
              Limpar desenhos
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {PERM_ITEMS.map(({ key, shortLabel, Icon }) => {
              const enabled = active.permissions[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() =>
                    onUpdatePermissions(active.sessionId, { [key]: !enabled })
                  }
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition ${
                    enabled
                      ? 'border-ok-border bg-ok-bg text-ok'
                      : 'border-line bg-canvas text-ink-muted line-through'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  {shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Expandable Host Chat */}
      {chatOpen && (
        <RemoteChatDrawer
          title={`Chat · ${active.controllerLabel}`}
          selfRole="host"
          messages={sessionMsgs}
          onSend={(txt) => onSendChat(active.sessionId, txt)}
          onClose={() => setChatOpen(false)}
          compact
        />
      )}
    </div>
  );
};
