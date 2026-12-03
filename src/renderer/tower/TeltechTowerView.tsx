import React, { memo, useCallback, useEffect, useRef, useState } from "react";
import type { TowerHookInstallResult, TowerRuntimeConfig, TowerViewMode } from "@shared/types";
import {
  Bell,
  BellOff,
  Box,
  Building2,
  Camera,
  Crosshair,
  Eye,
  EyeOff,
  FolderCog,
  Lock,
  Maximize2,
  Moon,
  Play,
  Radio,
  Search,
  Sparkles,
  Sun,
  Sunset,
  Unlock,
  Users,
  Video,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { resolveTowerAsset } from "./assetUrl";
import { AuthGateModal } from "./components/AuthGateModal";
import { LiveCommandCard } from "./components/LiveCommandCard";
import { ProjectsConfigModal } from "./components/ProjectsConfigModal";
import { QuickCommandModal } from "./components/QuickCommandModal";
import { TranscriptDrawerModal } from "./components/TranscriptDrawerModal";
import { FLOORS, PENTHOUSE_FLOOR_INDEX, getFloor } from "./engine/buildingConfig";
import { CameraController } from "./engine/camera";
import type {
  BridgeConnectionStatus,
  HubActivityEvent,
  HubSnapshotPayload,
  LiveSessionRecord,
  LiveTranscriptEntry,
  PathValidationItem,
  TowerProjectsConfig,
} from "./engine/liveTypes";
import { notifyAgentOutcome, requestBrowserNotificationPermission } from "./engine/notifications";
import type { TowerRenderer } from "./engine/renderer";
import { TowerScene3D } from "./engine/scene3d";
import { TowerSimulation } from "./engine/simulation";
import { loadTowerAssets, type LoadedAssets } from "./engine/spriteHelpers";
import type {
  ActivityLogItem,
  AgentEntity,
  AgentPose,
  CameraPreset,
  CameraSnapshot,
  CameraStage,
  TimeOfDay,
} from "./engine/types";
import "./tower.css";

export interface TeltechTowerViewProps {
  mode: TowerViewMode;
  visible: boolean;
  paused: boolean;
  appTheme: "dark" | "light";
  onEnterInteractive: () => void;
  onReturnToHomeSearch: () => void;
}

interface CameraUiState {
  mode: CameraSnapshot["mode"];
  focusedFloor: number | null;
  followAgentId: string | null;
  tourActive: boolean;
  is3DActive: boolean;
  preset: CameraPreset;
  guidedMode: boolean;
  zoomStage: CameraStage;
}

interface FloorAgentDot {
  id: string;
  floor: number;
  isPartner: boolean;
  isLive?: boolean;
}

const DEFAULT_BRIDGE_STATUS: BridgeConnectionStatus = {
  hubConnected: false,
  bridgeOnline: false,
  machineName: "Estação Local",
  lastHeartbeatAt: null,
  authRequired: false,
  capabilities: {
    hooksListening: false,
    hooksInstalled: false,
    conversationService: false,
    pythonSdk: false,
    hookPort: 4180,
  },
};

/** Resolves monochrome white/silver corporate accents to crisp dark ink when Light Theme (Dia) is active */
function resolveHudAccent(color: string, isLightHud: boolean): string {
  const upper = color.toUpperCase();
  if (isLightHud && (upper === "#FFFFFF" || upper === "#E5E5E5" || upper === "#D4D4D8" || upper === "#F8FAFC")) {
    return "#0A0A0A";
  }
  return color;
}

function isMonochromeAccent(color: string): boolean {
  const upper = color.toUpperCase();
  return upper === "#FFFFFF" || upper === "#E5E5E5" || upper === "#D4D4D8" || upper === "#0A0A0A";
}

function shortFloorTag(idx: number): string {
  switch (idx) {
    case 5:
      return "05 Sócios";
    case 4:
      return "04 Pet";
    case 3:
      return "03 Adega";
    case 2:
      return "02 Loja";
    case 1:
      return "01 Shark";
    default:
      return "T Lobby";
  }
}

function getPartnerPortrait(spriteKey?: "tarcisio" | "lucas"): string | null {
  if (spriteKey === "tarcisio") return resolveTowerAsset("tarcisio-portrait-hud.webp");
  if (spriteKey === "lucas") return resolveTowerAsset("lucas-portrait-hud.webp");
  return null;
}

const TOD_OPTIONS = [
  ["night", Moon, "Noite (Preto Nobre)"],
  ["sunset", Sunset, "Pôr do Sol (Bronze)"],
  ["day", Sun, "Dia (Teltech Light)"],
] as const;

const PRESET_BUTTONS: ReadonlyArray<{
  id: CameraPreset;
  label: string;
  shortLabel: string;
  title: string;
}> = [
  { id: "lateral_left", label: "Lat. Esq", shortLabel: "L.Esq", title: "Ângulo Lateral Esquerdo (← / →)" },
  { id: "diorama_left", label: "3/4 Esq", shortLabel: "3/4 E", title: "Ângulo 3/4 Esquerdo (tecla W)" },
  { id: "frontal", label: "Frontal", shortLabel: "Front", title: "Ângulo Frontal Centralizado (tecla Q)" },
  { id: "diorama_right", label: "3/4 Dir", shortLabel: "3/4 D", title: "Ângulo 3/4 Direito (← / →)" },
  { id: "lateral_right", label: "Lat. Dir", shortLabel: "L.Dir", title: "Ângulo Lateral Direito (tecla E)" },
];

const STAGE_LABELS: Record<CameraStage, string> = {
  0: "PRÉDIO",
  1: "ANDAR",
  2: "CLOSE",
};

const POSE_BUTTONS: readonly AgentPose[] = ["working", "thinking", "idle"];
const PARTNER_IDS = ["partner-tarcisio", "partner-lucas"] as const;
const SEND_FLOORS = FLOORS.filter((f) => f.index >= 0);

// === MEMOIZED HUD SUBCOMPONENTS (0% visual change, isolates re-renders per panel!) ===

const TopCommandBar = memo(function TopCommandBar({
  headerRef,
  cameraUi,
  bridgeStatus,
  liveSessionsCount,
  liveMode,
  soundEnabled,
  timeOfDay,
  onReturnToHomeSearch,
  onOverview,
  onPartnersDesk,
  onToggleTour,
  onTriggerSprint,
  onOpenProjects,
  onOpenQuickPalette,
  onToggleLiveMode,
  onToggleSound,
  onSetTimeOfDay,
  onHideHud,
}: {
  headerRef: React.RefObject<HTMLElement | null>;
  cameraUi: CameraUiState;
  bridgeStatus: BridgeConnectionStatus;
  liveSessionsCount: number;
  liveMode: boolean;
  soundEnabled: boolean;
  timeOfDay: TimeOfDay;
  onReturnToHomeSearch: () => void;
  onOverview: () => void;
  onPartnersDesk: () => void;
  onToggleTour: () => void;
  onTriggerSprint: () => void;
  onOpenProjects: () => void;
  onOpenQuickPalette: () => void;
  onToggleLiveMode: () => void;
  onToggleSound: () => void;
  onSetTimeOfDay: (tod: TimeOfDay) => void;
  onHideHud: () => void;
}) {
  return (
    <header
      ref={headerRef}
      className="glass-panel"
      style={{
        position: "absolute",
        top: 14,
        left: 14,
        right: 14,
        minHeight: 52,
        borderRadius: 15,
        padding: "6px 12px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        flexWrap: "wrap",
        zIndex: 30,
      }}
    >
      {/* Brand: Official TelTech Symbol (Zero colored glow, clean clear-space per Brand Manual §14-§17) */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: 9,
            background: "var(--hud-logo-box-bg)",
            border: "1px solid var(--hud-logo-box-border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 6,
            flexShrink: 0,
          }}
        >
          <img
            src={resolveTowerAsset("teltech-logo-hud.webp")}
            alt="TelTech Personnalité"
            decoding="async"
            style={{
              width: "100%",
              height: "100%",
              objectFit: "contain",
              filter: "var(--hud-logo-filter)",
            }}
          />
        </div>
        <div style={{ whiteSpace: "nowrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, lineHeight: 1.1 }}>
            <span
              className="font-brand teltech-glow-text"
              style={{
                fontSize: 13.5,
                fontWeight: 800,
                letterSpacing: "0.09em",
                color: "var(--hud-text)",
              }}
            >
              TELTECH
            </span>
            <span
              style={{
                width: 1,
                height: 11,
                background: "var(--hud-border-strong)",
                display: "inline-block",
              }}
            />
            <span
              className="font-brand"
              style={{
                fontSize: 9,
                fontWeight: 600,
                letterSpacing: "0.22em",
                color: "var(--hud-text-muted)",
              }}
            >
              PERSONNALITÉ
            </span>
          </div>
          <div
            className="font-mono-code"
            style={{
              fontSize: 9,
              letterSpacing: "0.06em",
              color: "var(--hud-text-subtle)",
              marginTop: 2,
            }}
          >
            &gt;_ T &amp; L TECNOLOGIA // TOWER · 4 PROJETOS
          </div>
        </div>
      </div>

      {/* Primary Camera Presets */}
      <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
        <button
          type="button"
          data-tower-return-home="true"
          onClick={onReturnToHomeSearch}
          className="glass-btn"
          title="Voltar para Pesquisa / Home"
          style={{
            padding: "6px 9px",
            borderRadius: 9,
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 11.5,
            fontWeight: 600,
            whiteSpace: "nowrap",
          }}
        >
          <Search size={12.5} /> Busca
        </button>

        <button
          onClick={onOverview}
          className={`glass-btn ${!cameraUi.is3DActive && !cameraUi.tourActive ? "active" : ""}`}
          style={{
            padding: "6px 9px",
            borderRadius: 9,
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 11.5,
            fontWeight: 600,
            whiteSpace: "nowrap",
          }}
        >
          <Building2 size={13} /> Prédio
        </button>

        <button
          onClick={onPartnersDesk}
          className={`glass-btn ${cameraUi.mode === "partners" ? "active" : ""}`}
          style={{
            padding: "6px 9px",
            borderRadius: 9,
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 11.5,
            fontWeight: 600,
            whiteSpace: "nowrap",
          }}
        >
          <Users size={13} /> Mesa Sócios 3D
        </button>

        <button
          onClick={onToggleTour}
          className={`glass-btn ${cameraUi.tourActive ? "active" : ""}`}
          style={{
            padding: "6px 9px",
            borderRadius: 9,
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 11.5,
            fontWeight: 600,
            whiteSpace: "nowrap",
          }}
        >
          <Video size={13} /> {cameraUi.tourActive ? "Tour ON" : "Tour Auto"}
        </button>

        <button
          onClick={onTriggerSprint}
          className="glass-btn"
          style={{
            padding: "6px 9px",
            borderRadius: 9,
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 11.5,
            fontWeight: 600,
            borderColor: "var(--hud-border-strong)",
            whiteSpace: "nowrap",
          }}
        >
          <Zap size={12.5} /> Sprint
        </button>

        <button
          onClick={onOpenProjects}
          className="glass-btn"
          title="Mapear pastas dos projetos por andar e ver diagnóstico da ponte Antigravity"
          style={{
            padding: "6px 9px",
            borderRadius: 9,
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 11.5,
            fontWeight: 600,
            whiteSpace: "nowrap",
          }}
        >
          <FolderCog size={12.5} /> Projetos
        </button>
      </div>

      {/* Right Controls: View Mode, Live Status, Lighting & Cinema Toggle */}
      <div style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
        <div
          className="font-mono-code"
          style={{
            padding: "5px 9px",
            borderRadius: 999,
            background: "var(--hud-badge-idle-bg)",
            border: `1px solid ${cameraUi.is3DActive ? "var(--hud-border-strong)" : "var(--hud-border)"}`,
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 10,
            fontWeight: 600,
            letterSpacing: "0.05em",
            color: cameraUi.is3DActive ? "var(--hud-text)" : "var(--hud-badge-idle-text)",
            whiteSpace: "nowrap",
          }}
        >
          <Box size={11} />
          {cameraUi.is3DActive ? "DIORAMA 3D" : "PRÉDIO"}
        </div>

        <button
          onClick={onOpenProjects}
          className="font-mono-code"
          title={
            bridgeStatus.bridgeOnline
              ? `Estação ${bridgeStatus.machineName} online · Clique para configurar projetos`
              : bridgeStatus.hubConnected
              ? "Hub conectado, ponte local do PC offline · Clique para diagnóstico"
              : "Hub local iniciando ou offline · Clique para diagnóstico"
          }
          style={{
            padding: "5px 9px",
            borderRadius: 999,
            cursor: "pointer",
            background: bridgeStatus.bridgeOnline
              ? "rgba(16, 185, 129, 0.14)"
              : bridgeStatus.hubConnected
              ? "rgba(245, 158, 11, 0.14)"
              : "var(--hud-badge-idle-bg)",
            border: `1px solid ${
              bridgeStatus.bridgeOnline
                ? "rgba(16, 185, 129, 0.44)"
                : bridgeStatus.hubConnected
                ? "rgba(245, 158, 11, 0.42)"
                : "var(--hud-border)"
            }`,
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: "0.04em",
            color: bridgeStatus.bridgeOnline
              ? "#10b981"
              : bridgeStatus.hubConnected
              ? "#f59e0b"
              : "var(--hud-badge-idle-text)",
            whiteSpace: "nowrap",
          }}
        >
          <Radio size={11} />
          {bridgeStatus.bridgeOnline
            ? `${
                (bridgeStatus.connectedMachines?.length ?? 1) > 1
                  ? `${bridgeStatus.connectedMachines!.length} PCs`
                  : "PC ON"
              } · ${liveSessionsCount} LIVE`
            : bridgeStatus.hubConnected
            ? "HUB ON · PC OFF"
            : "HUB OFFLINE"}
        </button>

        <button
          onClick={onToggleLiveMode}
          className={`glass-btn font-mono-code ${liveMode ? "active" : ""}`}
          title={
            liveMode
              ? "Modo Real: mostra apenas sócios + conversas reais do Antigravity (clique para Demo)"
              : "Modo Demo: inclui os 8 agentes simulados de exemplo (clique para Modo Real)"
          }
          style={{
            padding: "5px 8px",
            borderRadius: 999,
            fontSize: 9.5,
            fontWeight: 700,
            letterSpacing: "0.04em",
            whiteSpace: "nowrap",
          }}
        >
          {liveMode ? "REAL" : "DEMO"}
        </button>

        <button
          onClick={onOpenQuickPalette}
          className="glass-btn font-mono-code"
          title="Busca rápida de andares, conversas e ações (Ctrl+K)"
          style={{
            padding: "5px 8px",
            borderRadius: 8,
            display: "flex",
            alignItems: "center",
            gap: 4,
            fontSize: 9.5,
            fontWeight: 600,
          }}
        >
          <Search size={12} /> ⌘K
        </button>

        <button
          onClick={onToggleSound}
          className="glass-btn"
          title={
            soundEnabled
              ? "Notificações sonoras de conclusão/erro ATIVAS (clique para silenciar)"
              : "Notificações silenciadas (clique para ativar)"
          }
          style={{
            padding: "6px 7px",
            borderRadius: 9,
            display: "flex",
            alignItems: "center",
            color: soundEnabled ? "var(--hud-text)" : "var(--hud-text-muted)",
          }}
        >
          {soundEnabled ? <Bell size={13} /> : <BellOff size={13} />}
        </button>

        <div
          style={{
            display: "flex",
            background: "var(--hud-tray-bg)",
            borderRadius: 9,
            padding: 2,
            border: "1px solid var(--hud-border)",
          }}
        >
          {TOD_OPTIONS.map(([id, Icon, label]) => (
            <button
              key={id}
              title={label}
              onClick={() => onSetTimeOfDay(id)}
              style={{
                padding: "4px 7px",
                borderRadius: 7,
                border: "none",
                cursor: "pointer",
                background: timeOfDay === id ? "var(--hud-btn-active-bg)" : "transparent",
                color: timeOfDay === id ? "var(--hud-btn-active-text)" : "var(--hud-text-muted)",
                display: "flex",
                alignItems: "center",
                transition: "background-color 0.18s ease, color 0.18s ease",
              }}
            >
              <Icon size={12.5} />
            </button>
          ))}
        </div>

        <button
          onClick={onHideHud}
          className="glass-btn"
          title="Modo Cinema (Ocultar HUD — tecla H)"
          style={{ padding: "6px 8px", borderRadius: 9, display: "flex", alignItems: "center" }}
        >
          <EyeOff size={13.5} />
        </button>
      </div>
    </header>
  );
});

const CameraPresetsBar = memo(function CameraPresetsBar({
  focusedFloor,
  preset,
  zoomStage,
  compactViewport,
  isLightHud,
  onApplyPreset,
  onToggleStage,
  onOverview,
}: {
  focusedFloor: number | null;
  preset: CameraPreset;
  zoomStage: CameraStage;
  compactViewport: boolean;
  isLightHud: boolean;
  onApplyPreset: (preset: CameraPreset) => void;
  onToggleStage: () => void;
  onOverview: () => void;
}) {
  const activeSectorFloor = focusedFloor !== null ? getFloor(focusedFloor) : null;
  const isCloseStage = zoomStage === 2;

  return (
    <div
      className="glass-panel"
      style={{
        position: "absolute",
        bottom: 14,
        left: 14,
        borderRadius: 13,
        padding: "6px 9px 6px 12px",
        display: "flex",
        alignItems: "center",
        gap: 5,
        flexWrap: "wrap",
        maxWidth: compactViewport ? "calc(100% - 252px)" : "auto",
        zIndex: 31,
        borderColor: activeSectorFloor
          ? isMonochromeAccent(activeSectorFloor.accent)
            ? "var(--hud-border-strong)"
            : `${activeSectorFloor.accent}66`
          : "var(--hud-border-strong)",
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: activeSectorFloor ? resolveHudAccent(activeSectorFloor.accent, isLightHud) : "var(--hud-text)",
          boxShadow:
            activeSectorFloor && !isMonochromeAccent(activeSectorFloor.accent)
              ? `0 0 8px ${activeSectorFloor.accent}`
              : "none",
          flexShrink: 0,
        }}
      />
      <span
        className="font-mono-code"
        style={{
          fontSize: 11,
          fontWeight: 700,
          color: "var(--hud-text)",
          whiteSpace: "nowrap",
          marginRight: 2,
        }}
      >
        {activeSectorFloor ? `${activeSectorFloor.code} · ${activeSectorFloor.shortName}` : "SETOR 3D"}
      </span>

      <button
        onClick={onToggleStage}
        className={`glass-btn font-mono-code ${isCloseStage ? "active" : ""}`}
        title={
          isCloseStage
            ? "Voltar para visão do Andar completo (Scroll -)"
            : "Aproximar no Destaque centralizado deste andar (Scroll +)"
        }
        style={{
          padding: "4px 8px",
          borderRadius: 8,
          fontSize: 10,
          fontWeight: 700,
          letterSpacing: "0.04em",
          whiteSpace: "nowrap",
        }}
      >
        {isCloseStage ? "Close" : "Andar"}
      </button>

      <span
        style={{
          width: 1,
          height: 15,
          background: "var(--hud-border-subtle)",
          margin: "0 1px",
          flexShrink: 0,
        }}
      />

      {PRESET_BUTTONS.map((btn) => (
        <button
          key={btn.id}
          onClick={() => onApplyPreset(btn.id)}
          className={`glass-btn ${preset === btn.id ? "active" : ""}`}
          title={btn.title}
          style={{
            padding: compactViewport ? "4px 6px" : "4px 8px",
            borderRadius: 8,
            fontSize: 10.5,
            fontWeight: 700,
            whiteSpace: "nowrap",
          }}
        >
          {compactViewport ? btn.shortLabel : btn.label}
        </button>
      ))}

      <button
        onClick={onOverview}
        className="glass-btn"
        title="Voltar para visão de prédio (0 / ESC)"
        style={{
          padding: "4px 8px",
          borderRadius: 8,
          fontSize: 10.5,
          fontWeight: 700,
          display: "flex",
          alignItems: "center",
          gap: 4,
          borderColor: "var(--hud-border-strong)",
          whiteSpace: "nowrap",
        }}
      >
        <Building2 size={11} /> {compactViewport ? "Prédio" : "Ver Prédio"}
      </button>
    </div>
  );
});

const LeftFloorSidebar = memo(function LeftFloorSidebar({
  sidebarTop,
  compactViewport,
  isLightHud,
  elevatorFloor,
  focusedFloor,
  followAgentId,
  agentDots,
  onSelectFloor,
  onFollowPartner,
}: {
  sidebarTop: number;
  compactViewport: boolean;
  isLightHud: boolean;
  elevatorFloor: number;
  focusedFloor: number | null;
  followAgentId: string | null;
  agentDots: FloorAgentDot[];
  onSelectFloor: (floorIndex: number, isActive: boolean) => void;
  onFollowPartner: (pid: "partner-tarcisio" | "partner-lucas") => void;
}) {
  return (
    <aside
      className="glass-panel"
      style={{
        position: "absolute",
        left: 14,
        top: sidebarTop,
        width: compactViewport ? 192 : 212,
        borderRadius: 16,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 5,
        zIndex: 25,
      }}
    >
      <div
        className="font-mono-code"
        style={{
          fontSize: 9.5,
          letterSpacing: "0.08em",
          color: "var(--hud-text-muted)",
          padding: "2px 6px 7px",
          display: "flex",
          justifyContent: "space-between",
          borderBottom: "1px solid var(--hud-border-subtle)",
        }}
      >
        <span>// ANDARES</span>
        <span style={{ color: "var(--hud-text)", fontWeight: 700 }}>
          ELV {getFloor(elevatorFloor).code}
        </span>
      </div>

      {FLOORS.map((floor) => {
        const active = focusedFloor === floor.index;
        const agentsOnFloor = agentDots.filter((a) => a.floor === floor.index);
        const floorAccent = resolveHudAccent(floor.accent, isLightHud);
        const isMono = isMonochromeAccent(floor.accent);
        const isPraticFloor = floor.theme === "pratic_pet";

        const activeBg = isMono
          ? isLightHud
            ? "rgba(10, 10, 10, 0.08)"
            : "rgba(255, 255, 255, 0.09)"
          : floor.accentSoft;

        return (
          <button
            key={floor.index}
            className="floor-row-btn"
            onClick={() => onSelectFloor(floor.index, active)}
            style={{
              width: "100%",
              textAlign: "left",
              padding: "8px 9px",
              borderRadius: 11,
              background: active ? activeBg : "var(--hud-subcard-bg)",
              border: `1px solid ${active ? floorAccent : "var(--hud-border-subtle)"}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              <span
                className="font-mono-code"
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 7,
                  background: active ? floorAccent : "var(--hud-floor-code-bg)",
                  color: active ? (isLightHud ? "#FFFFFF" : "#050505") : floorAccent,
                  border: active ? "none" : "1px solid var(--hud-border-subtle)",
                  fontSize: 10.5,
                  fontWeight: 700,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {floor.code}
              </span>
              <div style={{ minWidth: 0 }}>
                <div
                  className={
                    isPraticFloor
                      ? "font-pratic"
                      : floor.index === PENTHOUSE_FLOOR_INDEX
                      ? "font-brand"
                      : undefined
                  }
                  style={{
                    fontSize: 11.5,
                    fontWeight: 700,
                    letterSpacing: floor.index === PENTHOUSE_FLOOR_INDEX ? "0.04em" : "0.01em",
                    color: active ? "var(--hud-text)" : "var(--hud-text-secondary)",
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {isPraticFloor && (
                    <img
                      src={resolveTowerAsset("pratic-logo-hud.webp")}
                      alt="PRATIC"
                      decoding="async"
                      style={{ width: 13, height: 13, objectFit: "contain", flexShrink: 0 }}
                    />
                  )}
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{floor.shortName}</span>
                </div>
                <div
                  style={{
                    fontSize: 9.5,
                    color: "var(--hud-text-muted)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {(() => {
                    const liveOnFloor = agentsOnFloor.filter((a) => a.isLive).length;
                    if (floor.index === PENTHOUSE_FLOOR_INDEX) {
                      return liveOnFloor > 0 ? `Sócios + ${liveOnFloor} live` : "Tarcísio & Lucas";
                    }
                    if (liveOnFloor > 0) {
                      return floor.index === 4 ? `${liveOnFloor} live + Pet` : `${liveOnFloor} conversa(s)`;
                    }
                    return floor.index === 4
                      ? `${agentsOnFloor.length} agentes + Pet`
                      : `${agentsOnFloor.length} agentes`;
                  })()}
                </div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 3, flexShrink: 0 }}>
              {agentsOnFloor.slice(0, 6).map((ag) => (
                <span
                  key={ag.id}
                  style={{
                    width: 5.5,
                    height: 5.5,
                    borderRadius: "50%",
                    background: ag.isLive ? "#10b981" : ag.isPartner ? "var(--hud-text)" : floorAccent,
                    boxShadow: ag.isLive ? "0 0 6px #10b981" : !isMono ? `0 0 6px ${floorAccent}` : "none",
                  }}
                />
              ))}
            </div>
          </button>
        );
      })}

      <div
        style={{
          marginTop: 4,
          paddingTop: 8,
          borderTop: "1px solid var(--hud-border-subtle)",
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 5,
        }}
      >
        {PARTNER_IDS.map((pid) => {
          const label = pid === "partner-tarcisio" ? "Tarcísio" : "Lucas";
          const following = followAgentId === pid;
          return (
            <button
              key={pid}
              onClick={() => onFollowPartner(pid)}
              className={`glass-btn ${following ? "active" : ""}`}
              style={{
                padding: "6px 6px",
                borderRadius: 9,
                fontSize: 11,
                fontWeight: 700,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
              }}
            >
              <Crosshair size={11} /> {label}
            </button>
          );
        })}
      </div>
    </aside>
  );
});

const RightInspectorPanel = memo(function RightInspectorPanel({
  sidebarTop,
  compactViewport,
  isLightHud,
  rightOpen,
  selectedAgent,
  focusedFloor,
  followAgentId,
  logs,
  bridgeStatus,
  liveSessions,
  onToggleRightOpen,
  onToggleFollowAgent,
  onSetAgentPose,
  onSendAgentToFloor,
  onSummonPartners,
  onSelectSessionAgent,
  onDispatchCommand,
  onCancelSession,
  onOpenTranscriptDrawer,
  onTriggerTestHook,
  onDismissSession,
  onFetchTranscript,
}: {
  sidebarTop: number;
  compactViewport: boolean;
  isLightHud: boolean;
  rightOpen: boolean;
  selectedAgent: AgentEntity | null;
  focusedFloor: number | null;
  followAgentId: string | null;
  logs: ActivityLogItem[];
  bridgeStatus: BridgeConnectionStatus;
  liveSessions: LiveSessionRecord[];
  onToggleRightOpen: () => void;
  onToggleFollowAgent: (agent: AgentEntity) => void;
  onSetAgentPose: (agentId: string, pose: AgentPose) => void;
  onSendAgentToFloor: (agentId: string, floorIndex: number) => void;
  onSummonPartners: () => void;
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
}) {
  return (
    <aside
      className="glass-panel"
      style={{
        position: "absolute",
        right: 14,
        top: sidebarTop,
        width: rightOpen ? (compactViewport ? 262 : 284) : 44,
        maxHeight: `calc(100% - ${sidebarTop + 72}px)`,
        borderRadius: 16,
        padding: rightOpen ? 12 : 6,
        display: "flex",
        flexDirection: "column",
        gap: 10,
        overflow: "hidden",
        zIndex: 25,
        transition: "width 0.2s ease",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        {rightOpen && (
          <span
            className="font-mono-code"
            style={{
              fontSize: 9.5,
              fontWeight: 700,
              letterSpacing: "0.08em",
              color: "var(--hud-text-muted)",
            }}
          >
            // COMANDO &amp; TELEMETRIA
          </span>
        )}
        <button
          onClick={onToggleRightOpen}
          className="glass-btn"
          style={{ padding: "4px 8px", borderRadius: 8, fontSize: 11 }}
          title={rightOpen ? "Recolher painel" : "Expandir painel"}
        >
          {rightOpen ? "›" : "‹"}
        </button>
      </div>

      {rightOpen && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 10,
            overflowY: "auto",
            paddingRight: 2,
          }}
        >
          <LiveCommandCard
            bridge={bridgeStatus}
            liveSessions={liveSessions}
            selectedAgent={selectedAgent}
            focusedFloor={focusedFloor}
            onSelectSessionAgent={onSelectSessionAgent}
            onDispatchCommand={onDispatchCommand}
            onCancelSession={onCancelSession}
            onOpenTranscriptDrawer={onOpenTranscriptDrawer}
            onTriggerTestHook={onTriggerTestHook}
            onDismissSession={onDismissSession}
            onFetchTranscript={onFetchTranscript}
          />

          {selectedAgent &&
            (() => {
              const portraitSrc = getPartnerPortrait(selectedAgent.spriteKey);
              const resolvedStatus = resolveHudAccent(selectedAgent.statusColor, isLightHud);
              const monoStatus = isMonochromeAccent(selectedAgent.statusColor);
              const isFollowingSelected = followAgentId === selectedAgent.id;
              return (
                <div
                  className="teltech-card"
                  style={{
                    borderColor: monoStatus ? "var(--hud-border-strong)" : `${selectedAgent.statusColor}44`,
                    borderRadius: 13,
                    padding: 11,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
                    {portraitSrc ? (
                      <div
                        style={{
                          position: "relative",
                          width: 48,
                          height: 52,
                          borderRadius: 11,
                          overflow: "hidden",
                          background: "#0A0A0C",
                          border: "1px solid var(--hud-border-strong)",
                          flexShrink: 0,
                        }}
                      >
                        <img
                          src={portraitSrc}
                          alt={selectedAgent.name}
                          decoding="async"
                          style={{
                            width: "100%",
                            height: "100%",
                            objectFit: "cover",
                            objectPosition: "50% 18%",
                            display: "block",
                          }}
                        />
                        <span
                          className="font-brand"
                          style={{
                            position: "absolute",
                            bottom: 2,
                            right: 2,
                            padding: "1px 4px",
                            borderRadius: 4,
                            background: "rgba(0,0,0,0.78)",
                            border: "1px solid rgba(255,255,255,0.22)",
                            color: "#ffffff",
                            fontSize: 7.5,
                            fontWeight: 800,
                            letterSpacing: "0.06em",
                          }}
                        >
                          T&amp;L
                        </span>
                      </div>
                    ) : (
                      <div
                        style={{
                          width: 46,
                          height: 46,
                          borderRadius: 11,
                          background: `${selectedAgent.statusColor}1c`,
                          border: `1px solid ${selectedAgent.statusColor}55`,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          color: selectedAgent.statusColor,
                          flexShrink: 0,
                        }}
                      >
                        {selectedAgent.homeFloor === 4 ? (
                          <img
                            src={resolveTowerAsset("pratic-logo-hud.webp")}
                            alt="PRATIC PET"
                            decoding="async"
                            style={{ width: 24, height: 24, objectFit: "contain" }}
                          />
                        ) : (
                          <Sparkles size={18} />
                        )}
                      </div>
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        className="font-brand"
                        style={{
                          fontSize: 13.5,
                          fontWeight: 800,
                          letterSpacing: "0.02em",
                          color: "var(--hud-text)",
                        }}
                      >
                        {selectedAgent.name}
                      </div>
                      <div style={{ fontSize: 10.5, color: "var(--hud-text-muted)", marginTop: 1 }}>
                        {selectedAgent.role}
                      </div>
                      <div
                        className="font-mono-code"
                        style={{
                          fontSize: 9.5,
                          color: resolvedStatus,
                          marginTop: 3,
                          display: "flex",
                          alignItems: "center",
                          gap: 5,
                        }}
                      >
                        <span
                          style={{
                            width: 5,
                            height: 5,
                            borderRadius: "50%",
                            background: resolvedStatus,
                            flexShrink: 0,
                          }}
                        />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {getFloor(selectedAgent.floor).code} · {selectedAgent.statusText}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 5 }}>
                    <button
                      onClick={() => onToggleFollowAgent(selectedAgent)}
                      className={`glass-btn ${isFollowingSelected ? "active" : ""}`}
                      style={{
                        flex: 1,
                        padding: "6px 8px",
                        borderRadius: 9,
                        fontSize: 11,
                        fontWeight: 700,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 5,
                      }}
                    >
                      <Camera size={12} />
                      {isFollowingSelected ? "Seguindo 3D" : "Seguir (F)"}
                    </button>

                    {POSE_BUTTONS.map((p) => (
                      <button
                        key={p}
                        onClick={() => onSetAgentPose(selectedAgent.id, p)}
                        className={`glass-btn ${selectedAgent.pose === p ? "active" : ""}`}
                        title={p === "working" ? "Trabalhando" : p === "thinking" ? "Pensando" : "Parado"}
                        style={{ padding: "6px 7px", borderRadius: 9, fontSize: 10.5, fontWeight: 700 }}
                      >
                        {p === "working" ? "PC" : p === "thinking" ? "···" : "OK"}
                      </button>
                    ))}
                  </div>

                  <div>
                    <div
                      className="font-mono-code"
                      style={{
                        fontSize: 9,
                        letterSpacing: "0.06em",
                        color: "var(--hud-text-subtle)",
                        marginBottom: 5,
                      }}
                    >
                      // ENVIAR PELO ELEVADOR (OU CLIQUE NO PISO 3D)
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
                      {SEND_FLOORS.map((f) => {
                        const isTarget = selectedAgent.targetFloor === f.index;
                        return (
                          <button
                            key={f.index}
                            onClick={() => onSendAgentToFloor(selectedAgent.id, f.index)}
                            className="glass-btn font-mono-code"
                            style={{
                              padding: "4px 4px",
                              borderRadius: 7,
                              fontSize: 9.5,
                              fontWeight: 700,
                              borderColor: isTarget ? resolveHudAccent(f.accent, isLightHud) : undefined,
                            }}
                            title={f.name}
                          >
                            {shortFloorTag(f.index)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })()}

          <button
            onClick={onSummonPartners}
            className="teltech-cta-primary font-brand"
            style={{
              width: "100%",
              padding: "9px 12px",
              borderRadius: 11,
              fontSize: 11,
              fontWeight: 800,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 7,
            }}
          >
            <Play size={11.5} /> Chamar Sócios p/ Mesa
          </button>

          <div style={{ display: "flex", flexDirection: "column", gap: 5, overflowY: "auto", maxHeight: 230 }}>
            <div
              className="font-mono-code"
              style={{
                fontSize: 9.5,
                letterSpacing: "0.08em",
                color: "var(--hud-text-muted)",
              }}
            >
              // ATIVIDADE DA TORRE
            </div>
            {logs.slice(0, 12).map((log) => (
              <div
                key={log.id}
                style={{
                  padding: "7px 9px",
                  borderRadius: 9,
                  background: "var(--hud-subcard-bg)",
                  border: "1px solid var(--hud-border-subtle)",
                  borderLeft: `2px solid ${resolveHudAccent(log.accent, isLightHud)}`,
                  fontSize: 11,
                  lineHeight: 1.34,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 9.5,
                    color: "var(--hud-text-muted)",
                  }}
                >
                  <span style={{ fontWeight: 700, color: "var(--hud-text)" }}>{log.agentName}</span>
                  <span className="font-mono-code">{log.time}</span>
                </div>
                <div style={{ color: "var(--hud-text-secondary)", marginTop: 2 }}>{log.message}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
});

const BottomZoomControls = memo(function BottomZoomControls({
  viewportWidth,
  is3DActive,
  guidedMode,
  zoomStage,
  initialZoomPct,
  zoomLabelRef,
  onZoomOut,
  onZoomIn,
  onOverview,
  onToggleGuidedMode,
}: {
  viewportWidth: number;
  is3DActive: boolean;
  guidedMode: boolean;
  zoomStage: CameraStage;
  initialZoomPct: number;
  zoomLabelRef: React.RefObject<HTMLSpanElement | null>;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onOverview: () => void;
  onToggleGuidedMode: () => void;
}) {
  const showHint = is3DActive ? viewportWidth >= 1460 : viewportWidth >= 1140;

  return (
    <div
      style={{
        position: "absolute",
        bottom: 14,
        right: 14,
        display: "flex",
        alignItems: "center",
        gap: 8,
        zIndex: 30,
      }}
    >
      {showHint && (
        <div
          className="glass-panel font-mono-code"
          style={{
            padding: "7px 12px",
            borderRadius: 11,
            fontSize: 10,
            letterSpacing: "0.03em",
            color: "var(--hud-text-muted)",
            whiteSpace: "nowrap",
          }}
        >
          {!guidedMode
            ? "Modo Livre · Scroll: Zoom contínuo · Arrastar: Girar/Mover · G: Ativar Travas"
            : is3DActive
            ? "Scroll: Prédio/Andar/Close · Arrastar: Travas 3D · ←/→: Ângulos · ↑/↓: Andares"
            : "Scroll+: Entrar no Andar · Clique no Andar: Focar 3D · 0: Prédio · S: Sócios"}
        </div>
      )}

      <div
        className="glass-panel"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          padding: 4,
          borderRadius: 11,
        }}
      >
        <button
          onClick={onToggleGuidedMode}
          className={`glass-btn font-mono-code ${guidedMode ? "active" : ""}`}
          style={{
            padding: "5px 8px",
            borderRadius: 8,
            display: "flex",
            alignItems: "center",
            gap: 4,
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: "0.04em",
            whiteSpace: "nowrap",
          }}
          title={
            guidedMode
              ? "Câmera Guiada ATIVA: trava suave em 5 ângulos e 3 estágios centralizados (tecla G para modo Livre)"
              : "Câmera Livre: zoom e órbita manuais (tecla G para reativar travas suaves)"
          }
        >
          {guidedMode ? <Lock size={11.5} /> : <Unlock size={11.5} />}
          {guidedMode ? "Guiada" : "Livre"}
        </button>

        <span
          style={{
            width: 1,
            height: 15,
            background: "var(--hud-border-subtle)",
            margin: "0 1px",
          }}
        />

        <button
          onClick={onZoomOut}
          className="glass-btn"
          style={{ padding: "5px 7px", borderRadius: 8, display: "flex" }}
          title={guidedMode ? "Recuar cenário (-)" : "Afastar (-)"}
        >
          <ZoomOut size={14} />
        </button>
        <span
          className="font-mono-code"
          style={{
            minWidth: 50,
            textAlign: "center",
            fontSize: 10.5,
            fontWeight: 700,
            letterSpacing: guidedMode ? "0.05em" : "0.01em",
            color: "var(--hud-text)",
          }}
          title={guidedMode ? `Estágio ${zoomStage + 1} de 3 (Scroll +/- alterna cenários centralizados)` : "Nível de zoom"}
        >
          <span style={{ display: guidedMode ? "inline" : "none" }}>{STAGE_LABELS[zoomStage]}</span>
          <span ref={zoomLabelRef} style={{ display: guidedMode ? "none" : "inline" }}>
            {initialZoomPct}%
          </span>
        </span>
        <button
          onClick={onZoomIn}
          className="glass-btn"
          style={{ padding: "5px 7px", borderRadius: 8, display: "flex" }}
          title={guidedMode ? "Avançar cenário (+)" : "Aproximar (+)"}
        >
          <ZoomIn size={14} />
        </button>
        <button
          onClick={onOverview}
          className="glass-btn"
          style={{ padding: "5px 7px", borderRadius: 8, display: "flex" }}
          title="Resetar Visão de Prédio (0)"
        >
          <Maximize2 size={14} />
        </button>
      </div>
    </div>
  );
});

export function TeltechTowerView({
  mode,
  visible,
  paused,
  appTheme,
  onEnterInteractive,
  onReturnToHomeSearch,
}: TeltechTowerViewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvas2dRef = useRef<HTMLCanvasElement | null>(null);
  const canvas3dRef = useRef<HTMLCanvasElement | null>(null);
  const zoomLabelRef = useRef<HTMLSpanElement | null>(null);
  const simRef = useRef<TowerSimulation | null>(null);
  const cameraRef = useRef<CameraController | null>(null);
  const renderer2dRef = useRef<TowerRenderer | null>(null);
  const scene3dRef = useRef<TowerScene3D | null>(null);
  const assetsRef = useRef<LoadedAssets>({
    logo: null,
    praticLogo: null,
    praticWordmark: null,
    sprites: {},
    ready: false,
  });

  const modeRef = useRef<TowerViewMode>(mode);
  modeRef.current = mode;
  const visibleRef = useRef<boolean>(visible);
  visibleRef.current = visible;
  const pausedRef = useRef<boolean>(paused);
  pausedRef.current = paused;
  const onEnterInteractiveRef = useRef(onEnterInteractive);
  onEnterInteractiveRef.current = onEnterInteractive;
  const engineReadyRef = useRef<boolean>(false);
  const prevModeRef = useRef<TowerViewMode>(mode);
  const rafControlRef = useRef<{ syncLoop: () => void; resizeNow: () => void } | null>(null);

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(() =>
    mode === "home-search" ? null : "partner-tarcisio"
  );
  const selectedAgentRef = useRef<string | null>(selectedAgentId);
  selectedAgentRef.current = selectedAgentId;

  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>(() =>
    appTheme === "light" ? "day" : "night"
  );
  const timeOfDayRef = useRef<TimeOfDay>(timeOfDay);
  timeOfDayRef.current = timeOfDay;
  const prevAppThemeRef = useRef<"dark" | "light">(appTheme);

  // Sync Tower timeOfDay with NavEasy Dark/Light theme when user toggles NavEasy appearance,
  // while still permitting manual Sunset / Day / Night override inside Tower TopCommandBar.
  useEffect(() => {
    if (prevAppThemeRef.current !== appTheme) {
      prevAppThemeRef.current = appTheme;
      setTimeOfDay(appTheme === "light" ? "day" : "night");
    }
  }, [appTheme]);

  const [hudVisible, setHudVisible] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const headerRef = useRef<HTMLElement | null>(null);
  const [headerHeight, setHeaderHeight] = useState(54);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );
  const [runtimeConfig, setRuntimeConfig] = useState<TowerRuntimeConfig | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeConnectionStatus>(DEFAULT_BRIDGE_STATUS);
  const bridgeOnlineRef = useRef<boolean>(false);
  bridgeOnlineRef.current = bridgeStatus.bridgeOnline;

  const [projectsConfig, setProjectsConfig] = useState<TowerProjectsConfig | null>(null);
  const [liveSessions, setLiveSessions] = useState<LiveSessionRecord[]>([]);
  const [liveMode, setLiveMode] = useState<boolean>(false);
  const userForcedDemoRef = useRef<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    typeof window !== "undefined" ? localStorage.getItem("teltech_sound_enabled") !== "0" : true
  );
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const [projectsModalOpen, setProjectsModalOpen] = useState<boolean>(false);
  const [quickPaletteOpen, setQuickPaletteOpen] = useState<boolean>(false);
  const [transcriptDrawerSessionId, setTranscriptDrawerSessionId] = useState<string | null>(null);
  const [transcriptDrawerEntries, setTranscriptDrawerEntries] = useState<LiveTranscriptEntry[]>([]);
  const modalStateRef = useRef({ projects: false, quick: false, transcript: false });
  modalStateRef.current = {
    projects: projectsModalOpen,
    quick: quickPaletteOpen,
    transcript: transcriptDrawerSessionId !== null,
  };
  const sessionStatusMapRef = useRef(new Map<string, { runState: string; error: string }>());

  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [uiToken, setUiToken] = useState<string>(() =>
    typeof window !== "undefined" ? sessionStorage.getItem("teltech_ui_token") || "" : ""
  );

  // Granular HUD slices so zoom/drag/logs/elevator never trigger whole-HUD re-renders!
  const [cameraUi, setCameraUi] = useState<CameraUiState>({
    mode: "overview",
    focusedFloor: null,
    followAgentId: null,
    tourActive: false,
    is3DActive: false,
    preset: "diorama_left",
    guidedMode: true,
    zoomStage: 0,
  });
  const [elevatorFloor, setElevatorFloor] = useState<number>(PENTHOUSE_FLOOR_INDEX);
  const [agentDots, setAgentDots] = useState<FloorAgentDot[]>([]);
  const [selectedAgentSnap, setSelectedAgentSnap] = useState<AgentEntity | null>(null);
  const [logs, setLogs] = useState<ActivityLogItem[]>([]);

  const hoveredFloorRef = useRef<number | null>(null);
  const lastHoverCheckRef = useRef(0);
  const activePointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchStateRef = useRef<{ dist: number; midX: number; midY: number; accumRatio: number } | null>(null);
  const wheelStateRef = useRef<{ accum: number; lastEventAt: number; cooldownUntil: number }>({
    accum: 0,
    lastEventAt: 0,
    cooldownUntil: 0,
  });
  const dragStateRef = useRef<{
    active: boolean;
    moved: boolean;
    mode: "pan" | "orbit";
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    lastTime: number;
  }>({ active: false, moved: false, mode: "pan", startX: 0, startY: 0, lastX: 0, lastY: 0, lastTime: 0 });

  // Immediately update inspector snapshot whenever the user picks a different agent
  const selectAgent = useCallback((id: string | null) => {
    setSelectedAgentId(id);
    selectedAgentRef.current = id;
    const found = simRef.current?.getAgent(id);
    setSelectedAgentSnap(found ? { ...found } : null);
  }, []);

  // Initialize Simulation, Camera & Unified HD-2D Three.js Engine
  // Deferred by 1 animation frame so initial tab mount / createTab never stalls!
  useEffect(() => {
    let cancelled = false;
    let initRafId = 0;
    let rafId = 0;
    let resizeObserver: ResizeObserver | null = null;
    let scene3d: TowerScene3D | null = null;
    let cleanupVisibility: (() => void) | null = null;
    let cleanupWindowResize: (() => void) | null = null;

    initRafId = requestAnimationFrame(() => {
      if (cancelled) return;

      const stage = stageRef.current;
      const canvas2d = canvas2dRef.current;
      const canvas3d = canvas3dRef.current;
      if (!stage || !canvas2d || !canvas3d) return;

      const sim = new TowerSimulation();
      const camera = new CameraController();
      simRef.current = sim;
      cameraRef.current = camera;

      // Apply initial mode immediately so first rendered frame snaps cleanly with zero camera pop!
      if (modeRef.current === "home-search") {
        sim.pinPartnersAtDesk = true;
        sim.snapPartnersToDesk();
        camera.mode = "home";
      } else {
        sim.pinPartnersAtDesk = false;
      }

      scene3d = new TowerScene3D(canvas3d);
      scene3dRef.current = scene3d;
      sim.enable2DDust = !scene3d.available;

      let ctx2d: CanvasRenderingContext2D | null = null;
      if (scene3d.available) {
        canvas3d.style.opacity = "1";
        canvas3d.style.visibility = "visible";
        canvas2d.style.display = "none";
      } else {
        canvas3d.style.display = "none";
        canvas2d.style.display = "block";
        ctx2d = canvas2d.getContext("2d");
        import("./engine/renderer").then(({ TowerRenderer: FallbackRenderer }) => {
          if (!cancelled) {
            renderer2dRef.current = new FallbackRenderer();
          }
        });
      }

      loadTowerAssets(scene3d.available ? "3d" : "2d").then((loaded) => {
        if (!cancelled) {
          assetsRef.current = loaded;
        }
      });

      let initialized = false;
      let viewportW = Math.max(320, Math.round(stage.getBoundingClientRect().width) || window.innerWidth || 1280);
      let viewportH = Math.max(240, Math.round(stage.getBoundingClientRect().height) || window.innerHeight || 720);

      const handleResize = () => {
        const rect = stage.getBoundingClientRect();
        const nextW = Math.round(rect.width);
        const nextH = Math.round(rect.height);
        if (initialized && (nextW < 32 || nextH < 32)) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        viewportW = Math.max(320, nextW || viewportW);
        viewportH = Math.max(240, nextH || viewportH);
        setViewportWidth((prev) => (prev === viewportW ? prev : viewportW));
        if (scene3d?.available) {
          scene3d.resize(viewportW, viewportH);
        } else if (ctx2d) {
          canvas2d.width = Math.floor(viewportW * dpr);
          canvas2d.height = Math.floor(viewportH * dpr);
          canvas2d.style.width = `${viewportW}px`;
          canvas2d.style.height = `${viewportH}px`;
          ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        camera.setViewport(viewportW, viewportH, !initialized);
        initialized = true;
      };

      handleResize();

      // Pre-build agent atlases and pre-compile all WebGL shaders upfront (zero first-click freezes!)
      if (scene3d.available) {
        scene3d.prewarm(sim);
      }

      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(stage);
      window.addEventListener("resize", handleResize);
      cleanupWindowResize = () => window.removeEventListener("resize", handleResize);

      let lastTs = performance.now();
      let hudAccum = 0;
      let elapsed = 0;

      let lastZoomPct = -1;
      let lastCamKey = "";
      let lastElevFloor = -1;
      let lastFloorSig = "";
      let lastSelKey = "";
      let lastLogId = "";

      const frame = (now: number) => {
        // Zero-GPU pause when hidden, paused by NavEasy WebContentsView, or window minimized
        if (cancelled || !visibleRef.current || pausedRef.current || document.hidden) {
          rafId = 0;
          return;
        }
        rafId = requestAnimationFrame(frame);

        const dt = Math.min(Math.max(0, (now - lastTs) / 1000), 0.05);
        lastTs = now;
        elapsed += dt;

        sim.update(dt, elapsed);
        camera.update(dt, sim.agents, elapsed);

        const isHomeBackdrop = modeRef.current === "home-search";
        const activeSelected = isHomeBackdrop ? null : selectedAgentRef.current;
        const showPills = !isHomeBackdrop;

        if (scene3d?.available) {
          scene3d.render(
            sim,
            camera,
            assetsRef.current,
            elapsed,
            timeOfDayRef.current,
            activeSelected,
            isHomeBackdrop ? null : hoveredFloorRef.current,
            bridgeOnlineRef.current,
            showPills
          );
        } else if (ctx2d && renderer2dRef.current) {
          renderer2dRef.current.render(
            ctx2d,
            viewportW,
            viewportH,
            sim,
            camera,
            assetsRef.current,
            elapsed,
            timeOfDayRef.current,
            activeSelected,
            isHomeBackdrop ? null : hoveredFloorRef.current,
            showPills
          );
        }

        // Skip HUD React syncing during Home Search backdrop (zero unnecessary re-renders!)
        if (isHomeBackdrop) return;

        // Direct DOM update for zoom % -> ZERO React re-renders during smooth scroll/Dolly-Zoom!
        const zoomPct = Math.round(camera.zoom * 100);
        if (zoomPct !== lastZoomPct) {
          lastZoomPct = zoomPct;
          if (zoomLabelRef.current) {
            zoomLabelRef.current.textContent = `${zoomPct}%`;
          }
        }

        // Granular dirty-checked React HUD sync: only update the exact slice that actually changed!
        hudAccum += dt;
        if (hudAccum >= 0.12) {
          hudAccum = 0;

          const is3DActive = camera.blend3D > 0.35;
          const zoomStage = camera.getZoomStage();
          const camKey = `${camera.mode}|${camera.focusedFloor}|${camera.followAgentId}|${camera.tourActive ? 1 : 0}|${is3DActive ? 1 : 0}|${camera.preset}|${camera.guidedMode ? 1 : 0}|${zoomStage}`;
          if (camKey !== lastCamKey) {
            lastCamKey = camKey;
            setCameraUi({
              mode: camera.mode,
              focusedFloor: camera.focusedFloor,
              followAgentId: camera.followAgentId,
              tourActive: camera.tourActive,
              is3DActive,
              preset: camera.preset,
              guidedMode: camera.guidedMode,
              zoomStage,
            });
          }

          if (sim.elevator.currentFloor !== lastElevFloor) {
            lastElevFloor = sim.elevator.currentFloor;
            setElevatorFloor(sim.elevator.currentFloor);
          }

          let floorSig = "";
          for (let i = 0; i < sim.agents.length; i++) {
            const ag = sim.agents[i];
            floorSig += `${ag.id}:${ag.floor}:${ag.isLive ? 1 : 0}|`;
          }
          if (floorSig !== lastFloorSig) {
            lastFloorSig = floorSig;
            setAgentDots(
              sim.agents.map((a) => ({ id: a.id, floor: a.floor, isPartner: a.isPartner, isLive: a.isLive }))
            );
          }

          const sel = sim.getAgent(selectedAgentRef.current);
          const selKey = sel
            ? `${sel.id}|${sel.floor}|${sel.pose}|${sel.targetFloor}|${sel.statusText}|${sel.statusColor}`
            : "";
          if (selKey !== lastSelKey) {
            lastSelKey = selKey;
            setSelectedAgentSnap(sel ? { ...sel } : null);
          }

          const topLogId = sim.logs[0]?.id ?? "";
          if (topLogId !== lastLogId) {
            lastLogId = topLogId;
            setLogs([...sim.logs]);
          }
        }
      };

      const syncLoop = () => {
        if (cancelled) return;
        const shouldRun = visibleRef.current && !pausedRef.current && !document.hidden;
        if (shouldRun && !rafId) {
          lastTs = performance.now();
          rafId = requestAnimationFrame(frame);
        } else if (!shouldRun && rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      };

      document.addEventListener("visibilitychange", syncLoop);
      cleanupVisibility = () => document.removeEventListener("visibilitychange", syncLoop);

      rafControlRef.current = { syncLoop, resizeNow: handleResize };
      engineReadyRef.current = true;
      syncLoop();
    });

    return () => {
      cancelled = true;
      engineReadyRef.current = false;
      rafControlRef.current = null;
      cancelAnimationFrame(initRafId);
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      cleanupWindowResize?.();
      cleanupVisibility?.();
      scene3d?.dispose();
      scene3dRef.current = null;
    };
  }, []);

  // Start/stop rAF cleanly when NavEasy visibility or pause state changes (0 GPU work when hidden)
  useEffect(() => {
    const ctrl = rafControlRef.current;
    if (!ctrl) return;
    if (visible && !paused) {
      ctrl.resizeNow();
    }
    ctrl.syncLoop();
  }, [visible, paused]);

  // Smooth camera + partner transitions between NavEasy Home Search backdrop and Full Interactive Tower
  useEffect(() => {
    if (prevModeRef.current === mode) return;
    prevModeRef.current = mode;

    const sim = simRef.current;
    const cam = cameraRef.current;

    if (mode === "tower-interactive") {
      if (sim) sim.pinPartnersAtDesk = false;
      if (!selectedAgentRef.current) {
        selectAgent("partner-tarcisio");
      }
      if (cam) {
        cam.setTourActive(false);
        cam.goToOverview(false);
      }
      setHudVisible(true);
    } else {
      setProjectsModalOpen(false);
      setQuickPaletteOpen(false);
      setTranscriptDrawerSessionId(null);
      selectAgent(null);
      hoveredFloorRef.current = null;
      if (sim) {
        sim.pinPartnersAtDesk = true;
        sim.snapPartnersToDesk();
      }
      if (cam) {
        cam.setTourActive(false);
        cam.goToPartnersHome(false);
      }
    }
  }, [mode, selectAgent]);

  // Measure header bar height dynamically so sidebars never clip on narrow/wrapped viewports
  const isInteractive = mode === "tower-interactive";
  useEffect(() => {
    const el = headerRef.current;
    if (!el || !hudVisible || !isInteractive) return;
    const measure = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      setHeaderHeight((prev) => (prev === h ? prev : h));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hudVisible, isInteractive]);

  // Keep TowerSimulation liveMode flag aligned with the UI toggle
  useEffect(() => {
    simRef.current?.setLiveMode(liveMode);
  }, [liveMode]);

  // Fetch embedded Hub/Bridge runtime config from NavEasy Electron main process
  useEffect(() => {
    let active = true;
    const api = typeof window !== "undefined" ? window.naveasy : undefined;
    if (!api?.getTowerRuntimeConfig) return;

    api
      .getTowerRuntimeConfig()
      .then((cfg) => {
        if (active && cfg) setRuntimeConfig(cfg);
      })
      .catch(() => {});

    const unsub = api.onTowerStatus?.((cfg) => {
      if (active && cfg) setRuntimeConfig(cfg);
    });

    return () => {
      active = false;
      unsub?.();
    };
  }, []);

  const hubBaseUrl = runtimeConfig?.hubBaseUrl ? runtimeConfig.hubBaseUrl.replace(/\/+$/, "") : "";
  const hubReady = Boolean(runtimeConfig?.hubReady && hubBaseUrl);
  const hubWsUrl =
    runtimeConfig?.hubWsUrl || (hubBaseUrl ? `${hubBaseUrl.replace(/^http/, "ws")}/ws/ui` : "");

  // Real-time WebSocket connection to embedded/configured TelTech Hub (gated on hubReady!)
  useEffect(() => {
    if (!hubReady || !hubBaseUrl || !hubWsUrl) return;

    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer = 0;
    let attempt = 0;

    const authHeaders = (): Record<string, string> =>
      uiToken ? { Authorization: `Bearer ${uiToken}` } : {};

    const connectWs = async () => {
      if (!active) return;

      // Probe state first so we cleanly detect optional UI password auth
      try {
        const probe = await fetch(`${hubBaseUrl}/api/tower/state`, { headers: authHeaders() });
        if (probe.status === 401) {
          if (active) setAuthRequired(true);
          return;
        }
        if (probe.ok) {
          const snap = (await probe.json()) as HubSnapshotPayload;
          if (!active) return;
          setAuthRequired(false);
          setBridgeStatus(snap.bridge);
          setProjectsConfig(snap.projects);
          setLiveSessions(snap.sessions);
          for (const s of snap.sessions) {
            sessionStatusMapRef.current.set(s.id, { runState: s.runState, error: s.error || "" });
          }
          simRef.current?.syncLiveSessions(snap.sessions, false);
          simRef.current?.mergeHubEvents(snap.events);
          if (snap.sessions.length > 0 && !userForcedDemoRef.current) setLiveMode(true);
        }
      } catch {
        // Hub may still be starting; retry cleanly
      }

      if (!active) return;
      let qs = "";
      if (uiToken) {
        try {
          const ticketRes = await fetch(`${hubBaseUrl}/api/tower/ws-ticket`, {
            method: "POST",
            headers: authHeaders(),
          });
          if (ticketRes.ok) {
            const tData = (await ticketRes.json()) as { ok?: boolean; ticket?: string };
            if (tData.ticket) qs = `?ticket=${encodeURIComponent(tData.ticket)}`;
          }
        } catch {
          // Fallback cleanly if offline
        }
        if (!qs) qs = `?token=${encodeURIComponent(uiToken)}`;
      }
      if (!active) return;
      const url = `${hubWsUrl}${qs}`;

      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        attempt = 0;
        if (active) {
          setBridgeStatus((prev) => ({ ...prev, hubConnected: true }));
        }
      };

      ws.onmessage = (ev) => {
        if (!active) return;
        let msg:
          | HubSnapshotPayload
          | { type: "session_upsert"; session: LiveSessionRecord }
          | { type: "session_remove"; sessionId: string }
          | { type: "event"; event: HubActivityEvent };
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }

        if (msg.type === "snapshot") {
          setBridgeStatus({ ...msg.bridge, hubConnected: true });
          setProjectsConfig(msg.projects);
          setLiveSessions(msg.sessions);
          for (const s of msg.sessions) {
            sessionStatusMapRef.current.set(s.id, { runState: s.runState, error: s.error || "" });
          }
          simRef.current?.syncLiveSessions(msg.sessions, false);
          simRef.current?.mergeHubEvents(msg.events);
          if (msg.sessions.length > 0 && !userForcedDemoRef.current) setLiveMode(true);
        } else if (msg.type === "session_upsert") {
          const s = msg.session;
          const prevStatus = sessionStatusMapRef.current.get(s.id);
          const nextErr = s.error || "";
          if (prevStatus) {
            if (nextErr && nextErr !== prevStatus.error) {
              notifyAgentOutcome(soundEnabledRef.current, "error", s.name, nextErr);
            } else if (prevStatus.runState === "RUN_STATE_RUNNING" && s.runState === "RUN_STATE_IDLE" && !nextErr) {
              notifyAgentOutcome(soundEnabledRef.current, "done", s.name, s.statusText || "Tarefa concluída");
            }
          }
          sessionStatusMapRef.current.set(s.id, { runState: s.runState, error: nextErr });

          setLiveSessions((prev) => {
            const idx = prev.findIndex((item) => item.id === s.id);
            if (idx === -1) return [s, ...prev];
            const next = [...prev];
            next[idx] = s;
            return next;
          });
          simRef.current?.upsertLiveSession(s, { animateArrival: true });
          if (!userForcedDemoRef.current) setLiveMode(true);
        } else if (msg.type === "session_remove") {
          sessionStatusMapRef.current.delete(msg.sessionId);
          setLiveSessions((prev) => prev.filter((item) => item.id !== msg.sessionId));
          simRef.current?.removeLiveSession(msg.sessionId);
          if (selectedAgentRef.current === `live:${msg.sessionId}`) {
            selectAgent("partner-tarcisio");
          }
          setTranscriptDrawerSessionId((prev) => (prev === msg.sessionId ? null : prev));
        } else if (msg.type === "event") {
          simRef.current?.pushHubEvent(msg.event);
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setBridgeStatus((prev) => ({ ...prev, hubConnected: false, bridgeOnline: false }));
        scheduleReconnect();
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const scheduleReconnect = () => {
      if (!active) return;
      const delay = Math.min(8000, 1500 * Math.pow(1.5, attempt++));
      reconnectTimer = window.setTimeout(connectWs, delay);
    };

    connectWs();

    return () => {
      active = false;
      window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [uiToken, hubReady, hubBaseUrl, hubWsUrl, selectAgent]);

  // Keyboard Camera Shortcuts + Ctrl+K Quick Command Palette + Modal-aware ESC
  // Active ONLY when Tower is visible, unpaused, and in full interactive mode!
  useEffect(() => {
    if (!visible || paused || mode !== "tower-interactive") return;

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const target = e.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      if (key === "escape") {
        if (modalStateRef.current.quick) {
          setQuickPaletteOpen(false);
          return;
        }
        if (modalStateRef.current.transcript) {
          setTranscriptDrawerSessionId(null);
          return;
        }
        if (modalStateRef.current.projects) {
          setProjectsModalOpen(false);
          return;
        }
      }

      // Never hijack Ctrl+K or single-key shortcuts when typing in NavEasy Omnibox / Inspector / inputs!
      if (isEditable) return;

      if ((e.ctrlKey || e.metaKey) && key === "k") {
        e.preventDefault();
        setQuickPaletteOpen((v) => !v);
        return;
      }

      const cam = cameraRef.current;
      if (!cam) return;

      if (key === "0" || key === "escape") {
        cam.setTourActive(false);
        cam.goToOverview();
      } else if (key >= "1" && key <= "5") {
        cam.setTourActive(false);
        cam.goToFloor(Number(key));
      } else if (key === "l") {
        cam.setTourActive(false);
        cam.goToFloor(0);
      } else if (key === "s") {
        cam.setTourActive(false);
        cam.goToPartnersDesk();
      } else if (key === "q") {
        cam.applyPreset("frontal");
      } else if (key === "w" || key === "r") {
        cam.applyPreset("diorama_left");
      } else if (key === "e") {
        cam.applyPreset("lateral_right");
      } else if (key === "arrowleft") {
        e.preventDefault();
        cam.stepPreset(-1);
      } else if (key === "arrowright") {
        e.preventDefault();
        cam.stepPreset(1);
      } else if (key === "arrowup") {
        e.preventDefault();
        cam.stepFloor(1);
      } else if (key === "arrowdown") {
        e.preventDefault();
        cam.stepFloor(-1);
      } else if (key === "g") {
        cam.setGuidedMode(!cam.guidedMode);
      } else if (key === "t") {
        cam.setTourActive(!cam.tourActive);
      } else if (key === "f" && selectedAgentRef.current) {
        cam.setTourActive(false);
        cam.followAgent(selectedAgentRef.current);
      } else if (key === "h") {
        setHudVisible((v) => !v);
      } else if (key === "+" || key === "=") {
        cam.zoomByStep(1.22);
      } else if (key === "-") {
        cam.zoomByStep(0.82);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visible, paused, mode]);

  const getLocalPoint = useCallback((clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: clientX, y: clientY };
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  const handleStageClick = useCallback(() => {
    if (modeRef.current === "home-search") {
      onEnterInteractiveRef.current();
    }
  }, []);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (modeRef.current !== "tower-interactive") return;
      const cam = cameraRef.current;
      if (!cam) return;

      const { x: localX, y: localY } = getLocalPoint(e.clientX, e.clientY);

      if (!cam.guidedMode) {
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        cam.zoomAtScreenPoint(localX, localY, factor);
        return;
      }

      // Guided Mode: debounced centered stage switching (Prédio <-> Andar 3D <-> Close no Destaque)
      const rawDy =
        e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 300 : e.deltaY;
      if (Math.abs(rawDy) < 1) return;

      const now = performance.now();
      const ws = wheelStateRef.current;
      if (now < ws.cooldownUntil) return;

      if (now - ws.lastEventAt > 180 || ws.accum * rawDy < 0) {
        ws.accum = 0;
      }
      ws.lastEventAt = now;
      ws.accum += rawDy;

      if (Math.abs(ws.accum) >= 24) {
        const dir: 1 | -1 = ws.accum < 0 ? 1 : -1;
        ws.accum = 0;
        ws.cooldownUntil = now + 340;

        let floorHint: number | null = cam.focusedFloor;
        if (cam.getZoomStage() === 0 && dir > 0) {
          const scene3d = scene3dRef.current;
          const ren2d = renderer2dRef.current;
          if (scene3d?.available) {
            floorHint = scene3d.hitTestHoveredFloor(localX, localY);
          } else if (ren2d) {
            const world = cam.screenToWorld(localX, localY);
            floorHint = ren2d.hitTestFloor(world.x, world.y);
          }
          if (floorHint === null) {
            floorHint = cam.nearestFloorToScreenY(localY);
          }
        }

        cam.stepZoomStage(dir, floorHint);
      }
    },
    [getLocalPoint]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (modeRef.current !== "tower-interactive") return;
      if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 2) return;
      const cam = cameraRef.current;
      if (!cam) return;

      const { x: localX, y: localY } = getLocalPoint(e.clientX, e.clientY);

      e.currentTarget.setPointerCapture(e.pointerId);
      activePointersRef.current.set(e.pointerId, { x: localX, y: localY });

      // Multi-touch Pinch-to-Zoom & 2-Finger Pan
      if (activePointersRef.current.size >= 2) {
        const pts = Array.from(activePointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pinchStateRef.current = {
          dist: Math.max(10, dist),
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
          accumRatio: 1,
        };
        dragStateRef.current.active = false;
        dragStateRef.current.moved = true;
        cam.endDrag();
        return;
      }

      const in3D = cam.blend3D >= 0.4 && (scene3dRef.current?.available ?? false);
      const dragMode: "pan" | "orbit" = in3D && e.button === 0 && !e.shiftKey ? "orbit" : "pan";

      dragStateRef.current = {
        active: true,
        moved: false,
        mode: dragMode,
        startX: localX,
        startY: localY,
        lastX: localX,
        lastY: localY,
        lastTime: performance.now(),
      };
      if (stageRef.current) stageRef.current.style.cursor = "grabbing";
      if (dragMode === "orbit") {
        cam.beginOrbitDrag();
      } else {
        cam.startDrag();
      }
    },
    [getLocalPoint]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (modeRef.current !== "tower-interactive") return;
      const cam = cameraRef.current;
      const scene3d = scene3dRef.current;
      const ren2d = renderer2dRef.current;
      if (!cam) return;

      const { x: localX, y: localY } = getLocalPoint(e.clientX, e.clientY);

      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, { x: localX, y: localY });
      }

      // Handle active 2-finger pinch-zoom + midpoint pan
      if (activePointersRef.current.size >= 2) {
        const pts = Array.from(activePointersRef.current.values());
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const prev = pinchStateRef.current;
        if (prev) {
          const ratio = dist / prev.dist;
          if (cam.guidedMode) {
            const nextAccum = prev.accumRatio * ratio;
            if (nextAccum >= 1.24) {
              const floorHint =
                cam.getZoomStage() === 0
                  ? scene3d?.available
                    ? scene3d.hitTestHoveredFloor(midX, midY) ?? cam.nearestFloorToScreenY(midY)
                    : cam.nearestFloorToScreenY(midY)
                  : cam.focusedFloor;
              cam.stepZoomStage(1, floorHint);
              pinchStateRef.current = { dist, midX, midY, accumRatio: 1 };
              return;
            } else if (nextAccum <= 0.8) {
              cam.stepZoomStage(-1);
              pinchStateRef.current = { dist, midX, midY, accumRatio: 1 };
              return;
            }
            pinchStateRef.current = { dist, midX, midY, accumRatio: nextAccum };
            return;
          }

          if (Math.abs(ratio - 1) > 0.004) {
            cam.zoomAtScreenPoint(midX, midY, ratio);
          }
          const dx = midX - prev.midX;
          const dy = midY - prev.midY;
          if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
            cam.dragBy(dx, dy, 0.016);
          }
        }
        pinchStateRef.current = { dist, midX, midY, accumRatio: prev?.accumRatio ?? 1 };
        return;
      }

      const drag = dragStateRef.current;
      if (drag.active) {
        const dx = localX - drag.lastX;
        const dy = localY - drag.lastY;
        if (Math.abs(localX - drag.startX) > 4 || Math.abs(localY - drag.startY) > 4) {
          drag.moved = true;
        }
        const now = performance.now();
        const dt = (now - drag.lastTime) / 1000;
        if (drag.mode === "orbit") {
          cam.orbitBy(dx, dy);
        } else {
          cam.dragBy(dx, dy, dt);
        }
        drag.lastX = localX;
        drag.lastY = localY;
        drag.lastTime = now;
      } else if (cam.blend3D < 0.4) {
        const now = performance.now();
        if (now - lastHoverCheckRef.current >= 50) {
          lastHoverCheckRef.current = now;
          if (scene3d?.available) {
            hoveredFloorRef.current = scene3d.hitTestHoveredFloor(localX, localY);
          } else if (ren2d) {
            const world = cam.screenToWorld(localX, localY);
            hoveredFloorRef.current = ren2d.hitTestFloor(world.x, world.y);
          }
        }
      } else {
        hoveredFloorRef.current = null;
      }
    },
    [getLocalPoint]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (modeRef.current !== "tower-interactive") return;
      activePointersRef.current.delete(e.pointerId);
      if (activePointersRef.current.size < 2) {
        pinchStateRef.current = null;
      }

      const drag = dragStateRef.current;
      if (!drag.active) return;
      drag.active = false;
      if (stageRef.current) stageRef.current.style.cursor = "grab";

      const cam = cameraRef.current;
      const scene3d = scene3dRef.current;
      const ren2d = renderer2dRef.current;
      const sim = simRef.current;
      const { x: localX, y: localY } = getLocalPoint(e.clientX, e.clientY);
      const totalDx = localX - drag.startX;
      const totalDy = localY - drag.startY;

      if (drag.moved) {
        if (drag.mode === "orbit") {
          cam?.endOrbitDrag(totalDx, totalDy);
        } else {
          cam?.endDrag(totalDx, totalDy);
        }
        return;
      }

      if (drag.mode === "orbit") {
        if (cam) cam.isOrbiting = false;
      } else {
        cam?.endDrag(0, 0);
      }
      if (!cam || !sim) return;

      if (scene3d?.available) {
        const in3D = cam.blend3D >= 0.4;
        const hit = scene3d.hitTestScene(localX, localY, sim.agents, in3D);
        if (!hit) return;

        if (hit.kind === "agent") {
          selectAgent(hit.agent.id);
          setRightOpen(true);
          return;
        }

        if (!in3D) {
          const targetFloor = hit.floorIndex;
          cam.setTourActive(false);
          cam.goToFloor(targetFloor);
          return;
        }

        if (hit.kind === "prop") {
          cam.focusProp3D(hit.floorIndex, hit.worldX, hit.worldY, hit.focusZ, hit.yawHint);
          sim.pushLog(hit.floorIndex, "Câmera 3D", `Foco em ${hit.label}`, getFloor(hit.floorIndex).accent);
          return;
        }

        if (hit.kind === "floorPoint") {
          const currentSel = selectedAgentRef.current;
          const agentToMove =
            currentSel && sim.getAgent(currentSel) ? currentSel : "partner-tarcisio";
          if (cam.focusedFloor === null || hit.floorIndex !== cam.focusedFloor) {
            cam.setTourActive(false);
            cam.goToFloor(hit.floorIndex, true);
          } else {
            sim.commandAgentToPoint(agentToMove, hit.floorIndex, hit.worldX, hit.normZ);
          }
          return;
        }

        if (hit.kind === "floorBand") {
          if (hit.floorIndex !== cam.focusedFloor || cam.mode === "free") {
            cam.setTourActive(false);
            cam.goToFloor(hit.floorIndex, true);
          }
        }
        return;
      }

      if (ren2d) {
        const world = cam.screenToWorld(localX, localY);
        const hitAgent = ren2d.hitTestAgent(world.x, world.y, sim.agents);
        if (hitAgent) {
          selectAgent(hitAgent.id);
          setRightOpen(true);
        } else {
          const hitFloor = ren2d.hitTestFloor(world.x, world.y);
          if (hitFloor !== null && (cam.mode === "overview" || hitFloor !== cam.focusedFloor)) {
            cam.setTourActive(false);
            cam.goToFloor(hitFloor);
          }
        }
      }
    },
    [getLocalPoint, selectAgent]
  );

  const handlePointerCancel = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }
    const drag = dragStateRef.current;
    drag.active = false;
    if (stageRef.current) {
      stageRef.current.style.cursor = modeRef.current === "home-search" ? "pointer" : "grab";
    }
    if (drag.mode === "orbit") {
      cameraRef.current?.endOrbitDrag(0, 0);
    } else {
      cameraRef.current?.endDrag(0, 0);
    }
  }, []);

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (modeRef.current !== "tower-interactive") return;
      const cam = cameraRef.current;
      const scene3d = scene3dRef.current;
      const sim = simRef.current;
      if (!cam || !sim) return;

      const { x: localX, y: localY } = getLocalPoint(e.clientX, e.clientY);

      cam.setTourActive(false);

      if (scene3d?.available) {
        const hit = scene3d.hitTestScene(localX, localY, sim.agents, cam.blend3D >= 0.4);
        if (!hit) {
          cam.goToOverview();
          return;
        }
        if (hit.kind === "agent") {
          selectAgent(hit.agent.id);
          cam.followAgent(hit.agent.id);
          return;
        }
        if (hit.kind === "prop") {
          cam.focusProp3D(hit.floorIndex, hit.worldX, hit.worldY, hit.focusZ, hit.yawHint);
          return;
        }
        cam.goToFloorCloseup(hit.floorIndex, false);
      }
    },
    [getLocalPoint, selectAgent]
  );

  // Stable HUD callbacks (preserve memoization across all HUD panels!)
  const handleOverview = useCallback(() => {
    cameraRef.current?.setTourActive(false);
    cameraRef.current?.goToOverview();
  }, []);

  const handlePartnersDesk = useCallback(() => {
    cameraRef.current?.setTourActive(false);
    cameraRef.current?.goToPartnersDesk();
  }, []);

  const handleToggleTour = useCallback(() => {
    const cam = cameraRef.current;
    if (cam) cam.setTourActive(!cam.tourActive);
  }, []);

  const handleTriggerSprint = useCallback(() => {
    simRef.current?.triggerTowerSprint();
  }, []);

  const handleHideHud = useCallback(() => setHudVisible(false), []);
  const handleToggleRightOpen = useCallback(() => setRightOpen((v) => !v), []);

  const handleApplyPreset = useCallback((presetId: CameraPreset) => {
    cameraRef.current?.applyPreset(presetId);
  }, []);

  const handleToggleStage = useCallback(() => {
    const cam = cameraRef.current;
    if (!cam) return;
    cam.setTourActive(false);
    const floorIdx = cam.focusedFloor ?? PENTHOUSE_FLOOR_INDEX;
    if (cam.getZoomStage() === 2) {
      cam.goToFloor(floorIdx, true);
    } else {
      cam.goToFloorCloseup(floorIdx, false);
    }
  }, []);

  const handleToggleGuidedMode = useCallback(() => {
    const cam = cameraRef.current;
    if (!cam) return;
    cam.setGuidedMode(!cam.guidedMode);
  }, []);

  const handleSelectFloor = useCallback((floorIndex: number, isActive: boolean) => {
    const cam = cameraRef.current;
    if (!cam) return;
    cam.setTourActive(false);
    if (isActive && cam.getZoomStage() === 1) {
      cam.goToFloorCloseup(floorIndex, false);
    } else {
      cam.goToFloor(floorIndex);
    }
  }, []);

  const handleFollowPartner = useCallback(
    (pid: "partner-tarcisio" | "partner-lucas") => {
      selectAgent(pid);
      setRightOpen(true);
      cameraRef.current?.setTourActive(false);
      cameraRef.current?.followAgent(pid);
    },
    [selectAgent]
  );

  const handleToggleFollowAgent = useCallback((agent: AgentEntity) => {
    const cam = cameraRef.current;
    if (!cam) return;
    cam.setTourActive(false);
    if (cam.followAgentId === agent.id) {
      cam.goToFloor(agent.floor);
    } else {
      cam.followAgent(agent.id);
    }
  }, []);

  const handleSetAgentPose = useCallback((agentId: string, pose: AgentPose) => {
    simRef.current?.setAgentPose(agentId, pose);
  }, []);

  const handleSendAgentToFloor = useCallback((agentId: string, floorIndex: number) => {
    simRef.current?.commandAgentToFloor(agentId, floorIndex);
    cameraRef.current?.setTourActive(false);
    cameraRef.current?.followAgent(agentId);
  }, []);

  const handleSummonPartners = useCallback(() => {
    simRef.current?.summonPartnersToDesk();
    cameraRef.current?.setTourActive(false);
    cameraRef.current?.goToPartnersDesk();
  }, []);

  const handleZoomOut = useCallback(() => cameraRef.current?.zoomByStep(0.8), []);
  const handleZoomIn = useCallback(() => cameraRef.current?.zoomByStep(1.25), []);

  const handleOpenProjects = useCallback(() => setProjectsModalOpen(true), []);
  const handleCloseProjects = useCallback(() => setProjectsModalOpen(false), []);
  const handleOpenQuickPalette = useCallback(() => setQuickPaletteOpen(true), []);
  const handleCloseQuickPalette = useCallback(() => setQuickPaletteOpen(false), []);
  const handleCloseTranscriptDrawer = useCallback(() => setTranscriptDrawerSessionId(null), []);
  const handleToggleLiveMode = useCallback(() => {
    setLiveMode((prev) => {
      const next = !prev;
      userForcedDemoRef.current = !next;
      return next;
    });
  }, []);
  const handleToggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      localStorage.setItem("teltech_sound_enabled", next ? "1" : "0");
      if (next) requestBrowserNotificationPermission();
      return next;
    });
  }, []);
  const handleJumpToFloor = useCallback((floorIndex: number) => {
    cameraRef.current?.setTourActive(false);
    cameraRef.current?.goToFloor(floorIndex);
  }, []);

  const apiHeaders = useCallback(
    (): Record<string, string> => ({
      "Content-Type": "application/json",
      ...(uiToken ? { Authorization: `Bearer ${uiToken}` } : {}),
    }),
    [uiToken]
  );

  const apiUrl = useCallback(
    (endpoint: string) => (hubBaseUrl ? `${hubBaseUrl}${endpoint}` : ""),
    [hubBaseUrl]
  );

  const handleUiLogin = useCallback(
    async (password: string) => {
      const url = apiUrl("/api/tower/auth");
      if (!url) return { ok: false, error: "Hub local ainda está iniciando." };
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        });
        const data = (await res.json()) as { ok: boolean; token?: string; error?: string };
        if (data.ok) {
          if (data.token) {
            sessionStorage.setItem("teltech_ui_token", data.token);
            setUiToken(data.token);
          }
          setAuthRequired(false);
          return { ok: true };
        }
        return { ok: false, error: data.error };
      } catch {
        return { ok: false, error: "Erro ao conectar ao Hub." };
      }
    },
    [apiUrl]
  );

  const handleSaveProjects = useCallback(
    async (next: TowerProjectsConfig): Promise<boolean> => {
      const url = apiUrl("/api/tower/projects");
      if (!url) return false;
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify(next),
        });
        if (!res.ok) return false;
        const data = (await res.json()) as { ok: boolean; projects?: TowerProjectsConfig };
        if (data.projects) setProjectsConfig(data.projects);
        return Boolean(data.ok);
      } catch {
        return false;
      }
    },
    [apiHeaders, apiUrl]
  );

  const handleSelectSessionAgent = useCallback(
    (sessionId: string, floorIndex: number) => {
      const agentId = `live:${sessionId}`;
      selectAgent(agentId);
      setRightOpen(true);
      cameraRef.current?.setTourActive(false);
      if (simRef.current?.getAgent(agentId)) {
        cameraRef.current?.followAgent(agentId);
      } else {
        cameraRef.current?.goToFloor(floorIndex);
      }
    },
    [selectAgent]
  );

  const handleDispatchCommand = useCallback(
    async (payload: {
      floorIndex: number;
      prompt: string;
      title?: string;
      sessionId?: string;
      machineName?: string;
    }) => {
      const url = apiUrl("/api/tower/command");
      if (!url) {
        return { ok: false, error: "Hub local offline ou inicializando." };
      }
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as { ok: boolean; error?: string; sessionId?: string };
        if (data.ok && data.sessionId) {
          userForcedDemoRef.current = false;
          setLiveMode(true);
          cameraRef.current?.setTourActive(false);
          cameraRef.current?.goToFloor(payload.floorIndex);
        }
        return data;
      } catch {
        return { ok: false, error: "Hub local offline ou inacessível." };
      }
    },
    [apiHeaders, apiUrl]
  );

  const handleCancelSession = useCallback(
    async (sessionId: string): Promise<{ ok: boolean; error?: string }> => {
      const url = apiUrl(`/api/tower/cancel/${encodeURIComponent(sessionId)}`);
      if (!url) return { ok: false, error: "Hub local offline." };
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: apiHeaders(),
        });
        return (await res.json()) as { ok: boolean; error?: string };
      } catch {
        return { ok: false, error: "Erro ao enviar cancelamento para o PC." };
      }
    },
    [apiHeaders, apiUrl]
  );

  const handleValidatePaths = useCallback(
    async (paths: string[]): Promise<PathValidationItem[]> => {
      const url = apiUrl("/api/tower/validate-paths");
      if (!url) return [];
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({ paths }),
        });
        if (!res.ok) return [];
        const data = (await res.json()) as { ok: boolean; results?: PathValidationItem[] };
        return data.results ?? [];
      } catch {
        return [];
      }
    },
    [apiHeaders, apiUrl]
  );

  const handleOpenTranscriptDrawer = useCallback(
    (session: LiveSessionRecord, entries: LiveTranscriptEntry[]) => {
      setTranscriptDrawerSessionId(session.id);
      setTranscriptDrawerEntries(entries.length > 0 ? entries : session.recentEvents || []);
    },
    []
  );

  const handleTriggerTestHook = useCallback(
    async (floorIndex: number) => {
      const url = apiUrl("/api/tower/test-event");
      if (!url) return;
      try {
        await fetch(url, {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({ floorIndex }),
        });
        userForcedDemoRef.current = false;
        setLiveMode(true);
        cameraRef.current?.setTourActive(false);
        cameraRef.current?.goToFloor(floorIndex);
      } catch {
        // ignore when Hub offline
      }
    },
    [apiHeaders, apiUrl]
  );

  const handleDismissSession = useCallback(
    async (sessionId: string) => {
      const url = apiUrl(`/api/tower/sessions/${encodeURIComponent(sessionId)}`);
      if (!url) return;
      try {
        await fetch(url, {
          method: "DELETE",
          headers: apiHeaders(),
        });
      } catch {
        // ignore
      }
    },
    [apiHeaders, apiUrl]
  );

  const handleFetchTranscript = useCallback(
    async (sessionId: string): Promise<LiveTranscriptEntry[]> => {
      const url = apiUrl(`/api/tower/transcript/${encodeURIComponent(sessionId)}`);
      if (!url) return [];
      try {
        const res = await fetch(url, {
          headers: apiHeaders(),
        });
        if (!res.ok) return [];
        const data = (await res.json()) as { ok: boolean; entries?: LiveTranscriptEntry[] };
        return data.entries ?? [];
      } catch {
        return [];
      }
    },
    [apiHeaders, apiUrl]
  );

  const handleInstallHooks = useCallback(async (): Promise<TowerHookInstallResult | null> => {
    const api = typeof window !== "undefined" ? window.naveasy : undefined;
    if (!api?.installTowerHooks) return null;
    const res = await api.installTowerHooks();
    if (api.getTowerRuntimeConfig) {
      api.getTowerRuntimeConfig().then((cfg) => cfg && setRuntimeConfig(cfg)).catch(() => {});
    }
    return res;
  }, []);

  const handleUninstallHooks = useCallback(async (): Promise<TowerHookInstallResult | null> => {
    const api = typeof window !== "undefined" ? window.naveasy : undefined;
    if (!api?.uninstallTowerHooks) return null;
    const res = await api.uninstallTowerHooks();
    if (api.getTowerRuntimeConfig) {
      api.getTowerRuntimeConfig().then((cfg) => cfg && setRuntimeConfig(cfg)).catch(() => {});
    }
    return res;
  }, []);

  const transcriptDrawerSession = transcriptDrawerSessionId
    ? liveSessions.find((s) => s.id === transcriptDrawerSessionId) ?? null
    : null;

  // Keep expanded Transcript Drawer synchronized with live session updates!
  useEffect(() => {
    let active = true;
    if (!transcriptDrawerSession) return;
    if (transcriptDrawerSession.recentEvents?.length) {
      setTranscriptDrawerEntries(transcriptDrawerSession.recentEvents);
    }
    handleFetchTranscript(transcriptDrawerSession.id).then((entries) => {
      if (active && entries.length > 0) setTranscriptDrawerEntries(entries);
    });
    return () => {
      active = false;
    };
  }, [transcriptDrawerSession?.id, transcriptDrawerSession?.updatedAt, handleFetchTranscript]);

  const sidebarTop = 14 + headerHeight + 12;
  const compactViewport = viewportWidth < 1140;
  const isLightHud = timeOfDay === "day";
  const initialZoomPct = Math.round((cameraRef.current?.zoom ?? 0.44) * 100);
  const canManageHooks = typeof window !== "undefined" && Boolean(window.naveasy?.installTowerHooks);

  return (
    <div
      data-hud-theme={isLightHud ? "light" : "dark"}
      data-tower-view-mode={mode}
      className="teltech-tower-root relative h-full w-full overflow-hidden select-none"
      style={{
        isolation: "isolate",
        zIndex: 1,
        visibility: visible ? "visible" : "hidden",
        pointerEvents: visible ? "auto" : "none",
      }}
    >
      {/* Single Unified HD-2D Stage (Telephoto Building Elevation <-> Deep 3D Sector Diorama) */}
      <div
        ref={stageRef}
        data-tower-stage="true"
        onClick={handleStageClick}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(e) => {
          if (modeRef.current === "tower-interactive") e.preventDefault();
        }}
        style={{
          position: "relative",
          width: "100%",
          height: "100%",
          cursor: isInteractive ? "grab" : "pointer",
          touchAction: "none",
          contain: "strict",
        }}
      >
        <canvas
          ref={canvas2dRef}
          style={{ position: "absolute", inset: 0, display: "none", width: "100%", height: "100%" }}
        />
        <canvas
          ref={canvas3dRef}
          style={{
            position: "absolute",
            inset: 0,
            display: "block",
            width: "100%",
            height: "100%",
            pointerEvents: "none",
          }}
        />
      </div>

      {/* Minimal Floating Show-HUD Toggle when Cinema Mode is active (interactive mode only) */}
      {isInteractive && !hudVisible && (
        <button
          onClick={() => setHudVisible(true)}
          className="glass-panel glass-btn"
          style={{
            position: "absolute",
            top: 14,
            right: 14,
            padding: "8px 14px",
            borderRadius: 999,
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 12,
            fontWeight: 600,
            zIndex: 40,
          }}
        >
          <Eye size={14} /> Mostrar HUD (H)
        </button>
      )}

      {isInteractive && hudVisible && (
        <>
          <TopCommandBar
            headerRef={headerRef}
            cameraUi={cameraUi}
            bridgeStatus={bridgeStatus}
            liveSessionsCount={liveSessions.length}
            liveMode={liveMode}
            soundEnabled={soundEnabled}
            timeOfDay={timeOfDay}
            onReturnToHomeSearch={onReturnToHomeSearch}
            onOverview={handleOverview}
            onPartnersDesk={handlePartnersDesk}
            onToggleTour={handleToggleTour}
            onTriggerSprint={handleTriggerSprint}
            onOpenProjects={handleOpenProjects}
            onOpenQuickPalette={handleOpenQuickPalette}
            onToggleLiveMode={handleToggleLiveMode}
            onToggleSound={handleToggleSound}
            onSetTimeOfDay={setTimeOfDay}
            onHideHud={handleHideHud}
          />

          {cameraUi.is3DActive && (
            <CameraPresetsBar
              focusedFloor={cameraUi.focusedFloor}
              preset={cameraUi.preset}
              zoomStage={cameraUi.zoomStage}
              compactViewport={compactViewport}
              isLightHud={isLightHud}
              onApplyPreset={handleApplyPreset}
              onToggleStage={handleToggleStage}
              onOverview={handleOverview}
            />
          )}

          <LeftFloorSidebar
            sidebarTop={sidebarTop}
            compactViewport={compactViewport}
            isLightHud={isLightHud}
            elevatorFloor={elevatorFloor}
            focusedFloor={cameraUi.focusedFloor}
            followAgentId={cameraUi.followAgentId}
            agentDots={agentDots}
            onSelectFloor={handleSelectFloor}
            onFollowPartner={handleFollowPartner}
          />

          <RightInspectorPanel
            sidebarTop={sidebarTop}
            compactViewport={compactViewport}
            isLightHud={isLightHud}
            rightOpen={rightOpen}
            selectedAgent={selectedAgentSnap}
            focusedFloor={cameraUi.focusedFloor}
            followAgentId={cameraUi.followAgentId}
            logs={logs}
            bridgeStatus={bridgeStatus}
            liveSessions={liveSessions}
            onToggleRightOpen={handleToggleRightOpen}
            onToggleFollowAgent={handleToggleFollowAgent}
            onSetAgentPose={handleSetAgentPose}
            onSendAgentToFloor={handleSendAgentToFloor}
            onSummonPartners={handleSummonPartners}
            onSelectSessionAgent={handleSelectSessionAgent}
            onDispatchCommand={handleDispatchCommand}
            onCancelSession={handleCancelSession}
            onOpenTranscriptDrawer={handleOpenTranscriptDrawer}
            onTriggerTestHook={handleTriggerTestHook}
            onDismissSession={handleDismissSession}
            onFetchTranscript={handleFetchTranscript}
          />

          <BottomZoomControls
            viewportWidth={viewportWidth}
            is3DActive={cameraUi.is3DActive}
            guidedMode={cameraUi.guidedMode}
            zoomStage={cameraUi.zoomStage}
            initialZoomPct={initialZoomPct}
            zoomLabelRef={zoomLabelRef}
            onZoomOut={handleZoomOut}
            onZoomIn={handleZoomIn}
            onOverview={handleOverview}
            onToggleGuidedMode={handleToggleGuidedMode}
          />
        </>
      )}

      {isInteractive && (
        <>
          <ProjectsConfigModal
            open={projectsModalOpen}
            projects={projectsConfig}
            bridge={bridgeStatus}
            hubBaseUrl={hubBaseUrl}
            runtimeConfig={runtimeConfig}
            onInstallHooks={canManageHooks ? handleInstallHooks : undefined}
            onUninstallHooks={canManageHooks ? handleUninstallHooks : undefined}
            onClose={handleCloseProjects}
            onSave={handleSaveProjects}
            onValidatePaths={handleValidatePaths}
          />

          <TranscriptDrawerModal
            open={transcriptDrawerSession !== null}
            session={transcriptDrawerSession}
            entries={transcriptDrawerEntries}
            onClose={handleCloseTranscriptDrawer}
            onDispatchReply={handleDispatchCommand}
            onCancelSession={handleCancelSession}
          />

          <QuickCommandModal
            open={quickPaletteOpen}
            liveSessions={liveSessions}
            liveMode={liveMode}
            onClose={handleCloseQuickPalette}
            onSelectFloor={handleJumpToFloor}
            onSelectSession={handleSelectSessionAgent}
            onFollowPartner={handleFollowPartner}
            onPartnersDesk={handlePartnersDesk}
            onOverview={handleOverview}
            onToggleTour={handleToggleTour}
            onTriggerSprint={handleTriggerSprint}
            onOpenProjects={handleOpenProjects}
            onToggleLiveMode={handleToggleLiveMode}
          />

          <AuthGateModal open={authRequired} onLogin={handleUiLogin} />
        </>
      )}
    </div>
  );
}

export default TeltechTowerView;
