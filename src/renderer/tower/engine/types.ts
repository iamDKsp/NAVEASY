export type AgentPose = "idle" | "walk" | "working" | "thinking";

export type TimeOfDay = "night" | "sunset" | "day";

export type CameraPreset =
  | "lateral_left"
  | "diorama_left"
  | "frontal"
  | "diorama_right"
  | "lateral_right";

export type CameraStage = 0 | 1 | 2;

export type AgentAccessory = "pet_apron" | "adega_apron" | "retail_badge" | "shark_visor";

export type FloorTheme =
  | "lobby"
  | "shark_system"
  | "pdv_lojista"
  | "pdv_adega"
  | "pratic_pet"
  | "penthouse";

export interface FloorConfig {
  index: number; // 0 = Lobby .. 5 = Cobertura dos Sócios
  code: string;
  name: string;
  shortName: string;
  subtitle: string;
  theme: FloorTheme;
  accent: string;
  accentSoft: string;
  keywords: string[];
  /** World Y coordinate of the walkable floor surface (feet baseline). */
  floorY: number;
  /** Top ceiling Y of this floor slice in world coordinates. */
  topY: number;
  height: number;
}

export interface AgentEntity {
  id: string;
  name: string;
  role: string;
  isPartner: boolean;
  spriteKey?: "tarcisio" | "lucas";
  /** For procedural Escapists-2-style product agents */
  appearance?: {
    skin: string;
    hair: string;
    hairStyle: "spiky" | "bob" | "parted" | "curly" | "bun";
    outfit: string;
    accent: string;
    glasses?: boolean;
    accessory?: AgentAccessory;
  };
  homeFloor: number;
  homeX: number;
  /** Normalized room depth (-1 near rear wall .. +1 near front cutaway) used in 3D view */
  homeZ: number;
  floor: number;
  x: number;
  y: number; // world foot baseline Y (tracks elevator when riding)
  z: number;
  targetFloor: number;
  targetX: number;
  targetZ: number;
  /** Pre-computed collision-free waypoints around 3D furniture on the current floor */
  waypoints?: Array<{ x: number; z: number }>;
  facingLeft: boolean;
  pose: AgentPose;
  /** Desired pose upon reaching targetX/targetFloor */
  desiredPose: AgentPose;
  statusText: string;
  statusColor: string;
  /** Elevator travel FSM */
  travelPhase:
    | "none"
    | "walk_to_elevator"
    | "waiting_elevator"
    | "riding_elevator"
    | "exiting_elevator";
  /** Autonomous AI timer (seconds until next micro-behavior) */
  nextDecisionAt: number;
  /** Phase offset for organic desynchronized animations */
  animOffset: number;
  /** Linked live Antigravity conversation ID, if active */
  liveConversationId?: string;
  /** True when this employee represents a real Antigravity conversation/agent session */
  isLive?: boolean;
  /** True for default demo specialist placeholders (hidden when Live Mode is active) */
  isDemo?: boolean;
  /** Telemetry source of a live session */
  liveSource?: "hook" | "conversation_service" | "sdk" | "simulated_hook";
  /** Local project folder path mapped to this employee's floor */
  workspacePath?: string;
  /** Most recent Antigravity tool invoked by this employee */
  lastTool?: string;
  /** Most recent user prompt sent to this employee */
  lastPrompt?: string;
  /** Most recent assistant reply (available for SDK sessions) */
  lastReply?: string;
  /** Most recent error message from the live session, if any */
  error?: string;
  /** Machine name where the agent is executing */
  machineName?: string;
  /** ISO timestamp of last live update */
  updatedAt?: string;
}

/** Animated 2D pet mascot roaming PRATIC PET (Floor 4) */
export interface PetMascotEntity {
  name: string;
  floor: number;
  x: number;
  y: number;
  z: number;
  targetX: number;
  targetZ: number;
  waypoints?: Array<{ x: number; z: number }>;
  facingLeft: boolean;
  state: "sit" | "trot" | "happy";
  nextDecisionAt: number;
}

/** Glowing 3D floor ripple beacon when user clicks a point on the floor to send an agent */
export interface WalkMarker3D {
  id: number;
  floor: number;
  x: number;
  z: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface ElevatorState {
  currentY: number;
  targetFloor: number;
  currentFloor: number;
  doorOpen: number; // 0 closed .. 1 fully open
  state: "idle" | "moving" | "opening" | "boarding" | "closing";
  stateTimer: number;
  queue: number[];
  riderIds: string[];
}

export interface DataPulse {
  id: number;
  y: number;
  targetY: number;
  speed: number;
  color: string;
  size: number;
}

export interface DustPuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
}

export interface ActivityLogItem {
  id: string;
  time: string;
  floor: number;
  agentName: string;
  message: string;
  accent: string;
}

export type CameraMode = "overview" | "floor" | "partners" | "follow" | "prop" | "free" | "home";

export interface CameraSnapshot {
  x: number;
  y: number;
  zoom: number;
  mode: CameraMode;
  focusedFloor: number | null;
  followAgentId: string | null;
  tourActive: boolean;
  /** 0 = flat telephoto building elevation, 1 = deep 3D perspective diorama */
  blend3D: number;
  is3DActive: boolean;
  orbitYaw: number;
  orbitPitch: number;
  preset: CameraPreset;
  guidedMode: boolean;
  zoomStage: CameraStage;
}
