import {
  ELEVATOR_CENTER_X,
  ELEVATOR_WAIT_X,
  ELEVATOR_WAIT_Z,
  FLOORS,
  FLOOR_WORKSTATION_SLOTS,
  LUCAS_DESK_X,
  PARTNERS_DESK_NORM_Z,
  PENTHOUSE_FLOOR_INDEX,
  PENTHOUSE_SPOTS,
  PROJECT_FLOOR_MAX,
  PROJECT_FLOOR_MIN,
  SCALE_3D,
  TARCISIO_DESK_X,
  WALK_MAX_X,
  WALK_MIN_X,
  Z_WALK_SCALE_3D,
  buildProceduralAppearanceForFloor,
  getFloor,
} from "./buildingConfig";
import type { HubActivityEvent, LiveSessionRecord } from "./liveTypes";
import {
  AGENT_COLLISION_RADIUS,
  PET_COLLISION_RADIUS,
  computeFloorPath,
  findNearestWalkablePoint,
  from3DToNormZ,
  from3DToWorldX,
  normTo3DZ,
  resolveFurnitureCollision,
  resolveFurnitureCollisionInto,
  worldTo3DX,
} from "./collision";
import type {
  ActivityLogItem,
  AgentEntity,
  AgentPose,
  DataPulse,
  DustPuff,
  ElevatorState,
  PetMascotEntity,
  WalkMarker3D,
} from "./types";

const PARTNER_TASKS: Record<number, string[]> = {
  5: [
    "Revisando roadmap TelTech",
    "Planejando arquitetura dos 4 projetos",
    "Alinhando sprint de produção",
    "Validando métricas da torre",
    "Aprovando deploy dos sistemas",
  ],
  4: ["Revisando PRATIC PET", "Validando agenda Banho & Tosa", "Testando fluxo clínica pet"],
  3: ["Revisando PDV ADEGA", "Validando estoque de bebidas", "Conferindo combos do caixa"],
  2: ["Revisando PDV LOJISTA", "Testando emissão NFC-e varejo", "Validando grade de produtos"],
  1: ["Monitorando SHARK SYSTEM", "Auditando motores de automação", "Verificando APIs do core"],
  0: ["Recebendo parceiros no Lobby", "Check-in na TelTech Tower"],
};

const FLOOR_AGENT_TASKS: Record<number, { working: string[]; thinking: string[]; idle: string[] }> = {
  4: {
    working: ["Agendando banho & tosa", "Atualizando ficha do pet", "Finalizando venda pet shop"],
    thinking: ["Revisando lembretes vacina", "Calculando recorrência pet"],
    idle: ["Agenda pet sincronizada", "PRATIC PET online"],
  },
  3: {
    working: ["Registrando venda combo", "Bipando bebidas no caixa", "Atualizando estoque gelado"],
    thinking: ["Calculando giro adega", "Checando margem packs"],
    idle: ["Caixa rápido pronto", "PDV ADEGA online"],
  },
  2: {
    working: ["Emitindo NFC-e varejo", "Sincronizando grade SKU", "Processando venda balcão"],
    thinking: ["Analisando ticket médio", "Conferindo inventário loja"],
    idle: ["Frente de loja estável", "PDV LOJISTA online"],
  },
  1: {
    working: ["Executando motor Shark", "Sincronizando APIs ERP", "Processando webhooks Hub"],
    thinking: ["Otimizando latência 12ms", "Auditando telemetria core"],
    idle: ["Cluster Shark pronto", "SHARK SYSTEM online"],
  },
};

function nowTimeStr(): string {
  const d = new Date();
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export class TowerSimulation {
  agents: AgentEntity[] = [];
  petMascot!: PetMascotEntity;
  walkMarkers: WalkMarker3D[] = [];
  elevator: ElevatorState;
  pulses: DataPulse[] = [];
  dust: DustPuff[] = [];
  logs: ActivityLogItem[] = [];
  /** Only enabled when running the 2D Canvas fallback (scene3d does not render 2D footstep dust puffs) */
  enable2DDust = false;
  /** When true, hides placeholder demo specialists so floors show ONLY real Antigravity conversations (+ partners) */
  liveMode = false;
  /** When true (NavEasy Home Search backdrop), keeps Tarcísio & Lucas seated cleanly at their Penthouse desk */
  public pinPartnersAtDesk = false;

  private agentById = new Map<string, AgentEntity>();
  private arrivalFacing = new Map<string, boolean>();
  private demoTemplates: AgentEntity[] = [];
  private seenHubEventIds = new Set<string>();
  private collisionScratchA = { x: 0, z: 0 };
  private collisionScratchB = { x: 0, z: 0 };
  private stepResultScratch: { x: number; z: number; facingLeft: boolean | null; arrived: boolean } = {
    x: 0,
    z: 0,
    facingLeft: null,
    arrived: true,
  };
  private pulseSeq = 1;
  private logSeq = 1;
  private markerSeq = 1;
  private dustAccum = 0;

  constructor() {
    const penthouse = getFloor(PENTHOUSE_FLOOR_INDEX);
    this.elevator = {
      currentY: penthouse.floorY,
      targetFloor: PENTHOUSE_FLOOR_INDEX,
      currentFloor: PENTHOUSE_FLOOR_INDEX,
      doorOpen: 0,
      state: "idle",
      stateTimer: 0,
      queue: [],
      riderIds: [],
    };

    this.initAgents();
    this.initPetMascot();
    this.pushLog(
      PENTHOUSE_FLOOR_INDEX,
      "Teltech Personnalité",
      "Sede T & L Tecnologia online · PRATIC PET, PDV ADEGA, PDV LOJISTA & SHARK SYSTEM",
      "#FFFFFF"
    );
  }

  private initPetMascot() {
    const f4 = getFloor(4);
    const safeStart = findNearestWalkablePoint(4, 690, 0.34, PET_COLLISION_RADIUS, true);
    this.petMascot = {
      name: "Bolinha",
      floor: 4,
      x: safeStart.x,
      y: f4.floorY,
      z: safeStart.z,
      targetX: safeStart.x,
      targetZ: safeStart.z,
      waypoints: [],
      facingLeft: false,
      state: "happy",
      nextDecisionAt: 3.5,
    };
  }

  private initAgents() {
    const f5 = getFloor(5);
    const f4 = getFloor(4);
    const f3 = getFloor(3);
    const f2 = getFloor(2);
    const f1 = getFloor(1);

    // Home coordinates carefully placed cleanly OUTSIDE desk/furniture colliders!
    // Partners sit cleanly BEHIND the Shared Executive Desk (z3d = -1.78 vs desk back edge -1.36)
    // Specialists sit cleanly in FRONT of their workstation desks (in the chair seat zone!)
    this.agents = [
      // === FLOOR 5: SÓCIOS NA COBERTURA (SENTADOS NAS CADEIRAS EXECUTIVAS ATRÁS DA MESA COMPARTILHADA!) ===
      {
        id: "partner-tarcisio",
        name: "Tarcísio",
        role: "Sócio · Estratégia & Negócios",
        isPartner: true,
        spriteKey: "tarcisio",
        homeFloor: PENTHOUSE_FLOOR_INDEX,
        homeX: TARCISIO_DESK_X,
        homeZ: PARTNERS_DESK_NORM_Z,
        floor: PENTHOUSE_FLOOR_INDEX,
        x: TARCISIO_DESK_X,
        y: f5.floorY,
        z: PARTNERS_DESK_NORM_Z,
        targetFloor: PENTHOUSE_FLOOR_INDEX,
        targetX: TARCISIO_DESK_X,
        targetZ: PARTNERS_DESK_NORM_Z,
        waypoints: [],
        facingLeft: false,
        pose: "working",
        desiredPose: "working",
        statusText: "Orquestrando projetos TelTech",
        statusColor: "#FFFFFF",
        travelPhase: "none",
        nextDecisionAt: 15,
        animOffset: 0.0,
      },
      {
        id: "partner-lucas",
        name: "Lucas",
        role: "Sócio · Engenharia & IA",
        isPartner: true,
        spriteKey: "lucas",
        homeFloor: PENTHOUSE_FLOOR_INDEX,
        homeX: LUCAS_DESK_X,
        homeZ: PARTNERS_DESK_NORM_Z,
        floor: PENTHOUSE_FLOOR_INDEX,
        x: LUCAS_DESK_X,
        y: f5.floorY,
        z: PARTNERS_DESK_NORM_Z,
        targetFloor: PENTHOUSE_FLOOR_INDEX,
        targetX: LUCAS_DESK_X,
        targetZ: PARTNERS_DESK_NORM_Z,
        waypoints: [],
        facingLeft: true,
        pose: "working",
        desiredPose: "working",
        statusText: "Revisando sprint dos produtos",
        statusColor: "#E5E5E5",
        travelPhase: "none",
        nextDecisionAt: 20,
        animOffset: 0.42,
      },

      // === FLOOR 4: PRATIC PET ===
      {
        id: "agent-pratic-1",
        name: "Pet Care",
        role: "Agente Banho, Tosa & Agenda",
        isPartner: false,
        appearance: {
          skin: "#E3B492",
          hair: "#1C1917",
          hairStyle: "parted",
          outfit: "#065F46",
          accent: "#34D399",
          accessory: "pet_apron",
        },
        homeFloor: 4,
        homeX: 430,
        homeZ: -0.1,
        floor: 4,
        x: 430,
        y: f4.floorY,
        z: -0.1,
        targetFloor: 4,
        targetX: 430,
        targetZ: -0.1,
        waypoints: [],
        facingLeft: false,
        pose: "working",
        desiredPose: "working",
        statusText: "Agendando banho & tosa",
        statusColor: "#10B981",
        travelPhase: "none",
        nextDecisionAt: 7,
        animOffset: 0.14,
      },
      {
        id: "agent-pratic-2",
        name: "Pratic Ops",
        role: "Agente Clínica & Estoque Pet",
        isPartner: false,
        appearance: {
          skin: "#F0C5A2",
          hair: "#3B261C",
          hairStyle: "bob",
          outfit: "#064E3B",
          accent: "#6EE7B7",
          glasses: true,
          accessory: "pet_apron",
        },
        homeFloor: 4,
        homeX: 950,
        homeZ: -0.05,
        floor: 4,
        x: 950,
        y: f4.floorY,
        z: -0.05,
        targetFloor: 4,
        targetX: 950,
        targetZ: -0.05,
        waypoints: [],
        facingLeft: true,
        pose: "thinking",
        desiredPose: "thinking",
        statusText: "Revisando lembretes vacina",
        statusColor: "#34D399",
        travelPhase: "none",
        nextDecisionAt: 9.5,
        animOffset: 0.62,
      },

      // === FLOOR 3: PDV ADEGA ===
      {
        id: "agent-adega-1",
        name: "Adega Caixa",
        role: "Agente Frente de Caixa",
        isPartner: false,
        appearance: {
          skin: "#D6A176",
          hair: "#1E1B18",
          hairStyle: "curly",
          outfit: "#451A03",
          accent: "#FBBF24",
          accessory: "adega_apron",
        },
        homeFloor: 3,
        homeX: 435,
        homeZ: -0.1,
        floor: 3,
        x: 435,
        y: f3.floorY,
        z: -0.1,
        targetFloor: 3,
        targetX: 435,
        targetZ: -0.1,
        waypoints: [],
        facingLeft: false,
        pose: "working",
        desiredPose: "working",
        statusText: "Registrando venda combo",
        statusColor: "#F59E0B",
        travelPhase: "none",
        nextDecisionAt: 8,
        animOffset: 0.31,
      },
      {
        id: "agent-adega-2",
        name: "Adega Stock",
        role: "Agente Estoque & Bebidas",
        isPartner: false,
        appearance: {
          skin: "#BD8862",
          hair: "#291F1B",
          hairStyle: "spiky",
          outfit: "#78350F",
          accent: "#FCD34D",
          accessory: "adega_apron",
        },
        homeFloor: 3,
        homeX: 945,
        homeZ: -0.04,
        floor: 3,
        x: 945,
        y: f3.floorY,
        z: -0.04,
        targetFloor: 3,
        targetX: 945,
        targetZ: -0.04,
        waypoints: [],
        facingLeft: true,
        pose: "thinking",
        desiredPose: "thinking",
        statusText: "Calculando giro adega",
        statusColor: "#FBBF24",
        travelPhase: "none",
        nextDecisionAt: 10.5,
        animOffset: 0.74,
      },

      // === FLOOR 2: PDV LOJISTA ===
      {
        id: "agent-lojista-1",
        name: "Caixa Varejo",
        role: "Agente PDV & NFC-e",
        isPartner: false,
        appearance: {
          skin: "#CFA078",
          hair: "#18181B",
          hairStyle: "parted",
          outfit: "#3B1C5A",
          accent: "#C084FC",
          accessory: "retail_badge",
        },
        homeFloor: 2,
        homeX: 430,
        homeZ: -0.1,
        floor: 2,
        x: 430,
        y: f2.floorY,
        z: -0.1,
        targetFloor: 2,
        targetX: 430,
        targetZ: -0.1,
        waypoints: [],
        facingLeft: false,
        pose: "working",
        desiredPose: "working",
        statusText: "Emitindo NFC-e varejo",
        statusColor: "#A855F7",
        travelPhase: "none",
        nextDecisionAt: 6.5,
        animOffset: 0.24,
      },
      {
        id: "agent-lojista-2",
        name: "Gestor Loja",
        role: "Agente Vitrine & Grade SKU",
        isPartner: false,
        appearance: {
          skin: "#E6B89C",
          hair: "#4C1D95",
          hairStyle: "bun",
          outfit: "#2E1065",
          accent: "#E879F9",
          glasses: true,
          accessory: "retail_badge",
        },
        homeFloor: 2,
        homeX: 945,
        homeZ: -0.04,
        floor: 2,
        x: 945,
        y: f2.floorY,
        z: -0.04,
        targetFloor: 2,
        targetX: 945,
        targetZ: -0.04,
        waypoints: [],
        facingLeft: true,
        pose: "working",
        desiredPose: "working",
        statusText: "Sincronizando grade SKU",
        statusColor: "#C084FC",
        travelPhase: "none",
        nextDecisionAt: 11.5,
        animOffset: 0.85,
      },

      // === FLOOR 1: SHARK SYSTEM ===
      {
        id: "agent-shark-1",
        name: "Shark Core",
        role: "Agente Motor ERP & API",
        isPartner: false,
        appearance: {
          skin: "#D9A87E",
          hair: "#0F172A",
          hairStyle: "spiky",
          outfit: "#0C4A6E",
          accent: "#22D3EE",
          accessory: "shark_visor",
        },
        homeFloor: 1,
        homeX: 430,
        homeZ: -0.1,
        floor: 1,
        x: 430,
        y: f1.floorY,
        z: -0.1,
        targetFloor: 1,
        targetX: 430,
        targetZ: -0.1,
        waypoints: [],
        facingLeft: false,
        pose: "working",
        desiredPose: "working",
        statusText: "Executando motor Shark",
        statusColor: "#06B6D4",
        travelPhase: "none",
        nextDecisionAt: 7.5,
        animOffset: 0.44,
      },
      {
        id: "agent-shark-2",
        name: "Shark Hub",
        role: "Agente Automação & Dados",
        isPartner: false,
        appearance: {
          skin: "#E7BC9D",
          hair: "#1F2937",
          hairStyle: "bob",
          outfit: "#155E75",
          accent: "#67E8F9",
          glasses: true,
          accessory: "shark_visor",
        },
        homeFloor: 1,
        homeX: 950,
        homeZ: -0.04,
        floor: 1,
        x: 950,
        y: f1.floorY,
        z: -0.04,
        targetFloor: 1,
        targetX: 950,
        targetZ: -0.04,
        waypoints: [],
        facingLeft: true,
        pose: "thinking",
        desiredPose: "thinking",
        statusText: "Otimizando latência 12ms",
        statusColor: "#22D3EE",
        travelPhase: "none",
        nextDecisionAt: 10,
        animOffset: 0.91,
      },
    ];

    // Enforce valid starting spots on every agent cleanly & index by ID
    this.agentById.clear();
    this.demoTemplates = [];
    for (const a of this.agents) {
      if (!a.isPartner) {
        a.isDemo = true;
      }
      const safe = resolveFurnitureCollision(a.floor, a.x, a.z, AGENT_COLLISION_RADIUS);
      a.x = safe.x;
      a.z = safe.z;
      a.homeX = safe.x;
      a.homeZ = safe.z;
      a.targetX = safe.x;
      a.targetZ = safe.z;
      this.agentById.set(a.id, a);
      if (a.isDemo) {
        this.demoTemplates.push({ ...a, waypoints: [] });
      }
    }
  }

  /** Switches between Real Mode (partners + live Antigravity sessions only) and Simulation Mode (+8 demo specialists) */
  setLiveMode(enabled: boolean) {
    if (this.liveMode === enabled) return;
    this.liveMode = enabled;

    if (enabled) {
      const kept: AgentEntity[] = [];
      for (const a of this.agents) {
        if (a.isDemo) {
          this.agentById.delete(a.id);
          this.elevator.riderIds = this.elevator.riderIds.filter((rid) => rid !== a.id);
        } else {
          kept.push(a);
        }
      }
      this.agents = kept;
    } else {
      for (const tpl of this.demoTemplates) {
        if (!this.agentById.has(tpl.id)) {
          const clone: AgentEntity = {
            ...tpl,
            waypoints: [],
            travelPhase: "none",
            y: getFloor(tpl.homeFloor).floorY,
            floor: tpl.homeFloor,
            targetFloor: tpl.homeFloor,
            x: tpl.homeX,
            z: tpl.homeZ,
            targetX: tpl.homeX,
            targetZ: tpl.homeZ,
          };
          this.agents.push(clone);
          this.agentById.set(clone.id, clone);
        }
      }
    }
  }

  /** Picks a collision-safe workstation slot on a floor that isn't currently occupied by another employee */
  private allocateWorkstationSlot(
    floorIndex: number,
    seedId: string,
    excludeAgentId?: string
  ): { x: number; z: number; facingLeft: boolean } {
    const slots = FLOOR_WORKSTATION_SLOTS[floorIndex] ?? FLOOR_WORKSTATION_SLOTS[1];
    const others = this.agents.filter(
      (a) => a.id !== excludeAgentId && (a.homeFloor === floorIndex || a.targetFloor === floorIndex)
    );

    for (const slot of slots) {
      const taken = others.some((o) => Math.hypot(o.homeX - slot.x, (o.homeZ - slot.z) * 180) < 70);
      if (!taken) {
        const safe = findNearestWalkablePoint(floorIndex, slot.x, slot.z, AGENT_COLLISION_RADIUS);
        return { x: safe.x, z: safe.z, facingLeft: slot.facingLeft };
      }
    }

    // Overflow (>6 simultaneous conversations on one floor): deterministic spread across walkable floor area
    let h = 0;
    for (let i = 0; i < seedId.length; i++) h = (h * 31 + seedId.charCodeAt(i)) >>> 0;
    const rawX = WALK_MIN_X + 70 + (h % Math.max(200, WALK_MAX_X - WALK_MIN_X - 180));
    const rawZ = -0.25 + (((h >>> 8) % 100) / 100) * 0.72;
    const safe = findNearestWalkablePoint(floorIndex, rawX, rawZ, AGENT_COLLISION_RADIUS);
    return { x: safe.x, z: safe.z, facingLeft: rawX > 720 };
  }

  /** Creates or updates a dynamic live employee representing an Antigravity conversation */
  upsertLiveSession(session: LiveSessionRecord, options: { animateArrival?: boolean } = {}): AgentEntity {
    const agentId = `live:${session.id}`;
    const floorCfg = getFloor(session.floorIndex);
    const existing = this.agentById.get(agentId);

    if (existing) {
      const prevPose = existing.pose;
      const prevStatus = existing.statusText;
      const prevFloor = existing.targetFloor;

      existing.name = session.name || existing.name;
      existing.role = session.role || existing.role;
      existing.statusText = session.statusText || existing.statusText;
      existing.error = session.error || "";
      existing.statusColor = session.error ? "#EF4444" : floorCfg.accent;
      existing.liveSource = session.source;
      existing.workspacePath = session.workspacePath;
      existing.lastTool = session.lastTool;
      existing.lastPrompt = session.lastPrompt;
      existing.lastReply = session.lastReply;
      existing.machineName = session.machineName;
      existing.updatedAt = session.updatedAt;
      existing.desiredPose = session.pose;

      if (prevFloor !== session.floorIndex) {
        const slot = this.allocateWorkstationSlot(session.floorIndex, session.id, agentId);
        existing.homeFloor = session.floorIndex;
        existing.homeX = slot.x;
        existing.homeZ = slot.z;
        this.commandAgentToFloor(agentId, session.floorIndex, slot.x, session.pose, session.statusText, slot.z);
      } else if (existing.travelPhase === "none") {
        if (session.pose === "working") {
          const distHome = Math.hypot(existing.x - existing.homeX, (existing.z - existing.homeZ) * 160);
          if (distHome > 45) {
            this.planAgentWaypoints(existing, existing.homeX, existing.homeZ);
          } else {
            existing.pose = "working";
          }
          if (prevPose !== "working" || prevStatus !== session.statusText) {
            this.emitDataPulse(session.floorIndex, PENTHOUSE_FLOOR_INDEX, floorCfg.accent);
          }
        } else {
          existing.pose = session.pose;
        }
      }
      return existing;
    }

    // Spawn brand-new dynamic employee for this conversation!
    const slot = this.allocateWorkstationSlot(session.floorIndex, session.id);
    const startAtLobby = Boolean(options.animateArrival && session.floorIndex > 0);
    const startFloor = startAtLobby ? 0 : session.floorIndex;
    const startX = startAtLobby ? ELEVATOR_WAIT_X - 65 : slot.x;
    const startZ = startAtLobby ? 0.28 : slot.z;
    const safeStart = findNearestWalkablePoint(startFloor, startX, startZ, AGENT_COLLISION_RADIUS);

    const entity: AgentEntity = {
      id: agentId,
      name: session.name,
      role: session.role || `Agente ${floorCfg.shortName}`,
      isPartner: false,
      isLive: true,
      isDemo: false,
      liveConversationId: session.id,
      liveSource: session.source,
      workspacePath: session.workspacePath,
      lastTool: session.lastTool,
      lastPrompt: session.lastPrompt,
      lastReply: session.lastReply,
      error: session.error || "",
      machineName: session.machineName,
      updatedAt: session.updatedAt,
      appearance: buildProceduralAppearanceForFloor(session.floorIndex, session.id),
      homeFloor: session.floorIndex,
      homeX: slot.x,
      homeZ: slot.z,
      floor: startFloor,
      x: safeStart.x,
      y: getFloor(startFloor).floorY,
      z: safeStart.z,
      targetFloor: session.floorIndex,
      targetX: slot.x,
      targetZ: slot.z,
      waypoints: [],
      facingLeft: slot.facingLeft,
      pose: startAtLobby ? "walk" : session.pose,
      desiredPose: session.pose,
      statusText: session.statusText || "Conectado ao andar",
      statusColor: session.error ? "#EF4444" : floorCfg.accent,
      travelPhase: "none",
      nextDecisionAt: 999,
      animOffset: (this.agents.length * 0.23) % 1,
    };

    this.agents.push(entity);
    this.agentById.set(entity.id, entity);

    if (startAtLobby) {
      this.commandAgentToFloor(
        entity.id,
        session.floorIndex,
        slot.x,
        session.pose,
        session.statusText || "Subindo ao andar",
        slot.z
      );
    } else if (session.pose === "working") {
      this.emitDataPulse(session.floorIndex, PENTHOUSE_FLOOR_INDEX, floorCfg.accent);
    }

    return entity;
  }

  /** Synchronizes full snapshot of live sessions from the Hub */
  syncLiveSessions(sessions: LiveSessionRecord[], animateNew = false) {
    const liveIds = new Set(sessions.map((s) => `live:${s.id}`));
    for (const session of sessions) {
      this.upsertLiveSession(session, { animateArrival: animateNew });
    }
    // Prune removed live sessions
    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i];
      if (a.isLive && !liveIds.has(a.id)) {
        this.agentById.delete(a.id);
        this.elevator.riderIds = this.elevator.riderIds.filter((rid) => rid !== a.id);
        this.agents.splice(i, 1);
      }
    }
  }

  /** Removes a live employee from its floor when its conversation is dismissed */
  removeLiveSession(sessionId: string) {
    const agentId = sessionId.startsWith("live:") ? sessionId : `live:${sessionId}`;
    if (!this.agentById.has(agentId)) return;
    this.agentById.delete(agentId);
    this.elevator.riderIds = this.elevator.riderIds.filter((rid) => rid !== agentId);
    this.agents = this.agents.filter((a) => a.id !== agentId);
  }

  /** Appends a real Hub activity event into the HUD feed (deduplicated) */
  pushHubEvent(evt: HubActivityEvent) {
    if (!evt?.id || this.seenHubEventIds.has(evt.id)) return;
    this.seenHubEventIds.add(evt.id);
    const accent = evt.kind === "error" ? "#EF4444" : getFloor(evt.floorIndex).accent;
    this.logs.unshift({
      id: evt.id,
      time: evt.time,
      floor: evt.floorIndex,
      agentName: evt.agentName,
      message: evt.message,
      accent,
    });
    if (this.logs.length > 36) this.logs.length = 36;
  }

  mergeHubEvents(events: HubActivityEvent[]) {
    // Oldest first so unshift preserves newest-first order
    for (let i = events.length - 1; i >= 0; i--) {
      this.pushHubEvent(events[i]);
    }
  }

  getAgent(agentId: string | null | undefined): AgentEntity | undefined {
    return agentId ? this.agentById.get(agentId) : undefined;
  }

  pushLog(floor: number, agentName: string, message: string, accent: string) {
    this.logs.unshift({
      id: `log-${this.logSeq++}`,
      time: nowTimeStr(),
      floor,
      agentName,
      message,
      accent,
    });
    if (this.logs.length > 26) {
      this.logs.length = 26;
    }
  }

  emitDataPulse(fromFloor: number, toFloor = PENTHOUSE_FLOOR_INDEX, color?: string) {
    const start = getFloor(fromFloor);
    const end = getFloor(toFloor);
    this.pulses.push({
      id: this.pulseSeq++,
      y: start.floorY - 95,
      targetY: end.floorY - 95,
      speed: 480,
      color: color ?? start.accent,
      size: 6,
    });
  }

  /** Plans a collision-free A* path on the agent's current floor to (destX, destZ) */
  private planAgentWaypoints(agent: AgentEntity, destX: number, destZ: number) {
    const path = computeFloorPath(agent.floor, agent.x, agent.z, destX, destZ, AGENT_COLLISION_RADIUS);
    agent.waypoints = path;
    if (path.length > 0) {
      const end = path[path.length - 1];
      if (agent.travelPhase === "none" || agent.travelPhase === "exiting_elevator") {
        agent.targetX = end.x;
        agent.targetZ = end.z;
      }
    }
  }

  /** Interactive click-to-walk on any 3D floor! Snaps safely outside 3D obstacles + plans A* path around furniture. */
  commandAgentToPoint(agentId: string, floorIndex: number, worldX: number, normZ: number) {
    const agent = this.agentById.get(agentId);
    if (!agent) return;
    const safePt = findNearestWalkablePoint(floorIndex, worldX, normZ, AGENT_COLLISION_RADIUS);
    const floorCfg = getFloor(floorIndex);

    this.walkMarkers.push({
      id: this.markerSeq++,
      floor: floorIndex,
      x: safePt.x,
      z: safePt.z,
      color: floorCfg.accent,
      life: 0,
      maxLife: 1.45,
    });

    this.commandAgentToFloor(
      agentId,
      floorIndex,
      safePt.x,
      "idle",
      `Indo ao ponto em ${floorCfg.shortName}`,
      safePt.z
    );
    this.pushLog(
      floorIndex,
      agent.name,
      `Caminhando até novo ponto em ${floorCfg.code} · ${floorCfg.shortName}`,
      floorCfg.accent
    );
  }

  commandAgentToFloor(
    agentId: string,
    floorIndex: number,
    destX?: number,
    desiredPose: AgentPose = "working",
    customStatus?: string,
    destZ?: number
  ) {
    const agent = this.agentById.get(agentId);
    if (!agent) return;

    const floorCfg = getFloor(floorIndex);
    const rawX =
      destX ??
      (floorIndex === PENTHOUSE_FLOOR_INDEX && agent.isPartner
        ? agent.homeX
        : Math.max(WALK_MIN_X + 60, Math.min(WALK_MAX_X - 80, 420 + Math.random() * 560)));
    const rawZ =
      destZ ??
      (floorIndex === PENTHOUSE_FLOOR_INDEX && agent.isPartner
        ? agent.homeZ
        : -0.3 + Math.random() * 0.85);

    const safeDest = findNearestWalkablePoint(floorIndex, rawX, rawZ, AGENT_COLLISION_RADIUS);

    agent.targetFloor = floorIndex;
    agent.targetX = safeDest.x;
    agent.targetZ = safeDest.z;
    agent.desiredPose = desiredPose;
    agent.statusColor = floorCfg.accent;
    agent.statusText =
      customStatus ??
      (agent.isPartner
        ? pick(PARTNER_TASKS[floorIndex] ?? PARTNER_TASKS[PENTHOUSE_FLOOR_INDEX])
        : `Atuando em ${floorCfg.shortName}`);
    agent.nextDecisionAt = 16 + Math.random() * 12;

    if (agent.floor !== floorIndex) {
      if (agent.travelPhase !== "riding_elevator") {
        agent.travelPhase = "walk_to_elevator";
        agent.pose = "walk";
        this.planAgentWaypoints(agent, ELEVATOR_WAIT_X, ELEVATOR_WAIT_Z);
      }
      this.enqueueElevator(agent.floor);
      this.pushLog(
        floorIndex,
        agent.name,
        `Pegando elevador para ${floorCfg.code} · ${floorCfg.shortName}`,
        floorCfg.accent
      );
    } else {
      agent.travelPhase = "none";
      const distMeters = Math.hypot(
        worldTo3DX(safeDest.x) - worldTo3DX(agent.x),
        normTo3DZ(safeDest.z) - normTo3DZ(agent.z)
      );
      if (distMeters > 0.1) {
        agent.pose = "walk";
        this.planAgentWaypoints(agent, safeDest.x, safeDest.z);
      } else {
        agent.waypoints = [];
        agent.pose = desiredPose;
      }
    }
  }

  /** Immediately places Tarcísio & Lucas cleanly seated at their Penthouse desk seats (for Home backdrop) */
  public snapPartnersToDesk() {
    const f5 = getFloor(PENTHOUSE_FLOOR_INDEX);
    for (const pid of ["partner-tarcisio", "partner-lucas"] as const) {
      const a = this.agentById.get(pid);
      if (!a) continue;
      this.elevator.riderIds = this.elevator.riderIds.filter((rid) => rid !== pid);
      const targetX = pid === "partner-tarcisio" ? TARCISIO_DESK_X : LUCAS_DESK_X;
      const safe = resolveFurnitureCollision(
        PENTHOUSE_FLOOR_INDEX,
        targetX,
        PARTNERS_DESK_NORM_Z,
        AGENT_COLLISION_RADIUS
      );
      a.floor = PENTHOUSE_FLOOR_INDEX;
      a.targetFloor = PENTHOUSE_FLOOR_INDEX;
      a.x = safe.x;
      a.y = f5.floorY;
      a.z = safe.z;
      a.homeX = safe.x;
      a.homeZ = safe.z;
      a.targetX = safe.x;
      a.targetZ = safe.z;
      a.waypoints = [];
      a.travelPhase = "none";
      a.facingLeft = pid === "partner-lucas";
      a.pose = "working";
      a.desiredPose = "working";
      a.statusText =
        pid === "partner-tarcisio"
          ? "Orquestrando projetos TelTech"
          : "Revisando sprint dos produtos";
      a.nextDecisionAt = 15 + Math.random() * 10;
    }
  }

  summonPartnersToDesk() {
    this.arrivalFacing.set("partner-tarcisio", false);
    this.arrivalFacing.set("partner-lucas", true);
    this.commandAgentToFloor(
      "partner-tarcisio",
      PENTHOUSE_FLOOR_INDEX,
      TARCISIO_DESK_X,
      "working",
      "Na mesa com o Lucas · Sync",
      PARTNERS_DESK_NORM_Z
    );
    this.commandAgentToFloor(
      "partner-lucas",
      PENTHOUSE_FLOOR_INDEX,
      LUCAS_DESK_X,
      "working",
      "Na mesa com o Tarcísio · Sync",
      PARTNERS_DESK_NORM_Z
    );
    this.pushLog(
      PENTHOUSE_FLOOR_INDEX,
      "Sócios",
      "Tarcísio & Lucas reunidos na mesa compartilhada da Cobertura",
      "#FFFFFF"
    );
  }

  triggerTowerSprint() {
    for (const f of FLOORS) {
      if (f.index >= PROJECT_FLOOR_MIN && f.index <= PROJECT_FLOOR_MAX) {
        this.emitDataPulse(f.index, PENTHOUSE_FLOOR_INDEX, f.accent);
      }
    }
    for (const a of this.agents) {
      if (a.travelPhase === "none") {
        a.pose = "working";
        a.desiredPose = "working";
        a.nextDecisionAt = 14 + Math.random() * 8;
        if (a.isPartner) {
          a.statusText = a.id === "partner-tarcisio" ? "Monitorando sprint global" : "Acompanhando deploys";
        } else {
          const bank = FLOOR_AGENT_TASKS[a.floor];
          if (bank) a.statusText = pick(bank.working);
        }
      }
    }
    this.pushLog(
      PENTHOUSE_FLOOR_INDEX,
      "TelTech Sprint",
      "Pulso de deploy disparado nos 4 projetos → Cobertura",
      "#FFFFFF"
    );
  }

  setAgentPose(agentId: string, pose: AgentPose) {
    const a = this.agentById.get(agentId);
    if (!a || a.travelPhase !== "none") return;
    a.pose = pose;
    a.desiredPose = pose;
    a.nextDecisionAt = 18;
    if (pose === "thinking") a.statusText = "Analisando estratégia...";
    if (pose === "idle") a.statusText = "Disponível · Online";
    if (pose === "working") {
      a.statusText = a.isPartner
        ? pick(PARTNER_TASKS[a.floor] ?? PARTNER_TASKS[PENTHOUSE_FLOOR_INDEX])
        : "Executando tarefa...";
      this.emitDataPulse(a.floor, PENTHOUSE_FLOOR_INDEX, a.statusColor);
    }
  }

  private enqueueElevator(floorIndex: number) {
    if (!this.elevator.queue.includes(floorIndex) && this.elevator.targetFloor !== floorIndex) {
      this.elevator.queue.push(floorIndex);
    }
  }

  update(dt: number, simTime: number) {
    const clampedDt = Math.min(dt, 0.05);
    this.updateElevator(clampedDt);
    this.updateAgents(clampedDt, simTime);
    this.updatePetMascot(clampedDt);
    this.updatePulses(clampedDt);
    if (this.enable2DDust && this.dust.length > 0) {
      this.updateDust(clampedDt);
    }
    if (this.walkMarkers.length > 0) {
      this.updateWalkMarkers(clampedDt);
    }
  }

  /** Moves a character smoothly along its A* waypoint queue at constant true 3D ground speed (m/s) */
  private stepAlongWaypoints(
    floorIndex: number,
    curX: number,
    curZ: number,
    waypoints: Array<{ x: number; z: number }>,
    speedMetersPerSec: number,
    dt: number,
    radius: number,
    ignorePetBed = false
  ): { x: number; z: number; facingLeft: boolean | null; arrived: boolean } {
    const out = this.stepResultScratch;
    if (waypoints.length === 0) {
      out.x = curX;
      out.z = curZ;
      out.facingLeft = null;
      out.arrived = true;
      return out;
    }

    const wp = waypoints[0];
    const cx = worldTo3DX(curX);
    const cz = normTo3DZ(curZ);
    const wx = worldTo3DX(wp.x);
    const wz = normTo3DZ(wp.z);
    const dx = wx - cx;
    const dz = wz - cz;
    const dist = Math.hypot(dx, dz);
    const step = speedMetersPerSec * dt;

    let nx3d: number;
    let nz3d: number;
    const facingLeft: boolean | null = Math.abs(dx) > 0.02 ? dx < 0 : null;

    if (dist <= Math.max(step, 0.08)) {
      nx3d = wx;
      nz3d = wz;
      waypoints.shift();
    } else {
      nx3d = cx + (dx / dist) * step;
      nz3d = cz + (dz / dist) * step;
    }

    // Hard continuous solid furniture collision check (guarantees zero clipping mid-stride!)
    const resolved = resolveFurnitureCollisionInto(
      floorIndex,
      from3DToWorldX(nx3d),
      from3DToNormZ(nz3d),
      this.collisionScratchA,
      radius,
      ignorePetBed
    );

    out.x = resolved.x;
    out.z = resolved.z;
    out.facingLeft = facingLeft;
    out.arrived = waypoints.length === 0;
    return out;
  }

  private updatePetMascot(dt: number) {
    const p = this.petMascot;
    if (!p.waypoints) p.waypoints = [];

    if (p.waypoints.length > 0) {
      p.state = "trot";
      const res = this.stepAlongWaypoints(
        p.floor,
        p.x,
        p.z,
        p.waypoints,
        1.25,
        dt,
        PET_COLLISION_RADIUS,
        true
      );
      p.x = res.x;
      p.z = res.z;
      if (res.facingLeft !== null) p.facingLeft = res.facingLeft;
      if (res.arrived) {
        p.state = "happy";
      }
      return;
    }

    p.nextDecisionAt -= dt;
    if (p.nextDecisionAt <= 0) {
      const r = Math.random();
      if (r < 0.62) {
        const destX = 460 + Math.random() * 520;
        const destZ = -0.35 + Math.random() * 1.1;
        const path = computeFloorPath(p.floor, p.x, p.z, destX, destZ, PET_COLLISION_RADIUS, true);
        p.waypoints = path;
        if (path.length > 0) {
          p.targetX = path[path.length - 1].x;
          p.targetZ = path[path.length - 1].z;
        }
        p.state = "trot";
        p.nextDecisionAt = 4.5 + Math.random() * 4.5;
      } else if (r < 0.86) {
        p.state = "happy";
        p.nextDecisionAt = 3.2 + Math.random() * 3.0;
      } else {
        p.state = "sit";
        p.nextDecisionAt = 4.0 + Math.random() * 3.5;
      }
    }
  }

  private updateWalkMarkers(dt: number) {
    for (let i = this.walkMarkers.length - 1; i >= 0; i--) {
      const m = this.walkMarkers[i];
      m.life += dt;
      if (m.life >= m.maxLife) this.walkMarkers.splice(i, 1);
    }
  }

  private updateElevator(dt: number) {
    const el = this.elevator;
    const speed = 340;

    if (el.state === "idle") {
      if (el.queue.length > 0) {
        el.targetFloor = el.queue.shift()!;
        if (el.targetFloor === el.currentFloor) {
          el.state = "opening";
        } else {
          el.state = "moving";
        }
      }
    } else if (el.state === "moving") {
      const targetY = getFloor(el.targetFloor).floorY;
      const diff = targetY - el.currentY;
      if (Math.abs(diff) <= speed * dt) {
        el.currentY = targetY;
        el.currentFloor = el.targetFloor;
        el.state = "opening";
      } else {
        el.currentY += Math.sign(diff) * speed * dt;
      }
      for (const id of el.riderIds) {
        const rider = this.agentById.get(id);
        if (rider) {
          rider.y = el.currentY;
          rider.x = ELEVATOR_CENTER_X;
          rider.z = ELEVATOR_WAIT_Z;
        }
      }
    } else if (el.state === "opening") {
      el.doorOpen = Math.min(1, el.doorOpen + dt * 3.2);
      if (el.doorOpen >= 1) {
        el.state = "boarding";
        el.stateTimer = 0.55;

        const remaining: string[] = [];
        for (const id of el.riderIds) {
          const rider = this.agentById.get(id);
          if (rider && rider.targetFloor === el.currentFloor) {
            rider.floor = el.currentFloor;
            rider.y = el.currentY;
            rider.x = ELEVATOR_WAIT_X;
            rider.z = ELEVATOR_WAIT_Z;
            rider.travelPhase = "exiting_elevator";
            rider.pose = "walk";
            // Plan collision-free A* path from elevator exit to target point on destination floor!
            this.planAgentWaypoints(rider, rider.targetX, rider.targetZ);
          } else if (rider) {
            remaining.push(id);
          }
        }
        el.riderIds = remaining;

        for (const a of this.agents) {
          if (a.travelPhase === "waiting_elevator" && a.floor === el.currentFloor && el.riderIds.length < 2) {
            a.travelPhase = "riding_elevator";
            a.pose = "idle";
            a.waypoints = [];
            a.x = ELEVATOR_CENTER_X;
            a.y = el.currentY;
            a.z = ELEVATOR_WAIT_Z;
            el.riderIds.push(a.id);
            this.enqueueElevator(a.targetFloor);
          }
        }
      }
    } else if (el.state === "boarding") {
      el.stateTimer -= dt;
      for (const a of this.agents) {
        if (a.travelPhase === "waiting_elevator" && a.floor === el.currentFloor && el.riderIds.length < 2) {
          a.travelPhase = "riding_elevator";
          a.pose = "idle";
          a.waypoints = [];
          a.x = ELEVATOR_CENTER_X;
          a.y = el.currentY;
          a.z = ELEVATOR_WAIT_Z;
          el.riderIds.push(a.id);
          this.enqueueElevator(a.targetFloor);
        }
      }
      if (el.stateTimer <= 0) {
        el.state = "closing";
      }
    } else if (el.state === "closing") {
      el.doorOpen = Math.max(0, el.doorOpen - dt * 3.2);
      if (el.doorOpen <= 0) {
        el.state = "idle";
        for (const id of el.riderIds) {
          const rider = this.agentById.get(id);
          if (rider) this.enqueueElevator(rider.targetFloor);
        }
      }
    }
  }

  private updateAgents(dt: number, simTime: number) {
    let spawnDust = false;
    if (this.enable2DDust) {
      this.dustAccum += dt;
      spawnDust = this.dustAccum >= 0.24;
      if (spawnDust) this.dustAccum = 0;
    }

    for (const a of this.agents) {
      if (!a.waypoints) a.waypoints = [];
      const walkSpeedMps = a.isPartner ? 1.85 : 1.5;

      if (a.travelPhase === "walk_to_elevator") {
        if (a.waypoints.length === 0) {
          this.planAgentWaypoints(a, ELEVATOR_WAIT_X, ELEVATOR_WAIT_Z);
        }
        const res = this.stepAlongWaypoints(a.floor, a.x, a.z, a.waypoints, walkSpeedMps, dt, AGENT_COLLISION_RADIUS);
        a.x = res.x;
        a.z = res.z;
        if (res.facingLeft !== null) a.facingLeft = res.facingLeft;
        if (res.arrived || Math.hypot(a.x - ELEVATOR_WAIT_X, (a.z - ELEVATOR_WAIT_Z) * Z_WALK_SCALE_3D / SCALE_3D) < 22) {
          a.x = ELEVATOR_WAIT_X;
          a.z = ELEVATOR_WAIT_Z;
          a.waypoints = [];
          a.travelPhase = "waiting_elevator";
          a.pose = "idle";
          a.facingLeft = false;
          this.enqueueElevator(a.floor);
        } else {
          a.pose = "walk";
          if (spawnDust) this.spawnDustPuff(a.x, a.y, a.z, a.facingLeft);
        }
        continue;
      }

      if (a.travelPhase === "waiting_elevator") {
        a.pose = "idle";
        if (this.elevator.state === "idle" && this.elevator.currentFloor === a.floor) {
          this.elevator.state = "opening";
        } else if (this.elevator.state === "idle") {
          this.enqueueElevator(a.floor);
        }
        continue;
      }

      if (a.travelPhase === "riding_elevator") {
        a.x = ELEVATOR_CENTER_X;
        a.y = this.elevator.currentY;
        a.z = ELEVATOR_WAIT_Z;
        a.pose = "idle";
        continue;
      }

      if (a.travelPhase === "exiting_elevator") {
        if (a.waypoints.length === 0) {
          this.planAgentWaypoints(a, a.targetX, a.targetZ);
        }
        const res = this.stepAlongWaypoints(a.floor, a.x, a.z, a.waypoints, walkSpeedMps, dt, AGENT_COLLISION_RADIUS);
        a.x = res.x;
        a.z = res.z;
        if (res.facingLeft !== null) a.facingLeft = res.facingLeft;
        if (res.arrived) {
          a.travelPhase = "none";
          a.pose = a.desiredPose;
          const desiredFace = this.arrivalFacing.get(a.id);
          if (desiredFace !== undefined) {
            a.facingLeft = desiredFace;
            this.arrivalFacing.delete(a.id);
          } else if (a.floor === PENTHOUSE_FLOOR_INDEX && a.isPartner) {
            a.facingLeft = a.id === "partner-lucas";
          }
          if (a.pose === "working") {
            this.emitDataPulse(a.floor, PENTHOUSE_FLOOR_INDEX, a.statusColor);
          }
        } else {
          a.pose = "walk";
          if (spawnDust) this.spawnDustPuff(a.x, a.y, a.z, a.facingLeft);
        }
        continue;
      }

      // Same-floor A* waypoint movement around all 3D furniture!
      if (a.waypoints.length > 0) {
        a.pose = "walk";
        const res = this.stepAlongWaypoints(a.floor, a.x, a.z, a.waypoints, walkSpeedMps, dt, AGENT_COLLISION_RADIUS);
        a.x = res.x;
        a.z = res.z;
        if (res.facingLeft !== null) a.facingLeft = res.facingLeft;
        if (spawnDust) this.spawnDustPuff(a.x, a.y, a.z, a.facingLeft);

        if (res.arrived) {
          a.pose = a.desiredPose;
          const desiredFace = this.arrivalFacing.get(a.id);
          if (desiredFace !== undefined) {
            a.facingLeft = desiredFace;
            this.arrivalFacing.delete(a.id);
          } else if (
            a.floor === PENTHOUSE_FLOOR_INDEX &&
            a.isPartner &&
            Math.abs(a.x - a.homeX) < 35 &&
            Math.abs(a.z - PARTNERS_DESK_NORM_Z) < 0.16
          ) {
            a.facingLeft = a.id === "partner-lucas";
          }
          if (a.pose === "working" && a.floor >= PROJECT_FLOOR_MIN && a.floor <= PROJECT_FLOOR_MAX) {
            this.emitDataPulse(a.floor, PENTHOUSE_FLOOR_INDEX, a.statusColor);
          }
        }
        continue;
      }

      // Autonomous office life routines
      a.nextDecisionAt -= dt;
      if (a.nextDecisionAt <= 0 && !a.liveConversationId) {
        this.runAutonomousDecision(a, simTime);
      }
    }

    // Soft agent-to-agent separation on same floor (never pushes anyone into furniture!)
    const minSep = 0.58;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.travelPhase !== "none") continue;
      for (let j = i + 1; j < this.agents.length; j++) {
        const b = this.agents[j];
        if (b.travelPhase !== "none" || a.floor !== b.floor) continue;
        const ax = worldTo3DX(a.x);
        const az = normTo3DZ(a.z);
        const bx = worldTo3DX(b.x);
        const bz = normTo3DZ(b.z);
        const dx = bx - ax;
        const dz = bz - az;
        const dSq = dx * dx + dz * dz;
        if (dSq > 1e-5 && dSq < minSep * minSep) {
          const d = Math.sqrt(dSq);
          const push = (minSep - d) * 0.5 * Math.min(1, dt * 6);
          const nx = dx / d;
          const nz = dz / d;
          const resA = resolveFurnitureCollisionInto(
            a.floor,
            from3DToWorldX(ax - nx * push),
            from3DToNormZ(az - nz * push),
            this.collisionScratchA,
            AGENT_COLLISION_RADIUS
          );
          const resB = resolveFurnitureCollisionInto(
            b.floor,
            from3DToWorldX(bx + nx * push),
            from3DToNormZ(bz + nz * push),
            this.collisionScratchB,
            AGENT_COLLISION_RADIUS
          );
          a.x = resA.x;
          a.z = resA.z;
          b.x = resB.x;
          b.z = resB.z;
        }
      }
    }
  }

  private runAutonomousDecision(a: AgentEntity, _simTime: number) {
    if (this.pinPartnersAtDesk && a.isPartner) {
      const f5 = getFloor(PENTHOUSE_FLOOR_INDEX);
      a.floor = PENTHOUSE_FLOOR_INDEX;
      a.targetFloor = PENTHOUSE_FLOOR_INDEX;
      a.x = a.homeX;
      a.y = f5.floorY;
      a.z = a.homeZ;
      a.targetX = a.homeX;
      a.targetZ = a.homeZ;
      a.waypoints = [];
      a.travelPhase = "none";
      a.pose = "working";
      a.desiredPose = "working";
      a.facingLeft = a.id === "partner-lucas";
      a.statusText = pick(PARTNER_TASKS[PENTHOUSE_FLOOR_INDEX]);
      a.nextDecisionAt = 16 + Math.random() * 10;
      this.emitDataPulse(PENTHOUSE_FLOOR_INDEX, PROJECT_FLOOR_MAX, "#FFFFFF");
      return;
    }

    if (a.isPartner) {
      const r = Math.random();
      if (a.floor !== PENTHOUSE_FLOOR_INDEX) {
        this.arrivalFacing.set(a.id, a.id === "partner-lucas");
        this.commandAgentToFloor(
          a.id,
          PENTHOUSE_FLOOR_INDEX,
          a.homeX,
          "working",
          pick(PARTNER_TASKS[PENTHOUSE_FLOOR_INDEX]),
          PARTNERS_DESK_NORM_Z
        );
      } else if (r < 0.58) {
        // Strong executive presence seated together at the Shared Walnut Desk
        a.desiredPose = "working";
        a.statusText = pick(PARTNER_TASKS[PENTHOUSE_FLOOR_INDEX]);
        a.nextDecisionAt = 15 + Math.random() * 10;
        this.arrivalFacing.set(a.id, a.id === "partner-lucas");
        const nearHome =
          Math.abs(a.x - a.homeX) < 24 && Math.abs(a.z - PARTNERS_DESK_NORM_Z) < 0.1;
        if (nearHome) {
          a.pose = "working";
          a.facingLeft = a.id === "partner-lucas";
        } else {
          this.planAgentWaypoints(a, a.homeX, PARTNERS_DESK_NORM_Z);
        }
        this.emitDataPulse(PENTHOUSE_FLOOR_INDEX, PROJECT_FLOOR_MAX, "#FFFFFF");
      } else if (r < 0.82) {
        // Living Penthouse scene: visit curated semantic spots (KPI Wall, Executive Lounge, Espresso Bar, Panoramic View)
        const isTarcisio = a.id === "partner-tarcisio";
        const otherPartner = this.agentById.get(isTarcisio ? "partner-lucas" : "partner-tarcisio");
        const candidates = isTarcisio
          ? [
              PENTHOUSE_SPOTS.kpiWallLeft,
              PENTHOUSE_SPOTS.loungeLeft,
              PENTHOUSE_SPOTS.espressoBar,
              PENTHOUSE_SPOTS.panoramicLeft,
            ]
          : [
              PENTHOUSE_SPOTS.kpiWallRight,
              PENTHOUSE_SPOTS.loungeRight,
              PENTHOUSE_SPOTS.espressoBar,
              PENTHOUSE_SPOTS.panoramicRight,
            ];
        // Avoid sending both partners to the exact same Espresso Bar spot at the same time
        const filtered = candidates.filter((spot) => {
          if (spot.id !== "espressoBar" || !otherPartner || otherPartner.floor !== PENTHOUSE_FLOOR_INDEX) return true;
          return Math.hypot(otherPartner.targetX - spot.x, (otherPartner.targetZ - spot.z) * 200) > 85;
        });
        const chosen = pick(filtered.length > 0 ? filtered : candidates);
        a.desiredPose = chosen.pose;
        a.statusText = chosen.statusText;
        a.nextDecisionAt = 9 + Math.random() * 6;
        this.arrivalFacing.set(a.id, chosen.facingLeft);
        this.planAgentWaypoints(a, chosen.x, chosen.z);
      } else {
        // Visit one of the 4 product floors via panoramic glass elevator
        const productFloor =
          PROJECT_FLOOR_MIN + Math.floor(Math.random() * (PROJECT_FLOOR_MAX - PROJECT_FLOOR_MIN + 1));
        this.commandAgentToFloor(
          a.id,
          productFloor,
          560 + Math.random() * 280,
          Math.random() < 0.5 ? "thinking" : "working",
          pick(PARTNER_TASKS[productFloor]),
          0.08 + Math.random() * 0.38
        );
      }
      return;
    }

    const bank = FLOOR_AGENT_TASKS[a.floor];
    const r = Math.random();
    if (r < 0.54) {
      a.desiredPose = "working";
      a.statusText = bank ? pick(bank.working) : "Processando...";
      a.nextDecisionAt = 9 + Math.random() * 8;
      this.planAgentWaypoints(a, a.homeX + (Math.random() - 0.5) * 24, a.homeZ + (Math.random() - 0.5) * 0.08);
      if (Math.random() < 0.55) {
        this.emitDataPulse(a.floor, PENTHOUSE_FLOOR_INDEX, getFloor(a.floor).accent);
      }
    } else if (r < 0.82) {
      a.desiredPose = "thinking";
      a.statusText = bank ? pick(bank.thinking) : "Analisando...";
      a.nextDecisionAt = 6 + Math.random() * 5;
      this.planAgentWaypoints(a, 540 + Math.random() * 320, 0.08 + Math.random() * 0.45);
    } else {
      a.desiredPose = "idle";
      a.statusText = bank ? pick(bank.idle) : "Pronto · Online";
      a.nextDecisionAt = 5 + Math.random() * 4;
      this.planAgentWaypoints(
        a,
        Math.max(WALK_MIN_X + 40, Math.min(WALK_MAX_X - 60, a.homeX + (Math.random() - 0.5) * 220)),
        -0.12 + Math.random() * 0.65
      );
    }
  }

  private spawnDustPuff(x: number, y: number, z: number, facingLeft: boolean) {
    this.dust.push({
      x: x + (facingLeft ? 18 : -18),
      y: y - 4,
      z,
      vx: (facingLeft ? 1 : -1) * (14 + Math.random() * 14),
      vy: -(8 + Math.random() * 12),
      life: 0,
      maxLife: 0.42,
      size: 4 + Math.random() * 3,
    });
  }

  private updatePulses(dt: number) {
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      const dir = Math.sign(p.targetY - p.y);
      p.y += dir * p.speed * dt;
      if ((dir < 0 && p.y <= p.targetY) || (dir > 0 && p.y >= p.targetY) || dir === 0) {
        this.pulses.splice(i, 1);
      }
    }
  }

  private updateDust(dt: number) {
    for (let i = this.dust.length - 1; i >= 0; i--) {
      const d = this.dust[i];
      d.life += dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.life >= d.maxLife) this.dust.splice(i, 1);
    }
  }
}
