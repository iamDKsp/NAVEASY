import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, Cpu, FolderOpen, MessageSquare, Send, Square, X } from "lucide-react";
import { getFloor } from "../engine/buildingConfig";
import type { LiveSessionRecord, LiveTranscriptEntry } from "../engine/liveTypes";

interface TranscriptDrawerModalProps {
  open: boolean;
  session: LiveSessionRecord | null;
  entries: LiveTranscriptEntry[];
  onClose: () => void;
  onDispatchReply: (payload: {
    floorIndex: number;
    prompt: string;
    sessionId?: string;
    machineName?: string;
  }) => Promise<{ ok: boolean; error?: string; sessionId?: string }>;
  onCancelSession: (sessionId: string) => Promise<{ ok: boolean; error?: string }>;
}

const ROLE_META: Record<LiveTranscriptEntry["role"], { label: string; color: string }> = {
  user: { label: "USUÁRIO", color: "#38bdf8" },
  assistant: { label: "AGENTE", color: "#10b981" },
  tool: { label: "FERRAMENTA", color: "#f59e0b" },
  thought: { label: "RACIOCÍNIO", color: "#a855f7" },
  system: { label: "SISTEMA", color: "#71717a" },
};

export function TranscriptDrawerModal({
  open,
  session,
  entries,
  onClose,
  onDispatchReply,
  onCancelSession,
}: TranscriptDrawerModalProps) {
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [open, entries.length, session?.streamingReply]);

  if (!open || !session) return null;

  const floorCfg = getFloor(session.floorIndex);
  const isRunning = session.runState === "RUN_STATE_RUNNING";
  const canCancel = session.source === "sdk" && isRunning;
  const canContinueSameChat = session.source === "sdk";

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const handleSend = async () => {
    const clean = replyText.trim();
    if (!clean || sending) return;
    setSending(true);
    setFeedback(null);
    const res = await onDispatchReply({
      floorIndex: session.floorIndex,
      prompt: clean,
      sessionId: canContinueSameChat ? session.id : undefined,
      machineName: session.machineName,
    });
    setSending(false);
    if (res.ok) {
      setReplyText("");
      setFeedback(null);
    } else {
      setFeedback(res.error || "Não foi possível enviar a mensagem.");
    }
  };

  const handleCancel = async () => {
    if (!canCancel || cancelling) return;
    setCancelling(true);
    setFeedback(null);
    const res = await onCancelSession(session.id);
    setCancelling(false);
    if (!res.ok) {
      setFeedback(res.error || "Falha ao cancelar execução.");
    }
  };

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 85,
        background: "rgba(0, 0, 0, 0.64)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        padding: 14,
      }}
      onClick={onClose}
    >
      <div
        className="glass-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(620px, 100%)",
          height: "calc(100% - 28px)",
          borderRadius: 18,
          padding: 16,
          display: "flex",
          flexDirection: "column",
          gap: 12,
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 10,
            paddingBottom: 10,
            borderBottom: "1px solid var(--hud-border-subtle)",
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <MessageSquare size={15} />
              <span className="font-brand" style={{ fontSize: 14, fontWeight: 800, color: "var(--hud-text)" }}>
                {session.name}
              </span>
              <span
                className="font-mono-code"
                style={{
                  fontSize: 9.5,
                  fontWeight: 700,
                  padding: "2px 7px",
                  borderRadius: 999,
                  background: isRunning ? "rgba(16, 185, 129, 0.16)" : "var(--hud-subcard-bg)",
                  border: `1px solid ${isRunning ? "rgba(16, 185, 129, 0.45)" : "var(--hud-border)"}`,
                  color: isRunning ? "#10b981" : "var(--hud-text-muted)",
                }}
              >
                {floorCfg.code} · {floorCfg.shortName}
              </span>
              {session.machineName && (
                <span
                  className="font-mono-code"
                  style={{
                    fontSize: 9.5,
                    color: "var(--hud-text-muted)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <Cpu size={10} /> {session.machineName}
                </span>
              )}
            </div>
            <div
              className="font-mono-code"
              style={{
                fontSize: 10,
                color: session.error ? "#ef4444" : "var(--hud-text-muted)",
                marginTop: 4,
                display: "flex",
                alignItems: "center",
                gap: 6,
                flexWrap: "wrap",
              }}
            >
              <span>{session.statusText}</span>
              {session.workspacePath && (
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    opacity: 0.78,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  · <FolderOpen size={10} /> {session.workspacePath}
                </span>
              )}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            {canCancel && (
              <button
                onClick={handleCancel}
                disabled={cancelling}
                className="glass-btn font-mono-code"
                style={{
                  padding: "5px 9px",
                  borderRadius: 8,
                  fontSize: 10,
                  fontWeight: 700,
                  color: "#ef4444",
                  borderColor: "rgba(239, 68, 68, 0.45)",
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                }}
                title="Interromper execução atual do agente"
              >
                <Square size={10} fill="#ef4444" /> {cancelling ? "Parando..." : "Parar"}
              </button>
            )}
            <button
              onClick={onClose}
              className="glass-btn"
              style={{ padding: "6px 8px", borderRadius: 9, display: "flex" }}
              title="Fechar (ESC)"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Scrollable Transcript Messages */}
        <div
          ref={scrollRef}
          style={{
            flex: 1,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            paddingRight: 4,
          }}
        >
          {entries.length === 0 && !session.streamingReply && !session.lastReply ? (
            <div style={{ fontSize: 12, color: "var(--hud-text-muted)", padding: 12 }}>
              Aguardando eventos ou mensagens desta conversa...
            </div>
          ) : (
            entries.map((entry) => {
              const meta = ROLE_META[entry.role] || ROLE_META.system;
              return (
                <div
                  key={entry.id}
                  className="teltech-card"
                  style={{
                    borderRadius: 11,
                    padding: "9px 11px",
                    borderLeft: `3px solid ${meta.color}`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 5,
                  }}
                >
                  <div
                    className="font-mono-code"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 9.5,
                      color: "var(--hud-text-muted)",
                    }}
                  >
                    <span style={{ color: meta.color, fontWeight: 700 }}>{meta.label}</span>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span>{entry.time}</span>
                      <button
                        onClick={() => handleCopy(entry.id, entry.text)}
                        className="glass-btn"
                        style={{ padding: "2px 5px", borderRadius: 5, display: "flex", alignItems: "center" }}
                        title="Copiar texto"
                      >
                        {copiedId === entry.id ? <Check size={10} color="#10b981" /> : <Copy size={10} />}
                      </button>
                    </div>
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      lineHeight: 1.5,
                      color: "var(--hud-text-secondary)",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      userSelect: "text",
                    }}
                  >
                    {entry.text}
                  </div>
                </div>
              );
            })
          )}

          {session.streamingReply && (
            <div
              className="teltech-card"
              style={{
                borderRadius: 11,
                padding: "9px 11px",
                borderLeft: "3px solid #10b981",
                display: "flex",
                flexDirection: "column",
                gap: 5,
              }}
            >
              <div className="font-mono-code" style={{ fontSize: 9.5, fontWeight: 700, color: "#10b981" }}>
                AGENTE · STREAMING AO VIVO...
              </div>
              <div
                style={{
                  fontSize: 12,
                  lineHeight: 1.5,
                  color: "var(--hud-text)",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  userSelect: "text",
                }}
              >
                {session.streamingReply}
                <span style={{ opacity: 0.7 }}>▌</span>
              </div>
            </div>
          )}
        </div>

        {/* Inline Reply Composer */}
        <div
          style={{
            paddingTop: 10,
            borderTop: "1px solid var(--hud-border-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", gap: 8 }}>
            <textarea
              rows={2}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                canContinueSameChat
                  ? `Responder para ${session.name} (Ctrl+Enter envia)...`
                  : `Enviar novo comando ao andar ${floorCfg.shortName} (Ctrl+Enter envia)...`
              }
              style={{
                flex: 1,
                resize: "none",
                padding: "8px 10px",
                borderRadius: 10,
                border: "1px solid var(--hud-border)",
                background: "var(--hud-subcard-bg)",
                color: "var(--hud-text)",
                fontSize: 12,
                outline: "none",
              }}
            />
            <button
              onClick={handleSend}
              disabled={sending || !replyText.trim()}
              className="teltech-cta-primary font-brand"
              style={{
                padding: "0 14px",
                borderRadius: 10,
                fontSize: 11,
                fontWeight: 800,
                display: "flex",
                alignItems: "center",
                gap: 6,
                opacity: sending || !replyText.trim() ? 0.55 : 1,
              }}
            >
              <Send size={13} /> {sending ? "..." : "Enviar"}
            </button>
          </div>
          {feedback && (
            <div style={{ fontSize: 11, color: "#ef4444" }}>
              {feedback}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
