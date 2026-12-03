import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  FlaskConical,
  Maximize2,
  MessageSquare,
  Plus,
  Send,
  Square,
  Trash2,
  Users,
} from "lucide-react";
import { FLOORS, getFloor } from "../engine/buildingConfig";
import type {
  BridgeConnectionStatus,
  LiveSessionRecord,
  LiveTranscriptEntry,
} from "../engine/liveTypes";
import type { AgentEntity } from "../engine/types";

const PROJECT_FLOORS = FLOORS.filter((f) => f.index >= 1);

interface LiveCommandCardProps {
  bridge: BridgeConnectionStatus;
  liveSessions: LiveSessionRecord[];
  selectedAgent: AgentEntity | null;
  focusedFloor: number | null;
  onSelectSessionAgent: (sessionId: string, floorIndex: number) => void;
  onDispatchCommand: (payload: {
    floorIndex: number;
    prompt: string;
    title?: string;
    sessionId?: string;
    machineName?: string;
  }) => Promise<{ ok: boolean; error?: string; sessionId?: string }>;
  onCancelSession: (sessionId: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenTranscriptDrawer: (session: LiveSessionRecord, entries: LiveTranscriptEntry[]) => void;
  onTriggerTestHook: (floorIndex: number) => Promise<void>;
  onDismissSession: (sessionId: string) => Promise<void>;
  onFetchTranscript: (sessionId: string) => Promise<LiveTranscriptEntry[]>;
}

export function LiveCommandCard({
  bridge,
  liveSessions,
  selectedAgent,
  focusedFloor,
  onSelectSessionAgent,
  onDispatchCommand,
  onCancelSession,
  onOpenTranscriptDrawer,
  onTriggerTestHook,
  onDismissSession,
  onFetchTranscript,
}: LiveCommandCardProps) {
  const defaultFloor =
    selectedAgent?.floor && selectedAgent.floor >= 1
      ? selectedAgent.floor
      : focusedFloor && focusedFloor >= 1
      ? focusedFloor
      : 4;

  const [targetFloor, setTargetFloor] = useState<number>(defaultFloor);
  const [targetMachine, setTargetMachine] = useState<string>("");
  const [replyToSelected, setReplyToSelected] = useState<boolean>(false);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [transcript, setTranscript] = useState<LiveTranscriptEntry[]>([]);

  const machines = bridge.connectedMachines ?? [];

  useEffect(() => {
    if (selectedAgent?.isLive && selectedAgent.floor >= 1) {
      setTargetFloor(selectedAgent.floor);
      setReplyToSelected(selectedAgent.liveSource === "sdk");
    } else if (focusedFloor && focusedFloor >= 1) {
      setTargetFloor(focusedFloor);
      setReplyToSelected(false);
    }
  }, [selectedAgent?.id, selectedAgent?.isLive, selectedAgent?.floor, selectedAgent?.liveSource, focusedFloor]);

  const selectedLiveSession = selectedAgent?.liveConversationId
    ? liveSessions.find((s) => s.id === selectedAgent.liveConversationId) ?? null
    : null;

  useEffect(() => {
    let active = true;
    if (!selectedLiveSession) {
      setTranscript([]);
      return;
    }
    setTranscript(selectedLiveSession.recentEvents || []);
    onFetchTranscript(selectedLiveSession.id).then((entries) => {
      if (active && entries.length > 0) setTranscript(entries);
    });
    return () => {
      active = false;
    };
  }, [selectedLiveSession?.id, selectedLiveSession?.updatedAt, onFetchTranscript]);

  const handleSubmit = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || sending) return;
    setSending(true);
    setFeedback(null);
    const res = await onDispatchCommand({
      floorIndex: targetFloor,
      prompt: cleanPrompt,
      title: title.trim() || undefined,
      machineName: targetMachine || undefined,
      sessionId:
        replyToSelected && selectedLiveSession?.source === "sdk" ? selectedLiveSession.id : undefined,
    });
    setSending(false);
    if (res.ok) {
      setPrompt("");
      setTitle("");
      setFeedback({ ok: true, text: "Comando enviado para a estação local!" });
    } else {
      setFeedback({ ok: false, text: res.error || "Não foi possível enviar o comando." });
    }
  };

  const handleCancelSelected = async () => {
    if (!selectedLiveSession || cancelling) return;
    setCancelling(true);
    const res = await onCancelSession(selectedLiveSession.id);
    setCancelling(false);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error || "Não foi possível cancelar." });
    }
  };

  const isSelectedRunningSdk =
    selectedLiveSession?.source === "sdk" && selectedLiveSession.runState === "RUN_STATE_RUNNING";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {/* Live Employees List (multiple conversations per floor!) */}
      <div
        className="teltech-card"
        style={{ borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 7 }}
      >
        <div
          className="font-mono-code"
          style={{
            fontSize: 9.5,
            color: "var(--hud-text-muted)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <Users size={11} /> CONVERSAS REAIS ({liveSessions.length})
          </span>
          <button
            onClick={() => onTriggerTestHook(targetFloor)}
            className="glass-btn font-mono-code"
            title="Simular chegada de um funcionário via Hook no andar selecionado"
            style={{
              padding: "2px 6px",
              borderRadius: 6,
              fontSize: 9,
              display: "flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <FlaskConical size={10} /> Testar Hook
          </button>
        </div>

        {liveSessions.length === 0 ? (
          <div style={{ fontSize: 10.5, color: "var(--hud-text-muted)", lineHeight: 1.4 }}>
            Nenhuma conversa real sincronizada ainda. Abra um chat no Antigravity em uma pasta mapeada, envie um
            comando abaixo ou clique em <strong>Testar Hook</strong>.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 128, overflowY: "auto" }}>
            {liveSessions.map((sess) => {
              const fCfg = getFloor(sess.floorIndex);
              const isSel = selectedAgent?.liveConversationId === sess.id;
              const isBusy = sess.pose === "working" || sess.pose === "thinking";
              const hasErr = Boolean(sess.error);
              const dotBg = hasErr ? "#ef4444" : isBusy ? "#10b981" : "#71717a";
              return (
                <div
                  key={sess.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 7px",
                    borderRadius: 8,
                    background: isSel ? "var(--hud-btn-active-bg)" : "var(--hud-subcard-bg)",
                    border: `1px solid ${
                      hasErr ? "#ef4444" : isSel ? fCfg.accent : "var(--hud-border-subtle)"
                    }`,
                    cursor: "pointer",
                  }}
                  onClick={() => onSelectSessionAgent(sess.id, sess.floorIndex)}
                >
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: "50%",
                      background: dotBg,
                      boxShadow: hasErr || isBusy ? `0 0 7px ${dotBg}` : "none",
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: isSel ? "var(--hud-btn-active-text)" : "var(--hud-text)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {sess.name}
                    </div>
                    <div
                      className="font-mono-code"
                      style={{
                        fontSize: 9,
                        color: isSel ? "var(--hud-btn-active-text)" : "var(--hud-text-muted)",
                        opacity: 0.85,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {fCfg.code} {fCfg.shortName} · {sess.statusText}
                    </div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDismissSession(sess.id);
                    }}
                    title="Dispensar funcionário do andar"
                    style={{
                      border: "none",
                      background: "transparent",
                      color: isSel ? "var(--hud-btn-active-text)" : "var(--hud-text-muted)",
                      cursor: "pointer",
                      padding: 2,
                      display: "flex",
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Dispatch Command / Spawn New Employee on a Floor */}
      <div
        className="teltech-card"
        style={{ borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 6 }}
      >
        <div
          className="font-mono-code"
          style={{
            fontSize: 9.5,
            color: "var(--hud-text-muted)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <Plus size={11} />
            {replyToSelected && selectedLiveSession
              ? `RESPONDER: ${selectedLiveSession.name.toUpperCase()}`
              : "NOVO AGENTE NO ANDAR"}
          </span>
          <span style={{ color: bridge.bridgeOnline ? "#10b981" : "#f59e0b" }}>
            {bridge.bridgeOnline
              ? machines.length > 1
                ? `${machines.length} PCs ON`
                : "PC ON"
              : "PC OFF"}
          </span>
        </div>

        <div style={{ display: "flex", gap: 5 }}>
          <select
            value={targetFloor}
            onChange={(e) => {
              setTargetFloor(Number(e.target.value));
              setReplyToSelected(false);
            }}
            className="font-mono-code"
            style={{
              flex: 1,
              padding: "5px 7px",
              borderRadius: 7,
              border: "1px solid var(--hud-border)",
              background: "var(--hud-subcard-bg)",
              color: "var(--hud-text)",
              fontSize: 10.5,
              outline: "none",
            }}
          >
            {PROJECT_FLOORS.map((f) => (
              <option key={f.index} value={f.index} style={{ background: "#111", color: "#fff" }}>
                {f.code} · {f.shortName}
              </option>
            ))}
          </select>

          {selectedLiveSession?.source === "sdk" && (
            <button
              onClick={() => setReplyToSelected((v) => !v)}
              className={`glass-btn font-mono-code ${replyToSelected ? "active" : ""}`}
              style={{ padding: "4px 7px", borderRadius: 7, fontSize: 9.5, whiteSpace: "nowrap" }}
              title="Alternar entre continuar conversa selecionada ou abrir novo funcionário"
            >
              {replyToSelected ? "Mesmo Chat" : "+ Novo"}
            </button>
          )}
        </div>

        {machines.length > 1 && !replyToSelected && (
          <select
            value={targetMachine}
            onChange={(e) => setTargetMachine(e.target.value)}
            className="font-mono-code"
            style={{
              width: "100%",
              padding: "4px 7px",
              borderRadius: 7,
              border: "1px solid var(--hud-border)",
              background: "var(--hud-subcard-bg)",
              color: "var(--hud-text)",
              fontSize: 10,
              outline: "none",
            }}
          >
            <option value="" style={{ background: "#111", color: "#fff" }}>
              Estação automática ({machines.length} PCs conectados)
            </option>
            {machines.map((m) => (
              <option key={m.machineId} value={m.machineName} style={{ background: "#111", color: "#fff" }}>
                PC: {m.machineName}
              </option>
            ))}
          </select>
        )}

        {!replyToSelected && (
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Nome/papel opcional (ex: Fix NFC-e)"
            style={{
              width: "100%",
              padding: "5px 8px",
              borderRadius: 7,
              border: "1px solid var(--hud-border)",
              background: "var(--hud-subcard-bg)",
              color: "var(--hud-text)",
              fontSize: 11,
              outline: "none",
            }}
          />
        )}

        <textarea
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder="Digite a tarefa pro agente (Ctrl+Enter envia)..."
          style={{
            width: "100%",
            resize: "none",
            padding: "6px 8px",
            borderRadius: 8,
            border: "1px solid var(--hud-border)",
            background: "var(--hud-subcard-bg)",
            color: "var(--hud-text)",
            fontSize: 11,
            outline: "none",
          }}
        />

        <div style={{ display: "flex", gap: 5 }}>
          <button
            onClick={handleSubmit}
            disabled={sending || !prompt.trim()}
            className="teltech-cta-primary font-brand"
            style={{
              flex: 1,
              padding: "7px 10px",
              borderRadius: 9,
              fontSize: 10.5,
              fontWeight: 800,
              letterSpacing: "0.05em",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              opacity: sending || !prompt.trim() ? 0.55 : 1,
            }}
          >
            <Send size={11} /> {sending ? "Enviando..." : "Executar no PC"}
          </button>

          {isSelectedRunningSdk && (
            <button
              onClick={handleCancelSelected}
              disabled={cancelling}
              className="glass-btn font-mono-code"
              title="Cancelar tarefa atual deste agente"
              style={{
                padding: "7px 9px",
                borderRadius: 9,
                fontSize: 10,
                fontWeight: 700,
                color: "#ef4444",
                borderColor: "rgba(239, 68, 68, 0.45)",
                display: "flex",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Square size={10} fill="#ef4444" /> Parar
            </button>
          )}
        </div>

        {feedback && (
          <div
            style={{
              fontSize: 10,
              lineHeight: 1.35,
              color: feedback.ok ? "#10b981" : "#f59e0b",
            }}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* Live Transcript Preview + Expand Button when a real employee is selected */}
      {selectedLiveSession && (transcript.length > 0 || selectedLiveSession.streamingReply || selectedLiveSession.error) && (
        <div
          className="teltech-card"
          style={{ borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 6 }}
        >
          <div
            className="font-mono-code"
            style={{
              fontSize: 9.5,
              color: "var(--hud-text-muted)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 5,
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              <MessageSquare size={10.5} /> {selectedLiveSession.name.toUpperCase()}
            </span>
            <button
              onClick={() => onOpenTranscriptDrawer(selectedLiveSession, transcript)}
              className="glass-btn font-mono-code"
              title="Abrir histórico completo e responder em tela expandida"
              style={{
                padding: "2px 6px",
                borderRadius: 6,
                fontSize: 9,
                display: "flex",
                alignItems: "center",
                gap: 4,
                flexShrink: 0,
              }}
            >
              <Maximize2 size={9.5} /> Expandir
            </button>
          </div>

          {selectedLiveSession.error && (
            <div
              style={{
                fontSize: 10,
                padding: "5px 7px",
                borderRadius: 7,
                background: "rgba(239, 68, 68, 0.14)",
                border: "1px solid rgba(239, 68, 68, 0.4)",
                color: "#fca5a5",
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <AlertTriangle size={11} style={{ flexShrink: 0 }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{selectedLiveSession.error}</span>
            </div>
          )}

          <div style={{ maxHeight: 132, overflowY: "auto", display: "flex", flexDirection: "column", gap: 4 }}>
            {transcript.slice(-8).map((entry) => (
              <div
                key={entry.id}
                style={{
                  fontSize: 10.5,
                  lineHeight: 1.35,
                  padding: "4px 7px",
                  borderRadius: 7,
                  background: "var(--hud-subcard-bg)",
                  borderLeft: `2px solid ${
                    entry.role === "user"
                      ? "#38bdf8"
                      : entry.role === "assistant"
                      ? "#10b981"
                      : entry.role === "tool"
                      ? "#f59e0b"
                      : "#71717a"
                  }`,
                  color: "var(--hud-text-secondary)",
                }}
              >
                <span className="font-mono-code" style={{ fontSize: 9, color: "var(--hud-text-muted)", marginRight: 5 }}>
                  [{entry.role}]
                </span>
                {entry.text.length > 180 ? `${entry.text.slice(0, 180)}…` : entry.text}
              </div>
            ))}

            {selectedLiveSession.streamingReply && (
              <div
                style={{
                  fontSize: 10.5,
                  lineHeight: 1.35,
                  padding: "4px 7px",
                  borderRadius: 7,
                  background: "rgba(16, 185, 129, 0.08)",
                  borderLeft: "2px solid #10b981",
                  color: "var(--hud-text)",
                }}
              >
                <span className="font-mono-code" style={{ fontSize: 9, color: "#10b981", marginRight: 5 }}>
                  [live]
                </span>
                {selectedLiveSession.streamingReply.slice(-220)}▌
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
