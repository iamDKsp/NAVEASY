import type { AgentAccessory, AgentEntity, FloorConfig } from "./types";

/**
 * TELTECH TOWER — Architectural World Coordinates
 *
 * World origin (0, 0) sits near the top-left above the rooftop crown.
 * Building spans X = [BUILDING_LEFT .. BUILDING_RIGHT] and stacks 6 levels:
 *   Floor 5 (Top): Cobertura Executiva — Sala dos Sócios (Tarcísio & Lucas, mesa compartilhada)
 *   Floor 4: PRATIC PET
 *   Floor 3: PDV ADEGA
 *   Floor 2: PDV LOJISTA
 *   Floor 1: SHARK SYSTEM
 *   Floor 0 (Ground): Lobby TelTech & Praça
 */
export const PENTHOUSE_FLOOR_INDEX = 5;
export const PROJECT_FLOOR_MIN = 1;
export const PROJECT_FLOOR_MAX = 4;

export const BUILDING_LEFT = 120;
export const BUILDING_WIDTH = 1360;
export const BUILDING_RIGHT = BUILDING_LEFT + BUILDING_WIDTH; // 1480
export const BUILDING_CENTER_X = BUILDING_LEFT + BUILDING_WIDTH / 2; // 800

export const ROOFTOP_HEIGHT = 230;
export const ROOFTOP_TOP_Y = 80;
export const TOWER_TOP_Y = ROOFTOP_TOP_Y + ROOFTOP_HEIGHT; // 310

export const FLOOR_HEIGHT = 340;
export const LOBBY_HEIGHT = 300;
export const SLAB_THICKNESS = 20;

/** Glass panoramic elevator shaft on the right side of the tower */
export const ELEVATOR_SHAFT_X = BUILDING_RIGHT - 134; // 1346
export const ELEVATOR_SHAFT_W = 108;
export const ELEVATOR_CENTER_X = ELEVATOR_SHAFT_X + ELEVATOR_SHAFT_W / 2; // 1400
export const ELEVATOR_WAIT_X = ELEVATOR_SHAFT_X - 46; // 1300
export const ELEVATOR_WAIT_Z = -0.12;

/** Shared 3D world-to-meter architectural conversion constants (keeps 3D visuals & physics 100% aligned!) */
export const SCALE_3D = 0.01; // 100 world px = 1.0 3D meter
export const ROOM_DEPTH_3D = 8.8; // z in [-4.4 back wall .. +4.4 front cutaway]
export const Z_WALK_SCALE_3D = 3.1; // Maps agent normZ [-1..1] to 3D Z meters

/** Vertical glowing fiber-optic data conduit on the left architectural spine */
export const FIBER_CONDUIT_X = BUILDING_LEFT + 30;

/** Walkable interior bounds on each floor (between left spine and elevator shaft) */
export const WALK_MIN_X = BUILDING_LEFT + 92;
export const WALK_MAX_X = ELEVATOR_SHAFT_X - 44;

/** Penthouse Shared Executive Desk coordinates (Tarcísio & Lucas share this table, centered cleanly in the room!) */
export const PARTNERS_DESK_CENTER_X = BUILDING_LEFT + 620; // 740 -> x3d = -0.60m (centered in 12m room!)
export const PARTNERS_DESK_WIDTH = 420; // 4.20m executive walnut table
export const TARCISIO_DESK_X = PARTNERS_DESK_CENTER_X - 92; // 648 -> x3d = -1.52m
export const LUCAS_DESK_X = PARTNERS_DESK_CENTER_X + 92; // 832 -> x3d = +0.32m
/** Ergonomic seated depth behind the shared executive desk (z3d = -1.643m, tucked cleanly into executive chairs) */
export const PARTNERS_DESK_NORM_Z = -0.53;

export interface PenthouseSpot {
  id: string;
  x: number;
  z: number;
  facingLeft: boolean;
  pose: "working" | "thinking" | "idle";
  statusText: string;
}

/** Curated collision-safe semantic spots inside the Penthouse for living partner routines */
export const PENTHOUSE_SPOTS: Record<
  "kpiWallLeft" | "kpiWallRight" | "loungeLeft" | "loungeRight" | "espressoBar" | "panoramicLeft" | "panoramicRight",
  PenthouseSpot
> = {
  kpiWallLeft: {
    id: "kpiWallLeft",
    x: 335,
    z: -0.68,
    facingLeft: false,
    pose: "thinking",
    statusText: "Analisando KPIs dos 4 projetos",
  },
  kpiWallRight: {
    id: "kpiWallRight",
    x: 415,
    z: -0.62,
    facingLeft: true,
    pose: "thinking",
    statusText: "Validando métricas da torre",
  },
  loungeLeft: {
    id: "loungeLeft",
    x: 1040,
    z: 0.16,
    facingLeft: false,
    pose: "thinking",
    statusText: "Alinhamento estratégico no Lounge",
  },
  loungeRight: {
    id: "loungeRight",
    x: 1135,
    z: 0.16,
    facingLeft: true,
    pose: "thinking",
    statusText: "Revisando estratégia no Lounge",
  },
  espressoBar: {
    id: "espressoBar",
    x: 1150,
    z: 0.62,
    facingLeft: false,
    pose: "idle",
    statusText: "Pausa no Bar Espresso",
  },
  panoramicLeft: {
    id: "panoramicLeft",
    x: 550,
    z: 0.64,
    facingLeft: false,
    pose: "thinking",
    statusText: "Planejando expansão TelTech",
  },
  panoramicRight: {
    id: "panoramicRight",
    x: 910,
    z: 0.64,
    facingLeft: true,
    pose: "thinking",
    statusText: "Observando o skyline da torre",
  },
};

const FLOOR_SPECS: Array<Omit<FloorConfig, "topY" | "floorY" | "height">> = [
  {
    index: 5,
    code: "05",
    name: "Cobertura · Sala dos Sócios",
    shortName: "Sócios",
    subtitle: "Tarcísio & Lucas · Teltech Personnalité",
    theme: "penthouse",
    accent: "#FFFFFF",
    accentSoft: "rgba(255, 255, 255, 0.09)",
    keywords: ["teltech", "tower", "harness", "obsidian", "kanban", "socio", "estrat", "diretoria"],
  },
  {
    index: 4,
    code: "04",
    name: "PRATIC PET",
    shortName: "PRATIC PET",
    subtitle: "Uma solução Pratic · Banho, Tosa & Clínica",
    theme: "pratic_pet",
    accent: "#10B981",
    accentSoft: "rgba(16, 185, 129, 0.14)",
    keywords: ["pratic", "pet", "banho", "tosa", "vet", "clinica", "racao", "petshop", "animal"],
  },
  {
    index: 3,
    code: "03",
    name: "PDV ADEGA",
    shortName: "PDV ADEGA",
    subtitle: "Frente de Caixa · Bebidas · Estoque & Combos",
    theme: "pdv_adega",
    accent: "#F59E0B",
    accentSoft: "rgba(245, 158, 11, 0.14)",
    keywords: ["adega", "bebida", "cerveja", "vinho", "combo", "gelada", "drink", "pdv adega"],
  },
  {
    index: 2,
    code: "02",
    name: "PDV LOJISTA",
    shortName: "PDV LOJISTA",
    subtitle: "Varejo · NFC-e · Grade & Frente de Loja",
    theme: "pdv_lojista",
    accent: "#A855F7",
    accentSoft: "rgba(168, 85, 247, 0.14)",
    keywords: ["lojista", "loja", "varejo", "nfe", "nfce", "grade", "etiqueta", "pdv", "caixa"],
  },
  {
    index: 1,
    code: "01",
    name: "SHARK SYSTEM",
    shortName: "SHARK SYSTEM",
    subtitle: "Core ERP · Automação · APIs & Telemetria",
    theme: "shark_system",
    accent: "#06B6D4",
    accentSoft: "rgba(6, 182, 212, 0.14)",
    keywords: ["shark", "system", "erp", "core", "api", "automacao", "hub", "webhook", "motor"],
  },
  {
    index: 0,
    code: "T",
    name: "Lobby TelTech",
    shortName: "Lobby",
    subtitle: "Recepção · Elevador Panorâmico · Acesso",
    theme: "lobby",
    accent: "#D4D4D8",
    accentSoft: "rgba(255, 255, 255, 0.07)",
    keywords: ["lobby", "recepcao"],
  },
];

export const FLOORS: FloorConfig[] = FLOOR_SPECS.map((spec, idxFromTop) => {
  const height = spec.index === 0 ? LOBBY_HEIGHT : FLOOR_HEIGHT;
  const topY = TOWER_TOP_Y + idxFromTop * FLOOR_HEIGHT;
  const floorY = topY + height - SLAB_THICKNESS - 2;
  return {
    ...spec,
    topY,
    floorY,
    height,
  };
});

export const FLOOR_BY_INDEX = new Map<number, FloorConfig>(
  FLOORS.map((f) => [f.index, f])
);

export const GROUND_Y = FLOORS[FLOORS.length - 1].topY + LOBBY_HEIGHT;
export const WORLD_TOTAL_HEIGHT = GROUND_Y + 140;

export function getFloor(index: number): FloorConfig {
  return FLOOR_BY_INDEX.get(index) ?? FLOORS[0];
}

export function mapTextToFloorIndex(text: string): number {
  const lower = text.toLowerCase();
  for (const floor of FLOORS) {
    if (floor.index === 0) continue;
    if (floor.keywords.some((kw) => lower.includes(kw))) {
      return floor.index;
    }
  }
  return PENTHOUSE_FLOOR_INDEX;
}

/**
 * Collision-safe workstation coordinates per floor for multiple simultaneous
 * Antigravity conversations (employees) on the same project floor.
 */
export const FLOOR_WORKSTATION_SLOTS: Record<number, Array<{ x: number; z: number; facingLeft: boolean }>> = {
  5: [
    { x: 430, z: 0.42, facingLeft: false },
    { x: 1010, z: 0.42, facingLeft: true },
    { x: 560, z: 0.58, facingLeft: false },
    { x: 890, z: 0.58, facingLeft: true },
  ],
  4: [
    { x: 430, z: -0.1, facingLeft: false },
    { x: 950, z: -0.05, facingLeft: true },
    { x: 560, z: 0.12, facingLeft: false },
    { x: 820, z: 0.14, facingLeft: true },
    { x: 340, z: 0.34, facingLeft: false },
    { x: 1040, z: 0.32, facingLeft: true },
  ],
  3: [
    { x: 435, z: -0.1, facingLeft: false },
    { x: 945, z: -0.04, facingLeft: true },
    { x: 580, z: 0.16, facingLeft: false },
    { x: 815, z: 0.18, facingLeft: true },
    { x: 345, z: 0.36, facingLeft: false },
    { x: 1050, z: 0.34, facingLeft: true },
  ],
  2: [
    { x: 430, z: -0.1, facingLeft: false },
    { x: 945, z: -0.04, facingLeft: true },
    { x: 575, z: 0.14, facingLeft: false },
    { x: 825, z: 0.16, facingLeft: true },
    { x: 340, z: 0.36, facingLeft: false },
    { x: 1045, z: 0.34, facingLeft: true },
  ],
  1: [
    { x: 430, z: -0.1, facingLeft: false },
    { x: 950, z: -0.04, facingLeft: true },
    { x: 575, z: 0.14, facingLeft: false },
    { x: 820, z: 0.16, facingLeft: true },
    { x: 340, z: 0.35, facingLeft: false },
    { x: 1050, z: 0.34, facingLeft: true },
  ],
  0: [
    { x: 520, z: 0.2, facingLeft: false },
    { x: 820, z: 0.2, facingLeft: true },
  ],
};

const SKINS = ["#F0C5A2", "#E3B492", "#D6A176", "#BD8862", "#CFA078", "#E6B89C", "#D9A87E", "#A6704D"];
const HAIRS = ["#1C1917", "#3B261C", "#18181B", "#291F1B", "#4C1D95", "#0F172A", "#451A03", "#1F2937"];
const HAIR_STYLES: Array<"spiky" | "bob" | "parted" | "curly" | "bun"> = [
  "parted",
  "bob",
  "curly",
  "spiky",
  "bun",
];

const FLOOR_UNIFORMS: Record<number, { outfits: string[]; accents: string[]; accessory?: AgentAccessory }> = {
  5: { outfits: ["#18181B", "#27272A"], accents: ["#FFFFFF", "#D4D4D8"] },
  4: { outfits: ["#065F46", "#064E3B", "#047857"], accents: ["#34D399", "#6EE7B7"], accessory: "pet_apron" },
  3: { outfits: ["#451A03", "#78350F", "#92400E"], accents: ["#FBBF24", "#FCD34D"], accessory: "adega_apron" },
  2: { outfits: ["#3B1C5A", "#2E1065", "#4C1D95"], accents: ["#C084FC", "#E879F9"], accessory: "retail_badge" },
  1: { outfits: ["#0C4A6E", "#155E75", "#164E63"], accents: ["#22D3EE", "#67E8F9"], accessory: "shark_visor" },
  0: { outfits: ["#27272A", "#3F3F46"], accents: ["#E4E4E7", "#A1A1AA"] },
};

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Generates a deterministic corporate character appearance for a dynamic Antigravity
 * conversation ID so the same conversation always looks like the same employee on its floor.
 */
export function buildProceduralAppearanceForFloor(
  floorIndex: number,
  seedId: string
): NonNullable<AgentEntity["appearance"]> {
  const h = hashSeed(seedId);
  const uniform = FLOOR_UNIFORMS[floorIndex] ?? FLOOR_UNIFORMS[1];
  return {
    skin: SKINS[h % SKINS.length],
    hair: HAIRS[(h >>> 4) % HAIRS.length],
    hairStyle: HAIR_STYLES[(h >>> 8) % HAIR_STYLES.length],
    outfit: uniform.outfits[(h >>> 12) % uniform.outfits.length],
    accent: uniform.accents[(h >>> 15) % uniform.accents.length],
    glasses: ((h >>> 18) & 3) === 0,
    accessory: uniform.accessory,
  };
}
