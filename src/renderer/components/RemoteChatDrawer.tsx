import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import type { RemoteChatMessage } from '@shared/types';

export interface RemoteChatDrawerProps {
  title: string;
  selfRole: 'host' | 'controller';
  messages: RemoteChatMessage[];
  onSend: (text: string) => void;
  onClose: () => void;
  compact?: boolean;
}

export const RemoteChatDrawer: React.FC<RemoteChatDrawerProps> = ({
  title,
  selfRole,
  messages,
  onSend,
  onClose,
  compact = false,
}) => {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    onSend(clean);
    setDraft('');
  };

  return (
    <div
      className={`flex flex-col border-l border-line bg-surface text-xs ${
        compact ? 'h-72 w-full rounded-b-xl border-l-0 border-t' : 'h-full w-80 shrink-0'
      }`}
    >
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
        <div className="flex items-center gap-1.5 font-medium text-ink">
          <MessageSquare className="h-3.5 w-3.5 text-accent-text" />
          <span className="truncate">{title}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-ink-muted transition hover:bg-elevated hover:text-ink"
          title="Fechar chat"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div
        ref={listRef}
        className="flex-1 space-y-2 overflow-y-auto bg-canvas/60 p-3"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-[11px] text-ink-muted">
            <MessageSquare className="mb-1.5 h-5 w-5 opacity-40" />
            <span>Nenhuma mensagem nesta sessão.</span>
            <span className="mt-0.5 text-[10px] text-ink-subtle">
              Converse em tempo real com o outro lado.
            </span>
          </div>
        ) : (
          messages.map((m) => {
            const isMine = m.sender === selfRole;
            const time = new Date(m.timestamp).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="mb-0.5 flex items-center gap-1.5 px-1 text-[10px] text-ink-subtle">
                  <span>{isMine ? 'Você' : m.senderName}</span>
                  <span>·</span>
                  <span>{time}</span>
                </div>
                <div
                  className={`max-w-[85%] break-words rounded-xl px-3 py-1.5 text-xs leading-relaxed ${
                    isMine
                      ? 'bg-accent text-accent-fg'
                      : 'border border-line bg-surface text-ink'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-1.5 border-t border-line bg-surface p-2"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Digite uma mensagem..."
          maxLength={2000}
          className="h-8 flex-1 rounded-lg border border-line bg-canvas px-2.5 text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-fg transition hover:bg-accent-hover disabled:opacity-40"
          title="Enviar mensagem"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
};
