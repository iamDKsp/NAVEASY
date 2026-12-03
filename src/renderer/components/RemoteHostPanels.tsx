import React, { useEffect, useState } from 'react';
import { Eraser, MessageSquare, Power, X } from 'lucide-react';
import type {
  RemoteActiveSessionInfo,
  RemoteChatMessage,
} from '@shared/types';
import { formatSessionDuration } from '../utils/remoteHelpers';
import { RemoteChatDrawer } from './RemoteChatDrawer';

export interface HostActiveSessionDockProps {
  sessions: RemoteActiveSessionInfo[];
  chats: Record<string, RemoteChatMessage[]>;
  unreadMap: Record<string, number>;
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
  onSendChat,
  onMarkChatRead,
  onClearWhiteboard,
  onKickSession,
  onClose,
}) => {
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
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-2 bg-warn-bg px-3 py-2 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-2">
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
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onClearWhiteboard(active.sessionId)}
            className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink"
            title="Limpar desenhos do quadro branco na tela"
          >
            <Eraser className="h-3 w-3" />
          </button>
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

      {/* Host Session Chat */}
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
