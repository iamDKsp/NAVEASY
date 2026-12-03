import React, { useEffect, useMemo, useRef, useState } from "react";
import { Building2, Crosshair, FolderCog, Radio, Search, Users, Video, Zap } from "lucide-react";
import { FLOORS, getFloor } from "../engine/buildingConfig";
import type { LiveSessionRecord } from "../engine/liveTypes";

export interface PaletteItem {
  id: string;
  group: "ANDARES" | "CONVERSAS AO VIVO" | "SÓCIOS & AÇÕES";
  label: string;
  subtitle: string;
  keywords: string;
  accent?: string;
  onSelect: () => void;
}

interface QuickCommandModalProps {
  open: boolean;
  liveSessions: LiveSessionRecord[];
  liveMode: boolean;
  onClose: () => void;
  onSelectFloor: (floorIndex: number) => void;
  onSelectSession: (sessionId: string, floorIndex: number) => void;
  onFollowPartner: (pid: "partner-tarcisio" | "partner-lucas") => void;
  onPartnersDesk: () => void;
  onOverview: () => void;
  onToggleTour: () => void;
  onTriggerSprint: () => void;
  onOpenProjects: () => void;
  onToggleLiveMode: () => void;
}

export function QuickCommandModal({
  open,
  liveSessions,
  liveMode,
  onClose,
  onSelectFloor,
  onSelectSession,
  onFollowPartner,
  onPartnersDesk,
  onOverview,
  onToggleTour,
  onTriggerSprint,
  onOpenProjects,
  onToggleLiveMode,
}: QuickCommandModalProps) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];

    for (const s of liveSessions) {
      const f = getFloor(s.floorIndex);
      list.push({
        id: `sess:${s.id}`,
        group: "CONVERSAS AO VIVO",
        label: s.name,
        subtitle: `${f.code} · ${f.shortName} — ${s.statusText}`,
        keywords: `${s.name} ${s.title} ${s.statusText} ${f.shortName} ${s.machineName || ""}`.toLowerCase(),
        accent: s.error ? "#ef4444" : "#10b981",
        onSelect: () => onSelectSession(s.id, s.floorIndex),
      });
    }

    for (const f of FLOORS) {
      list.push({
        id: `floor:${f.index}`,
        group: "ANDARES",
        label: `${f.code} · ${f.name}`,
        subtitle: f.subtitle,
        keywords: `${f.code} ${f.name} ${f.shortName} ${f.subtitle} ${f.keywords.join(" ")}`.toLowerCase(),
        accent: f.accent,
        onSelect: () => onSelectFloor(f.index),
      });
    }

    list.push(
      {
        id: "act:partners-desk",
        group: "SÓCIOS & AÇÕES",
        label: "Mesa Compartilhada dos Sócios (3D)",
        subtitle: "Close-up executivo em Tarcísio & Lucas (tecla S)",
        keywords: "mesa socios tarcisio lucas cobertura desk s",
        onSelect: onPartnersDesk,
      },
      {
        id: "act:follow-tarcisio",
        group: "SÓCIOS & AÇÕES",
        label: "Seguir Tarcísio",
        subtitle: "Câmera 3D acompanhando Tarcísio pela torre",
        keywords: "tarcisio seguir follow socio",
        onSelect: () => onFollowPartner("partner-tarcisio"),
      },
      {
        id: "act:follow-lucas",
        group: "SÓCIOS & AÇÕES",
        label: "Seguir Lucas",
        subtitle: "Câmera 3D acompanhando Lucas pela torre",
        keywords: "lucas seguir follow socio",
        onSelect: () => onFollowPartner("partner-lucas"),
      },
      {
        id: "act:overview",
        group: "SÓCIOS & AÇÕES",
        label: "Visão Geral do Prédio",
        subtitle: "Voltar à elevação completa (tecla 0)",
        keywords: "predio visao geral overview reset 0",
        onSelect: onOverview,
      },
      {
        id: "act:projects",
        group: "SÓCIOS & AÇÕES",
        label: "Configurar Projetos & Diagnóstico da Ponte",
        subtitle: "Mapear pastas por andar, validar caminhos e keywords",
        keywords: "projetos pastas config bridge hooks sdk",
        onSelect: onOpenProjects,
      },
      {
        id: "act:sprint",
        group: "SÓCIOS & AÇÕES",
        label: "Disparar Sprint na Torre",
        subtitle: "Pulso de fibra óptica nos 4 projetos",
        keywords: "sprint pulso deploy fibra",
        onSelect: onTriggerSprint,
      },
      {
        id: "act:tour",
        group: "SÓCIOS & AÇÕES",
        label: "Alternar Tour Automático",
        subtitle: "Apresentação cinematográfica pelos andares (tecla T)",
        keywords: "tour automatico apresentacao video t",
        onSelect: onToggleTour,
      },
      {
        id: "act:mode",
        group: "SÓCIOS & AÇÕES",
        label: liveMode ? "Mudar para Modo DEMO" : "Mudar para Modo REAL (Live)",
        subtitle: liveMode
          ? "Mostrar também os 8 especialistas de demonstração"
          : "Mostrar somente sócios + conversas reais do Antigravity",
        keywords: "modo real demo live simulacao",
        onSelect: onToggleLiveMode,
      }
    );

    return list;
  }, [
    liveSessions,
    liveMode,
    onSelectFloor,
    onSelectSession,
    onFollowPartner,
    onPartnersDesk,
    onOverview,
    onToggleTour,
    onTriggerSprint,
    onOpenProjects,
    onToggleLiveMode,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) => item.label.toLowerCase().includes(q) || item.keywords.includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const runItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.onSelect();
  };

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 90,
        background: "rgba(0, 0, 0, 0.58)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "10% 16px 16px",
      }}
      onClick={onClose}
    >
      <div
        className="glass-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(560px, 100%)",
          maxHeight: "72%",
          borderRadius: 16,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "12px 14px",
            borderBottom: "1px solid var(--hud-border-subtle)",
          }}
        >
          <Search size={15} style={{ color: "var(--hud-text-muted)", flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                runItem(filtered[activeIdx]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="Ir para andar, conversa ao vivo, sócio ou ação..."
            style={{
              flex: 1,
              border: "none",
              background: "transparent",
              color: "var(--hud-text)",
              fontSize: 13,
              outline: "none",
            }}
          />
          <span className="font-mono-code" style={{ fontSize: 10, color: "var(--hud-text-subtle)" }}>
            ESC
          </span>
        </div>

        <div style={{ overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          {filtered.length === 0 ? (
            <div style={{ padding: 14, fontSize: 12, color: "var(--hud-text-muted)", textAlign: "center" }}>
              Nenhum resultado para "{query}".
            </div>
          ) : (
            filtered.map((item, idx) => {
              const isActive = idx === activeIdx;
              const Icon =
                item.group === "CONVERSAS AO VIVO"
                  ? Radio
                  : item.group === "ANDARES"
                  ? Building2
                  : item.id.includes("follow")
                  ? Crosshair
                  : item.id.includes("projects")
                  ? FolderCog
                  : item.id.includes("sprint")
                  ? Zap
                  : item.id.includes("tour")
                  ? Video
                  : Users;

              return (
                <button
                  key={item.id}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => runItem(item)}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "9px 10px",
                    borderRadius: 10,
                    border: `1px solid ${isActive ? "var(--hud-border-strong)" : "transparent"}`,
                    background: isActive ? "var(--hud-btn-hover-bg)" : "transparent",
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    cursor: "pointer",
                  }}
                >
                  <Icon
                    size={14}
                    style={{ color: item.accent || "var(--hud-text-muted)", flexShrink: 0 }}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 12.5,
                        fontWeight: 700,
                        color: "var(--hud-text)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {item.label}
                    </div>
                    <div
                      className="font-mono-code"
                      style={{
                        fontSize: 10,
                        color: "var(--hud-text-muted)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {item.subtitle}
                    </div>
                  </div>
                  <span
                    className="font-mono-code"
                    style={{ fontSize: 9, color: "var(--hud-text-subtle)", flexShrink: 0 }}
                  >
                    {item.group}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
