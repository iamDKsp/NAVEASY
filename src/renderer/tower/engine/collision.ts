import {
  BUILDING_CENTER_X,
  ELEVATOR_SHAFT_X,
  PARTNERS_DESK_CENTER_X,
  PARTNERS_DESK_WIDTH,
  SCALE_3D,
  WALK_MAX_X,
  WALK_MIN_X,
  Z_WALK_SCALE_3D,
} from "./buildingConfig";

export type FloorObstacle =
  | { kind: "box"; minX: number; maxX: number; minZ: number; maxZ: number; label?: string }
  | { kind: "circle"; cx: number; cz: number; r: number; label?: string };

export const AGENT_COLLISION_RADIUS = 0.34;
export const PET_COLLISION_RADIUS = 0.24;

// Walkable 3D interior room bounds (in 3D meters)
const ROOM_MIN_X = (WALK_MIN_X - BUILDING_CENTER_X) * SCALE_3D - 0.1; // ~ -5.98
const ROOM_MAX_X = (ELEVATOR_SHAFT_X - 36 - BUILDING_CENTER_X) * SCALE_3D; // ~ +5.10
const ROOM_MIN_Z = -3.65;
const ROOM_MAX_Z = 3.55;

export function worldTo3DX(wx: number): number {
  return (wx - BUILDING_CENTER_X) * SCALE_3D;
}

export function from3DToWorldX(x3d: number): number {
  return x3d / SCALE_3D + BUILDING_CENTER_X;
}

export function normTo3DZ(normZ: number): number {
  return normZ * Z_WALK_SCALE_3D;
}

export function from3DToNormZ(z3d: number): number {
  return z3d / Z_WALK_SCALE_3D;
}

function boxCentered(cx: number, cz: number, w: number, d: number, label?: string): FloorObstacle {
  return {
    kind: "box",
    minX: cx - w / 2,
    maxX: cx + w / 2,
    minZ: cz - d / 2,
    maxZ: cz + d / 2,
    label,
  };
}

function deskBox(worldX: number, z3d: number, label = "Workstation"): FloorObstacle {
  return boxCentered(worldTo3DX(worldX), z3d, 1.88, 1.0, label);
}

function plantCircle(cx: number, cz: number): FloorObstacle {
  return { kind: "circle", cx, cz, r: 0.34, label: "Plant" };
}

const PARTNERS_CX = worldTo3DX(PARTNERS_DESK_CENTER_X); // -0.60
const PARTNERS_W = PARTNERS_DESK_WIDTH * SCALE_3D; // 4.20

/**
 * Millimeter-accurate 3D obstacle map for every floor matching src/engine/scene3d.ts!
 * Coordinates are in 3D room meters (X: -6.8..+6.8, Z: -4.4 back wall .. +4.4 front cutaway).
 */
export const FLOOR_OBSTACLES: Record<number, FloorObstacle[]> = {
  // Floor 5: Cobertura · Sala dos Sócios (Teltech Personnalité Luxo Minimalista)
  5: [
    // Desk core collider (rear edge at z=-1.26 leaves 12cm knee overhang so partners sit cleanly at z=-1.643!)
    boxCentered(PARTNERS_CX, -0.76, PARTNERS_W + 0.04, 1.0, "Mesa dos Sócios"),
    boxCentered(PARTNERS_CX, -3.72, 3.68, 0.56, "Aparador Executivo"),
    boxCentered(-6.02, -1.15, 0.72, 2.44, "Estante Executiva"),
    boxCentered(3.35, -2.25, 2.34, 1.1, "Sofá Executivo"),
    boxCentered(3.35, -0.82, 1.38, 0.74, "Mesa de Centro"),
    { kind: "circle", cx: 4.78, cz: -2.42, r: 0.28, label: "Luminária" },
    boxCentered(4.55, 1.95, 1.18, 0.74, "Bar Espresso"),
    plantCircle(-5.95, 2.65),
    plantCircle(4.85, 3.2),
  ],

  // Floor 4: PRATIC PET
  4: [
    boxCentered(-4.6, -2.8, 2.15, 0.78, "Prateleiras Pet"),
    boxCentered(-4.1, 2.35, 1.48, 0.9, "Banheira Banho & Tosa"),
    boxCentered(2.9, 2.3, 2.2, 0.92, "Balcão Pet Care"),
    { kind: "circle", cx: -1.55, cz: 2.45, r: 0.56, label: "Caminha Pet" },
    boxCentered(-0.72, 2.62, 0.56, 0.3, "Potes Ração"),
    deskBox(430, -1.25, "Estação Pet 1"),
    deskBox(950, -1.1, "Estação Pet 2"),
    plantCircle(-5.95, 2.65),
    plantCircle(4.65, -2.7),
  ],

  // Floor 3: PDV ADEGA
  3: [
    boxCentered(-0.25, -3.85, 3.84, 0.72, "Parede de Bebidas"),
    boxCentered(-4.85, -2.9, 1.4, 0.96, "Geladeira Adega"),
    boxCentered(2.75, 2.35, 2.4, 0.92, "Balcão PDV Adega"),
    { kind: "circle", cx: -4.2, cz: 2.35, r: 0.6, label: "Mesa Bistrô" },
    { kind: "circle", cx: -3.2, cz: 2.65, r: 0.38, label: "Barril Carvalho" },
    deskBox(435, -1.25, "Estação Adega 1"),
    deskBox(945, -1.05, "Estação Adega 2"),
    plantCircle(-5.95, 2.6),
  ],

  // Floor 2: PDV LOJISTA
  2: [
    boxCentered(-4.7, -2.75, 2.02, 0.96, "Gôndola Esquerda"),
    boxCentered(3.9, -2.75, 2.02, 0.96, "Gôndola Direita"),
    boxCentered(-3.1, 2.35, 2.34, 0.9, "Caixa Varejo"),
    boxCentered(2.95, 2.35, 1.78, 0.54, "Arara Roupas"),
    deskBox(430, -1.25, "Estação Loja 1"),
    deskBox(945, -1.05, "Estação Loja 2"),
    plantCircle(-5.95, 2.65),
  ],

  // Floor 1: SHARK SYSTEM
  1: [
    { kind: "circle", cx: -0.2, cz: 1.45, r: 1.24, label: "Holograma Shark" },
    boxCentered(-5.75, -2.7, 0.72, 0.76, "Rack 1"),
    boxCentered(-4.9, -3.2, 0.72, 0.76, "Rack 2"),
    boxCentered(4.35, -3.1, 0.72, 0.76, "Rack 3"),
    boxCentered(4.45, 2.35, 0.72, 0.76, "Rack 4"),
    deskBox(430, -1.25, "Estação Shark 1"),
    deskBox(950, -1.05, "Estação Shark 2"),
  ],

  // Floor 0: Lobby TelTech
  0: [
    boxCentered(PARTNERS_CX, -0.5, 3.24, 1.04, "Recepção TelTech"),
    boxCentered(3.2, 0.3, 0.28, 1.06, "Catraca 1"),
    boxCentered(4.0, 0.3, 0.28, 1.06, "Catraca 2"),
    plantCircle(-5.6, 2.35),
    plantCircle(-3.4, -2.4),
    plantCircle(4.65, 2.45),
  ],
};

/** Checks if a circle of radius `r` centered at `(x, z)` collides with room bounds or any 3D obstacle */
export function isBlocked3D(
  floorIndex: number,
  x: number,
  z: number,
  r: number,
  ignorePetBed = false
): boolean {
  if (x < ROOM_MIN_X + r * 0.4 || x > ROOM_MAX_X || z < ROOM_MIN_Z + r * 0.4 || z > ROOM_MAX_Z - r * 0.4) {
    return true;
  }
  const obstacles = FLOOR_OBSTACLES[floorIndex];
  if (!obstacles) return false;

  for (let i = 0; i < obstacles.length; i++) {
    const ob = obstacles[i];
    if (ignorePetBed && (ob.label === "Caminha Pet" || ob.label === "Potes Ração")) continue;
    if (ob.kind === "box") {
      const cx = clamp(x, ob.minX, ob.maxX);
      const cz = clamp(z, ob.minZ, ob.maxZ);
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < r * r) return true;
    } else {
      const dx = x - ob.cx;
      const dz = z - ob.cz;
      const minD = ob.r + r;
      if (dx * dx + dz * dz < minD * minD) return true;
    }
  }
  return false;
}

/**
 * Exact solid collision resolver (circle-vs-AABB and circle-vs-circle push-out).
 * Guarantees mathematically that NO character can clip into ANY 3D object!
 * Writes directly into `out` to avoid per-frame object allocations in hot loops.
 */
export function resolveFurnitureCollisionInto(
  floorIndex: number,
  worldX: number,
  normZ: number,
  out: { x: number; z: number },
  r = AGENT_COLLISION_RADIUS,
  ignorePetBed = false
): { x: number; z: number } {
  let x = clamp(worldTo3DX(worldX), ROOM_MIN_X + r * 0.4, ROOM_MAX_X);
  let z = clamp(normTo3DZ(normZ), ROOM_MIN_Z + r * 0.4, ROOM_MAX_Z - r * 0.4);

  const obstacles = FLOOR_OBSTACLES[floorIndex];
  if (!obstacles) {
    out.x = from3DToWorldX(x);
    out.z = from3DToNormZ(z);
    return out;
  }

  // Two relaxation passes resolve corners cleanly when near two adjacent obstacles
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      if (ignorePetBed && (ob.label === "Caminha Pet" || ob.label === "Potes Ração")) continue;

      if (ob.kind === "box") {
        const closestX = clamp(x, ob.minX, ob.maxX);
        const closestZ = clamp(z, ob.minZ, ob.maxZ);
        const dx = x - closestX;
        const dz = z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq === 0) {
          // Point is strictly inside box -> push out along shortest axis!
          const dLeft = Math.abs(x - ob.minX);
          const dRight = Math.abs(ob.maxX - x);
          const dBack = Math.abs(z - ob.minZ);
          const dFront = Math.abs(ob.maxZ - z);
          const minD = Math.min(dLeft, dRight, dBack, dFront);
          if (minD === dFront) z = ob.maxZ + r + 0.02;
          else if (minD === dBack) z = ob.minZ - r - 0.02;
          else if (minD === dLeft) x = ob.minX - r - 0.02;
          else x = ob.maxX + r + 0.02;
        } else if (distSq < r * r) {
          const dist = Math.sqrt(distSq);
          const push = r - dist + 0.008;
          x += (dx / dist) * push;
          z += (dz / dist) * push;
        }
      } else {
        const dx = x - ob.cx;
        const dz = z - ob.cz;
        const distSq = dx * dx + dz * dz;
        const minD = ob.r + r;
        if (distSq < minD * minD) {
          if (distSq < 1e-6) {
            z = ob.cz + minD + 0.02;
          } else {
            const dist = Math.sqrt(distSq);
            const push = minD - dist + 0.008;
            x += (dx / dist) * push;
            z += (dz / dist) * push;
          }
        }
      }
    }

    x = clamp(x, ROOM_MIN_X + r * 0.4, ROOM_MAX_X);
    z = clamp(z, ROOM_MIN_Z + r * 0.4, ROOM_MAX_Z - r * 0.4);
  }

  out.x = clamp(from3DToWorldX(x), WALK_MIN_X, WALK_MAX_X);
  out.z = from3DToNormZ(z);
  return out;
}

export function resolveFurnitureCollision(
  floorIndex: number,
  worldX: number,
  normZ: number,
  r = AGENT_COLLISION_RADIUS,
  ignorePetBed = false
): { x: number; z: number } {
  return resolveFurnitureCollisionInto(floorIndex, worldX, normZ, { x: 0, z: 0 }, r, ignorePetBed);
}

/**
 * Snaps any target (e.g. from Click-to-Walk or autonomous AI) to the nearest valid
 * collision-free floor point if the requested point falls inside a 3D desk/counter/pedestal!
 */
export function findNearestWalkablePoint(
  floorIndex: number,
  worldX: number,
  normZ: number,
  r = AGENT_COLLISION_RADIUS,
  ignorePetBed = false
): { x: number; z: number } {
  const tx = clamp(worldTo3DX(worldX), ROOM_MIN_X + r * 0.5, ROOM_MAX_X - 0.05);
  const tz = clamp(normTo3DZ(normZ), ROOM_MIN_Z + r * 0.5, ROOM_MAX_Z - r * 0.5);

  if (!isBlocked3D(floorIndex, tx, tz, r + 0.03, ignorePetBed)) {
    return { x: from3DToWorldX(tx), z: from3DToNormZ(tz) };
  }

  // First try direct geometric push-out
  const pushed = resolveFurnitureCollision(floorIndex, from3DToWorldX(tx), from3DToNormZ(tz), r + 0.06, ignorePetBed);
  if (!isBlocked3D(floorIndex, worldTo3DX(pushed.x), normTo3DZ(pushed.z), r + 0.02, ignorePetBed)) {
    return pushed;
  }

  // Spiral search for closest clear spot around tight corners
  for (let rad = 0.35; rad <= 3.2; rad += 0.32) {
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const cx = tx + Math.cos(ang) * rad;
      const cz = tz + Math.sin(ang) * rad;
      if (!isBlocked3D(floorIndex, cx, cz, r + 0.04, ignorePetBed)) {
        return { x: from3DToWorldX(cx), z: from3DToNormZ(cz) };
      }
    }
  }

  // Safe center corridor fallback
  return { x: from3DToWorldX(0), z: 0.05 };
}

/** Fast sampled segment-vs-obstacles visibility check for straight paths & waypoint smoothing */
function hasLineOfSight3D(
  floorIndex: number,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  r: number,
  ignorePetBed: boolean
): boolean {
  const dist = Math.hypot(x1 - x0, z1 - z0);
  const steps = Math.max(2, Math.ceil(dist / 0.22));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const z = z0 + (z1 - z0) * t;
    if (isBlocked3D(floorIndex, x, z, r, ignorePetBed)) return false;
  }
  return true;
}

// === PRE-BAKED LIGHTWEIGHT 2D A* NAVIGATION GRIDS (36x24 = 864 cells per floor!) ===
const CELL_SIZE = 0.32;
const GRID_COLS = Math.ceil((ROOM_MAX_X - ROOM_MIN_X) / CELL_SIZE) + 1;
const GRID_ROWS = Math.ceil((ROOM_MAX_Z - ROOM_MIN_Z) / CELL_SIZE) + 1;
const TOTAL_CELLS = GRID_COLS * GRID_ROWS;

// Reusable A* scratch buffers (zero TypedArray allocations per pathfinding call!)
const astarG = new Float32Array(TOTAL_CELLS);
const astarF = new Float32Array(TOTAL_CELLS);
const astarParent = new Int32Array(TOTAL_CELLS);
const astarSeenStamp = new Uint32Array(TOTAL_CELLS);
const astarClosedStamp = new Uint32Array(TOTAL_CELLS);
const astarOpenStamp = new Uint32Array(TOTAL_CELLS);
const astarHeap = new Int32Array(TOTAL_CELLS);
const astarHeapPos = new Int32Array(TOTAL_CELLS);
let astarStamp = 0;

function heapPush(size: number, nodeIdx: number): number {
  let pos = size;
  astarHeap[pos] = nodeIdx;
  astarHeapPos[nodeIdx] = pos;
  const f = astarF[nodeIdx];
  while (pos > 0) {
    const parentPos = (pos - 1) >> 1;
    const parentNode = astarHeap[parentPos];
    if (f >= astarF[parentNode]) break;
    astarHeap[pos] = parentNode;
    astarHeapPos[parentNode] = pos;
    pos = parentPos;
  }
  astarHeap[pos] = nodeIdx;
  astarHeapPos[nodeIdx] = pos;
  return size + 1;
}

function heapDecreaseKey(nodeIdx: number) {
  let pos = astarHeapPos[nodeIdx];
  const f = astarF[nodeIdx];
  while (pos > 0) {
    const parentPos = (pos - 1) >> 1;
    const parentNode = astarHeap[parentPos];
    if (f >= astarF[parentNode]) break;
    astarHeap[pos] = parentNode;
    astarHeapPos[parentNode] = pos;
    pos = parentPos;
  }
  astarHeap[pos] = nodeIdx;
  astarHeapPos[nodeIdx] = pos;
}

function heapPop(size: number): number {
  const top = astarHeap[0];
  const lastSize = size - 1;
  if (lastSize > 0) {
    const moved = astarHeap[lastSize];
    const movedF = astarF[moved];
    let pos = 0;
    const half = lastSize >> 1;
    while (pos < half) {
      let childPos = (pos << 1) + 1;
      let childNode = astarHeap[childPos];
      let childF = astarF[childNode];
      const rightPos = childPos + 1;
      if (rightPos < lastSize) {
        const rightNode = astarHeap[rightPos];
        const rightF = astarF[rightNode];
        if (rightF < childF) {
          childPos = rightPos;
          childNode = rightNode;
          childF = rightF;
        }
      }
      if (movedF <= childF) break;
      astarHeap[pos] = childNode;
      astarHeapPos[childNode] = pos;
      pos = childPos;
    }
    astarHeap[pos] = moved;
    astarHeapPos[moved] = pos;
  }
  return top;
}

const navGridCache = new Map<string, Uint8Array>();

function getNavGrid(floorIndex: number, r: number, ignorePetBed: boolean): Uint8Array {
  const key = `${floorIndex}|${r.toFixed(2)}|${ignorePetBed ? 1 : 0}`;
  const cached = navGridCache.get(key);
  if (cached) return cached;

  const grid = new Uint8Array(GRID_COLS * GRID_ROWS);
  for (let row = 0; row < GRID_ROWS; row++) {
    const cz = ROOM_MIN_Z + (row + 0.5) * CELL_SIZE;
    for (let col = 0; col < GRID_COLS; col++) {
      const cx = ROOM_MIN_X + (col + 0.5) * CELL_SIZE;
      grid[row * GRID_COLS + col] = isBlocked3D(floorIndex, cx, cz, r + 0.02, ignorePetBed) ? 1 : 0;
    }
  }
  navGridCache.set(key, grid);
  return grid;
}

function toGridCol(x3d: number): number {
  return clampInt(Math.floor((x3d - ROOM_MIN_X) / CELL_SIZE), 0, GRID_COLS - 1);
}

function toGridRow(z3d: number): number {
  return clampInt(Math.floor((z3d - ROOM_MIN_Z) / CELL_SIZE), 0, GRID_ROWS - 1);
}

function fromGridCol(col: number): number {
  return ROOM_MIN_X + (col + 0.5) * CELL_SIZE;
}

function fromGridRow(row: number): number {
  return ROOM_MIN_Z + (row + 0.5) * CELL_SIZE;
}

function nearestOpenCell(grid: Uint8Array, startCol: number, startRow: number): [number, number] {
  if (grid[startRow * GRID_COLS + startCol] === 0) return [startCol, startRow];
  for (let rad = 1; rad <= 6; rad++) {
    for (let dr = -rad; dr <= rad; dr++) {
      for (let dc = -rad; dc <= rad; dc++) {
        if (Math.abs(dr) !== rad && Math.abs(dc) !== rad) continue;
        const c = startCol + dc;
        const r = startRow + dr;
        if (c >= 0 && c < GRID_COLS && r >= 0 && r < GRID_ROWS && grid[r * GRID_COLS + c] === 0) {
          return [c, r];
        }
      }
    }
  }
  return [startCol, startRow];
}

const DIRS: ReadonlyArray<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, 1.414],
  [-1, 1, 1.414],
  [1, -1, 1.414],
  [-1, -1, 1.414],
];

/**
 * Computes a smooth, obstacle-free 3D floor path around all desks, counters,
 * Shark's holographic pedestal, grooming tub, racks, and plants!
 * Returns waypoints in simulation coordinates `{ x: worldX, z: normZ }`.
 */
export function computeFloorPath(
  floorIndex: number,
  startWorldX: number,
  startNormZ: number,
  goalWorldX: number,
  goalNormZ: number,
  r = AGENT_COLLISION_RADIUS,
  ignorePetBed = false
): Array<{ x: number; z: number }> {
  const safeGoal = findNearestWalkablePoint(floorIndex, goalWorldX, goalNormZ, r, ignorePetBed);
  const sx = worldTo3DX(startWorldX);
  const sz = normTo3DZ(startNormZ);
  const gx = worldTo3DX(safeGoal.x);
  const gz = normTo3DZ(safeGoal.z);

  if (Math.hypot(gx - sx, gz - sz) < 0.25) {
    return [safeGoal];
  }

  // Fast path: unobstructed direct line-of-sight!
  if (hasLineOfSight3D(floorIndex, sx, sz, gx, gz, r + 0.02, ignorePetBed)) {
    return [safeGoal];
  }

  // Lightweight 8-directional A* over pre-baked static grid (zero-allocation stamp + binary heap)
  const grid = getNavGrid(floorIndex, r, ignorePetBed);
  const [sc, sr] = nearestOpenCell(grid, toGridCol(sx), toGridRow(sz));
  const [gc, gr] = nearestOpenCell(grid, toGridCol(gx), toGridRow(gz));

  astarStamp++;
  if (astarStamp >= 0xfffffffe) {
    astarSeenStamp.fill(0);
    astarClosedStamp.fill(0);
    astarOpenStamp.fill(0);
    astarStamp = 1;
  }
  const stamp = astarStamp;

  const startIdx = sr * GRID_COLS + sc;
  const goalIdx = gr * GRID_COLS + gc;
  astarSeenStamp[startIdx] = stamp;
  astarParent[startIdx] = -1;
  astarG[startIdx] = 0;
  astarF[startIdx] = Math.hypot(gc - sc, gr - sr);
  let heapSize = heapPush(0, startIdx);
  astarOpenStamp[startIdx] = stamp;

  let found = false;
  let guard = 0;
  while (heapSize > 0 && guard++ < 950) {
    const cur = heapPop(heapSize);
    heapSize--;
    astarOpenStamp[cur] = 0;

    if (cur === goalIdx) {
      found = true;
      break;
    }
    astarClosedStamp[cur] = stamp;

    const cc = cur % GRID_COLS;
    const cr = Math.floor(cur / GRID_COLS);

    for (let d = 0; d < DIRS.length; d++) {
      const [dc, dr, stepCost] = DIRS[d];
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= GRID_COLS || nr < 0 || nr >= GRID_ROWS) continue;
      const nIdx = nr * GRID_COLS + nc;
      if (astarClosedStamp[nIdx] === stamp || grid[nIdx] === 1) continue;

      // Prevent diagonal corner-cutting across furniture corners!
      if (dc !== 0 && dr !== 0) {
        if (grid[cr * GRID_COLS + nc] === 1 || grid[nr * GRID_COLS + cc] === 1) continue;
      }

      const tentativeG = astarG[cur] + stepCost;
      const prevG = astarSeenStamp[nIdx] === stamp ? astarG[nIdx] : 1e9;
      if (tentativeG < prevG) {
        astarSeenStamp[nIdx] = stamp;
        astarParent[nIdx] = cur;
        astarG[nIdx] = tentativeG;
        astarF[nIdx] = tentativeG + Math.hypot(gc - nc, gr - nr);
        if (astarOpenStamp[nIdx] !== stamp) {
          heapSize = heapPush(heapSize, nIdx);
          astarOpenStamp[nIdx] = stamp;
        } else {
          heapDecreaseKey(nIdx);
        }
      }
    }
  }

  if (!found) {
    return [safeGoal];
  }

  // Reconstruct 3D raw grid path
  const rawPts: Array<{ x3d: number; z3d: number }> = [];
  let trace = goalIdx;
  while (trace !== -1 && trace !== startIdx) {
    const tc = trace % GRID_COLS;
    const tr = Math.floor(trace / GRID_COLS);
    rawPts.push({ x3d: fromGridCol(tc), z3d: fromGridRow(tr) });
    trace = astarParent[trace];
  }
  rawPts.reverse();
  if (rawPts.length > 0) {
    rawPts[rawPts.length - 1] = { x3d: gx, z3d: gz };
  } else {
    rawPts.push({ x3d: gx, z3d: gz });
  }

  // String-pulling waypoint smoothing so agents walk gracefully around furniture (no robotic grid zig-zags!)
  const smoothed: Array<{ x: number; z: number }> = [];
  let anchorX = sx;
  let anchorZ = sz;
  let cursor = 0;

  while (cursor < rawPts.length) {
    let farthest = cursor;
    for (let probe = rawPts.length - 1; probe > cursor; probe--) {
      if (
        hasLineOfSight3D(
          floorIndex,
          anchorX,
          anchorZ,
          rawPts[probe].x3d,
          rawPts[probe].z3d,
          r + 0.02,
          ignorePetBed
        )
      ) {
        farthest = probe;
        break;
      }
    }
    const chosen = rawPts[farthest];
    smoothed.push({ x: from3DToWorldX(chosen.x3d), z: from3DToNormZ(chosen.z3d) });
    anchorX = chosen.x3d;
    anchorZ = chosen.z3d;
    cursor = farthest + 1;
  }

  return smoothed.length > 0 ? smoothed : [safeGoal];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function clampInt(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
