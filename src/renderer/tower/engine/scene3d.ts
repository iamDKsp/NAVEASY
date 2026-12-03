import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { FusedBloomPipeline } from "./bloomPipeline";
import {
  BUILDING_CENTER_X,
  BUILDING_LEFT,
  BUILDING_RIGHT,
  BUILDING_WIDTH,
  ELEVATOR_CENTER_X,
  ELEVATOR_SHAFT_W,
  ELEVATOR_SHAFT_X,
  FIBER_CONDUIT_X,
  FLOORS,
  GROUND_Y,
  LUCAS_DESK_X,
  PARTNERS_DESK_CENTER_X,
  PARTNERS_DESK_NORM_Z,
  PARTNERS_DESK_WIDTH,
  PENTHOUSE_FLOOR_INDEX,
  ROOM_DEPTH_3D,
  SCALE_3D,
  SLAB_THICKNESS,
  TARCISIO_DESK_X,
  TOWER_TOP_Y,
  WALK_MAX_X,
  WALK_MIN_X,
  Z_WALK_SCALE_3D,
  getFloor,
} from "./buildingConfig";
import type { CameraController } from "./camera";
import {
  PARTNER_SHEET_COLS,
  PARTNER_SHEET_INDEX,
  PARTNER_SHEET_ROWS,
  drawPetMascot2D,
  drawProceduralEscapistAgent,
  roundRect,
  type LoadedAssets,
  type PartnerPoseKey,
} from "./spriteHelpers";
import type { TowerSimulation } from "./simulation";
import type { AgentEntity, FloorConfig, FloorTheme, PetMascotEntity, TimeOfDay } from "./types";

const SCALE = SCALE_3D;
const ROOM_DEPTH = ROOM_DEPTH_3D;
const HALF_DEPTH = ROOM_DEPTH / 2;
const BACK_WALL_Z = -HALF_DEPTH;
const FRONT_EDGE_Z = HALF_DEPTH;
const Z_WALK_SCALE = Z_WALK_SCALE_3D;

const FOV_OVERVIEW_DEG = 8.5;
const FOV_3D_DEG = 38.0;

function to3DX(wx: number): number {
  return (wx - BUILDING_CENTER_X) * SCALE;
}

function from3DX(x3d: number): number {
  return x3d / SCALE + BUILDING_CENTER_X;
}

function to3DY(wy: number): number {
  return (GROUND_Y - wy) * SCALE;
}

function to3DZ(normZ: number): number {
  return normZ * Z_WALK_SCALE;
}

function from3DZ(z3d: number): number {
  return z3d / Z_WALK_SCALE;
}

export type SceneHitResult =
  | { kind: "agent"; agent: AgentEntity }
  | {
      kind: "prop";
      floorIndex: number;
      label: string;
      worldX: number;
      worldY: number;
      focusZ: number;
      yawHint: number;
    }
  | { kind: "floorPoint"; floorIndex: number; worldX: number; normZ: number }
  | { kind: "floorBand"; floorIndex: number }
  | null;

interface ScreenTelemetrySnapshot {
  bridgeOnline: boolean;
  liveMode: boolean;
  totalLive: number;
  totalErrors: number;
  floorLive: number[];
  floorBusy: number[];
  floorErrors: number[];
  floorHeadline: string[];
}

interface DynamicScreenEntry {
  floorIndex: number;
  theme: FloorTheme;
  mesh: THREE.Mesh;
  bgCanvas: HTMLCanvasElement;
  bgCtx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  lastUpdated: number;
}

/** Single 4x2 CanvasTexture atlas per procedural agent (1 GPU texture instead of 7!) */
interface BakedAgentAtlas {
  texture: THREE.CanvasTexture;
  lastTile: number;
}

/** Single 4x2 CanvasTexture atlas for Bolinha pet mascot (1 GPU texture instead of 7!) */
interface BakedPetAtlas {
  texture: THREE.CanvasTexture;
  lastTile: number;
}

const PARTNER_WALK_POSES: readonly PartnerPoseKey[] = ["andando", "parado", "andando_2", "parado"];
const FLOOR_BOUNDS_HALF_W = (BUILDING_WIDTH * SCALE) * 0.55;
const FLOOR_BOUNDS_HALF_D = ROOM_DEPTH * 0.55;

interface AgentBillboard3D {
  agentId: string;
  root: THREE.Group;
  cardPivot: THREE.Group;
  cardMesh: THREE.Mesh;
  cardMat: THREE.MeshStandardMaterial;
  depthMat: THREE.MeshDepthMaterial;
  shadowMesh: THREE.Mesh;
  selectRing: THREE.Mesh;
  lastSelectColor: string;
  workGlow: THREE.Mesh;
  codeParticleMesh: THREE.Mesh;
  thinkBubbleMesh: THREE.Mesh;
  pillMesh: THREE.Mesh;
  pillCanvas: HTMLCanvasElement;
  pillCtx: CanvasRenderingContext2D;
  pillTex: THREE.CanvasTexture;
  lastPillName: string;
  lastPillStatus: string;
  lastPillColor: string;
  lastPillShowFull: boolean;
  lastPillEmphasized: boolean;
  bakedAtlas?: BakedAgentAtlas;
  lastPartnerTile: number;
}

interface TrafficCar3D {
  group: THREE.Group;
  dir: number;
  speed: number;
  offset: number;
  laneZ: number;
}

interface SoapBubble3D {
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  speed: number;
}

interface FloorBadge3D {
  floorIndex: number;
  mesh: THREE.Mesh;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  lastActive: boolean;
}

/**
 * HIGH-PERFORMANCE UNIFIED HD-2D THREE.JS ENGINE
 *
 * Visually 100% identical HD-2D experience, aggressively optimized under the hood:
 * - Fused single-resolve MSAA HalfFloat bloom + ACESFilmic output pipeline (eliminates 2nd MSAA resolve & idle FBO)
 * - Automatic static opaque geometry batching + instancing (~350+ draw calls -> ~60-85!)
 * - Cached static wall-screen backdrops + frustum-culled screen updates (zero off-screen texImage2D stalls!)
 * - Single-texture atlases for procedural agents (56 -> 8), pet (7 -> 1), and partners (12 -> 2 lossless sheets)
 * - Shader pre-warming + progressive texture uploads (zero first-click / post-load freezes!)
 * - Shadow map dirty-checking + zero per-frame allocations + leak-free dispose()
 */
export class TowerScene3D {
  private renderer: THREE.WebGLRenderer | null = null;
  private bloomPipeline: FusedBloomPipeline | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private raycaster = new THREE.Raycaster();
  private ndcScratch = new THREE.Vector2();
  private frustum = new THREE.Frustum();
  private projScreenMat = new THREE.Matrix4();
  private bubbleDummy = new THREE.Object3D();
  private floorBoxes = new Map<number, THREE.Box3>();

  private viewportW = 1280;
  private viewportH = 720;
  private currentTod: TimeOfDay | null = null;

  // Cached camera projection & color states to skip redundant work
  private lastFov = -1;
  private lastNear = -1;
  private lastFar = -1;
  private lastElevLedFloor = -1;
  private lastFocusLightFloor = -1;
  private shadowDirty = true;
  private frameCounter = 0;

  // Performance telemetry (exposed read-only on window.__TELTECH_PERF__ for verification)
  private perfFrameCount = 0;
  private perfLastSample = performance.now();

  // Lighting rig
  private hemiLight!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private focusLight!: THREE.PointLight;
  private fillLight!: THREE.PointLight;

  // Sky dome & dynamic distance fog
  private skyMesh!: THREE.Mesh;
  private skyCanvas!: HTMLCanvasElement;
  private skyCtx!: CanvasRenderingContext2D;
  private skyTex!: THREE.CanvasTexture;
  private fogObj!: THREE.Fog;
  private searchlights: THREE.Mesh[] = [];
  private nightLightCones: THREE.Object3D[] = [];
  private skyscraperFacadeMats: THREE.MeshStandardMaterial[] = [];
  private dustLayers: THREE.Points[] = [];

  // Shared blinking beacon materials (2 phases instead of 20+ separate materials!)
  private beaconMatA!: THREE.MeshStandardMaterial;
  private beaconMatB!: THREE.MeshStandardMaterial;

  // Dynamic mechanical & sector props
  private elevatorCabinGroup!: THREE.Group;
  private elevatorDoorLeft!: THREE.Mesh;
  private elevatorDoorRight!: THREE.Mesh;
  private elevatorCableLeft!: THREE.Mesh;
  private elevatorCableRight!: THREE.Mesh;
  private elevatorFloorLedMat!: THREE.MeshBasicMaterial;

  private pulsePool: THREE.Mesh[] = [];
  private pulseLastColors: string[] = [];
  private walkMarkerPool: THREE.Mesh[] = [];
  private walkMarkerLastColors: string[] = [];
  private monorailTrain!: THREE.Group;
  private sharkHoloRing!: THREE.Group;
  private sharkHoloFin!: THREE.Mesh;
  private sharkHoloBeam!: THREE.Mesh;
  private sharkFloor1Y = 0;
  private soapBubbleInst!: THREE.InstancedMesh;
  private soapBubbles: SoapBubble3D[] = [];
  private trafficCars: TrafficCar3D[] = [];
  private floorDimPlanes = new Map<number, THREE.Mesh>();
  private floorBadges: FloorBadge3D[] = [];
  private backGlassMeshes: THREE.Mesh[] = [];
  private partBackMeshes: THREE.Mesh[] = [];
  private partFrontMeshes: THREE.Mesh[] = [];

  // Raycast hit groups
  private agentHitMeshes: THREE.Mesh[] = [];
  private propHitMeshes: THREE.Mesh[] = [];
  private floorWalkMeshes: THREE.Mesh[] = [];
  private floorBandMeshes: THREE.Mesh[] = [];

  // Dynamic animated wall screens (static backdrop cached + frustum-culled!)
  private screens: DynamicScreenEntry[] = [];

  // Logo & Sprite textures (progressively uploaded, zero shader recompile!)
  private logoMaterials: THREE.MeshBasicMaterial[] = [];
  private logoApplied = false;
  private praticWordmarkMaterials: THREE.MeshBasicMaterial[] = [];
  private praticWordmarkApplied = false;
  private fontRefreshCallbacks: Array<() => void> = [];
  private spriteTextures = new Map<string, THREE.Texture>();
  private partnerSheetTextures: Partial<Record<"tarcisio" | "lucas", THREE.Texture>> = {};
  private partnerSheetsApplied: Record<"tarcisio" | "lucas", boolean> = { tarcisio: false, lucas: false };
  private spritesSynced = false;
  private pendingSpriteKeys: string[] | null = null;
  private prewarmed = false;

  // 2D Character Billboards + Single-Atlas Pet Mascot in 3D Space
  private agentNodes = new Map<string, AgentBillboard3D>();
  private activeAgentIdScratch = new Set<string>();
  private petGroup!: THREE.Group;
  private petPivot!: THREE.Group;
  private petMesh!: THREE.Mesh;
  private petMat!: THREE.MeshStandardMaterial;
  private petDepthMat!: THREE.MeshDepthMaterial;
  private petAtlas!: BakedPetAtlas;

  // Shared helper textures, material caches & geometries
  private placeholderTex: THREE.DataTexture;
  private shadowTex: THREE.CanvasTexture;
  private glowTex: THREE.CanvasTexture;
  private codeTex: THREE.CanvasTexture;
  private thinkTex: THREE.CanvasTexture;
  private neonMatCache = new Map<string, THREE.MeshStandardMaterial>();
  private monitorScreenMatCache = new Map<number, THREE.MeshStandardMaterial>();

  // Reusable shared geometries for 3D props (Teltech Preto Nobre & Grafite Tecnológico finishes)
  private sharedUnitBox = new THREE.BoxGeometry(1, 1, 1);
  private sharedUnitCyl = new THREE.CylinderGeometry(1, 1, 1, 8);
  private sharedLegMat = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.36, metalness: 0.68 });
  private sharedStandMat = new THREE.MeshStandardMaterial({ color: 0x27272a, metalness: 0.7, roughness: 0.28 });
  private sharedBezelMat = new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.28, metalness: 0.55 });
  private sharedChairMat = new THREE.MeshStandardMaterial({ color: 0x161619, roughness: 0.68 });
  private sharedDeskTopMat = new THREE.MeshStandardMaterial({ color: 0x1c1c20, roughness: 0.34, metalness: 0.24 });
  private sharedPotMat = new THREE.MeshStandardMaterial({ color: 0x26262a, roughness: 0.56 });
  private sharedLeafMat1 = new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.74 });
  private sharedLeafMat2 = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.7 });
  private sharedShadowPlaneGeo = new THREE.PlaneGeometry(1, 1);
  private sharedShadowMat: THREE.MeshBasicMaterial;
  private sharedWorkGlowGeo = new THREE.PlaneGeometry(0.95, 0.95);
  private sharedCodeGeo = new THREE.PlaneGeometry(0.42, 0.42);
  private sharedThinkGeo = new THREE.PlaneGeometry(0.48, 0.26);
  private sharedPillGeo = new THREE.PlaneGeometry(2.35, 0.3);
  private sharedSelectRingGeo = new THREE.RingGeometry(0.42, 0.54, 24);
  private sharedThinkMat: THREE.MeshBasicMaterial;

  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV_OVERVIEW_DEG, 16 / 9, 0.5, 420);

    // 1x1 transparent placeholder texture so sprite/logo shaders compile ONCE with USE_MAP active!
    this.placeholderTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
    this.placeholderTex.colorSpace = THREE.SRGBColorSpace;
    this.placeholderTex.needsUpdate = true;

    this.shadowTex = createRadialDiscTexture("rgba(0, 0, 0, 0.72)", "rgba(0, 0, 0, 0)");
    this.glowTex = createRadialDiscTexture("rgba(255, 255, 255, 0.54)", "rgba(255, 255, 255, 0)");
    this.codeTex = createCodeGlyphTexture();
    this.thinkTex = createThinkingDotsTexture();

    this.sharedShadowMat = new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false });
    this.sharedThinkMat = new THREE.MeshBasicMaterial({ map: this.thinkTex, transparent: true, depthWrite: false });

    this.beaconMatA = createNeonMaterial(0xef4444, 1.85);
    this.beaconMatB = createNeonMaterial(0xef4444, 1.85);

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false, // MSAA handled cleanly by FusedBloomPipeline sceneRT
        alpha: false,
        stencil: false,
        powerPreference: "high-performance",
      });
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.12;
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      this.renderer.setPixelRatio(dpr);

      this.bloomPipeline = new FusedBloomPipeline(1280 * dpr, 720 * dpr, 0.22, 0.38, 0.96);
    } catch {
      this.renderer = null;
      return;
    }

    this.fogObj = new THREE.Fog(0x070709, 30, 145);
    this.scene.fog = this.fogObj;

    this.setupLighting();
    this.setupSkyDome();
    this.build3DCityAndPlaza();
    this.build3DTowerArchitecture();
    this.build3DElevatorAndConduit();
    this.buildWalkMarkersAndDust();
    this.buildPetMascot3D();
    this.batchStaticGeometry();
    this.freezeStaticMatrices();
    this.applyTimeOfDay("night");

    // Re-rasterize static 3D sign/plate/screen-backdrop textures once Google Fonts finish loading
    if (typeof document !== "undefined" && "fonts" in document) {
      document.fonts.ready.then(() => {
        if (this.disposed) return;
        for (const cb of this.fontRefreshCallbacks) cb();
      });
    }
  }

  private getNeonMaterial(hexColor: number, emissiveIntensity = 1.5): THREE.MeshStandardMaterial {
    const key = `${hexColor}|${emissiveIntensity.toFixed(2)}`;
    let mat = this.neonMatCache.get(key);
    if (!mat) {
      mat = createNeonMaterial(hexColor, emissiveIntensity);
      this.neonMatCache.set(key, mat);
    }
    return mat;
  }

  private getMonitorScreenMaterial(accentHex: number): THREE.MeshStandardMaterial {
    let mat = this.monitorScreenMatCache.get(accentHex);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        color: 0x16161a,
        emissive: new THREE.Color(accentHex),
        emissiveIntensity: accentHex === 0xe5e5e5 ? 0.32 : 0.62,
        roughness: 0.22,
        metalness: 0.15,
      });
      this.monitorScreenMatCache.set(accentHex, mat);
    }
    return mat;
  }

  get available(): boolean {
    return this.renderer !== null;
  }

  resize(w: number, h: number) {
    this.viewportW = Math.max(320, w);
    this.viewportH = Math.max(240, h);
    if (!this.renderer) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(dpr);
    this.camera.aspect = this.viewportW / this.viewportH;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.viewportW, this.viewportH, false);
    this.bloomPipeline?.setSize(this.viewportW, this.viewportH, dpr);
  }

  private setupLighting() {
    this.hemiLight = new THREE.HemisphereLight(0xe5e5e5, 0x121214, 0.96);
    this.scene.add(this.hemiLight);

    // Tight shadow frustum covering the taller TelTech Tower -> crisp shadows at 1024x1024!
    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.42);
    this.keyLight.position.set(-11, 29, 21);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.left = -8.5;
    this.keyLight.shadow.camera.right = 8.5;
    this.keyLight.shadow.camera.top = 23.2;
    this.keyLight.shadow.camera.bottom = -0.8;
    this.keyLight.shadow.camera.near = 4;
    this.keyLight.shadow.camera.far = 62;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.025;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0xd4d4d8, 0.78);
    this.rimLight.position.set(16, 14, -14);
    this.scene.add(this.rimLight);

    this.focusLight = new THREE.PointLight(0xffffff, 8.5, 22, 1.25);
    this.focusLight.position.set(0, 12, 1.8);
    this.scene.add(this.focusLight);

    this.fillLight = new THREE.PointLight(0xf5f5f5, 5.8, 24, 1.25);
    this.fillLight.position.set(-1.5, 12, 6.2);
    this.scene.add(this.fillLight);
  }

  private setupSkyDome() {
    this.skyCanvas = document.createElement("canvas");
    this.skyCanvas.width = 1024;
    this.skyCanvas.height = 512;
    this.skyCtx = this.skyCanvas.getContext("2d")!;
    this.skyTex = new THREE.CanvasTexture(this.skyCanvas);
    this.skyTex.colorSpace = THREE.SRGBColorSpace;

    const geo = new THREE.SphereGeometry(260, 24, 16);
    const mat = new THREE.MeshBasicMaterial({ map: this.skyTex, side: THREE.BackSide, fog: false });
    this.skyMesh = new THREE.Mesh(geo, mat);
    this.scene.add(this.skyMesh);
  }

  private applyTimeOfDay(tod: TimeOfDay) {
    if (this.currentTod === tod) return;
    this.currentTod = tod;

    const ctx = this.skyCtx;
    const w = this.skyCanvas.width;
    const h = this.skyCanvas.height;
    const grad = ctx.createLinearGradient(0, 0, 0, h);

    if (tod === "night") {
      // Signature Teltech Personnalité Preto Nobre / Obsidian sky
      grad.addColorStop(0, "#000000");
      grad.addColorStop(0.36, "#050506");
      grad.addColorStop(0.62, "#0b0b0e");
      grad.addColorStop(0.8, "#141418");
      grad.addColorStop(1, "#070709");
      this.fogObj.color.setHex(0x070709);
      this.hemiLight.color.setHex(0xe5e5e5);
      this.hemiLight.groundColor.setHex(0x121214);
      this.hemiLight.intensity = 0.94;
      this.keyLight.color.setHex(0xffffff);
      this.keyLight.intensity = 1.34;
      this.rimLight.color.setHex(0xd4d4d8);
      this.rimLight.intensity = 0.85;
      this.fillLight.intensity = 5.8;
      if (this.renderer) this.renderer.toneMappingExposure = 1.12;
      if (this.bloomPipeline) this.bloomPipeline.strength = 0.22;
    } else if (tod === "sunset") {
      // Editorial Architectural Charcoal & Warm Bronze Dusk
      grad.addColorStop(0, "#0a090b");
      grad.addColorStop(0.28, "#1f1514");
      grad.addColorStop(0.52, "#592f24");
      grad.addColorStop(0.68, "#a85d38");
      grad.addColorStop(0.82, "#d48c4e");
      grad.addColorStop(1, "#181110");
      this.fogObj.color.setHex(0x2b1915);
      this.hemiLight.color.setHex(0xf5d0a9);
      this.hemiLight.groundColor.setHex(0x1b1412);
      this.hemiLight.intensity = 1.08;
      this.keyLight.color.setHex(0xffe4c4);
      this.keyLight.intensity = 1.5;
      this.rimLight.color.setHex(0xf59e0b);
      this.rimLight.intensity = 0.72;
      this.fillLight.intensity = 5.8;
      if (this.renderer) this.renderer.toneMappingExposure = 1.12;
      if (this.bloomPipeline) this.bloomPipeline.strength = 0.2;
    } else {
      // Teltech Light Editorial Sky (Overcast Architectural Silver & Alabaster)
      grad.addColorStop(0, "#4b5563");
      grad.addColorStop(0.32, "#9ca3af");
      grad.addColorStop(0.62, "#dde1e8");
      grad.addColorStop(0.78, "#f4f6f9");
      grad.addColorStop(1, "#c8cdd6");
      this.fogObj.color.setHex(0xdce1e8);
      this.hemiLight.color.setHex(0xffffff);
      this.hemiLight.groundColor.setHex(0x8e95a0);
      this.hemiLight.intensity = 2.15;
      this.keyLight.color.setHex(0xffffff);
      this.keyLight.intensity = 2.05;
      this.rimLight.color.setHex(0xf4f4f5);
      this.rimLight.intensity = 0.95;
      this.fillLight.intensity = 10.5;
      if (this.renderer) this.renderer.toneMappingExposure = 1.3;
      if (this.bloomPipeline) this.bloomPipeline.strength = 0.14;
    }

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Poeira Estelar Tecnológica (pure monochrome starlight field inspired by teltech.com.br & manual.teltech.com.br)
    if (tod !== "day") {
      ctx.fillStyle = tod === "night" ? "rgba(255, 255, 255, 0.78)" : "rgba(255, 240, 218, 0.36)";
      for (let i = 0; i < 360; i++) {
        const sx = ((i * 173.7) % 1) * w;
        const sy = ((i * 61.3) % 1) * (h * 0.56);
        const r = 0.55 + (i % 4) * 0.38;
        ctx.globalAlpha = 0.35 + ((i * 29) % 10) * 0.065;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    const celX = w * 0.78;
    const celY = tod === "sunset" ? h * 0.52 : h * 0.34;
    if (tod === "night") {
      const mg = ctx.createRadialGradient(celX, celY, 4, celX, celY, 72);
      mg.addColorStop(0, "rgba(255, 255, 255, 0.48)");
      mg.addColorStop(0.35, "rgba(255, 255, 255, 0.1)");
      mg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(celX, celY, 72, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(celX, celY, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#060608";
      ctx.beginPath();
      ctx.arc(celX + 6, celY - 3, 12.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (tod === "sunset") {
      const sg = ctx.createRadialGradient(celX, celY, 8, celX, celY, 130);
      sg.addColorStop(0, "rgba(254, 240, 198, 0.92)");
      sg.addColorStop(0.3, "rgba(217, 132, 72, 0.42)");
      sg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(celX, celY, 130, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = 0; i < 16; i++) {
      const cx = (i * 89 + 40) % w;
      const cy = h * (0.28 + ((i * 23) % 24) * 0.01);
      ctx.fillStyle =
        tod === "night"
          ? "rgba(255, 255, 255, 0.035)"
          : tod === "sunset"
          ? "rgba(217, 132, 72, 0.18)"
          : "rgba(255, 255, 255, 0.45)";
      ctx.beginPath();
      ctx.ellipse(cx, cy, 48 + (i % 3) * 18, 9 + (i % 2) * 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const sl of this.searchlights) {
      sl.visible = tod === "night";
    }
    for (const cone of this.nightLightCones) {
      cone.visible = tod !== "day";
    }
    for (const mat of this.skyscraperFacadeMats) {
      mat.emissiveIntensity = tod === "day" ? 0.08 : tod === "sunset" ? 0.42 : 0.56;
      mat.color.setHex(tod === "day" ? 0x9ca3af : 0xffffff);
    }

    this.skyTex.needsUpdate = true;
  }

  /** Builds the 3D Metropolis, Bridge, Searchlights, Monorail & Plaza using InstancedMesh batching! */
  private build3DCityAndPlaza() {
    const dummy = new THREE.Object3D();

    // Ground & Plaza (Teltech Preto Nobre & Grafite Tecnológico)
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 240),
      new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.44, metalness: 0.3 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const plaza = new THREE.Mesh(
      new THREE.BoxGeometry(32, 0.16, 15.5),
      new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.48, metalness: 0.22 })
    );
    plaza.position.set(0, -0.08, 1.0);
    plaza.receiveShadow = true;
    this.scene.add(plaza);

    const curbMat = this.getNeonMaterial(0xffffff, 0.88);
    const curb = new THREE.Mesh(new THREE.BoxGeometry(30, 0.045, 0.11), curbMat);
    curb.position.set(0, 0.02, 8.75);
    this.scene.add(curb);

    // Instanced Crosswalk Stripes (1 draw call instead of 10!)
    const stripeInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.4, 0.015, 0.28),
      new THREE.MeshBasicMaterial({ color: 0xa1a1aa, transparent: true, opacity: 0.26 }),
      10
    );
    let si = 0;
    for (const cx of [-9.4, 9.4]) {
      for (let s = 0; s < 5; s++) {
        dummy.position.set(cx, 0.01, 9.6 + s * 0.65);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        stripeInst.setMatrixAt(si++, dummy.matrix);
      }
    }
    stripeInst.instanceMatrix.needsUpdate = true;
    this.scene.add(stripeInst);

    // Instanced Road Lane Dashes (1 draw call instead of 27!)
    const dashPositions: number[] = [];
    for (let dx = -42; dx <= 42; dx += 3.2) dashPositions.push(dx);
    const dashInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.45, 0.015, 0.14),
      new THREE.MeshBasicMaterial({ color: 0x52525b, transparent: true, opacity: 0.42 }),
      dashPositions.length
    );
    dashPositions.forEach((dx, idx) => {
      dummy.position.set(dx, 0.01, 11.4);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      dashInst.setMatrixAt(idx, dummy.matrix);
    });
    dashInst.instanceMatrix.needsUpdate = true;
    this.scene.add(dashInst);

    // Modern 3D Streetlamps with delicate architectural white light cones (auto-hidden in Day mode)
    const poleMat = this.sharedStandMat;
    const bulbMat = this.getNeonMaterial(0xffffff, 0.96);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.022,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const lampXs = [-11.8, -8.5, 8.5, 11.8];
    const lampPoleInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.055, 0.075, 2.5, 8), poleMat, 4);
    const lampArmInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.6, 0.06, 0.06), poleMat, 4);
    const lampBulbInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.28, 0.06, 0.14), bulbMat, 4);
    const lampConeInst = new THREE.InstancedMesh(new THREE.ConeGeometry(1.1, 2.45, 12, 1, true), coneMat, 4);
    this.nightLightCones.push(lampConeInst);
    lampXs.forEach((lx, i) => {
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(lx, 1.25, 7.2);
      dummy.updateMatrix();
      lampPoleInst.setMatrixAt(i, dummy.matrix);
      dummy.position.set(lx + 0.24, 2.48, 7.2);
      dummy.updateMatrix();
      lampArmInst.setMatrixAt(i, dummy.matrix);
      dummy.position.set(lx + 0.38, 2.43, 7.2);
      dummy.updateMatrix();
      lampBulbInst.setMatrixAt(i, dummy.matrix);
      dummy.position.set(lx + 0.38, 1.2, 7.2);
      dummy.updateMatrix();
      lampConeInst.setMatrixAt(i, dummy.matrix);
    });
    this.scene.add(lampPoleInst, lampArmInst, lampBulbInst, lampConeInst);

    // TelTech Entrance Monument Totem (Preto Nobre monolith + official white TelTech symbol)
    const totem = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 1.55, 0.34),
      new THREE.MeshStandardMaterial({ color: 0x060608, roughness: 0.32, metalness: 0.52 })
    );
    totem.position.set(-7.65, 0.775, 5.2);
    this.scene.add(totem);
    const totemBar = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.36), curbMat);
    totemBar.position.set(-7.65, 1.38, 5.2);
    this.scene.add(totemBar);
    const totemLogoMat = new THREE.MeshBasicMaterial({ map: this.placeholderTex, transparent: true, opacity: 0.94 });
    this.logoMaterials.push(totemLogoMat);
    const totemLogo = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.36), totemLogoMat);
    totemLogo.position.set(-7.65, 0.96, 5.38);
    this.scene.add(totemLogo);

    // Instanced Plaza Trees (2 draw calls instead of 8!)
    const treeXs = [-10.4, -8.9, 8.9, 10.4];
    const trunkInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.11, 0.15, 0.9, 8),
      new THREE.MeshStandardMaterial({ color: 0x2b2019, roughness: 0.9 }),
      4
    );
    const foliageInst = new THREE.InstancedMesh(
      new THREE.DodecahedronGeometry(0.68, 1),
      new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.82 }),
      4
    );
    treeXs.forEach((tx, i) => {
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(tx, 0.45, 5.1);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);
      dummy.position.set(tx, 1.32, 5.1);
      dummy.updateMatrix();
      foliageInst.setMatrixAt(i, dummy.matrix);
    });
    this.scene.add(trunkInst, foliageInst);

    // Animated 3D Executive Fleet + Shuttle with crisp white headlights
    const carSpecs = [
      { dir: 1, speed: 7.4, offset: 0, laneZ: 10.1, color: 0x141417, isBus: false },
      { dir: 1, speed: 5.5, offset: 24, laneZ: 10.1, color: 0x0b0b0e, isBus: true },
      { dir: -1, speed: 6.9, offset: 12, laneZ: 12.8, color: 0x1c1c20, isBus: false },
      { dir: -1, speed: 8.4, offset: 36, laneZ: 12.8, color: 0x0e0e11, isBus: false },
    ];
    const headMat = this.getNeonMaterial(0xffffff, 1.75);
    const tailMat = this.getNeonMaterial(0xef4444, 1.7);
    const beamGeo = new THREE.ConeGeometry(0.55, 2.4, 8, 1, true);
    for (const cs of carSpecs) {
      const g = new THREE.Group();
      const len = cs.isBus ? 2.6 : 1.55;
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(len, cs.isBus ? 0.68 : 0.42, 0.78),
        new THREE.MeshStandardMaterial({ color: cs.color, roughness: 0.28, metalness: 0.58 })
      );
      body.position.y = cs.isBus ? 0.42 : 0.25;
      g.add(body);
      if (!cs.isBus) {
        const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.28, 0.68), this.sharedStandMat);
        cabin.position.y = 0.56;
        g.add(cabin);
      } else {
        const winStrip = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.22, 0.8), curbMat);
        winStrip.position.y = 0.54;
        g.add(winStrip);
      }
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.62), headMat);
      head.position.set(cs.dir > 0 ? len / 2 + 0.02 : -len / 2 - 0.02, 0.28, 0);
      g.add(head);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.62), tailMat);
      tail.position.set(cs.dir > 0 ? -len / 2 - 0.02 : len / 2 + 0.02, 0.28, 0);
      g.add(tail);
      const beam = new THREE.Mesh(beamGeo, coneMat);
      beam.rotation.z = cs.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      beam.position.set(cs.dir > 0 ? len / 2 + 1.2 : -len / 2 - 1.2, 0.24, 0);
      this.nightLightCones.push(beam);
      g.add(beam);
      g.position.set(0, 0, cs.laneZ);
      this.scene.add(g);
      this.trafficCars.push({ group: g, dir: cs.dir, speed: cs.speed, offset: cs.offset, laneZ: cs.laneZ });
    }

    // Distant Suspension Bridge (Graphite Steel + Architectural White Deck Line)
    const bridgeZ = -48;
    const bridgeY = 4.6;
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0x16161a, roughness: 0.48, metalness: 0.52 });
    const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(110, 0.4, 1.4), bridgeMat);
    bridgeDeck.position.set(0, bridgeY, bridgeZ);
    this.scene.add(bridgeDeck);
    const bridgeGlow = new THREE.Mesh(new THREE.BoxGeometry(110, 0.08, 1.5), this.getNeonMaterial(0xe5e5e5, 1.05));
    bridgeGlow.position.set(0, bridgeY + 0.22, bridgeZ);
    this.scene.add(bridgeGlow);

    const cableInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.03, 0.03, 1, 4),
      new THREE.MeshBasicMaterial({ color: 0x52525b, transparent: true, opacity: 0.45 }),
      20
    );
    const beaconPositionsA: THREE.Vector3[] = [];
    const beaconPositionsB: THREE.Vector3[] = [];
    let ci = 0;
    for (const px of [-24, 24]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.85, 19, 0.85), bridgeMat);
      pylon.position.set(px, 9.5, bridgeZ);
      this.scene.add(pylon);
      (px < 0 ? beaconPositionsA : beaconPositionsB).push(new THREE.Vector3(px, 19.2, bridgeZ));
      for (let c = 1; c <= 5; c++) {
        for (const side of [-1, 1]) {
          const dx = side * c * 3.1;
          const dy = 13.5 - c * 1.1;
          const len = Math.hypot(dx, dy);
          dummy.position.set(px + dx / 2, bridgeY + dy / 2, bridgeZ);
          dummy.rotation.set(0, 0, Math.atan2(dx, dy));
          dummy.scale.set(1, len, 1);
          dummy.updateMatrix();
          cableInst.setMatrixAt(ci++, dummy.matrix);
        }
      }
    }
    this.scene.add(cableInst);

    // Sweeping Architectural White Night Searchlight Cones
    const slMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.042,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const slGeo = new THREE.ConeGeometry(4.5, 42, 12, 1, true);
    slGeo.translate(0, 21, 0);
    for (const sx of [-18, 18]) {
      const cone = new THREE.Mesh(slGeo, slMat);
      cone.position.set(sx, 0, -28);
      this.scene.add(cone);
      this.searchlights.push(cone);
    }

    // === INSTANCED 3D MONOCHROME METROPOLIS (Obsidian & Graphite Skyline so TelTech Tower shines as hero!) ===
    const facadeTextures = [
      createSkyscraperFacadeTexture("#08080a", "#ffffff", "#e5e5e5", 1),
      createSkyscraperFacadeTexture("#0d0d10", "#e4e4e7", "#d4d4d8", 2),
      createSkyscraperFacadeTexture("#111115", "#f5f5f4", "#a1a1aa", 3),
    ];
    const facadeMats = facadeTextures.map(
      (tex) =>
        new THREE.MeshStandardMaterial({
          map: tex,
          emissiveMap: tex,
          emissive: new THREE.Color(0xffffff),
          emissiveIntensity: 0.56,
          roughness: 0.45,
          metalness: 0.35,
        })
    );
    this.skyscraperFacadeMats = facadeMats;
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0c, roughness: 0.7 });
    const neonColors = [0xffffff, 0xe4e4e7, 0xd4d4d8, 0xa1a1aa];

    const towerBuckets: Array<Array<{ cx: number; cz: number; bw: number; bd: number; bh: number }>> = [[], [], []];
    const neonTrims: Array<{ cx: number; cy: number; cz: number; bw: number; bd: number; color: number }> = [];
    const spireCoords: Array<{ cx: number; cy: number; cz: number }> = [];

    const queueTower = (cx: number, cz: number, bw: number, bd: number, bh: number, seed: number) => {
      towerBuckets[seed % 3].push({ cx, cz, bw, bd, bh });
      if (seed % 4 === 0) {
        neonTrims.push({ cx, cy: bh - 0.12, cz, bw: bw + 0.08, bd: bd + 0.08, color: neonColors[seed % neonColors.length] });
      }
      if (seed % 4 === 1 && bh > 14) {
        spireCoords.push({ cx, cy: bh + 1.8, cz });
        (seed % 2 === 0 ? beaconPositionsA : beaconPositionsB).push(new THREE.Vector3(cx, bh + 3.65, cz));
      }
    };

    let seed = 1;
    for (let row = 0; row < 3; row++) {
      const cz = -18 - row * 12.5;
      for (let col = -9; col <= 9; col++) {
        seed++;
        const cx = col * 5.2 + ((seed * 17) % 19) * 0.12 - 1.0;
        const bw = 2.6 + ((seed * 29) % 24) * 0.1;
        const bd = 2.4 + ((seed * 13) % 20) * 0.1;
        const bh = 12.5 + ((seed * 47) % 240) * 0.1 + row * 4.5;
        queueTower(cx, cz, bw, bd, bh, seed);
      }
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 8; i++) {
        seed++;
        const cx = side * (12.2 + (i % 4) * 5.0);
        const cz = -7.5 + Math.floor(i / 4) * 8.2 + (i % 2) * 1.4;
        const bw = 3.2 + (seed % 3) * 0.8;
        const bd = 3.8 + (seed % 2) * 1.2;
        const bh = 11.0 + ((seed * 37) % 175) * 0.1;
        queueTower(cx, cz, bw, bd, bh, seed);
      }
    }

    // Create 3 InstancedMeshes (one per skyscraper facade texture) + 1 roof InstancedMesh!
    const totalTowers = towerBuckets.reduce((acc, b) => acc + b.length, 0);
    const roofInst = new THREE.InstancedMesh(this.sharedUnitBox, roofMat, totalTowers);
    let roofIdx = 0;
    towerBuckets.forEach((bucket, bi) => {
      const inst = new THREE.InstancedMesh(this.sharedUnitBox, facadeMats[bi], bucket.length);
      bucket.forEach((t, idx) => {
        dummy.position.set(t.cx, t.bh / 2, t.cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(t.bw, t.bh, t.bd);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(t.cx, t.bh + 0.03, t.cz);
        dummy.scale.set(t.bw * 0.99, 0.06, t.bd * 0.99);
        dummy.updateMatrix();
        roofInst.setMatrixAt(roofIdx++, dummy.matrix);
      });
      this.scene.add(inst);
    });
    this.scene.add(roofInst);

    // 1 InstancedMesh for subtle silver architectural roof hairlines
    if (neonTrims.length > 0) {
      const trimInst = new THREE.InstancedMesh(
        this.sharedUnitBox,
        new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
        neonTrims.length
      );
      const col = new THREE.Color();
      neonTrims.forEach((nt, idx) => {
        dummy.position.set(nt.cx, nt.cy, nt.cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(nt.bw, 0.1, nt.bd);
        dummy.updateMatrix();
        trimInst.setMatrixAt(idx, dummy.matrix);
        col.setHex(nt.color).multiplyScalar(0.85);
        trimInst.setColorAt(idx, col);
      });
      this.scene.add(trimInst);
    }

    // 1 InstancedMesh for ALL skyscraper spires!
    if (spireCoords.length > 0) {
      const spireInst = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.05, 0.15, 3.6, 6),
        poleMat,
        spireCoords.length
      );
      spireCoords.forEach((sc, idx) => {
        dummy.position.set(sc.cx, sc.cy, sc.cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        spireInst.setMatrixAt(idx, dummy.matrix);
      });
      this.scene.add(spireInst);
    }

    // 2 InstancedMeshes for ALL blinking aviation beacons (A & B alternating phase!)
    const rooftopTopY = to3DY(TOWER_TOP_Y) + 0.28;
    beaconPositionsA.push(new THREE.Vector3(-5.8, rooftopTopY + 2.5, 0.4));
    beaconPositionsB.push(new THREE.Vector3(5.8, rooftopTopY + 2.5, 0.4));

    const beaconGeo = new THREE.SphereGeometry(0.13, 8, 8);
    for (const [list, mat] of [
      [beaconPositionsA, this.beaconMatA],
      [beaconPositionsB, this.beaconMatB],
    ] as const) {
      if (list.length === 0) continue;
      const inst = new THREE.InstancedMesh(beaconGeo, mat, list.length);
      list.forEach((pt, idx) => {
        dummy.position.copy(pt);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      this.scene.add(inst);
    }

    // Elevated 3D Monorail Viaduct (Matte Graphite + White Architectural Light Rail)
    const viaductY = 5.4;
    const viaductZ = -11.6;
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(118, 0.4, 0.95),
      new THREE.MeshStandardMaterial({ color: 0x111115, roughness: 0.52, metalness: 0.42 })
    );
    beam.position.set(0, viaductY, viaductZ);
    this.scene.add(beam);

    const railGlow = new THREE.Mesh(new THREE.BoxGeometry(118, 0.06, 1.0), curbMat);
    railGlow.position.set(0, viaductY + 0.2, viaductZ);
    this.scene.add(railGlow);

    const pillarXs: number[] = [];
    for (let px = -48; px <= 48; px += 11) pillarXs.push(px);
    const pillarInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.54, viaductY, 0.7),
      new THREE.MeshStandardMaterial({ color: 0x0a0a0d, roughness: 0.68 }),
      pillarXs.length
    );
    pillarXs.forEach((px, idx) => {
      dummy.position.set(px, viaductY / 2, viaductZ);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pillarInst.setMatrixAt(idx, dummy.matrix);
    });
    this.scene.add(pillarInst);

    this.monorailTrain = new THREE.Group();
    const trainBody = new THREE.Mesh(
      new THREE.BoxGeometry(8.8, 0.74, 0.82),
      new THREE.MeshStandardMaterial({ color: 0x141417, roughness: 0.25, metalness: 0.68 })
    );
    trainBody.position.y = 0.58;
    this.monorailTrain.add(trainBody);
    const trainStripe = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.22, 0.86), this.getNeonMaterial(0xffffff, 0.94));
    trainStripe.position.y = 0.62;
    this.monorailTrain.add(trainStripe);
    this.monorailTrain.position.set(-20, viaductY + 0.04, viaductZ);
    this.scene.add(this.monorailTrain);
  }

  /** Builds all 6 stacked Deep 3D Cutaway Floors with Instanced mullions & ceiling LEDs! */
  private build3DTowerArchitecture() {
    const dummy = new THREE.Object3D();
    const bW = BUILDING_WIDTH * SCALE;
    const bLeftX = to3DX(BUILDING_LEFT);
    const bRightX = to3DX(BUILDING_RIGHT);
    const elevLeftX = to3DX(ELEVATOR_SHAFT_X);
    const roomLeftX = bLeftX + 0.18;
    const roomRightX = elevLeftX - 0.08;
    const roomW = roomRightX - roomLeftX;
    const roomCenterX = (roomLeftX + roomRightX) / 2;

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x0c0c0f,
      roughness: 0.38,
      metalness: 0.62,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xe4e4e7,
      transparent: true,
      opacity: 0.09,
      roughness: 0.12,
      metalness: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const wallDarkMat = new THREE.MeshStandardMaterial({
      color: 0x0e0e11,
      roughness: 0.62,
      metalness: 0.22,
    });

    const towerTop3DY = to3DY(TOWER_TOP_Y);
    const colGeo = new THREE.BoxGeometry(0.26, towerTop3DY + 0.2, ROOM_DEPTH + 0.26);
    const leftCol = new THREE.Mesh(colGeo, frameMat);
    leftCol.position.set(bLeftX + 0.08, towerTop3DY / 2, 0);
    leftCol.castShadow = true;
    leftCol.receiveShadow = true;
    this.scene.add(leftCol);

    const rightCol = new THREE.Mesh(colGeo, frameMat);
    rightCol.position.set(bRightX - 0.08, towerTop3DY / 2, 0);
    rightCol.castShadow = true;
    rightCol.receiveShadow = true;
    this.scene.add(rightCol);

    const roofSlab = new THREE.Mesh(
      new THREE.BoxGeometry(bW + 0.24, 0.28, ROOM_DEPTH + 0.28),
      frameMat
    );
    roofSlab.position.set(0, towerTop3DY + 0.14, 0);
    roofSlab.castShadow = true;
    roofSlab.receiveShadow = true;
    this.scene.add(roofSlab);

    this.build3DRooftopCrown(towerTop3DY + 0.28);

    // Collect all mullions & ceiling LEDs across all 6 floors into 2 single InstancedMeshes!
    const mullionTransforms: Array<{ x: number; y: number; h: number }> = [];
    const ceilingLedTransforms: Array<{ x: number; y: number; z: number }> = [];

    for (const floor of FLOORS) {
      const yFloor = to3DY(floor.floorY);
      const yCeil = to3DY(floor.topY);
      const roomH = yCeil - yFloor;
      const slabH = SLAB_THICKNESS * SCALE;
      const accentHex = new THREE.Color(floor.accent);
      const isMonoFloor = floor.theme === "penthouse" || floor.theme === "lobby";
      const neonAccentMat = this.getNeonMaterial(accentHex.getHex(), isMonoFloor ? 1.08 : 1.15);

      // Bounding box per floor for fast frustum culling of off-screen dynamic animations
      this.floorBoxes.set(
        floor.index,
        new THREE.Box3(
          new THREE.Vector3(-FLOOR_BOUNDS_HALF_W, yFloor - 0.2, -FLOOR_BOUNDS_HALF_D),
          new THREE.Vector3(FLOOR_BOUNDS_HALF_W, yCeil + 0.2, FLOOR_BOUNDS_HALF_D)
        )
      );

      // Single-material slab body (auto-batched across all 6 floors!) + dedicated top floor surface plane
      // Eliminates 6-material BoxGeometry multi-group overhead (72 draw calls -> 8 draw calls!)
      const slabBody = new THREE.Mesh(
        new THREE.BoxGeometry(bW - 0.1, slabH - 0.002, ROOM_DEPTH),
        frameMat
      );
      slabBody.position.set(0, yFloor - slabH / 2 - 0.001, 0);
      slabBody.receiveShadow = true;
      slabBody.castShadow = true;
      this.scene.add(slabBody);

      const floorTex = createFloorSurfaceTexture(floor.theme, floor.accent);
      const slabTopMat = new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: floor.theme === "penthouse" || floor.theme === "lobby" ? 0.26 : 0.42,
        metalness: floor.theme === "shark_system" ? 0.36 : 0.16,
      });
      const slabTop = new THREE.Mesh(new THREE.PlaneGeometry(bW - 0.1, ROOM_DEPTH), slabTopMat);
      slabTop.rotation.x = -Math.PI / 2;
      slabTop.position.set(0, yFloor, 0);
      slabTop.receiveShadow = true;
      this.scene.add(slabTop);

      const walkPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(roomW - 0.3, ROOM_DEPTH - 0.5),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      walkPlane.rotation.x = -Math.PI / 2;
      walkPlane.position.set(roomCenterX, yFloor + 0.015, 0);
      walkPlane.userData = { floorIndex: floor.index };
      this.scene.add(walkPlane);
      this.floorWalkMeshes.push(walkPlane);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(roomW, 0.045, 0.07), neonAccentMat);
      trim.position.set(roomCenterX, yFloor - 0.02, FRONT_EDGE_Z + 0.02);
      this.scene.add(trim);

      // Exterior Left Floor Code Tab (`05..T`)
      const badgeCanvas = document.createElement("canvas");
      badgeCanvas.width = 128;
      badgeCanvas.height = 80;
      const badgeCtx = badgeCanvas.getContext("2d")!;
      const badgeTex = new THREE.CanvasTexture(badgeCanvas);
      badgeTex.colorSpace = THREE.SRGBColorSpace;
      drawExteriorFloorBadge(badgeCtx, floor.code, floor.accent, false);
      const badgeMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.68, 0.42),
        new THREE.MeshBasicMaterial({ map: badgeTex, transparent: true })
      );
      badgeMesh.position.set(bLeftX - 0.48, yFloor + roomH * 0.5, FRONT_EDGE_Z + 0.06);
      badgeMesh.userData = { floorIndex: floor.index };
      this.scene.add(badgeMesh);
      this.floorBandMeshes.push(badgeMesh);
      this.floorBadges.push({
        floorIndex: floor.index,
        mesh: badgeMesh,
        canvas: badgeCanvas,
        ctx: badgeCtx,
        tex: badgeTex,
        lastActive: false,
      });

      const leftPanel = new THREE.Mesh(new THREE.BoxGeometry(0.16, roomH, ROOM_DEPTH - 0.14), wallDarkMat);
      leftPanel.position.set(roomLeftX + 0.08, yFloor + roomH / 2, 0);
      leftPanel.receiveShadow = true;
      this.scene.add(leftPanel);

      const leftLed = new THREE.Mesh(new THREE.BoxGeometry(0.036, roomH * 0.76, 0.07), neonAccentMat);
      leftLed.position.set(roomLeftX + 0.18, yFloor + roomH * 0.5, 0.6);
      this.scene.add(leftLed);

      if (floor.index >= 1 && floor.index <= 4) {
        const badgePlateTex = createFloorPlateTexture(floor.code, floor.name, floor.accent);
        const plateMat = new THREE.MeshBasicMaterial({ map: badgePlateTex, transparent: true });
        this.fontRefreshCallbacks.push(() => {
          const refreshed = createFloorPlateTexture(floor.code, floor.name, floor.accent);
          plateMat.map?.dispose();
          plateMat.map = refreshed;
          plateMat.needsUpdate = true;
        });
        const plateMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.65, 0.3), plateMat);
        plateMesh.position.set(roomLeftX + 1.55, yCeil - 0.28, BACK_WALL_Z + 0.24);
        this.scene.add(plateMesh);
      }

      const wainscotH = 0.44;
      const headerH = 0.3;
      const backWainscot = new THREE.Mesh(new THREE.BoxGeometry(roomW, wainscotH, 0.2), wallDarkMat);
      backWainscot.position.set(roomCenterX, yFloor + wainscotH / 2, BACK_WALL_Z);
      backWainscot.receiveShadow = true;
      this.scene.add(backWainscot);

      const backHeader = new THREE.Mesh(new THREE.BoxGeometry(roomW, headerH, 0.22), frameMat);
      backHeader.position.set(roomCenterX, yCeil - headerH / 2, BACK_WALL_Z);
      this.scene.add(backHeader);

      const backGlass = new THREE.Mesh(new THREE.PlaneGeometry(roomW, roomH - wainscotH - headerH), glassMat);
      backGlass.position.set(roomCenterX, yFloor + wainscotH + (roomH - wainscotH - headerH) / 2, BACK_WALL_Z);
      this.scene.add(backGlass);
      this.backGlassMeshes.push(backGlass);

      for (let mx = roomLeftX + 1.9; mx < roomRightX - 1.2; mx += 2.6) {
        mullionTransforms.push({ x: mx, y: yFloor + roomH / 2, h: roomH });
      }

      const partBack = new THREE.Mesh(new THREE.BoxGeometry(0.08, roomH, 3.0), glassMat);
      partBack.position.set(roomRightX, yFloor + roomH / 2, BACK_WALL_Z + 1.5);
      this.scene.add(partBack);
      this.partBackMeshes.push(partBack);
      const partFront = new THREE.Mesh(new THREE.BoxGeometry(0.08, roomH, 2.8), glassMat);
      partFront.position.set(roomRightX, yFloor + roomH / 2, FRONT_EDGE_Z - 1.4);
      this.scene.add(partFront);
      this.partFrontMeshes.push(partFront);

      for (const lz of [-1.8, 1.7]) {
        for (let lx = roomLeftX + 1.6; lx < roomRightX - 1.0; lx += 2.7) {
          ceilingLedTransforms.push({ x: lx, y: yCeil - 0.05, z: lz });
        }
      }

      const bandPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(roomW, roomH),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      bandPlane.position.set(roomCenterX, yFloor + roomH / 2, BACK_WALL_Z + 0.1);
      bandPlane.userData = { floorIndex: floor.index };
      this.scene.add(bandPlane);
      this.floorBandMeshes.push(bandPlane);

      const dimMat = new THREE.MeshBasicMaterial({
        color: 0x030304,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const dimPlane = new THREE.Mesh(new THREE.PlaneGeometry(bW, roomH), dimMat);
      dimPlane.position.set(0, yFloor + roomH / 2, FRONT_EDGE_Z + 0.06);
      this.scene.add(dimPlane);
      this.floorDimPlanes.set(floor.index, dimPlane);

      this.buildFloor3DFurniture(floor, yFloor, roomH);
    }

    // 1 InstancedMesh for ALL 30 rear window mullions!
    const mullionInst = new THREE.InstancedMesh(this.sharedUnitBox, frameMat, mullionTransforms.length);
    mullionTransforms.forEach((m, idx) => {
      dummy.position.set(m.x, m.y, BACK_WALL_Z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.11, m.h, 0.22);
      dummy.updateMatrix();
      mullionInst.setMatrixAt(idx, dummy.matrix);
    });
    this.scene.add(mullionInst);

    // 1 InstancedMesh for ALL 60 architectural pure-white ceiling LED strips (crisp, zero blow-out)
    const ledInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.15, 0.04, 0.14),
      this.getNeonMaterial(0xffffff, 0.88),
      ceilingLedTransforms.length
    );
    ceilingLedTransforms.forEach((l, idx) => {
      dummy.position.set(l.x, l.y, l.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      ledInst.setMatrixAt(idx, dummy.matrix);
    });
    this.scene.add(ledInst);
  }

  private build3DRooftopCrown(baseY: number) {
    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(12.8, 0.36, 5.4),
      new THREE.MeshStandardMaterial({ color: 0x0d0d10, roughness: 0.4, metalness: 0.48 })
    );
    plinth.position.set(0, baseY + 0.18, 0.2);
    this.scene.add(plinth);

    // Monumental Preto Nobre Sign Box (Manual Teltech Personnalité)
    const signBox = new THREE.Mesh(
      new THREE.BoxGeometry(7.6, 1.66, 0.72),
      new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.3, metalness: 0.52 })
    );
    signBox.position.set(0, baseY + 1.2, 1.4);
    this.scene.add(signBox);

    const whiteTrim = this.getNeonMaterial(0xffffff, 0.96);
    const rimTop = new THREE.Mesh(new THREE.BoxGeometry(7.72, 0.055, 0.78), whiteTrim);
    rimTop.position.set(0, baseY + 2.04, 1.4);
    this.scene.add(rimTop);
    const rimBot = new THREE.Mesh(new THREE.BoxGeometry(7.72, 0.045, 0.78), whiteTrim);
    rimBot.position.set(0, baseY + 0.37, 1.4);
    this.scene.add(rimBot);

    // Official White TelTech Symbol (strict clear space, zero colored halo)
    const logoMat = new THREE.MeshBasicMaterial({ map: this.placeholderTex, transparent: true, opacity: 0.98 });
    this.logoMaterials.push(logoMat);
    const logoPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 1.12), logoMat);
    logoPlane.position.set(-2.5, baseY + 1.2, 1.78);
    this.scene.add(logoPlane);

    // Hairline vertical divider matching Official Business Card Front Lockup
    const divider = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.92, 0.04),
      new THREE.MeshBasicMaterial({ color: 0x52525b })
    );
    divider.position.set(-1.66, baseY + 1.2, 1.77);
    this.scene.add(divider);

    const txtTex = createSignBannerTexture("TELTECH", "PERSONNALITÉ  ·  T & L TECNOLOGIA", "#d4d4d8");
    const txtMat = new THREE.MeshBasicMaterial({ map: txtTex, transparent: true });
    this.fontRefreshCallbacks.push(() => {
      const refreshed = createSignBannerTexture("TELTECH", "PERSONNALITÉ  ·  T & L TECNOLOGIA", "#d4d4d8");
      txtMat.map?.dispose();
      txtMat.map = refreshed;
      txtMat.needsUpdate = true;
    });
    const txtPlane = new THREE.Mesh(new THREE.PlaneGeometry(4.9, 1.2), txtMat);
    txtPlane.position.set(0.95, baseY + 1.2, 1.78);
    this.scene.add(txtPlane);

    for (const sx of [-5.8, 5.8]) {
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.065, 2.2, 8), this.sharedStandMat);
      spire.position.set(sx, baseY + 1.35, 0.4);
      this.scene.add(spire);
    }
  }

  private registerPropFocus(
    mesh: THREE.Object3D,
    floorIndex: number,
    label: string,
    worldX: number,
    worldY: number,
    focusZ: number,
    yawHint: number
  ) {
    if (mesh instanceof THREE.Mesh) {
      mesh.userData = {
        propFocus: { floorIndex, label, worldX, worldY, focusZ, yawHint },
      };
      this.propHitMeshes.push(mesh);
    }
  }

  private buildFloor3DFurniture(floor: FloorConfig, yFloor: number, roomH: number) {
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const accentHex = new THREE.Color(floor.accent);
    const neonAccent = this.getNeonMaterial(accentHex.getHex(), 1.65);

    if (floor.theme === "penthouse") {
      const cx = to3DX(PARTNERS_DESK_CENTER_X); // -0.60m (exact room center!)
      const tarcisioX = to3DX(TARCISIO_DESK_X); // -1.52m
      const lucasX = to3DX(LUCAS_DESK_X); // +0.32m

      // Shared Teltech Personnalité Luxo Minimalista material palette (auto-merged by batchStaticGeometry!)
      const obsidianMat = new THREE.MeshStandardMaterial({ color: 0x09090c, roughness: 0.28, metalness: 0.36 });
      const walnutMat = new THREE.MeshStandardMaterial({ color: 0x4b3121, roughness: 0.3, metalness: 0.14 });
      const darkWalnutMat = new THREE.MeshStandardMaterial({ color: 0x352216, roughness: 0.44, metalness: 0.1 });
      const brushedSteelMat = new THREE.MeshStandardMaterial({ color: 0xb4b8c2, roughness: 0.24, metalness: 0.86 });
      const leatherMat = new THREE.MeshStandardMaterial({ color: 0x16161a, roughness: 0.46, metalness: 0.14 });
      const chairLeatherMat = new THREE.MeshStandardMaterial({ color: 0x222229, roughness: 0.36, metalness: 0.22 });
      const rugOuterMat = new THREE.MeshStandardMaterial({ color: 0x1c1c21, roughness: 0.9 });
      const rugInnerMat = new THREE.MeshStandardMaterial({ color: 0x101014, roughness: 0.94 });
      const pillowIvoryMat = new THREE.MeshStandardMaterial({ color: 0xd6cfc6, roughness: 0.84 });
      const pillowGraphiteMat = new THREE.MeshStandardMaterial({ color: 0x27272c, roughness: 0.84 });
      const warmLedMat = this.getNeonMaterial(0xfff4e0, 0.92);
      const subtleWallWashMat = this.getNeonMaterial(0xffe8c4, 0.68);
      const crispWhiteLedMat = this.getNeonMaterial(0xffffff, 0.86);
      const haloRimMat = this.getNeonMaterial(0xf4f4f5, 0.72);

      // === 1. CENTER HERO: LAYERED EXECUTIVE RUG & MONUMENTAL TELTECH BACKDROP WALL ===
      const rugBorder = new THREE.Mesh(new THREE.BoxGeometry(5.16, 0.016, 3.56), rugOuterMat);
      rugBorder.position.set(cx, yFloor + 0.008, -1.05);
      rugBorder.receiveShadow = true;
      this.scene.add(rugBorder);

      const rug = new THREE.Mesh(new THREE.BoxGeometry(4.92, 0.02, 3.32), rugInnerMat);
      rug.position.set(cx, yFloor + 0.012, -1.05);
      rug.receiveShadow = true;
      this.scene.add(rug);

      // Architectural Obsidian Monolith Feature Wall + Brushed-Steel Framing
      const wallH = roomH - 0.14;
      const wallBack = new THREE.Mesh(new THREE.BoxGeometry(4.92, wallH, 0.24), obsidianMat);
      wallBack.position.set(cx, yFloor + wallH / 2, BACK_WALL_Z + 0.26);
      wallBack.receiveShadow = true;
      this.scene.add(wallBack);

      const wallTopTrim = new THREE.Mesh(new THREE.BoxGeometry(4.96, 0.032, 0.27), brushedSteelMat);
      wallTopTrim.position.set(cx, yFloor + wallH, BACK_WALL_Z + 0.26);
      this.scene.add(wallTopTrim);
      for (const sx of [-2.46, 2.46]) {
        const sideTrim = new THREE.Mesh(new THREE.BoxGeometry(0.028, wallH, 0.26), brushedSteelMat);
        sideTrim.position.set(cx + sx, yFloor + wallH / 2, BACK_WALL_Z + 0.26);
        this.scene.add(sideTrim);
      }

      // 16 Instanced Smoked-Walnut Acoustic Wall Slats (8 per wing -> 1 draw call!)
      const slatInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.072, wallH - 0.14, 0.085), darkWalnutMat, 16);
      for (let s = 0; s < 8; s++) {
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(cx - 2.32 + s * 0.125, yFloor + wallH / 2 - 0.02, BACK_WALL_Z + 0.41);
        dummy.updateMatrix();
        slatInst.setMatrixAt(s * 2, dummy.matrix);
        dummy.position.set(cx + 2.32 - s * 0.125, yFloor + wallH / 2 - 0.02, BACK_WALL_Z + 0.41);
        dummy.updateMatrix();
        slatInst.setMatrixAt(s * 2 + 1, dummy.matrix);
      }
      this.scene.add(slatInst);

      // Concealed Vertical Warm-White Architectural Wall-Wash Strips along slat seams (refined soft glow)
      for (const lx of [-1.34, 1.34]) {
        const seamLed = new THREE.Mesh(new THREE.BoxGeometry(0.018, wallH - 0.28, 0.025), subtleWallWashMat);
        seamLed.position.set(cx + lx, yFloor + wallH / 2, BACK_WALL_Z + 0.39);
        this.scene.add(seamLed);
      }

      // Floating Backlit TelTech Symbol on Circular Obsidian Medallion + Crisp Subtle Rim (zero bloom blowout!)
      const logoY = yFloor + roomH - 0.74;
      const medallion = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.055, 24), obsidianMat);
      medallion.rotation.x = Math.PI / 2;
      medallion.position.set(cx, logoY, BACK_WALL_Z + 0.41);
      this.scene.add(medallion);

      const medallionHalo = new THREE.Mesh(new THREE.TorusGeometry(0.445, 0.014, 8, 32), haloRimMat);
      medallionHalo.position.set(cx, logoY, BACK_WALL_Z + 0.4);
      this.scene.add(medallionHalo);

      const wallLogoMat = new THREE.MeshBasicMaterial({ map: this.placeholderTex, transparent: true, opacity: 0.98 });
      this.logoMaterials.push(wallLogoMat);
      const wallLogo = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), wallLogoMat);
      wallLogo.position.set(cx, logoY, BACK_WALL_Z + 0.445);
      this.scene.add(wallLogo);

      // High-DPI Architectural Wall Typography Plate (positioned cleanly between medallion & partners' pills!)
      const wallTitleTex = createPenthouseWallTitleTexture();
      const wallTitleMat = new THREE.MeshBasicMaterial({ map: wallTitleTex, transparent: true, depthWrite: false });
      this.fontRefreshCallbacks.push(() => {
        const refreshed = createPenthouseWallTitleTexture();
        wallTitleMat.map?.dispose();
        wallTitleMat.map = refreshed;
        wallTitleMat.needsUpdate = true;
      });
      const wallTitlePlane = new THREE.Mesh(new THREE.PlaneGeometry(2.55, 0.36), wallTitleMat);
      wallTitlePlane.position.set(cx, yFloor + roomH - 1.38, BACK_WALL_Z + 0.4);
      this.scene.add(wallTitlePlane);

      // Low Architectural Rear Credenza flush against feature wall (well behind chairs -> huge depth!)
      const credBody = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.52, 0.48), obsidianMat);
      credBody.position.set(cx, yFloor + 0.28, -3.72);
      credBody.castShadow = true;
      credBody.receiveShadow = true;
      this.scene.add(credBody);
      const credTop = new THREE.Mesh(new THREE.BoxGeometry(3.64, 0.045, 0.52), walnutMat);
      credTop.position.set(cx, yFloor + 0.56, -3.72);
      credTop.receiveShadow = true;
      this.scene.add(credTop);
      const credCove = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.022, 0.04), warmLedMat);
      credCove.position.set(cx, yFloor + 0.03, -3.52);
      this.scene.add(credCove);
      // Minimalist sculptural decor on outer ends of credenza
      const monolith = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.14), brushedSteelMat);
      monolith.position.set(cx - 1.48, yFloor + 0.75, -3.72);
      monolith.rotation.y = 0.35;
      this.scene.add(monolith);
      const credBook1 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.045, 0.22), obsidianMat);
      credBook1.position.set(cx + 1.38, yFloor + 0.605, -3.72);
      this.scene.add(credBook1);
      const credBook2 = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.04, 0.18), pillowIvoryMat);
      credBook2.position.set(cx + 1.4, yFloor + 0.648, -3.72);
      credBook2.rotation.y = -0.18;
      this.scene.add(credBook2);

      // === 2. ERGONOMIC SHARED EXECUTIVE DESK (Top at y=0.54m -> zero obstruction of laptops/chests/faces!) ===
      const deskW = PARTNERS_DESK_WIDTH * SCALE; // 4.20m
      const deskZ = -0.82;
      const deskTopY = 0.54;

      const tabletop = new THREE.Mesh(new THREE.BoxGeometry(deskW, 0.09, 1.12), walnutMat);
      tabletop.position.set(cx, yFloor + deskTopY - 0.045, deskZ);
      tabletop.castShadow = true;
      tabletop.receiveShadow = true;
      this.scene.add(tabletop);
      this.registerPropFocus(
        tabletop,
        floor.index,
        "Mesa Compartilhada dos Sócios",
        PARTNERS_DESK_CENTER_X,
        floor.floorY - 96,
        -1.15,
        0.08
      );

      // Recessed dark obsidian sub-apron giving architectural floating-slab thickness
      const subApron = new THREE.Mesh(new THREE.BoxGeometry(deskW - 0.18, 0.055, 0.96), obsidianMat);
      subApron.position.set(cx, yFloor + deskTopY - 0.115, deskZ);
      this.scene.add(subApron);

      // 3 Architectural Steel Legs + Brushed Chrome Foot Bars
      for (const lx of [cx - deskW / 2 + 0.2, cx, cx + deskW / 2 - 0.2]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, deskTopY - 0.09, 0.88), this.sharedLegMat);
        leg.position.set(lx, yFloor + (deskTopY - 0.09) / 2, deskZ);
        leg.castShadow = true;
        this.scene.add(leg);
        const foot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.025, 0.94), brushedSteelMat);
        foot.position.set(lx, yFloor + 0.013, deskZ);
        this.scene.add(foot);
      }

      // Front Obsidian Modesty Panel + Brushed-Steel Base Trim + Warm-White Underglow Strip
      const modesty = new THREE.Mesh(new THREE.BoxGeometry(deskW - 0.36, 0.34, 0.06), obsidianMat);
      modesty.position.set(cx, yFloor + 0.26, deskZ + 0.44);
      this.scene.add(modesty);
      const modestyFoot = new THREE.Mesh(new THREE.BoxGeometry(deskW - 0.36, 0.02, 0.07), brushedSteelMat);
      modestyFoot.position.set(cx, yFloor + 0.09, deskZ + 0.44);
      this.scene.add(modestyFoot);
      const deskLed = new THREE.Mesh(new THREE.BoxGeometry(deskW - 0.28, 0.028, 0.04), crispWhiteLedMat);
      deskLed.position.set(cx, yFloor + deskTopY - 0.105, deskZ + 0.5);
      this.scene.add(deskLed);

      // Two Tailored Obsidian Leather Desk Mats (Blotters) directly aligned in front of Tarcísio & Lucas!
      for (const bx of [tarcisioX, lucasX]) {
        const blotter = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.012, 0.5), leatherMat);
        blotter.position.set(bx, yFloor + deskTopY + 0.006, deskZ - 0.14);
        blotter.receiveShadow = true;
        this.scene.add(blotter);
      }

      // Low-Profile Central Collaboration Dock + Minimalist Nameplate Accent (height 0.06m -> zero occlusion!)
      const centerDock = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.042, 0.2), obsidianMat);
      centerDock.position.set(cx, yFloor + deskTopY + 0.021, deskZ + 0.08);
      this.scene.add(centerDock);
      const dockAccent = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.014, 0.024), warmLedMat);
      dockAccent.position.set(cx, yFloor + deskTopY + 0.044, deskZ + 0.16);
      this.scene.add(dockAccent);

      // Two Angled Widescreen Executive Monitors on OUTER Desk Flanks (angled INWARD toward each partner!)
      // Zero obstruction of Tarcísio's or Lucas's face, torso, or laptop from any camera angle!
      const monLeft = this.create3DMonitor(0xe5e5e5, 0.62, 0.34);
      monLeft.position.set(cx - 1.84, yFloor + deskTopY, deskZ - 0.08);
      monLeft.rotation.y = 1.08;
      this.scene.add(monLeft);

      const monRight = this.create3DMonitor(0xe5e5e5, 0.62, 0.34);
      monRight.position.set(cx + 1.84, yFloor + deskTopY, deskZ - 0.08);
      monRight.rotation.y = -1.08;
      this.scene.add(monRight);

      // Signature Executive Mugs (Pure White for Tarcísio, Matte Obsidian for Lucas) + Notebooks
      const mug1 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.048, 0.044, 0.11, 10),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.24 })
      );
      mug1.position.set(tarcisioX - 0.56, yFloor + deskTopY + 0.055, deskZ + 0.24);
      this.scene.add(mug1);
      const notebook1 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.018, 0.32), obsidianMat);
      notebook1.position.set(tarcisioX + 0.62, yFloor + deskTopY + 0.009, deskZ + 0.22);
      notebook1.rotation.y = 0.14;
      this.scene.add(notebook1);

      const mug2 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.048, 0.044, 0.11, 10),
        new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.24 })
      );
      mug2.position.set(lucasX + 0.56, yFloor + deskTopY + 0.055, deskZ + 0.24);
      this.scene.add(mug2);
      const tablet2 = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.014, 0.19), brushedSteelMat);
      tablet2.position.set(lucasX - 0.62, yFloor + deskTopY + 0.007, deskZ + 0.22);
      tablet2.rotation.y = -0.16;
      this.scene.add(tablet2);

      // Two Sculpted High-Back Executive Leather Chairs precisely framing Tarcísio & Lucas!
      this.addExecutiveChair(tarcisioX, yFloor, -1.84, 0.16, chairLeatherMat, brushedSteelMat);
      this.addExecutiveChair(lucasX, yFloor, -1.84, -0.16, chairLeatherMat, brushedSteelMat);

      // Architectural Suspended Linear Pendant Light mounted high near ceiling so it NEVER crosses the TelTech medallion!
      const pendantY = yFloor + roomH - 0.2;
      const pendantBody = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.055, 0.11), obsidianMat);
      pendantBody.position.set(cx, pendantY, deskZ);
      this.scene.add(pendantBody);
      const pendantLens = new THREE.Mesh(new THREE.BoxGeometry(3.28, 0.018, 0.065), warmLedMat);
      pendantLens.position.set(cx, pendantY - 0.032, deskZ);
      this.scene.add(pendantLens);
      const rodH = yFloor + roomH - pendantY;
      for (const rx of [-1.25, 1.25]) {
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, rodH, 6), brushedSteelMat);
        rod.position.set(cx + rx, pendantY + rodH / 2, deskZ);
        this.scene.add(rod);
      }

      // === 3. LEFT WING: STRATEGIC COMMAND WALL & ARCHITECTURAL BOOKSHELF ===
      const kpiMesh = this.addAnimatedWallScreen(
        floor.index,
        "penthouse",
        -4.65,
        yFloor + 1.82,
        BACK_WALL_Z + 0.44,
        2.85,
        1.48,
        accentHex,
        0.24
      );
      this.registerPropFocus(kpiMesh, floor.index, "Painel Estratégico TelTech", from3DX(-4.65), floor.floorY - 165, -2.2, -0.24);

      // Architectural Gallery Picture-Light Bar above KPI Screen
      const kpiLightBar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.032, 0.06), warmLedMat);
      kpiLightBar.position.set(-4.65, yFloor + 2.66, BACK_WALL_Z + 0.52);
      kpiLightBar.rotation.y = 0.24;
      this.scene.add(kpiLightBar);

      // Flush Left-Wall Executive Bookshelf / Trophy Gallery (X = -6.02, Z = -1.15)
      const shelfG = new THREE.Group();
      const shelfBack = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.24, 2.34), obsidianMat);
      shelfBack.position.set(-0.22, 1.12, 0);
      shelfG.add(shelfBack);
      for (const sz of [-1.14, 1.14]) {
        const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.52, 2.24, 0.06), darkWalnutMat);
        sideWall.position.set(0, 1.12, sz);
        shelfG.add(sideWall);
      }
      for (let tier = 0; tier < 4; tier++) {
        const ty = 0.14 + tier * 0.64;
        const plank = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.05, 2.28), walnutMat);
        plank.position.set(0, ty, 0);
        plank.castShadow = true;
        shelfG.add(plank);
        if (tier > 0) {
          const nicheLed = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.018, 2.12), warmLedMat);
          nicheLed.position.set(-0.14, ty - 0.032, 0);
          shelfG.add(nicheLed);
        }
      }
      // Minimalist Trophy Block, Design Volumes & Sculptural Objects inside niches
      const trophyBase = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.18), obsidianMat);
      trophyBase.position.set(0.04, 1.46, -0.42);
      shelfG.add(trophyBase);
      const trophyPrism = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.28, 0.11), brushedSteelMat);
      trophyPrism.position.set(0.04, 1.63, -0.42);
      trophyPrism.rotation.y = 0.45;
      shelfG.add(trophyPrism);

      const bookSpecs: Array<[number, number, number, number, THREE.Material]> = [
        [0.78, -0.78, 0.06, 0.28, obsidianMat],
        [0.78, -0.7, 0.055, 0.25, pillowGraphiteMat],
        [0.78, -0.63, 0.06, 0.29, pillowIvoryMat],
        [0.78, 0.56, 0.06, 0.27, obsidianMat],
        [0.78, 0.63, 0.055, 0.24, darkWalnutMat],
        [1.42, 0.45, 0.06, 0.26, pillowIvoryMat],
        [1.42, 0.52, 0.06, 0.28, obsidianMat],
      ];
      for (const [by, bz, thick, bh, bmat] of bookSpecs) {
        const book = new THREE.Mesh(new THREE.BoxGeometry(0.24, bh, thick), bmat);
        book.position.set(0.04, by + bh / 2 + 0.025, bz);
        shelfG.add(book);
      }
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), brushedSteelMat);
      orb.position.set(0.06, 0.92, 0.05);
      shelfG.add(orb);

      shelfG.position.set(-6.02, yFloor, -1.15);
      this.scene.add(shelfG);

      // === 4. RIGHT WING: SCULPTED EXECUTIVE LOUNGE & COMPLETE ESPRESSO BAR ===
      const loungeX = 3.35;
      const sofaZ = -2.25;

      // Dedicated Warm Charcoal Lounge Rug
      const loungeRugBorder = new THREE.Mesh(new THREE.BoxGeometry(3.04, 0.014, 2.64), rugOuterMat);
      loungeRugBorder.position.set(loungeX, yFloor + 0.007, -1.42);
      loungeRugBorder.receiveShadow = true;
      this.scene.add(loungeRugBorder);
      const loungeRug = new THREE.Mesh(new THREE.BoxGeometry(2.86, 0.018, 2.46), rugInnerMat);
      loungeRug.position.set(loungeX, yFloor + 0.01, -1.42);
      loungeRug.receiveShadow = true;
      this.scene.add(loungeRug);

      // Sculpted 3-Seater Executive Leather Sofa (distinct cushions + steel legs + accent pillows!)
      const sofaChassis = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.14, 0.96), obsidianMat);
      sofaChassis.position.set(loungeX, yFloor + 0.15, sofaZ);
      sofaChassis.castShadow = true;
      this.scene.add(sofaChassis);
      this.registerPropFocus(sofaChassis, floor.index, "Lounge Executivo", from3DX(loungeX), floor.floorY - 82, -1.35, -0.22);

      for (const lx of [-1.02, 1.02]) {
        for (const lz of [-0.4, 0.4]) {
          const sLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.018, 0.09, 8), brushedSteelMat);
          sLeg.position.set(loungeX + lx, yFloor + 0.045, sofaZ + lz);
          this.scene.add(sLeg);
        }
      }

      // 3 Individual Segmented Leather Seat Cushions
      for (let ci = -1; ci <= 1; ci++) {
        const seatCush = new THREE.Mesh(new THREE.BoxGeometry(0.63, 0.17, 0.78), leatherMat);
        seatCush.position.set(loungeX + ci * 0.66, yFloor + 0.305, sofaZ + 0.06);
        seatCush.castShadow = true;
        seatCush.receiveShadow = true;
        this.scene.add(seatCush);
      }

      // Angled Padded Backrest + Tailored Wide Armrests
      const sofaBack = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.56, 0.22), leatherMat);
      sofaBack.position.set(loungeX, yFloor + 0.56, sofaZ - 0.38);
      sofaBack.rotation.x = -0.1;
      sofaBack.castShadow = true;
      this.scene.add(sofaBack);

      for (const ax of [-1.04, 1.04]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.44, 0.96), leatherMat);
        arm.position.set(loungeX + ax, yFloor + 0.42, sofaZ);
        arm.castShadow = true;
        this.scene.add(arm);
      }

      // Contrasting Minimalist Throw Pillows
      const pillowL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.12), pillowIvoryMat);
      pillowL.position.set(loungeX - 0.78, yFloor + 0.5, sofaZ - 0.18);
      pillowL.rotation.set(-0.22, 0.34, 0.12);
      this.scene.add(pillowL);

      const pillowR = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.12), pillowGraphiteMat);
      pillowR.position.set(loungeX + 0.78, yFloor + 0.5, sofaZ - 0.18);
      pillowR.rotation.set(-0.22, -0.34, -0.12);
      this.scene.add(pillowR);

      // Sculpted Smoked-Glass Coffee Table + Brand Books + Espresso Tray
      const ctZ = -0.82;
      const cPlinth = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.28, 0.42), walnutMat);
      cPlinth.position.set(loungeX, yFloor + 0.16, ctZ);
      cPlinth.castShadow = true;
      this.scene.add(cPlinth);
      const cRail = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.03, 0.46), obsidianMat);
      cRail.position.set(loungeX, yFloor + 0.32, ctZ);
      this.scene.add(cRail);
      const cTable = new THREE.Mesh(
        new THREE.BoxGeometry(1.34, 0.045, 0.68),
        new THREE.MeshStandardMaterial({ color: 0xd4d4d8, transparent: true, opacity: 0.26, roughness: 0.12, metalness: 0.2 })
      );
      cTable.position.set(loungeX, yFloor + 0.38, ctZ);
      this.scene.add(cTable);

      const ctBook1 = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.032, 0.22), obsidianMat);
      ctBook1.position.set(loungeX - 0.32, yFloor + 0.42, ctZ + 0.04);
      ctBook1.rotation.y = 0.12;
      this.scene.add(ctBook1);
      const ctBook2 = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.026, 0.18), pillowIvoryMat);
      ctBook2.position.set(loungeX - 0.31, yFloor + 0.45, ctZ + 0.03);
      ctBook2.rotation.y = -0.08;
      this.scene.add(ctBook2);
      const ctTray = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.016, 14), obsidianMat);
      ctTray.position.set(loungeX + 0.3, yFloor + 0.41, ctZ - 0.04);
      this.scene.add(ctTray);
      const ctCup = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.028, 0.055, 8),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.24 })
      );
      ctCup.position.set(loungeX + 0.28, yFloor + 0.445, ctZ - 0.05);
      this.scene.add(ctCup);

      // Designer Column Floor Lamp + Soft Warm Glow Cone (auto-hidden in Day mode!)
      const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.2, 0.03, 14), brushedSteelMat);
      lampBase.position.set(4.78, yFloor + 0.015, -2.42);
      this.scene.add(lampBase);
      const lampPost = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, 1.78, 8), this.sharedLegMat);
      lampPost.position.set(4.78, yFloor + 0.91, -2.42);
      this.scene.add(lampPost);
      const lampShade = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.27, 0.32, 14), warmLedMat);
      lampShade.position.set(4.78, yFloor + 1.82, -2.42);
      this.scene.add(lampShade);
      const lampCone = new THREE.Mesh(
        new THREE.ConeGeometry(0.88, 1.65, 14, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xffedd5,
          transparent: true,
          opacity: 0.035,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        })
      );
      lampCone.position.set(4.78, yFloor + 0.88, -2.42);
      this.nightLightCones.push(lampCone);
      this.scene.add(lampCone);

      // Complete Executive Espresso & Refreshment Bar (Fluted Walnut + Obsidian Marble + Detailed Machine!)
      const barX = 4.55;
      const barZ = 1.95;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.84, 0.68), darkWalnutMat);
      bar.position.set(barX, yFloor + 0.42, barZ);
      bar.castShadow = true;
      bar.receiveShadow = true;
      this.scene.add(bar);
      this.registerPropFocus(bar, floor.index, "Bar Espresso", from3DX(barX), floor.floorY - 76, barZ - 0.1, -0.25);

      const barTop = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.055, 0.74), obsidianMat);
      barTop.position.set(barX, yFloor + 0.865, barZ);
      barTop.receiveShadow = true;
      this.scene.add(barTop);
      const barLed = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.025, 0.035), warmLedMat);
      barLed.position.set(barX, yFloor + 0.81, barZ + 0.35);
      this.scene.add(barLed);

      // Matte-Black & Chrome Espresso Machine
      const machBody = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.36), obsidianMat);
      machBody.position.set(barX - 0.16, yFloor + 1.11, barZ - 0.05);
      this.scene.add(machBody);
      const machChrome = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.06), brushedSteelMat);
      machChrome.position.set(barX - 0.16, yFloor + 1.24, barZ + 0.14);
      this.scene.add(machChrome);
      const machTray = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.035, 0.16), brushedSteelMat);
      machTray.position.set(barX - 0.16, yFloor + 0.91, barZ + 0.18);
      this.scene.add(machTray);

      // Stacked White Espresso Cups + Smoked Glass Carafe
      const cupMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.24 });
      for (let c = 0; c < 2; c++) {
        const eCup = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.06, 8), cupMat);
        eCup.position.set(barX + 0.24, yFloor + 0.922 + c * 0.062, barZ + 0.06);
        this.scene.add(eCup);
      }
      const carafe = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.065, 0.24, 10),
        new THREE.MeshStandardMaterial({ color: 0xd4d4d8, transparent: true, opacity: 0.35, roughness: 0.1 })
      );
      carafe.position.set(barX + 0.4, yFloor + 1.01, barZ - 0.06);
      this.scene.add(carafe);

      // Sleek Architectural Planters framing front corners
      this.addExecutivePlanter(-5.95, yFloor, 2.65, obsidianMat, brushedSteelMat);
      this.addExecutivePlanter(4.85, yFloor, 3.2, obsidianMat, brushedSteelMat);
      return;
    }

    if (floor.theme === "pratic_pet") {
      const screenMesh = this.addAnimatedWallScreen(
        floor.index,
        "pratic_pet",
        -0.25,
        yFloor + 1.86,
        BACK_WALL_Z + 0.38,
        3.55,
        1.52,
        accentHex,
        0
      );
      this.registerPropFocus(screenMesh, floor.index, "Telão PRATIC PET", from3DX(-0.25), floor.floorY - 165, -2.4, 0);

      // Official PRATIC Wordmark Sign ("pratic — uma rede de praticidade", manual.teltech.com.br)
      const praticSignBack = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 0.88, 0.08),
        new THREE.MeshStandardMaterial({ color: 0x0b0f14, roughness: 0.35, metalness: 0.32 })
      );
      praticSignBack.position.set(3.25, yFloor + 2.05, BACK_WALL_Z + 0.36);
      this.scene.add(praticSignBack);
      const praticWmMat = new THREE.MeshBasicMaterial({ map: this.placeholderTex, transparent: true, opacity: 0.96 });
      this.praticWordmarkMaterials.push(praticWmMat);
      const praticWmPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.72), praticWmMat);
      praticWmPlane.position.set(3.25, yFloor + 2.05, BACK_WALL_Z + 0.415);
      this.scene.add(praticWmPlane);

      // Pet-Shop Display Shelves in Pratic Deep Surface (#0F1A1F)
      const shelfGroup = new THREE.Group();
      const frameM = new THREE.MeshStandardMaterial({ color: 0x0f1a1f, roughness: 0.42, metalness: 0.28 });
      const backBoard = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.82, 0.14), frameM);
      backBoard.position.set(0, 0.92, -0.24);
      shelfGroup.add(backBoard);
      const bagColors = [0x10b981, 0x34d399, 0xa7f3d0, 0x059669, 0xf3f4f6, 0x10b981];
      const itemInst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.26, 0.32, 0.22),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42 }),
        15
      );
      let ii = 0;
      for (let tier = 0; tier < 3; tier++) {
        const ty = 0.38 + tier * 0.52;
        const plank = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.06, 0.46), frameM);
        plank.position.set(0, ty, -0.02);
        shelfGroup.add(plank);
        for (let b = 0; b < 5; b++) {
          dummy.position.set(-0.72 + b * 0.36, ty + 0.19, 0.02);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          itemInst.setMatrixAt(ii, dummy.matrix);
          itemInst.setColorAt(ii, col.setHex(bagColors[(tier * 3 + b) % bagColors.length]));
          ii++;
        }
      }
      shelfGroup.add(itemInst);
      shelfGroup.position.set(-4.6, yFloor, -2.8);
      shelfGroup.rotation.y = 0.24;
      this.scene.add(shelfGroup);

      // Pet Grooming Bathtub Station + animated soap bubbles
      const tubGroup = new THREE.Group();
      const tubBase = new THREE.Mesh(
        new THREE.BoxGeometry(1.45, 0.72, 0.86),
        new THREE.MeshStandardMaterial({ color: 0xf3f4f6, roughness: 0.22, metalness: 0.15 })
      );
      tubBase.position.y = 0.36;
      tubBase.castShadow = true;
      tubGroup.add(tubBase);
      const water = new THREE.Mesh(
        new THREE.PlaneGeometry(1.26, 0.68),
        new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.62 })
      );
      water.rotation.x = -Math.PI / 2;
      water.position.y = 0.73;
      tubGroup.add(water);
      const faucet = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.04, 0.45, 8),
        new THREE.MeshStandardMaterial({ color: 0xd4d4d8, metalness: 0.85, roughness: 0.15 })
      );
      faucet.position.set(-0.56, 0.92, -0.22);
      tubGroup.add(faucet);
      tubGroup.position.set(-4.1, yFloor, 2.35);
      this.scene.add(tubGroup);

      const bubGeo = new THREE.SphereGeometry(0.085, 8, 8);
      const bubMat = new THREE.MeshStandardMaterial({
        color: 0xa7f3d0,
        transparent: true,
        opacity: 0.55,
        roughness: 0.12,
        metalness: 0.15,
      });
      // Single InstancedMesh for all 6 animated soap bubbles (1 draw call instead of 6!)
      this.soapBubbleInst = new THREE.InstancedMesh(bubGeo, bubMat, 6);
      this.soapBubbleInst.frustumCulled = false;
      for (let i = 0; i < 6; i++) {
        const bx = -4.1 + (i - 2.5) * 0.2;
        const by = yFloor + 0.85;
        const bz = 2.35 + ((i % 3) - 1) * 0.15;
        dummy.position.set(bx, by, bz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        this.soapBubbleInst.setMatrixAt(i, dummy.matrix);
        this.soapBubbles.push({
          baseX: bx,
          baseY: by,
          baseZ: bz,
          phase: i * 1.1,
          speed: 0.55 + (i % 3) * 0.18,
        });
      }
      this.soapBubbleInst.instanceMatrix.needsUpdate = true;
      this.scene.add(this.soapBubbleInst);

      const counter = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 0.8, 0.82),
        new THREE.MeshStandardMaterial({ color: 0x0f1a1f, roughness: 0.36, metalness: 0.24 })
      );
      counter.position.set(2.9, yFloor + 0.4, 2.3);
      counter.castShadow = true;
      counter.receiveShadow = true;
      this.scene.add(counter);
      const cTop = new THREE.Mesh(
        new THREE.BoxGeometry(2.18, 0.07, 0.88),
        new THREE.MeshStandardMaterial({ color: 0xd1fae5, roughness: 0.22 })
      );
      cTop.position.set(2.9, yFloor + 0.83, 2.3);
      this.scene.add(cTop);
      const cLed = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.045, 0.05), neonAccent);
      cLed.position.set(2.9, yFloor + 0.74, 2.72);
      this.scene.add(cLed);
      const vetMon = this.create3DMonitor(0x10b981, 0.58, 0.36);
      vetMon.position.set(2.9, yFloor + 0.86, 2.24);
      this.scene.add(vetMon);

      const bed = new THREE.Mesh(
        new THREE.CylinderGeometry(0.48, 0.52, 0.16, 14),
        new THREE.MeshStandardMaterial({ color: 0x0f1a1f, roughness: 0.85 })
      );
      bed.position.set(-1.55, yFloor + 0.08, 2.45);
      bed.castShadow = true;
      this.scene.add(bed);
      const cushion = new THREE.Mesh(
        new THREE.CylinderGeometry(0.36, 0.38, 0.11, 14),
        new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.9 })
      );
      cushion.position.set(-1.55, yFloor + 0.14, 2.45);
      this.scene.add(cushion);
      for (const bx of [-0.85, -0.58]) {
        const bowl = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.13, 0.07, 10),
          new THREE.MeshStandardMaterial({ color: bx < -0.7 ? 0x34d399 : 0xe5e5e5, roughness: 0.3 })
        );
        bowl.position.set(bx, yFloor + 0.04, 2.62);
        this.scene.add(bowl);
      }

      this.add3DWorkstation(to3DX(430), yFloor, -1.25, accentHex);
      this.add3DWorkstation(to3DX(950), yFloor, -1.1, accentHex);
      this.add3DPlant(-5.95, yFloor, 2.65);
      this.add3DPlant(4.65, yFloor, -2.7);
      return;
    }

    if (floor.theme === "pdv_adega") {
      // Grand Backlit 3D Adega Beverage Wall — 33 HDR glowing bottles batched into JUST 2 InstancedMeshes!
      const wallGroup = new THREE.Group();
      const oakMat = new THREE.MeshStandardMaterial({ color: 0x321f13, roughness: 0.42, metalness: 0.16 });
      const backPanel = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.92, 0.2), oakMat);
      backPanel.position.set(0, 0.98, -0.24);
      wallGroup.add(backPanel);
      this.registerPropFocus(backPanel, floor.index, "Parede de Bebidas PDV ADEGA", from3DX(-0.25), floor.floorY - 120, -2.4, 0);

      const bottlePalette = [0xf59e0b, 0xfbbf24, 0x22d3ee, 0x10b981, 0xf97316, 0xeab308, 0x38bdf8, 0xef4444];
      const bottleMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
      const bodyInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.068, 0.074, 0.3, 8), bottleMat, 33);
      const neckInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.025, 0.034, 0.13, 6), bottleMat, 33);
      const amberStripMat = this.getNeonMaterial(0xf59e0b, 1.75);

      let bi = 0;
      for (let tier = 0; tier < 3; tier++) {
        const ty = 0.42 + tier * 0.5;
        const plank = new THREE.Mesh(new THREE.BoxGeometry(3.66, 0.06, 0.46), oakMat);
        plank.position.set(0, ty, 0);
        wallGroup.add(plank);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(3.54, 0.03, 0.05), amberStripMat);
        strip.position.set(0, ty + 0.045, -0.12);
        wallGroup.add(strip);

        for (let b = 0; b < 11; b++) {
          const bx = -1.5 + b * 0.3;
          col.setHex(bottlePalette[(b + tier * 3) % bottlePalette.length]).multiplyScalar(1.12);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.position.set(bx, ty + 0.18, 0.04);
          dummy.updateMatrix();
          bodyInst.setMatrixAt(bi, dummy.matrix);
          bodyInst.setColorAt(bi, col);

          dummy.position.set(bx, ty + 0.38, 0.04);
          dummy.updateMatrix();
          neckInst.setMatrixAt(bi, dummy.matrix);
          neckInst.setColorAt(bi, col);
          bi++;
        }
      }
      wallGroup.add(bodyInst, neckInst);
      wallGroup.position.set(-0.25, yFloor, BACK_WALL_Z + 0.55);
      this.scene.add(wallGroup);

      const cooler = new THREE.Group();
      const cBody = new THREE.Mesh(
        new THREE.BoxGeometry(1.25, 1.94, 0.78),
        new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.3, metalness: 0.62 })
      );
      cBody.position.y = 0.97;
      cooler.add(cBody);
      const cGlow = new THREE.Mesh(
        new THREE.PlaneGeometry(1.0, 1.6),
        new THREE.MeshStandardMaterial({
          color: 0xe5e5e5,
          emissive: new THREE.Color(0xd4d4d8),
          emissiveIntensity: 0.28,
          roughness: 0.22,
          metalness: 0.1,
        })
      );
      cGlow.position.set(0, 1.0, 0.4);
      cooler.add(cGlow);
      cooler.position.set(-4.85, yFloor, -2.9);
      cooler.rotation.y = 0.28;
      this.scene.add(cooler);

      const adegaScreen = this.addAnimatedWallScreen(
        floor.index,
        "pdv_adega",
        3.55,
        yFloor + 1.84,
        BACK_WALL_Z + 0.48,
        2.45,
        1.3,
        accentHex,
        -0.24
      );
      this.registerPropFocus(adegaScreen, floor.index, "Painel PDV ADEGA", from3DX(3.55), floor.floorY - 165, -2.2, 0.22);

      const barCounter = new THREE.Mesh(
        new THREE.BoxGeometry(2.3, 0.84, 0.84),
        new THREE.MeshStandardMaterial({ color: 0x3b2416, roughness: 0.36, metalness: 0.16 })
      );
      barCounter.position.set(2.75, yFloor + 0.42, 2.35);
      barCounter.castShadow = true;
      barCounter.receiveShadow = true;
      this.scene.add(barCounter);
      const barTop = new THREE.Mesh(
        new THREE.BoxGeometry(2.38, 0.07, 0.9),
        new THREE.MeshStandardMaterial({ color: 0x6b4428, roughness: 0.28 })
      );
      barTop.position.set(2.75, yFloor + 0.86, 2.35);
      this.scene.add(barTop);
      const barLed = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.045, 0.05), amberStripMat);
      barLed.position.set(2.75, yFloor + 0.76, 2.79);
      this.scene.add(barLed);
      const posMon = this.create3DMonitor(0xf59e0b, 0.58, 0.36);
      posMon.position.set(2.25, yFloor + 0.89, 2.32);
      this.scene.add(posMon);

      const tapMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.88, roughness: 0.14 });
      const tapTower = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.46, 8), tapMat);
      tapTower.position.set(3.45, yFloor + 1.12, 2.32);
      this.scene.add(tapTower);
      const tapHandle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.02, 0.24, 8),
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3 })
      );
      tapHandle.position.set(3.45, yFloor + 1.38, 2.42);
      tapHandle.rotation.x = 0.28;
      this.scene.add(tapHandle);

      const barrelGeo = new THREE.CylinderGeometry(0.32, 0.36, 0.82, 12);
      const barrelMat = new THREE.MeshStandardMaterial({ color: 0x6e4224, roughness: 0.58 });
      for (const [bx, bz] of [
        [-4.2, 2.35],
        [-3.2, 2.65],
      ]) {
        const barrel = new THREE.Mesh(barrelGeo, barrelMat);
        barrel.position.set(bx, yFloor + 0.41, bz);
        barrel.castShadow = true;
        this.scene.add(barrel);
      }
      const bistroTop = new THREE.Mesh(
        new THREE.CylinderGeometry(0.56, 0.56, 0.06, 14),
        new THREE.MeshStandardMaterial({ color: 0x4b2e1b, roughness: 0.35 })
      );
      bistroTop.position.set(-4.2, yFloor + 0.85, 2.35);
      this.scene.add(bistroTop);

      this.add3DWorkstation(to3DX(435), yFloor, -1.25, accentHex);
      this.add3DWorkstation(to3DX(945), yFloor, -1.05, accentHex);
      this.add3DPlant(-5.95, yFloor, 2.6);
      return;
    }

    if (floor.theme === "pdv_lojista") {
      const retailScreen = this.addAnimatedWallScreen(
        floor.index,
        "pdv_lojista",
        -0.2,
        yFloor + 1.86,
        BACK_WALL_Z + 0.38,
        3.55,
        1.52,
        accentHex,
        0
      );
      this.registerPropFocus(retailScreen, floor.index, "Telão PDV LOJISTA", from3DX(-0.2), floor.floorY - 165, -2.4, 0);

      // Twin Retail Gondolas in sleek dark graphite
      const gondolaMat = new THREE.MeshStandardMaterial({ color: 0x131118, roughness: 0.38, metalness: 0.36 });
      const boxPalette = [0xa855f7, 0xc084fc, 0xe5e5e5, 0x818cf8, 0xd4d4d8, 0xa855f7];
      const boxMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.36 });
      const boxGeo = new THREE.BoxGeometry(0.3, 0.26, 0.3);
      for (const gx of [-4.7, 3.9]) {
        const gond = new THREE.Group();
        const base = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.24, 0.8), gondolaMat);
        base.position.y = 0.12;
        gond.add(base);
        const spine = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.56, 0.1), gondolaMat);
        spine.position.set(0, 0.88, -0.2);
        gond.add(spine);
        const boxInst = new THREE.InstancedMesh(boxGeo, boxMat, 12);
        let bi = 0;
        for (let tier = 0; tier < 3; tier++) {
          const ty = 0.42 + tier * 0.46;
          const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.05, 0.56), gondolaMat);
          shelf.position.set(0, ty, 0.04);
          gond.add(shelf);
          for (let k = 0; k < 4; k++) {
            dummy.position.set(-0.6 + k * 0.4, ty + 0.16, 0.08);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            boxInst.setMatrixAt(bi, dummy.matrix);
            boxInst.setColorAt(bi, col.setHex(boxPalette[(tier * 4 + k + (gx > 0 ? 2 : 0)) % boxPalette.length]));
            bi++;
          }
        }
        gond.add(boxInst);
        gond.position.set(gx, yFloor, -2.75);
        gond.rotation.y = gx < 0 ? 0.24 : -0.24;
        this.scene.add(gond);
      }

      const checkout = new THREE.Mesh(
        new THREE.BoxGeometry(2.25, 0.82, 0.82),
        new THREE.MeshStandardMaterial({ color: 0x15131b, roughness: 0.34, metalness: 0.34 })
      );
      checkout.position.set(-3.1, yFloor + 0.41, 2.35);
      checkout.castShadow = true;
      checkout.receiveShadow = true;
      this.scene.add(checkout);
      const topCounter = new THREE.Mesh(
        new THREE.BoxGeometry(2.32, 0.06, 0.88),
        new THREE.MeshStandardMaterial({ color: 0xe9d5ff, roughness: 0.22 })
      );
      topCounter.position.set(-3.1, yFloor + 0.84, 2.35);
      this.scene.add(topCounter);
      const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.045, 0.05), neonAccent);
      ledStrip.position.set(-3.1, yFloor + 0.74, 2.78);
      this.scene.add(ledStrip);
      const retailPos = this.create3DMonitor(0xa855f7, 0.6, 0.38);
      retailPos.position.set(-3.25, yFloor + 0.87, 2.3);
      this.scene.add(retailPos);

      // Fashion Apparel Rack (Instanced shirts: 1 draw call instead of 5!)
      const rackMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.8, roughness: 0.2 });
      const rackX = 2.95;
      const rackZ = 2.35;
      for (const rx of [rackX - 0.82, rackX + 0.82]) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.38, 8), rackMat);
        p.position.set(rx, yFloor + 0.69, rackZ);
        this.scene.add(p);
      }
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.72, 8), rackMat);
      rail.rotation.z = Math.PI / 2;
      rail.position.set(rackX, yFloor + 1.36, rackZ);
      this.scene.add(rail);
      const shirtColors = [0xa855f7, 0x38bdf8, 0xf472b6, 0xfbbf24, 0xc084fc];
      const shirtInst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.14, 0.56, 0.38),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65 }),
        shirtColors.length
      );
      shirtColors.forEach((sc, idx) => {
        dummy.position.set(rackX - 0.56 + idx * 0.28, yFloor + 1.02, rackZ);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        shirtInst.setMatrixAt(idx, dummy.matrix);
        shirtInst.setColorAt(idx, col.setHex(sc));
      });
      this.scene.add(shirtInst);

      this.add3DWorkstation(to3DX(430), yFloor, -1.25, accentHex);
      this.add3DWorkstation(to3DX(945), yFloor, -1.05, accentHex);
      this.add3DPlant(-5.95, yFloor, 2.65);
      return;
    }

    if (floor.theme === "shark_system") {
      const sharkScreen = this.addAnimatedWallScreen(
        floor.index,
        "shark_system",
        -0.2,
        yFloor + 1.86,
        BACK_WALL_Z + 0.38,
        3.65,
        1.54,
        accentHex,
        0
      );
      this.registerPropFocus(sharkScreen, floor.index, "Telão SHARK SYSTEM", from3DX(-0.2), floor.floorY - 165, -2.5, 0);

      this.sharkFloor1Y = yFloor;
      const chanMat = this.getNeonMaterial(0x06b6d4, 1.7);
      const chH = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.018, 0.09), chanMat);
      chH.position.set(-0.3, yFloor + 0.012, 1.45);
      this.scene.add(chH);
      const chV = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.018, 6.8), chanMat);
      chV.position.set(-0.2, yFloor + 0.012, -0.2);
      this.scene.add(chV);

      const pedZ = 1.45;
      const pedBase = new THREE.Mesh(
        new THREE.CylinderGeometry(1.0, 1.18, 0.72, 8),
        new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.32, metalness: 0.68 })
      );
      pedBase.position.set(-0.2, yFloor + 0.36, pedZ);
      pedBase.castShadow = true;
      pedBase.receiveShadow = true;
      this.scene.add(pedBase);
      this.registerPropFocus(pedBase, floor.index, "Holograma SHARK CORE", from3DX(-0.2), floor.floorY - 96, pedZ, 0.22);

      const pedRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.98, 0.038, 8, 28),
        this.getNeonMaterial(0x22d3ee, 1.95)
      );
      pedRim.rotation.x = Math.PI / 2;
      pedRim.position.set(-0.2, yFloor + 0.73, pedZ);
      this.scene.add(pedRim);

      this.sharkHoloBeam = new THREE.Mesh(
        new THREE.ConeGeometry(0.92, 1.25, 20, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0x22d3ee,
          transparent: true,
          opacity: 0.14,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        })
      );
      this.sharkHoloBeam.rotation.x = Math.PI;
      this.sharkHoloBeam.position.set(-0.2, yFloor + 1.32, pedZ);
      this.scene.add(this.sharkHoloBeam);

      this.sharkHoloRing = new THREE.Group();
      this.sharkHoloRing.position.set(-0.2, yFloor + 1.16, pedZ);
      const ringOuter = new THREE.Mesh(
        new THREE.TorusGeometry(0.84, 0.02, 8, 30),
        this.getNeonMaterial(0x22d3ee, 1.85)
      );
      ringOuter.rotation.x = Math.PI / 2;
      this.sharkHoloRing.add(ringOuter);
      const ringInner = new THREE.Mesh(
        new THREE.TorusGeometry(0.52, 0.018, 8, 24),
        this.getNeonMaterial(0x38bdf8, 1.7)
      );
      ringInner.rotation.x = Math.PI / 2 + 0.35;
      this.sharkHoloRing.add(ringInner);
      this.scene.add(this.sharkHoloRing);

      const finShape = new THREE.Shape();
      finShape.moveTo(-0.38, 0);
      finShape.quadraticCurveTo(-0.12, 0.64, 0.32, 0.68);
      finShape.quadraticCurveTo(0.09, 0.26, 0.38, 0);
      finShape.closePath();
      const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.1, bevelEnabled: false });
      finGeo.center();
      this.sharkHoloFin = new THREE.Mesh(finGeo, this.getNeonMaterial(0x67e8f9, 2.0));
      this.sharkHoloFin.position.set(-0.2, yFloor + 1.24, pedZ);
      this.scene.add(this.sharkHoloFin);

      // Instanced Server Racks + LED strips (2 draw calls instead of 28!)
      const rackSpots = [
        { x: -5.75, z: -2.7, hex: 0x06b6d4 },
        { x: -4.9, z: -3.2, hex: 0x38bdf8 },
        { x: 4.35, z: -3.1, hex: 0x06b6d4 },
        { x: 4.45, z: 2.35, hex: 0x22d3ee },
      ];
      const rackBodyInst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.68, 1.76, 0.72),
        new THREE.MeshStandardMaterial({ color: 0x0a0a0c, roughness: 0.34, metalness: 0.64 }),
        rackSpots.length
      );
      const rackLedInst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.48, 0.045, 0.04),
        new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
        rackSpots.length * 6
      );
      let li = 0;
      rackSpots.forEach((rs, idx) => {
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(rs.x, yFloor + 0.88, rs.z);
        dummy.updateMatrix();
        rackBodyInst.setMatrixAt(idx, dummy.matrix);
        col.setHex(rs.hex).multiplyScalar(1.4);
        for (let r = 0; r < 6; r++) {
          dummy.position.set(rs.x, yFloor + 0.3 + r * 0.24, rs.z + 0.37);
          dummy.updateMatrix();
          rackLedInst.setMatrixAt(li, dummy.matrix);
          rackLedInst.setColorAt(li, col);
          li++;
        }
      });
      this.scene.add(rackBodyInst, rackLedInst);

      this.add3DWorkstation(to3DX(430), yFloor, -1.25, accentHex);
      this.add3DWorkstation(to3DX(950), yFloor, -1.05, accentHex);
      return;
    }

    // FLOOR 0: LOBBY TELTECH (Preto Nobre & Branco Puro architectural reception)
    const rx = to3DX(PARTNERS_DESK_CENTER_X);
    const desk = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 0.94, 1.0),
      new THREE.MeshStandardMaterial({ color: 0x101013, roughness: 0.26, metalness: 0.42 })
    );
    desk.position.set(rx, yFloor + 0.47, -0.5);
    desk.castShadow = true;
    desk.receiveShadow = true;
    this.scene.add(desk);
    const lobbyLed = new THREE.Mesh(
      new THREE.BoxGeometry(2.8, 0.045, 0.06),
      this.getNeonMaterial(0xffffff, 0.94)
    );
    lobbyLed.position.set(rx, yFloor + 0.8, 0.02);
    this.scene.add(lobbyLed);

    const lobbyLogoMat = new THREE.MeshBasicMaterial({ map: this.placeholderTex, transparent: true, opacity: 0.88 });
    this.logoMaterials.push(lobbyLogoMat);
    const lobbyLogo = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 1.28), lobbyLogoMat);
    lobbyLogo.position.set(rx, yFloor + 1.72, BACK_WALL_Z + 0.28);
    this.scene.add(lobbyLogo);

    const turnLedMat = this.getNeonMaterial(0x10b981, 1.65);
    for (const gx of [3.2, 4.0]) {
      const turn = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.86, 1.05), this.sharedStandMat);
      turn.position.set(gx, yFloor + 0.43, 0.3);
      this.scene.add(turn);
      const greenLed = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.14), turnLedMat);
      greenLed.position.set(gx, yFloor + 0.9, 0.65);
      this.scene.add(greenLed);
    }

    this.add3DPlant(-5.6, yFloor, 2.35);
    this.add3DPlant(-3.4, yFloor, -2.4);
    this.add3DPlant(4.65, yFloor, 2.45);
  }

  private addAnimatedWallScreen(
    floorIndex: number,
    theme: FloorTheme,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    accent: THREE.Color,
    rotY: number
  ): THREE.Mesh {
    // Opaque 2D canvases (alpha: false) + cached static backdrop canvas (zero runtime fillText!)
    const bgCanvas = document.createElement("canvas");
    bgCanvas.width = 512;
    bgCanvas.height = 256;
    const bgCtx = bgCanvas.getContext("2d", { alpha: false })!;

    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext("2d", { alpha: false })!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;

    const group = new THREE.Group();
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, h + 0.14, 0.12), this.sharedBezelMat);
    group.add(bezel);

    const screen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: texture }));
    screen.position.z = 0.07;
    group.add(screen);

    const rim = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.18, 0.04, 0.14),
      this.getNeonMaterial(accent.getHex(), 1.65)
    );
    rim.position.y = -h / 2 - 0.08;
    group.add(rim);

    group.position.set(x, y, z);
    group.rotation.y = rotY;
    this.scene.add(group);

    const entry: DynamicScreenEntry = {
      floorIndex,
      theme,
      mesh: screen,
      bgCanvas,
      bgCtx,
      canvas,
      ctx,
      texture,
      lastUpdated: -10,
    };
    renderScreenStaticBackdrop(entry);
    renderScreenCanvas(entry, 0);
    this.fontRefreshCallbacks.push(() => {
      renderScreenStaticBackdrop(entry);
      renderScreenCanvas(entry, Math.max(0, entry.lastUpdated));
    });
    this.screens.push(entry);
    return screen;
  }

  private add3DWorkstation(x: number, yFloor: number, z: number, accent: THREE.Color) {
    const g = new THREE.Group();

    const top = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.09, 0.96), this.sharedDeskTopMat);
    top.position.y = 0.72;
    top.castShadow = true;
    top.receiveShadow = true;
    g.add(top);

    for (const lx of [-0.8, 0.8]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 0.82), this.sharedLegMat);
      leg.position.set(lx, 0.35, 0);
      g.add(leg);
    }

    const led = new THREE.Mesh(
      new THREE.BoxGeometry(1.65, 0.035, 0.05),
      this.getNeonMaterial(accent.getHex(), 1.65)
    );
    led.position.set(0, 0.67, 0.49);
    g.add(led);

    const kb = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.025, 0.16), this.sharedLegMat);
    kb.position.set(-0.08, 0.78, 0.16);
    g.add(kb);
    const mouse = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.025, 0.11), this.sharedStandMat);
    mouse.position.set(0.26, 0.78, 0.16);
    g.add(mouse);

    const m1 = this.create3DMonitor(accent.getHex(), 0.66, 0.4);
    m1.position.set(-0.36, 0.77, -0.2);
    m1.rotation.y = 0.16;
    g.add(m1);

    const m2 = this.create3DMonitor(accent.getHex(), 0.58, 0.38);
    m2.position.set(0.36, 0.77, -0.18);
    m2.rotation.y = -0.16;
    g.add(m2);

    const chairSeat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.08, 0.46), this.sharedChairMat);
    chairSeat.position.set(0, 0.44, 0.62);
    g.add(chairSeat);
    const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 0.08), this.sharedChairMat);
    chairBack.position.set(0, 0.72, 0.82);
    g.add(chairBack);
    const chairPost = new THREE.Mesh(this.sharedUnitCyl, this.sharedLegMat);
    chairPost.scale.set(0.045, 0.42, 0.045);
    chairPost.position.set(0, 0.21, 0.62);
    g.add(chairPost);

    g.position.set(x, yFloor, z);
    this.scene.add(g);
  }

  private create3DMonitor(accentHex: number, w: number, h: number): THREE.Group {
    const g = new THREE.Group();
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.18, 0.08), this.sharedStandMat);
    stand.position.y = 0.09;
    g.add(stand);

    const frame = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), this.sharedBezelMat);
    frame.position.y = 0.16 + h / 2;
    g.add(frame);

    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(w - 0.06, h - 0.06),
      this.getMonitorScreenMaterial(accentHex)
    );
    screen.position.set(0, 0.16 + h / 2, 0.032);
    g.add(screen);
    return g;
  }

  private add3DPlant(x: number, yFloor: number, z: number) {
    const g = new THREE.Group();
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.38, 8), this.sharedPotMat);
    pot.position.y = 0.19;
    g.add(pot);

    const bush1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.3, 0), this.sharedLeafMat1);
    bush1.position.set(-0.08, 0.56, 0.04);
    g.add(bush1);
    const bush2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.26, 0), this.sharedLeafMat2);
    bush2.position.set(0.1, 0.65, -0.04);
    g.add(bush2);
    const bush3 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), this.sharedLeafMat2);
    bush3.position.set(0, 0.78, 0.05);
    g.add(bush3);

    g.position.set(x, yFloor, z);
    this.scene.add(g);
  }

  /** Sculpted high-back executive leather chair framing Tarcísio & Lucas behind the shared walnut desk */
  private addExecutiveChair(
    x: number,
    yFloor: number,
    z: number,
    rotY: number,
    leatherMat: THREE.Material,
    steelMat: THREE.Material
  ) {
    const g = new THREE.Group();

    // 5-spoke brushed-steel star base + chrome gas lift
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.03, 0.3), steelMat);
      spoke.position.set(Math.sin(ang) * 0.14, 0.035, Math.cos(ang) * 0.14);
      spoke.rotation.y = ang;
      g.add(spoke);
    }
    const lift = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.25, 8), steelMat);
    lift.position.set(0, 0.16, 0);
    g.add(lift);

    // Contoured leather seat cushion (extends gently forward under seated sprite)
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.09, 0.52), leatherMat);
    seat.position.set(0, 0.305, 0.06);
    seat.castShadow = true;
    seat.receiveShadow = true;
    g.add(seat);

    // Sculpted high executive backrest + brushed-steel shoulder contour rails (frames sprite flanks cleanly!)
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.72, 0.09), leatherMat);
    back.position.set(0, 0.74, -0.2);
    back.rotation.x = -0.08;
    back.castShadow = true;
    g.add(back);

    for (const side of [-1, 1]) {
      const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.72, 0.105), steelMat);
      sideRail.position.set(side * 0.36, 0.74, -0.2);
      sideRail.rotation.x = -0.08;
      g.add(sideRail);
    }

    // Executive headrest bolster
    const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.18, 0.1), leatherMat);
    headrest.position.set(0, 1.19, -0.23);
    headrest.rotation.x = -0.04;
    headrest.castShadow = true;
    g.add(headrest);

    // Brushed-steel architectural lumbar spine behind backrest
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.032), steelMat);
    spine.position.set(0, 0.72, -0.26);
    spine.rotation.x = -0.08;
    g.add(spine);

    // Sculpted wide armrests with brushed-steel supports visibly framing seated partners
    for (const side of [-1, 1]) {
      const stem = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.2, 0.055), steelMat);
      stem.position.set(side * 0.37, 0.4, 0.02);
      g.add(stem);
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.048, 0.42), leatherMat);
      pad.position.set(side * 0.375, 0.515, 0.04);
      g.add(pad);
    }

    g.position.set(x, yFloor, z);
    g.rotation.y = rotY;
    this.scene.add(g);
  }

  /** Architectural square obsidian planter with brushed-steel rim for the Penthouse */
  private addExecutivePlanter(
    x: number,
    yFloor: number,
    z: number,
    obsidianMat: THREE.Material,
    steelMat: THREE.Material
  ) {
    const g = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 0.44), obsidianMat);
    box.position.y = 0.22;
    box.castShadow = true;
    g.add(box);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.024, 0.46), steelMat);
    rim.position.y = 0.44;
    g.add(rim);

    const bush1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), this.sharedLeafMat1);
    bush1.position.set(-0.07, 0.68, 0.04);
    g.add(bush1);
    const bush2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.27, 0), this.sharedLeafMat2);
    bush2.position.set(0.1, 0.78, -0.05);
    g.add(bush2);
    const bush3 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), this.sharedLeafMat2);
    bush3.position.set(0, 0.94, 0.04);
    g.add(bush3);

    g.position.set(x, yFloor, z);
    this.scene.add(g);
  }

  private build3DElevatorAndConduit() {
    const shaftX = to3DX(ELEVATOR_CENTER_X);
    const shaftW = ELEVATOR_SHAFT_W * SCALE;
    const shaftD = 2.4;
    const shaftZ = to3DZ(-0.12);
    const shaftTopY = to3DY(TOWER_TOP_Y + 8);
    const shaftBotY = to3DY(GROUND_Y - 12);
    const shaftH = shaftTopY - shaftBotY;

    const glassLiteMat = new THREE.MeshStandardMaterial({
      color: 0xe5e5e5,
      transparent: true,
      opacity: 0.08,
      roughness: 0.14,
      depthWrite: false,
    });
    const shaftGlass = new THREE.Mesh(new THREE.BoxGeometry(shaftW, shaftH, shaftD), glassLiteMat);
    shaftGlass.position.set(shaftX, shaftBotY + shaftH / 2, shaftZ);
    this.scene.add(shaftGlass);

    const railMat = new THREE.MeshStandardMaterial({ color: 0x3f3f46, metalness: 0.72, roughness: 0.28 });
    for (const rx of [-shaftW / 2, shaftW / 2]) {
      for (const rz of [-shaftD / 2, shaftD / 2]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.05, shaftH, 0.05), railMat);
        post.position.set(shaftX + rx, shaftBotY + shaftH / 2, shaftZ + rz);
        this.scene.add(post);
      }
    }

    const cableGeo = new THREE.CylinderGeometry(0.015, 0.015, 1, 6);
    const cableMat = new THREE.MeshBasicMaterial({ color: 0x71717a });
    this.elevatorCableLeft = new THREE.Mesh(cableGeo, cableMat);
    this.elevatorCableRight = new THREE.Mesh(cableGeo, cableMat);
    this.scene.add(this.elevatorCableLeft, this.elevatorCableRight);

    const cabH = 1.68;
    const cabW = shaftW - 0.14;
    const cabD = shaftD - 0.24;
    this.elevatorCabinGroup = new THREE.Group();

    const cabFrameMat = new THREE.MeshStandardMaterial({ color: 0x121215, roughness: 0.28, metalness: 0.62 });
    const cabFloor = new THREE.Mesh(new THREE.BoxGeometry(cabW, 0.08, cabD), cabFrameMat);
    cabFloor.position.y = 0.04;
    this.elevatorCabinGroup.add(cabFloor);

    const cabCeil = new THREE.Mesh(new THREE.BoxGeometry(cabW, 0.08, cabD), cabFrameMat);
    cabCeil.position.y = cabH;
    this.elevatorCabinGroup.add(cabCeil);

    this.elevatorFloorLedMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const cabLed = new THREE.Mesh(new THREE.BoxGeometry(cabW - 0.14, 0.05, cabD - 0.16), this.elevatorFloorLedMat);
    cabLed.position.y = cabH - 0.05;
    this.elevatorCabinGroup.add(cabLed);

    const cabBack = new THREE.Mesh(
      new THREE.BoxGeometry(cabW, cabH, 0.05),
      new THREE.MeshStandardMaterial({ color: 0xd4d4d8, transparent: true, opacity: 0.16, roughness: 0.15 })
    );
    cabBack.position.set(0, cabH / 2, -cabD / 2);
    this.elevatorCabinGroup.add(cabBack);

    const doorMat = new THREE.MeshStandardMaterial({
      color: 0xe5e5e5,
      transparent: true,
      opacity: 0.22,
      roughness: 0.15,
    });
    this.elevatorDoorLeft = new THREE.Mesh(new THREE.BoxGeometry(cabW * 0.48, cabH - 0.14, 0.04), doorMat);
    this.elevatorDoorLeft.position.set(-cabW * 0.24, cabH / 2, cabD / 2);
    this.elevatorCabinGroup.add(this.elevatorDoorLeft);

    this.elevatorDoorRight = new THREE.Mesh(new THREE.BoxGeometry(cabW * 0.48, cabH - 0.14, 0.04), doorMat);
    this.elevatorDoorRight.position.set(cabW * 0.24, cabH / 2, cabD / 2);
    this.elevatorCabinGroup.add(this.elevatorDoorRight);

    this.elevatorCabinGroup.position.set(shaftX, to3DY(getFloor(PENTHOUSE_FLOOR_INDEX).floorY), shaftZ);
    this.scene.add(this.elevatorCabinGroup);

    // 3D Vertical Fiber-Optic Conduit on Left Spine (Monochrome White Filament carrying sector pulses)
    const conduitX = to3DX(FIBER_CONDUIT_X);
    const conduitTop = to3DY(getFloor(PENTHOUSE_FLOOR_INDEX).topY + 40);
    const conduitBot = to3DY(getFloor(1).floorY - 20);
    const conduitH = conduitTop - conduitBot;

    const pipe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.085, conduitH, 10),
      new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, roughness: 0.15 })
    );
    pipe.position.set(conduitX, conduitBot + conduitH / 2, 3.3);
    this.scene.add(pipe);

    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, conduitH, 6),
      this.getNeonMaterial(0xffffff, 1.25)
    );
    core.position.set(conduitX, conduitBot + conduitH / 2, 3.3);
    this.scene.add(core);

    const pulseGeo = new THREE.SphereGeometry(0.13, 8, 8);
    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(pulseGeo, createNeonMaterial(0xffffff, 2.0));
      m.visible = false;
      this.scene.add(m);
      this.pulsePool.push(m);
      this.pulseLastColors.push("#ffffff");
    }
  }

  private buildWalkMarkersAndDust() {
    const ringGeo = new THREE.RingGeometry(0.24, 0.34, 24);
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      m.rotation.x = -Math.PI / 2;
      m.visible = false;
      this.scene.add(m);
      this.walkMarkerPool.push(m);
      this.walkMarkerLastColors.push("#ffffff");
    }

    // Poeira Estelar Tecnológica: pure white floating monochrome micro-particles (teltech.com.br signature!)
    const mat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.058,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    for (let layer = 0; layer < 2; layer++) {
      const count = 65;
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 14.0;
        pos[i * 3 + 1] = Math.random() * 20.0;
        pos[i * 3 + 2] = (Math.random() - 0.5) * 8.2;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(geo, mat);
      this.scene.add(pts);
      this.dustLayers.push(pts);
    }
  }

  /** Pre-bakes all 7 animation frames of Bolinha into ONE 4x2 texture atlas (1 GPU texture instead of 7!) */
  private buildPetMascot3D() {
    this.petAtlas = bakePetMascotAtlas();

    this.petGroup = new THREE.Group();
    this.petPivot = new THREE.Group();
    this.petGroup.add(this.petPivot);

    const geo = new THREE.PlaneGeometry(0.84, 0.84);
    geo.translate(0, 0.4, 0);
    this.petMat = new THREE.MeshStandardMaterial({
      map: this.petAtlas.texture,
      emissiveMap: this.petAtlas.texture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.65,
      roughness: 0.85,
      transparent: true,
      alphaTest: 0.1,
      side: THREE.DoubleSide,
    });
    this.petDepthMat = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: this.petAtlas.texture,
      alphaTest: 0.42,
    });
    this.petMesh = new THREE.Mesh(geo, this.petMat);
    this.petMesh.castShadow = true;
    this.petMesh.customDepthMaterial = this.petDepthMat;
    this.petPivot.add(this.petMesh);

    const sh = new THREE.Mesh(this.sharedShadowPlaneGeo, this.sharedShadowMat);
    sh.scale.set(0.56, 0.36, 1);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.015;
    sh.matrixAutoUpdate = false;
    sh.updateMatrix();
    this.petGroup.add(sh);

    this.scene.add(this.petGroup);
  }

  /**
   * Automatically merges static opaque meshes sharing (material, castShadow, receiveShadow)
   * plus the 3 non-overlapping glass curtain sets (backGlass, partBack, partFront).
   * Slashes ~350+ draw calls down to ~60-85 with 100% pixel-identical geometry & lighting!
   */
  private batchStaticGeometry() {
    this.scene.updateMatrixWorld(true);

    const dynamicRoots = new Set<THREE.Object3D>([
      this.skyMesh,
      this.focusLight,
      this.fillLight,
      this.monorailTrain,
      this.elevatorCabinGroup,
      this.elevatorDoorLeft,
      this.elevatorDoorRight,
      this.elevatorCableLeft,
      this.elevatorCableRight,
      this.sharkHoloRing,
      this.sharkHoloFin,
      this.sharkHoloBeam,
      this.soapBubbleInst,
      this.petGroup,
      ...this.searchlights,
      ...this.dustLayers,
      ...this.pulsePool,
      ...this.walkMarkerPool,
      ...this.trafficCars.map((c) => c.group),
    ]);

    const excludedMeshes = new Set<THREE.Object3D>([
      ...this.propHitMeshes,
      ...this.floorWalkMeshes,
      ...this.floorBandMeshes,
      ...this.floorDimPlanes.values(),
      ...this.floorBadges.map((b) => b.mesh),
      ...this.screens.map((s) => s.mesh),
      ...this.backGlassMeshes,
      ...this.partBackMeshes,
      ...this.partFrontMeshes,
    ]);

    const excludedMats = new Set<THREE.Material>([
      ...this.logoMaterials,
      ...this.praticWordmarkMaterials,
      ...this.skyscraperFacadeMats,
    ]);

    const sharedGeos = new Set<THREE.BufferGeometry>([
      this.sharedUnitBox,
      this.sharedUnitCyl,
      this.sharedShadowPlaneGeo,
    ]);

    const isInsideDynamic = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (dynamicRoots.has(cur)) return true;
        cur = cur.parent;
      }
      return false;
    };

    const buckets = new Map<string, THREE.Mesh[]>();
    this.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.InstancedMesh) return;
      if (excludedMeshes.has(obj) || isInsideDynamic(obj)) return;
      if (Array.isArray(obj.material)) return;
      const mat = obj.material;
      if (mat.transparent || !mat.visible || excludedMats.has(mat)) return;

      const key = `${mat.uuid}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}`;
      let list = buckets.get(key);
      if (!list) {
        list = [];
        buckets.set(key, list);
      }
      list.push(obj);
    });

    const mergeMeshList = (list: THREE.Mesh[]) => {
      if (list.length < 2) return;
      const first = list[0];
      const mat = first.material as THREE.Material;
      const anyNonIndexed = list.some((m) => !m.geometry.index);
      const allHaveUv = list.every((m) => Boolean(m.geometry.attributes.uv));
      const allHaveNormal = list.every((m) => Boolean(m.geometry.attributes.normal));

      const prepared: THREE.BufferGeometry[] = [];
      for (const m of list) {
        const src = m.geometry;
        const g = anyNonIndexed && src.index ? src.toNonIndexed() : src.clone();
        if (!allHaveUv && g.attributes.uv) g.deleteAttribute("uv");
        if (!allHaveNormal && g.attributes.normal) g.deleteAttribute("normal");
        g.applyMatrix4(m.matrixWorld);
        prepared.push(g);
      }

      const merged = mergeGeometries(prepared, false);
      for (const g of prepared) g.dispose();
      if (!merged) return;

      const batchMesh = new THREE.Mesh(merged, mat);
      batchMesh.castShadow = first.castShadow;
      batchMesh.receiveShadow = first.receiveShadow;
      batchMesh.matrixAutoUpdate = false;
      batchMesh.updateMatrix();
      this.scene.add(batchMesh);

      for (const m of list) {
        m.parent?.remove(m);
        if (!sharedGeos.has(m.geometry)) {
          m.geometry.dispose();
        }
      }
    };

    for (const list of buckets.values()) {
      mergeMeshList(list);
    }

    // Merge the 3 non-overlapping transparent glass curtain sets (18 draw calls -> 3!)
    mergeMeshList(this.backGlassMeshes);
    mergeMeshList(this.partBackMeshes);
    mergeMeshList(this.partFrontMeshes);
    this.backGlassMeshes.length = 0;
    this.partBackMeshes.length = 0;
    this.partFrontMeshes.length = 0;

    // Prune now-empty static wrapper groups so scene graph traversal stays lean
    const pruneEmptyGroups = (parent: THREE.Object3D) => {
      for (let i = parent.children.length - 1; i >= 0; i--) {
        const child = parent.children[i];
        if (dynamicRoots.has(child)) continue;
        if (child instanceof THREE.Group) {
          pruneEmptyGroups(child);
          if (child.children.length === 0) {
            parent.remove(child);
          }
        }
      }
    };
    pruneEmptyGroups(this.scene);
  }

  /** Freezes matrixAutoUpdate on all static meshes (including static children inside moving groups!) */
  private freezeStaticMatrices() {
    const movingObjects = new Set<THREE.Object3D>([
      this.skyMesh,
      this.focusLight,
      this.fillLight,
      this.monorailTrain,
      this.elevatorCabinGroup,
      this.elevatorDoorLeft,
      this.elevatorDoorRight,
      this.elevatorCableLeft,
      this.elevatorCableRight,
      this.sharkHoloRing,
      this.sharkHoloFin,
      this.sharkHoloBeam,
      this.soapBubbleInst,
      this.petGroup,
      this.petPivot,
      this.petMesh,
      ...this.searchlights,
      ...this.dustLayers,
      ...this.pulsePool,
      ...this.walkMarkerPool,
      ...this.trafficCars.map((c) => c.group),
    ]);

    this.scene.updateMatrixWorld(true);
    this.scene.traverse((obj) => {
      if (obj === this.scene || movingObjects.has(obj)) return;
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh || obj instanceof THREE.Group) {
        obj.matrixAutoUpdate = false;
        obj.updateMatrix();
      }
    });
  }

  /**
   * Pre-builds all agent nodes and pre-compiles WebGL shaders before first interaction so
   * first click, first zoom, first sprint, and sprite arrival NEVER stall the main thread!
   */
  prewarm(sim: TowerSimulation) {
    if (!this.renderer || this.prewarmed || this.disposed) return;
    this.prewarmed = true;

    for (const agent of sim.agents) {
      this.ensureAgentNode(agent);
    }

    // Temporarily toggle one sample of each hidden effect mesh visible so renderer.compile() compiles all shaders
    const toggled: THREE.Object3D[] = [];
    const showTemp = (obj: THREE.Object3D | undefined) => {
      if (obj && !obj.visible) {
        obj.visible = true;
        toggled.push(obj);
      }
    };

    const firstNode = this.agentNodes.values().next().value;
    if (firstNode) {
      showTemp(firstNode.selectRing);
      showTemp(firstNode.workGlow);
      showTemp(firstNode.codeParticleMesh);
      showTemp(firstNode.thinkBubbleMesh);
    }
    showTemp(this.pulsePool[0]);
    showTemp(this.walkMarkerPool[0]);
    showTemp(this.floorDimPlanes.get(PENTHOUSE_FLOOR_INDEX));

    this.scene.updateMatrixWorld(true);
    this.renderer.compile(this.scene, this.camera);

    for (const obj of toggled) {
      obj.visible = false;
    }
  }

  /** Progressive texture upload (at most 1-2 uploads/frame) — zero post-load main-thread freeze! */
  private syncAssets(assets: LoadedAssets) {
    if (!assets.ready) return;

    // 1. TelTech Logo (1 upload)
    if (assets.logo && !this.logoApplied) {
      const tex = new THREE.Texture(assets.logo);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      for (const m of this.logoMaterials) {
        m.map = tex;
      }
      this.logoApplied = true;
      return;
    }

    // 2. PRATIC Wordmark (1 upload)
    if (assets.praticWordmark && !this.praticWordmarkApplied) {
      const tex = new THREE.Texture(assets.praticWordmark);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      for (const m of this.praticWordmarkMaterials) {
        m.map = tex;
      }
      this.praticWordmarkApplied = true;
      return;
    }

    // 3. Partner lossless 3x2 sprite sheets (1 sheet per frame -> 2 total uploads instead of 12!)
    for (const key of ["tarcisio", "lucas"] as const) {
      const sheetImg = assets.spriteSheets?.[key];
      if (sheetImg && !this.partnerSheetsApplied[key]) {
        const tex = new THREE.Texture(sheetImg);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.repeat.set(1 / PARTNER_SHEET_COLS, 1 / PARTNER_SHEET_ROWS);
        tex.offset.set(0, 0.5);
        tex.needsUpdate = true;
        this.partnerSheetTextures[key] = tex;
        this.partnerSheetsApplied[key] = true;
        this.shadowDirty = true;
        return;
      }
    }

    // 4. Fallback only if individual PNGs were loaded (upload max 2 per frame)
    if (!this.spritesSynced) {
      if (this.partnerSheetsApplied.tarcisio && this.partnerSheetsApplied.lucas) {
        this.spritesSynced = true;
        return;
      }
      if (!this.pendingSpriteKeys) {
        this.pendingSpriteKeys = Object.keys(assets.sprites);
      }
      let uploaded = 0;
      while (this.pendingSpriteKeys.length > 0 && uploaded < 2) {
        const key = this.pendingSpriteKeys.pop()!;
        const img = assets.sprites[key];
        if (!img) continue;
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.needsUpdate = true;
        this.spriteTextures.set(key, tex);
        uploaded++;
      }
      if (this.pendingSpriteKeys.length === 0) {
        this.spritesSynced = true;
        this.shadowDirty = true;
      }
    }
  }

  private ensureAgentNode(agent: AgentEntity): AgentBillboard3D {
    const existing = this.agentNodes.get(agent.id);
    if (existing) return existing;

    const root = new THREE.Group();
    const cardPivot = new THREE.Group();
    root.add(cardPivot);

    const sprH = agent.isPartner ? 1.56 : 1.3;
    const sprW = sprH;

    // Pre-bake all 7 procedural specialist frames into ONE 4x2 atlas (8 textures total instead of 56!)
    const bakedAtlas = !agent.spriteKey ? bakeProceduralAgentAtlas(agent) : undefined;
    const initialTex: THREE.Texture = bakedAtlas ? bakedAtlas.texture : this.placeholderTex;

    const cardMat = new THREE.MeshStandardMaterial({
      map: initialTex,
      emissiveMap: initialTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.66,
      roughness: 0.85,
      metalness: 0.0,
      transparent: true,
      alphaTest: 0.1,
      side: THREE.DoubleSide,
    });

    const depthMat = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: initialTex,
      alphaTest: 0.42,
    });

    const geo = new THREE.PlaneGeometry(sprW, sprH);
    const padBottom = agent.spriteKey ? (1 - 0.953) * sprH : 0.02;
    geo.translate(0, sprH / 2 - padBottom, 0);

    const cardMesh = new THREE.Mesh(geo, cardMat);
    cardMesh.castShadow = true;
    cardMesh.customDepthMaterial = depthMat;
    cardMesh.userData = { agentId: agent.id };
    cardPivot.add(cardMesh);
    this.agentHitMeshes.push(cardMesh);

    const shadowW = agent.isPartner ? 0.94 : 0.76;
    const shadowH = agent.isPartner ? 0.58 : 0.46;
    const shadowMesh = new THREE.Mesh(this.sharedShadowPlaneGeo, this.sharedShadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = 0.016;
    shadowMesh.scale.set(shadowW, shadowH, 1);
    shadowMesh.userData = { baseW: shadowW, baseH: shadowH };
    root.add(shadowMesh);

    const selectRing = new THREE.Mesh(
      this.sharedSelectRingGeo,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(agent.statusColor),
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    selectRing.rotation.x = -Math.PI / 2;
    selectRing.position.y = 0.026;
    selectRing.visible = false;
    root.add(selectRing);

    const workGlow = new THREE.Mesh(
      this.sharedWorkGlowGeo,
      new THREE.MeshBasicMaterial({
        map: this.glowTex,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    workGlow.position.set(0, 0.62, 0.06);
    workGlow.matrixAutoUpdate = false;
    workGlow.updateMatrix();
    workGlow.visible = false;
    cardPivot.add(workGlow);

    const codeParticleMesh = new THREE.Mesh(
      this.sharedCodeGeo,
      new THREE.MeshBasicMaterial({
        map: this.codeTex,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );
    codeParticleMesh.position.set(0.32, 1.05, 0.08);
    codeParticleMesh.visible = false;
    cardPivot.add(codeParticleMesh);

    const thinkBubbleMesh = new THREE.Mesh(this.sharedThinkGeo, this.sharedThinkMat);
    thinkBubbleMesh.position.set(0.42, sprH - 0.12, 0.08);
    thinkBubbleMesh.visible = false;
    cardPivot.add(thinkBubbleMesh);

    const pillCanvas = document.createElement("canvas");
    pillCanvas.width = 512;
    pillCanvas.height = 64;
    const pillCtx = pillCanvas.getContext("2d")!;
    const pillTex = new THREE.CanvasTexture(pillCanvas);
    pillTex.colorSpace = THREE.SRGBColorSpace;

    const pillMesh = new THREE.Mesh(
      this.sharedPillGeo,
      new THREE.MeshBasicMaterial({
        map: pillTex,
        transparent: true,
        depthWrite: false,
      })
    );
    pillMesh.position.set(0, sprH + 0.16, 0.06);
    cardPivot.add(pillMesh);

    this.scene.add(root);

    const node: AgentBillboard3D = {
      agentId: agent.id,
      root,
      cardPivot,
      cardMesh,
      cardMat,
      depthMat,
      shadowMesh,
      selectRing,
      lastSelectColor: agent.statusColor,
      workGlow,
      codeParticleMesh,
      thinkBubbleMesh,
      pillMesh,
      pillCanvas,
      pillCtx,
      pillTex,
      lastPillName: "",
      lastPillStatus: "",
      lastPillColor: "",
      lastPillShowFull: false,
      lastPillEmphasized: false,
      bakedAtlas,
      lastPartnerTile: -1,
    };
    this.agentNodes.set(agent.id, node);
    return node;
  }

  /** Cleanly disposes GPU resources when a dynamic live agent leaves the building or demo mode toggles */
  private disposeAgentNode(id: string) {
    const node = this.agentNodes.get(id);
    if (!node) return;
    this.scene.remove(node.root);
    const hitIdx = this.agentHitMeshes.indexOf(node.cardMesh);
    if (hitIdx !== -1) this.agentHitMeshes.splice(hitIdx, 1);
    node.cardMesh.geometry.dispose();
    node.cardMat.dispose();
    node.depthMat.dispose();
    (node.selectRing.material as THREE.Material).dispose();
    (node.workGlow.material as THREE.Material).dispose();
    (node.codeParticleMesh.material as THREE.Material).dispose();
    // Note: thinkBubbleMesh shares this.sharedThinkMat across all agents — never dispose it per-agent!
    (node.pillMesh.material as THREE.Material).dispose();
    node.pillTex.dispose();
    node.bakedAtlas?.texture.dispose();
    this.agentNodes.delete(id);
    this.shadowDirty = true;
  }

  // Frustum-culled & staggered screen refresh: redraws AT MOST 1 visible screen per frame!
  private screenTelemetry: ScreenTelemetrySnapshot = {
    bridgeOnline: false,
    liveMode: false,
    totalLive: 0,
    totalErrors: 0,
    floorLive: [0, 0, 0, 0, 0, 0],
    floorBusy: [0, 0, 0, 0, 0, 0],
    floorErrors: [0, 0, 0, 0, 0, 0],
    floorHeadline: ["", "", "", "", "", ""],
  };

  private collectScreenTelemetry(sim: TowerSimulation, bridgeOnline: boolean): ScreenTelemetrySnapshot {
    const t = this.screenTelemetry;
    t.bridgeOnline = bridgeOnline;
    t.liveMode = sim.liveMode;
    t.totalLive = 0;
    t.totalErrors = 0;
    for (let f = 0; f < 6; f++) {
      t.floorLive[f] = 0;
      t.floorBusy[f] = 0;
      t.floorErrors[f] = 0;
      t.floorHeadline[f] = "";
    }
    for (let i = 0; i < sim.agents.length; i++) {
      const a = sim.agents[i];
      if (!a.isLive) continue;
      const f = a.floor >= 0 && a.floor <= 5 ? a.floor : 5;
      t.totalLive++;
      t.floorLive[f]++;
      const busy = a.pose === "working" || a.pose === "thinking";
      if (busy) t.floorBusy[f]++;
      if (a.error) {
        t.floorErrors[f]++;
        t.totalErrors++;
      }
      if (!t.floorHeadline[f] || a.error || busy) {
        t.floorHeadline[f] = `${a.name}: ${a.statusText}`;
      }
    }
    return t;
  }

  private updateAnimatedScreens(
    time: number,
    focusedFloor: number | null,
    sim: TowerSimulation,
    bridgeOnline: boolean
  ) {
    let best: DynamicScreenEntry | null = null;
    let bestOverdue = 0;

    for (let i = 0; i < this.screens.length; i++) {
      const s = this.screens[i];
      // Skip off-screen wall screens completely (zero wasted texImage2D + generateMipmap stalls!)
      const box = this.floorBoxes.get(s.floorIndex);
      if (box && !this.frustum.intersectsBox(box)) continue;

      const interval = focusedFloor === null || s.floorIndex === focusedFloor ? 0.11 : 0.42;
      const elapsed = time - s.lastUpdated;
      if (elapsed >= interval && elapsed - interval >= bestOverdue) {
        best = s;
        bestOverdue = elapsed - interval;
      }
    }

    if (best) {
      best.lastUpdated = time;
      const telemetry = this.collectScreenTelemetry(sim, bridgeOnline);
      renderScreenCanvas(best, time, telemetry);
    }
  }

  /** Renders one frame of the Unified HD-2D Scene */
  render(
    sim: TowerSimulation,
    cameraCtrl: CameraController,
    assets: LoadedAssets,
    time: number,
    timeOfDay: TimeOfDay,
    selectedAgentId: string | null,
    hoveredFloor: number | null,
    bridgeOnline = false,
    showAgentPills = true
  ) {
    if (!this.renderer || this.disposed) return;

    this.frameCounter++;
    this.syncAssets(assets);
    this.applyTimeOfDay(timeOfDay);

    // 1. UNIFIED DOLLY-ZOOM CAMERA MORPH first so frustum culling uses THIS frame's exact camera!
    const ease = cameraCtrl.blend3D * cameraCtrl.blend3D * (3 - 2 * cameraCtrl.blend3D);
    const fovDeg = FOV_OVERVIEW_DEG + (FOV_3D_DEG - FOV_OVERVIEW_DEG) * ease;
    const fovRad = (fovDeg * Math.PI) / 180;
    const tanHalfV = Math.tan(fovRad / 2);
    const aspect = Math.max(0.42, this.viewportW / this.viewportH);

    const yaw = cameraCtrl.orbitYaw * ease;
    const pitch = cameraCtrl.orbitPitch * ease;
    const lookX = to3DX(cameraCtrl.x);
    const lookY = to3DY(cameraCtrl.y);
    const lookZ = cameraCtrl.focusZ * ease;

    const exactDistV = ((this.viewportH * SCALE) / Math.max(0.24, cameraCtrl.zoom)) / (2 * tanHalfV);
    const minHorizOverviewDist = (16.4 / (2 * tanHalfV * aspect)) * (1 - ease);
    const minHorizFloorDist =
      cameraCtrl.mode === "floor"
        ? (10.6 / (2 * tanHalfV * aspect)) * ease
        : cameraCtrl.mode === "home"
        ? (3.8 / (2 * tanHalfV * aspect)) * ease
        : (5.8 / (2 * tanHalfV * aspect)) * ease;
    const minDist = cameraCtrl.mode === "home" ? 3.6 : 5.0;
    const dist = Math.max(minDist, exactDistV, minHorizOverviewDist, minHorizFloorDist);

    const near = Math.max(0.35, dist * 0.04);
    const far = dist + 290;
    if (
      Math.abs(fovDeg - this.lastFov) > 0.005 ||
      Math.abs(near - this.lastNear) > 0.05 ||
      Math.abs(far - this.lastFar) > 0.5
    ) {
      this.camera.fov = fovDeg;
      this.camera.near = near;
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
      this.lastFov = fovDeg;
      this.lastNear = near;
      this.lastFar = far;
    }

    const camX = lookX + Math.sin(yaw) * Math.cos(pitch) * dist;
    const camY = lookY + Math.sin(pitch) * dist;
    const camZ = lookZ + Math.cos(yaw) * Math.cos(pitch) * dist;
    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(lookX, lookY, lookZ);
    this.camera.updateMatrixWorld();

    // Build camera frustum once per frame to skip off-screen screen uploads & off-screen animations
    this.projScreenMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreenMat);

    this.skyMesh.position.copy(this.camera.position);
    this.fogObj.near = timeOfDay === "day" ? dist + 7.5 : dist + 14;
    this.fogObj.far = timeOfDay === "day" ? dist + 62 : dist + 118;

    // 2. Frustum-culled animated wall screens (at most 1 visible screen updated per frame!)
    this.updateAnimatedScreens(time, cameraCtrl.focusedFloor, sim, bridgeOnline);

    // 3. Animate 3D City Background, Searchlights, Instanced Bubbles, Dust & Shark Hologram
    const trainSpan = 104;
    this.monorailTrain.position.x = ((time * 9.8) % trainSpan) - trainSpan / 2;

    for (let i = 0; i < this.trafficCars.length; i++) {
      const c = this.trafficCars[i];
      const span = 74;
      const raw = (time * c.speed + c.offset) % span;
      c.group.position.x = c.dir > 0 ? -span / 2 + raw : span / 2 - raw;
    }

    if (timeOfDay === "night") {
      for (let i = 0; i < this.searchlights.length; i++) {
        this.searchlights[i].rotation.z = Math.sin(time * 0.45 + i * 2.1) * 0.42;
      }
    }

    // Just 2 shared beacon materials updated instead of 20+!
    const blinkA = 0.35 + 0.65 * Math.max(0, Math.sin(time * 3.2));
    const blinkB = 0.35 + 0.65 * Math.max(0, Math.sin(time * 3.2 + 1.57));
    this.beaconMatA.emissiveIntensity = 0.5 + blinkA * 2.0;
    this.beaconMatB.emissiveIntensity = 0.5 + blinkB * 2.0;

    // Update Floor 4 soap bubbles InstancedMesh ONLY when Floor 4 is in camera frustum!
    const f4Box = this.floorBoxes.get(4);
    if (this.soapBubbleInst && (!f4Box || this.frustum.intersectsBox(f4Box))) {
      const d = this.bubbleDummy;
      for (let i = 0; i < this.soapBubbles.length; i++) {
        const b = this.soapBubbles[i];
        const p = ((time * b.speed + b.phase) % 1.4) / 1.4;
        d.position.set(
          b.baseX + Math.sin(time * 2.5 + b.phase) * 0.08,
          b.baseY + p * 0.95,
          b.baseZ + Math.cos(time * 2.1 + b.phase) * 0.06
        );
        d.scale.setScalar(0.55 + Math.sin(p * Math.PI) * 0.65);
        d.updateMatrix();
        this.soapBubbleInst.setMatrixAt(i, d.matrix);
      }
      this.soapBubbleInst.instanceMatrix.needsUpdate = true;
    }

    // Update Floor 1 Shark hologram ONLY when Floor 1 is in camera frustum!
    const f1Box = this.floorBoxes.get(1);
    if (this.sharkHoloRing && this.sharkHoloFin && this.sharkHoloBeam && (!f1Box || this.frustum.intersectsBox(f1Box))) {
      this.sharkHoloRing.rotation.y = time * 1.35;
      this.sharkHoloFin.rotation.y = time * 0.95;
      this.sharkHoloFin.position.y = this.sharkFloor1Y + 1.24 + Math.sin(time * 2.8) * 0.07;
      (this.sharkHoloBeam.material as THREE.MeshBasicMaterial).opacity = 0.11 + 0.05 * Math.sin(time * 3.2);
    }

    // Zero-upload Dust Drift across full taller tower!
    for (let i = 0; i < this.dustLayers.length; i++) {
      this.dustLayers[i].position.y = ((time * 0.24 + i * 9.75) % 19.5) - 9.5;
    }

    // 4. Sync 3D Elevator Cabin, Doors & Cables
    const elY = to3DY(sim.elevator.currentY);
    const shaftTopY = to3DY(TOWER_TOP_Y + 8);
    const shaftX = to3DX(ELEVATOR_CENTER_X);
    const shaftZ = to3DZ(-0.12);
    this.elevatorCabinGroup.position.set(shaftX, elY, shaftZ);

    const cabH = 1.68;
    const cabW = ELEVATOR_SHAFT_W * SCALE - 0.14;
    const doorOffset = cabW * 0.24 + sim.elevator.doorOpen * (cabW * 0.22);
    const doorScale = Math.max(0.14, 1 - sim.elevator.doorOpen * 0.78);
    this.elevatorDoorLeft.position.x = -doorOffset;
    this.elevatorDoorLeft.scale.x = doorScale;
    this.elevatorDoorRight.position.x = doorOffset;
    this.elevatorDoorRight.scale.x = doorScale;
    if (sim.elevator.currentFloor !== this.lastElevLedFloor) {
      this.lastElevLedFloor = sim.elevator.currentFloor;
      this.elevatorFloorLedMat.color.set(getFloor(sim.elevator.currentFloor).accent);
    }

    const cableLen = Math.max(0.1, shaftTopY - (elY + cabH));
    this.elevatorCableLeft.scale.y = cableLen;
    this.elevatorCableLeft.position.set(shaftX - 0.18, elY + cabH + cableLen / 2, shaftZ);
    this.elevatorCableRight.scale.y = cableLen;
    this.elevatorCableRight.position.set(shaftX + 0.18, elY + cabH + cableLen / 2, shaftZ);

    // 5. Sync 3D Vertical Fiber Data Pulses (cached colors -> 0 hex parses/frame!)
    const conduitX = to3DX(FIBER_CONDUIT_X);
    for (let i = 0; i < this.pulsePool.length; i++) {
      const m = this.pulsePool[i];
      const p = sim.pulses[i];
      if (p) {
        m.visible = true;
        m.position.set(conduitX, to3DY(p.y), 3.3);
        if (this.pulseLastColors[i] !== p.color) {
          this.pulseLastColors[i] = p.color;
          const mat = m.material as THREE.MeshStandardMaterial;
          mat.color.set(p.color);
          mat.emissive.set(p.color);
        }
      } else if (m.visible) {
        m.visible = false;
      }
    }

    // 6. Sync Click-to-Walk Glowing 3D Floor Ripple Markers
    for (let i = 0; i < this.walkMarkerPool.length; i++) {
      const mesh = this.walkMarkerPool[i];
      const wm = sim.walkMarkers[i];
      if (wm) {
        const p = wm.life / wm.maxLife;
        mesh.visible = true;
        mesh.position.set(to3DX(wm.x), to3DY(getFloor(wm.floor).floorY) + 0.035, to3DZ(wm.z));
        mesh.scale.setScalar(0.55 + p * 1.45);
        const mat = mesh.material as THREE.MeshBasicMaterial;
        if (this.walkMarkerLastColors[i] !== wm.color) {
          this.walkMarkerLastColors[i] = wm.color;
          mat.color.set(wm.color);
        }
        mat.opacity = (1 - p) * 0.92;
      } else if (mesh.visible) {
        mesh.visible = false;
      }
    }

    // 7. Dynamic Sector Spotlight, Non-Focused Floor Dimming & Exterior Floor Badges
    const activeFloorIdx = cameraCtrl.focusedFloor !== null ? cameraCtrl.focusedFloor : PENTHOUSE_FLOOR_INDEX;
    if (activeFloorIdx !== this.lastFocusLightFloor) {
      this.lastFocusLightFloor = activeFloorIdx;
      this.focusLight.color.set(getFloor(activeFloorIdx).accent);
    }
    this.focusLight.position.set(lookX, lookY + 0.9, 1.8);
    this.focusLight.intensity = (5.5 + ease * 5.2) * (timeOfDay === "day" ? 1.5 : 1.0);
    this.fillLight.position.set(lookX - 1.5, lookY + 1.0, 6.2);

    for (const [fIdx, dimMesh] of this.floorDimPlanes.entries()) {
      const mat = dimMesh.material as THREE.MeshBasicMaterial;
      const isFocused = cameraCtrl.focusedFloor === null || cameraCtrl.focusedFloor === fIdx;
      const targetOp = isFocused ? 0 : 0.56 * ease;
      mat.opacity = targetOp;
      dimMesh.visible = targetOp > 0.01;
    }

    for (let i = 0; i < this.floorBadges.length; i++) {
      const badge = this.floorBadges[i];
      const isActive = cameraCtrl.focusedFloor === badge.floorIndex || hoveredFloor === badge.floorIndex;
      if (isActive !== badge.lastActive) {
        badge.lastActive = isActive;
        const fCfg = getFloor(badge.floorIndex);
        drawExteriorFloorBadge(badge.ctx, fCfg.code, fCfg.accent, isActive);
        badge.tex.needsUpdate = true;
      }
      (badge.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - ease * 0.72;
    }

    // 8. Sync All 2D Character Models + Single-Atlas Bolinha Pet Mascot (ZERO runtime texture uploads / allocations!)
    this.activeAgentIdScratch.clear();
    for (let i = 0; i < sim.agents.length; i++) {
      const agent = sim.agents[i];
      this.activeAgentIdScratch.add(agent.id);
      this.syncAgentBillboard(agent, time, yaw, pitch, ease, agent.id === selectedAgentId, showAgentPills);
    }
    if (this.agentNodes.size > this.activeAgentIdScratch.size) {
      for (const id of Array.from(this.agentNodes.keys())) {
        if (!this.activeAgentIdScratch.has(id)) {
          this.disposeAgentNode(id);
        }
      }
    }
    this.syncPetMascot(sim, time, yaw, pitch);

    // 9. Smart Dirty-Checked Shadow Map Cadence: skip redundant shadow passes when nothing moved!
    const shadowInterval = ease > 0.1 ? 2 : 6;
    if (this.shadowDirty && (this.frameCounter % shadowInterval === 0 || this.frameCounter <= 2)) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowDirty = false;
    }

    if (this.bloomPipeline) {
      this.bloomPipeline.render(this.renderer, this.scene, this.camera);
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    // Lightweight 1 Hz telemetry for performance profiling
    this.perfFrameCount++;
    const now = performance.now();
    if (now - this.perfLastSample >= 1000) {
      const elapsedSec = (now - this.perfLastSample) / 1000;
      const fps = Math.round(this.perfFrameCount / elapsedSec);
      const info = this.renderer.info;
      (window as unknown as Record<string, unknown>).__TELTECH_PERF__ = {
        fps,
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        dpr: this.renderer.getPixelRatio(),
      };
      this.perfFrameCount = 0;
      this.perfLastSample = now;
    }
  }

  private syncPetMascot(sim: TowerSimulation, time: number, camYaw: number, camPitch: number) {
    const p = sim.petMascot;
    const nx = to3DX(p.x);
    const ny = to3DY(p.y);
    const nz = to3DZ(p.z);
    const hop = p.state === "trot" ? Math.abs(Math.sin(time * 16)) * 0.08 : 0;
    const targetScaleX = p.facingLeft ? -1 : 1;

    if (
      Math.abs(nx - this.petGroup.position.x) > 0.008 ||
      Math.abs(nz - this.petGroup.position.z) > 0.008 ||
      this.petMesh.scale.x !== targetScaleX
    ) {
      this.shadowDirty = true;
    }

    this.petGroup.position.set(nx, ny, nz);
    this.petPivot.rotation.set(-camPitch * 0.2, camYaw, 0, "YXZ");
    this.petMesh.position.y = hop;
    this.petMesh.scale.set(targetScaleX, 1, 1);

    // 4x2 atlas tile indices: 0=sit, 1=happy0, 2=happy1, 4..7=trot0..3
    let tile = 0;
    if (p.state === "trot") {
      tile = 4 + (Math.floor(time * 8) % 4);
    } else if (p.state === "happy") {
      tile = 1 + (Math.floor(time * 6) % 2);
    }
    if (this.petAtlas.lastTile !== tile) {
      this.petAtlas.lastTile = tile;
      const col = tile & 3;
      const row = tile >> 2;
      this.petAtlas.texture.offset.set(col * 0.25, row === 0 ? 0.5 : 0);
      this.shadowDirty = true;
    }
  }

  private syncAgentBillboard(
    agent: AgentEntity,
    time: number,
    camYaw: number,
    camPitch: number,
    ease3D: number,
    isSelected: boolean,
    showAgentPills: boolean
  ) {
    const node = this.ensureAgentNode(agent);
    const tp = time + agent.animOffset * 5.0;
    const insideElev = agent.travelPhase === "riding_elevator";

    let sx = 1;
    let sy = 1;
    let hop = 0;
    let lean = 0;
    let partnerPose: PartnerPoseKey = "parado";
    let beatIdx = 0;
    let workStep = 0;

    if (agent.pose === "idle") {
      const b = Math.sin(tp * 2.6);
      sx = 1 - 0.015 * b;
      sy = 1 + 0.026 * b;
      partnerPose = "parado";
    } else if (agent.pose === "walk") {
      const cycle = (tp * 2.2) % 1;
      beatIdx = Math.floor(cycle * 4) % 4;
      partnerPose = PARTNER_WALK_POSES[beatIdx];
      hop = Math.abs(Math.sin(cycle * Math.PI * 2)) * 0.095;
      lean = Math.sin(cycle * Math.PI * 2) * (agent.facingLeft ? -0.055 : 0.055);
    } else if (agent.pose === "working") {
      workStep = Math.floor(tp * 5.2) % 2;
      partnerPose = workStep === 0 ? "trabalhando" : "trabalhando_2";
      sx = 1 + 0.008 * workStep;
      sy = 1 - 0.012 * workStep;
    } else {
      lean = Math.sin(tp * 2.0) * 0.036;
      hop = Math.sin(tp * 4.0) * 0.014;
      partnerPose = "pensando";
    }

    const nx = to3DX(agent.x);
    const ny = to3DY(agent.y);
    const nz = to3DZ(agent.z);

    const isAtPartnerDesk =
      agent.isPartner &&
      agent.floor === PENTHOUSE_FLOOR_INDEX &&
      !insideElev &&
      Math.abs(agent.x - agent.homeX) < 38 &&
      Math.abs(agent.z - PARTNERS_DESK_NORM_Z) < 0.18;

    const shouldFlip =
      isAtPartnerDesk && agent.pose === "working"
        ? agent.id === "partner-lucas"
        : agent.isPartner
        ? agent.facingLeft
        : agent.facingLeft && agent.pose !== "working";

    const flipSign = shouldFlip ? -1 : 1;
    if (
      Math.abs(nx - node.root.position.x) > 0.008 ||
      Math.abs(ny - node.root.position.y) > 0.008 ||
      Math.abs(nz - node.root.position.z) > 0.008 ||
      (node.cardMesh.scale.x < 0 ? -1 : 1) !== flipSign
    ) {
      this.shadowDirty = true;
    }

    node.root.position.set(nx, ny, nz);
    node.cardPivot.rotation.set(-camPitch * 0.2, camYaw, 0, "YXZ");

    // Subtle seated elevation polish when partners are seated in their executive leather chairs
    const seatedLift = isAtPartnerDesk && agent.pose === "working" ? 0.04 : 0;
    node.cardMesh.position.y = hop + seatedLift;
    node.cardMesh.rotation.z = lean;
    node.cardMesh.scale.set(flipSign * sx, sy, 1);

    // Zero-upload UV-offset tile selection for BOTH lossless partner sheets & procedural 4x2 atlases!
    if (agent.spriteKey) {
      const sheetTex = this.partnerSheetTextures[agent.spriteKey];
      if (sheetTex) {
        if (node.cardMat.map !== sheetTex) {
          node.cardMat.map = sheetTex;
          node.cardMat.emissiveMap = sheetTex;
          node.depthMat.map = sheetTex;
          node.lastPartnerTile = -1;
          this.shadowDirty = true;
        }
        const tile = PARTNER_SHEET_INDEX[partnerPose];
        if (node.lastPartnerTile !== tile) {
          node.lastPartnerTile = tile;
          const col = tile % PARTNER_SHEET_COLS;
          const row = Math.floor(tile / PARTNER_SHEET_COLS);
          sheetTex.offset.set(col / PARTNER_SHEET_COLS, row === 0 ? 0.5 : 0);
          this.shadowDirty = true;
        }
      } else {
        const fallbackTex = this.spriteTextures.get(`${agent.spriteKey}_${partnerPose}`);
        if (fallbackTex && node.cardMat.map !== fallbackTex) {
          node.cardMat.map = fallbackTex;
          node.cardMat.emissiveMap = fallbackTex;
          node.depthMat.map = fallbackTex;
          this.shadowDirty = true;
        }
      }
    } else if (node.bakedAtlas) {
      // 4x2 atlas tile indices: 0=idle, 1=thinking, 2=working0, 3=working1, 4..7=walk0..3
      let tile = 0;
      if (agent.pose === "walk") tile = 4 + beatIdx;
      else if (agent.pose === "working") tile = 2 + workStep;
      else if (agent.pose === "thinking") tile = 1;
      if (node.bakedAtlas.lastTile !== tile) {
        node.bakedAtlas.lastTile = tile;
        const col = tile & 3;
        const row = tile >> 2;
        node.bakedAtlas.texture.offset.set(col * 0.25, row === 0 ? 0.5 : 0);
        this.shadowDirty = true;
      }
    }

    const shadowScale = Math.max(0.75, 1 - hop * 1.4);
    const { baseW, baseH } = node.shadowMesh.userData as { baseW: number; baseH: number };
    node.shadowMesh.scale.set(baseW * shadowScale, baseH * shadowScale, 1);

    node.selectRing.visible = isSelected;
    if (isSelected) {
      const pulse = 0.72 + 0.28 * Math.sin(time * 5);
      const rm = node.selectRing.material as THREE.MeshBasicMaterial;
      if (node.lastSelectColor !== agent.statusColor) {
        node.lastSelectColor = agent.statusColor;
        rm.color.set(agent.statusColor);
      }
      rm.opacity = pulse;
      node.selectRing.scale.setScalar(0.95 + pulse * 0.08);
    }

    const workingVisible = agent.pose === "working" && !insideElev;
    node.workGlow.visible = workingVisible;
    if (workingVisible) {
      (node.workGlow.material as THREE.MeshBasicMaterial).opacity = workStep === 1 ? 0.46 : 0.24;
    }

    node.codeParticleMesh.visible = workingVisible && ease3D > 0.25;
    if (node.codeParticleMesh.visible) {
      const p = (tp * 0.65) % 1;
      node.codeParticleMesh.position.set(
        (shouldFlip ? -0.34 : 0.34) + Math.sin(p * 5) * 0.08,
        0.82 + p * 0.52,
        0.09
      );
      (node.codeParticleMesh.material as THREE.MeshBasicMaterial).opacity = Math.sin(p * Math.PI) * 0.9 * ease3D;
    }

    node.thinkBubbleMesh.visible = agent.pose === "thinking" && !insideElev && ease3D > 0.2;
    if (node.thinkBubbleMesh.visible) {
      node.thinkBubbleMesh.position.y = (agent.isPartner ? 1.46 : 1.2) + Math.sin(tp * 4) * 0.045;
    }

    const showPill = showAgentPills && !insideElev && (ease3D > 0.35 || agent.isPartner || agent.isLive || isSelected);
    node.pillMesh.visible = showPill;
    if (showPill) {
      const showFull = ease3D > 0.45;
      const emphasized = isSelected || agent.isPartner;
      // Zero-allocation field comparison instead of allocating template strings every frame!
      if (
        node.lastPillShowFull !== showFull ||
        node.lastPillEmphasized !== emphasized ||
        node.lastPillName !== agent.name ||
        node.lastPillColor !== agent.statusColor ||
        (showFull && node.lastPillStatus !== agent.statusText)
      ) {
        node.lastPillShowFull = showFull;
        node.lastPillEmphasized = emphasized;
        node.lastPillName = agent.name;
        node.lastPillStatus = agent.statusText;
        node.lastPillColor = agent.statusColor;
        const pillText = showFull ? `${agent.name} · ${agent.statusText}` : agent.name;
        draw3DPillCanvas(node.pillCtx, pillText, agent.statusColor, emphasized);
        node.pillTex.needsUpdate = true;
      }
      // With 1.84m spacing at the shared executive desk, both partner pills sit cleanly at equal height with zero overlap!
      const isPenthouseDeskPair = isAtPartnerDesk && showFull;
      const deskSpread = isPenthouseDeskPair
        ? agent.id === "partner-tarcisio"
          ? -0.26
          : 0.26
        : 0;
      const sprH = agent.isPartner ? 1.56 : 1.3;
      node.pillMesh.position.x = deskSpread;
      node.pillMesh.position.y = sprH + 0.16;
    }
  }

  hitTestScene(clientX: number, clientY: number, agents: AgentEntity[], in3DMode: boolean): SceneHitResult {
    if (!this.renderer) return null;
    this.ndcScratch.set(
      (clientX / this.viewportW) * 2 - 1,
      -(clientY / this.viewportH) * 2 + 1
    );
    this.raycaster.setFromCamera(this.ndcScratch, this.camera);

    const agentHits = this.raycaster.intersectObjects(this.agentHitMeshes, false);
    if (agentHits.length > 0) {
      const id = agentHits[0].object.userData.agentId as string | undefined;
      const found = id ? agents.find((a) => a.id === id) : undefined;
      if (found) return { kind: "agent", agent: found };
    }

    if (in3DMode) {
      const propHits = this.raycaster.intersectObjects(this.propHitMeshes, false);
      if (propHits.length > 0) {
        const pf = propHits[0].object.userData.propFocus as
          | { floorIndex: number; label: string; worldX: number; worldY: number; focusZ: number; yawHint: number }
          | undefined;
        if (pf) return { kind: "prop", ...pf };
      }

      const floorHits = this.raycaster.intersectObjects(this.floorWalkMeshes, false);
      if (floorHits.length > 0) {
        const hit = floorHits[0];
        const floorIndex = hit.object.userData.floorIndex as number;
        const wx = Math.max(WALK_MIN_X + 20, Math.min(WALK_MAX_X - 24, from3DX(hit.point.x)));
        const nz = Math.max(-0.72, Math.min(0.74, from3DZ(hit.point.z)));
        return { kind: "floorPoint", floorIndex, worldX: wx, normZ: nz };
      }
    }

    const bandHits = this.raycaster.intersectObjects(this.floorBandMeshes, false);
    if (bandHits.length > 0) {
      const idx = bandHits[0].object.userData.floorIndex;
      if (typeof idx === "number") return { kind: "floorBand", floorIndex: idx };
    }

    return null;
  }

  hitTestHoveredFloor(clientX: number, clientY: number): number | null {
    if (!this.renderer) return null;
    this.ndcScratch.set(
      (clientX / this.viewportW) * 2 - 1,
      -(clientY / this.viewportH) * 2 + 1
    );
    this.raycaster.setFromCamera(this.ndcScratch, this.camera);
    const hits = this.raycaster.intersectObjects(this.floorBandMeshes, false);
    if (hits.length > 0) {
      const idx = hits[0].object.userData.floorIndex;
      return typeof idx === "number" ? idx : null;
    }
    return null;
  }

  dispose() {
    this.disposed = true;
    this.bloomPipeline?.dispose();
    this.bloomPipeline = null;

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTexs = new Set<THREE.Texture>();

    const disposeTex = (t: THREE.Texture | null | undefined) => {
      if (t && !disposedTexs.has(t)) {
        disposedTexs.add(t);
        t.dispose();
      }
    };

    const disposeMat = (m: THREE.Material) => {
      if (disposedMats.has(m)) return;
      disposedMats.add(m);
      const anyM = m as unknown as Record<string, unknown>;
      for (const k of ["map", "emissiveMap", "alphaMap", "roughnessMap", "metalnessMap", "normalMap"]) {
        const val = anyM[k];
        if (val instanceof THREE.Texture) disposeTex(val);
      }
      m.dispose();
    };

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh || obj instanceof THREE.Points) {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) disposeMat(m);
        } else if (obj.material) {
          disposeMat(obj.material);
        }
        if (obj instanceof THREE.Mesh && obj.customDepthMaterial) {
          disposeMat(obj.customDepthMaterial);
        }
      }
    });

    for (const tex of this.spriteTextures.values()) disposeTex(tex);
    disposeTex(this.partnerSheetTextures.tarcisio);
    disposeTex(this.partnerSheetTextures.lucas);
    disposeTex(this.placeholderTex);
    disposeTex(this.shadowTex);
    disposeTex(this.glowTex);
    disposeTex(this.codeTex);
    disposeTex(this.thinkTex);
    disposeTex(this.skyTex);
    disposeTex(this.petAtlas?.texture);
    for (const s of this.screens) disposeTex(s.texture);
    for (const b of this.floorBadges) disposeTex(b.tex);
    for (const n of this.agentNodes.values()) {
      disposeTex(n.pillTex);
      disposeTex(n.bakedAtlas?.texture);
    }

    for (const g of [
      this.sharedUnitBox,
      this.sharedUnitCyl,
      this.sharedShadowPlaneGeo,
      this.sharedWorkGlowGeo,
      this.sharedCodeGeo,
      this.sharedThinkGeo,
      this.sharedPillGeo,
      this.sharedSelectRingGeo,
    ]) {
      if (!disposedGeos.has(g)) {
        disposedGeos.add(g);
        g.dispose();
      }
    }

    this.renderer?.dispose();
    this.renderer = null;
  }
}

/** Pre-bakes all 7 procedural Escapists-2 2D frames into ONE 4x2 atlas (1024x512 -> 1 GPU texture instead of 7!) */
function bakeProceduralAgentAtlas(agent: AgentEntity): BakedAgentAtlas {
  const tileSize = 256;
  const c = document.createElement("canvas");
  c.width = tileSize * 4;
  c.height = tileSize * 2;
  const ctx = c.getContext("2d")!;

  const specs: Array<[number, AgentEntity["pose"], number]> = [
    [0, "idle", 0],
    [1, "thinking", 0],
    [2, "working", 0],
    [3, "working", 0.25],
    [4, "walk", 0.11],
    [5, "walk", 0],
    [6, "walk", 0.34],
    [7, "walk", 0],
  ];

  const scratchAgent: AgentEntity = { ...agent };
  for (const [tile, pose, tp] of specs) {
    const col = tile & 3;
    const row = tile >> 2;
    scratchAgent.pose = pose;
    ctx.save();
    ctx.beginPath();
    ctx.rect(col * tileSize, row * tileSize, tileSize, tileSize);
    ctx.clip();
    ctx.translate(col * tileSize + 128, row * tileSize + 244);
    ctx.scale(1.85, 1.85);
    drawProceduralEscapistAgent(ctx, scratchAgent, tp);
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.repeat.set(0.25, 0.5);
  texture.offset.set(0, 0.5);
  texture.needsUpdate = true;

  return { texture, lastTile: 0 };
}

/** Pre-bakes all 7 animation frames of Bolinha into ONE 4x2 atlas (640x320 -> 1 GPU texture instead of 7!) */
function bakePetMascotAtlas(): BakedPetAtlas {
  const tileSize = 160;
  const c = document.createElement("canvas");
  c.width = tileSize * 4;
  c.height = tileSize * 2;
  const ctx = c.getContext("2d")!;

  const specs: Array<[number, PetMascotEntity["state"], number]> = [
    [0, "sit", 0],
    [1, "happy", 0.08],
    [2, "happy", 0.26],
    [4, "trot", 0.1],
    [5, "trot", 0.2],
    [6, "trot", 0.3],
    [7, "trot", 0.4],
  ];

  const pet: PetMascotEntity = {
    name: "Bolinha",
    floor: 4,
    x: 0,
    y: 0,
    z: 0,
    targetX: 0,
    targetZ: 0,
    facingLeft: false,
    state: "sit",
    nextDecisionAt: 0,
  };

  for (const [tile, state, t] of specs) {
    const col = tile & 3;
    const row = tile >> 2;
    pet.state = state;
    ctx.save();
    ctx.beginPath();
    ctx.rect(col * tileSize, row * tileSize, tileSize, tileSize);
    ctx.clip();
    ctx.translate(col * tileSize + 80, row * tileSize + 146);
    ctx.scale(1.65, 1.65);
    drawPetMascot2D(ctx, pet, t);
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.repeat.set(0.25, 0.5);
  texture.offset.set(0.25, 0.5);
  texture.needsUpdate = true;

  return { texture, lastTile: 1 };
}

const PENTHOUSE_BAR_COLORS = ["#10b981", "#f59e0b", "#a855f7", "#06b6d4"] as const;
const ADEGA_BAR_COLORS = ["#f59e0b", "#fbbf24", "#e5e5e5", "#10b981"] as const;
const LOJISTA_CARD_COLORS = ["#a855f7", "#c084fc", "#e5e5e5", "#d8b4fe"] as const;

/** Pre-renders the 100% static typography, icons, borders & tracks of each wall screen ONCE */
function renderScreenStaticBackdrop(s: DynamicScreenEntry) {
  const ctx = s.bgCtx;
  const w = s.bgCanvas.width;
  const h = s.bgCanvas.height;

  if (s.theme === "penthouse") {
    ctx.fillStyle = "#050507";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.11)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    // Subtle top specular hairline
    ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
    ctx.fillRect(24, 50, w - 48, 1);
    ctx.fillStyle = "#ffffff";
    ctx.font = '800 18px "Montserrat", "Inter", sans-serif';
    ctx.fillText("TELTECH · PERSONNALITÉ", 24, 34);
    ctx.fillStyle = "#a1a1aa";
    ctx.font = '600 11.5px "JetBrains Mono", monospace';
    ctx.fillText("// 4 PROJETOS ATIVOS", 342, 34);
    // Subtle horizontal executive telemetry guide lines
    ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1;
    for (let gy = 88; gy <= 188; gy += 33) {
      ctx.beginPath();
      ctx.moveTo(28, gy);
      ctx.lineTo(w - 28, gy);
      ctx.stroke();
    }
    const labels = ["PRATIC PET", "PDV ADEGA", "PDV LOJISTA", "SHARK SYS"];
    for (let i = 0; i < 4; i++) {
      const bx = 42 + i * 114;
      ctx.fillStyle = "rgba(255, 255, 255, 0.045)";
      roundRect(ctx, bx, 66, 72, 146, 8);
      ctx.fill();
      ctx.fillStyle = "#e5e5e5";
      ctx.font = '700 12.5px "JetBrains Mono", monospace';
      ctx.fillText(labels[i], bx - 4, 236);
    }
  } else if (s.theme === "pratic_pet") {
    ctx.fillStyle = "#0b0f14";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(16, 185, 129, 0.25)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.fillStyle = "#34d399";
    ctx.font = '700 19px "Sora", "Inter", sans-serif';
    ctx.fillText("PRATIC PET · UMA SOLUÇÃO PRATIC", 24, 38);
    const px = 94;
    const py = 148;
    ctx.fillStyle = "#10b981";
    ctx.beginPath();
    ctx.ellipse(px, py + 12, 32, 24, 0, 0, Math.PI * 2);
    ctx.fill();
    for (const [ox, oy] of [
      [-32, -20],
      [-11, -34],
      [13, -34],
      [34, -20],
    ]) {
      ctx.beginPath();
      ctx.arc(px + ox, py + oy, 11, 0, Math.PI * 2);
      ctx.fill();
    }
    const rows = ["BANHO & TOSA", "CLÍNICA VET", "VACINAS", "ESTOQUE RAÇÃO"];
    ctx.font = '600 12.5px "JetBrains Mono", monospace';
    for (let idx = 0; idx < rows.length; idx++) {
      const ry = 66 + idx * 42;
      ctx.fillStyle = "#0f1a1f";
      roundRect(ctx, 180, ry, 304, 30, 6);
      ctx.fill();
      ctx.fillStyle = "#f3f4f6";
      ctx.fillText(rows[idx], 190, ry + 20);
    }
  } else if (s.theme === "pdv_adega") {
    ctx.fillStyle = "#0a0908";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#fbbf24";
    ctx.font = '800 19px "Montserrat", "Inter", sans-serif';
    ctx.fillText("PDV ADEGA · VENDAS & GELADEIRAS", 22, 38);
    const labels = ["COMBO GELADO", "BEBIDAS PREMIUM", "CAIXA RÁPIDO", "GIRO ESTOQUE"];
    ctx.font = '700 13.5px "JetBrains Mono", monospace';
    for (let i = 0; i < labels.length; i++) {
      const ry = 64 + i * 44;
      ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
      roundRect(ctx, 22, ry, 468, 32, 6);
      ctx.fill();
      ctx.fillStyle = "#f5f5f4";
      ctx.fillText(labels[i], 34, ry + 21);
    }
  } else if (s.theme === "pdv_lojista") {
    ctx.fillStyle = "#09080c";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#e9d5ff";
    ctx.font = '800 19px "Montserrat", "Inter", sans-serif';
    ctx.fillText("PDV LOJISTA · VAREJO & NFC-e", 24, 38);
    for (let i = 0; i < 4; i++) {
      const cx = 24 + i * 118;
      ctx.fillStyle = "#14121a";
      roundRect(ctx, cx, 62, 106, 104, 10);
      ctx.fill();
      ctx.fillStyle = "#a1a1aa";
      ctx.fillRect(cx + 16, 138, 74, 10);
    }
    ctx.fillStyle = "#050506";
    roundRect(ctx, 24, 186, 464, 48, 8);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.62)";
    for (let b = 0; b < 40; b++) {
      ctx.fillRect(42 + b * 10.6, 196, b % 3 === 0 ? 5 : 2.5, 28);
    }
  } else if (s.theme === "shark_system") {
    ctx.fillStyle = "#07090b";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#67e8f9";
    ctx.font = '800 19px "Montserrat", "Inter", sans-serif';
    ctx.fillText("SHARK SYSTEM · CORE & SONAR", 24, 38);
    const rcx = 114;
    const rcy = 148;
    const rr = 72;
    ctx.strokeStyle = "rgba(34, 211, 238, 0.36)";
    ctx.lineWidth = 2;
    for (const r of [rr, rr * 0.66, rr * 0.33]) {
      ctx.beginPath();
      ctx.arc(rcx, rcy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = "#101418";
    for (let r = 0; r < 4; r++) {
      roundRect(ctx, 214, 66 + r * 42, 274, 28, 6);
      ctx.fill();
    }
  }
}

/** Fast dynamic wall screen update: blits cached static backdrop and paints live telemetry + animated elements */
function renderScreenCanvas(s: DynamicScreenEntry, time: number, telemetry?: ScreenTelemetrySnapshot) {
  const ctx = s.ctx;
  const w = s.canvas.width;
  const h = s.canvas.height;
  ctx.drawImage(s.bgCanvas, 0, 0);

  const hasLiveData = Boolean(telemetry && (telemetry.totalLive > 0 || telemetry.liveMode));

  if (s.theme === "penthouse") {
    // 4 bars correspond to Floors 4 (PRATIC PET), 3 (PDV ADEGA), 2 (PDV LOJISTA), 1 (SHARK SYS)
    const floorMap = [4, 3, 2, 1];
    for (let i = 0; i < 4; i++) {
      const fIdx = floorMap[i];
      const bx = 42 + i * 114;
      const liveCount = telemetry ? telemetry.floorLive[fIdx] : 0;
      const busyCount = telemetry ? telemetry.floorBusy[fIdx] : 0;
      const errCount = telemetry ? telemetry.floorErrors[fIdx] : 0;

      let bh: number;
      if (hasLiveData) {
        const targetRatio = Math.min(1, liveCount * 0.28 + busyCount * 0.18 + (liveCount > 0 ? 0.18 : 0));
        const pulse = busyCount > 0 ? Math.sin(time * 3.8 + i * 1.2) * 8 : Math.sin(time * 1.4 + i) * 2;
        bh = liveCount > 0 ? Math.max(26, Math.min(138, 16 + targetRatio * 116 + pulse)) : 18 + Math.sin(time * 1.2 + i) * 3;
      } else {
        bh = 62 + Math.sin(time * 2.2 + i * 1.1) * 32 + i * 12;
      }

      ctx.fillStyle = errCount > 0 ? "#ef4444" : PENTHOUSE_BAR_COLORS[i];
      roundRect(ctx, bx, 212 - bh, 72, bh, 8);
      ctx.fill();
      ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
      ctx.fillRect(bx + 10, 212 - bh + 4, 52, 2.5);

      if (hasLiveData) {
        ctx.save();
        ctx.font = '700 12px "JetBrains Mono", monospace';
        ctx.textAlign = "center";
        ctx.fillStyle = errCount > 0 ? "#fca5a5" : liveCount > 0 ? "#ffffff" : "#71717a";
        const tag = errCount > 0 ? `ERR ${errCount}` : liveCount > 0 ? `${liveCount} LIVE` : "IDLE";
        ctx.fillText(tag, bx + 36, Math.max(82, 206 - bh));
        ctx.restore();
      }
    }

    // Live bridge/error status badge at top-right (overwrites static right tag cleanly)
    if (telemetry) {
      ctx.fillStyle = "#050507";
      ctx.fillRect(334, 14, 164, 28);
      const badgeColor =
        telemetry.totalErrors > 0 ? "#ef4444" : telemetry.bridgeOnline ? "#10b981" : "#f59e0b";
      ctx.fillStyle = badgeColor;
      ctx.beginPath();
      ctx.arc(348, 29, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '700 11.5px "JetBrains Mono", monospace';
      ctx.fillStyle = badgeColor;
      const badgeText =
        telemetry.totalErrors > 0
          ? `ALERTA · ${telemetry.totalErrors} ERR`
          : telemetry.bridgeOnline
          ? `PC ON · ${telemetry.totalLive} LIVE`
          : "SIMULAÇÃO LOCAL";
      ctx.fillText(badgeText, 360, 33);

      if (telemetry.totalErrors > 0) {
        ctx.strokeStyle = `rgba(239, 68, 68, ${0.45 + 0.4 * Math.abs(Math.sin(time * 5))})`;
        ctx.lineWidth = 3;
        ctx.strokeRect(8, 8, w - 16, h - 16);
      }
    }
  } else if (s.theme === "pratic_pet") {
    const busy = telemetry ? telemetry.floorBusy[4] : 0;
    const speed = busy > 0 ? 4.2 : 2.4;
    for (let idx = 0; idx < 4; idx++) {
      const ry = 66 + idx * 42;
      const bw = 70 + ((Math.sin(time * speed + idx * 1.3) + 1) * 0.5) * 110;
      ctx.fillStyle = idx % 2 === 0 ? "#10b981" : "#34d399";
      roundRect(ctx, 294, ry + 7, bw, 16, 4);
      ctx.fill();
    }
    paintFloorTelemetryOverlay(ctx, w, h, 4, "#10b981", time, telemetry);
  } else if (s.theme === "pdv_adega") {
    const busy = telemetry ? telemetry.floorBusy[3] : 0;
    const speed = busy > 0 ? 3.8 : 2.1;
    for (let i = 0; i < 4; i++) {
      const ry = 64 + i * 44;
      const pct = 0.45 + 0.45 * ((Math.sin(time * speed + i * 1.6) + 1) / 2);
      ctx.fillStyle = ADEGA_BAR_COLORS[i];
      roundRect(ctx, 232, ry + 7, 240 * pct, 18, 4);
      ctx.fill();
    }
    paintFloorTelemetryOverlay(ctx, w, h, 3, "#f59e0b", time, telemetry);
  } else if (s.theme === "pdv_lojista") {
    const busy = telemetry ? telemetry.floorBusy[2] : 0;
    const speed = busy > 0 ? 4.6 : 2.5;
    for (let i = 0; i < 4; i++) {
      const cx = 24 + i * 118;
      ctx.fillStyle = LOJISTA_CARD_COLORS[i];
      ctx.globalAlpha = 0.65 + 0.35 * Math.sin(time * speed + i);
      roundRect(ctx, cx + 14, 76, 78, 46, 6);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    const lx = 40 + ((Math.sin(time * (busy > 0 ? 5.2 : 3.1)) + 1) * 0.5) * 428;
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(lx, 190, 5, 40);
    paintFloorTelemetryOverlay(ctx, w, h, 2, "#a855f7", time, telemetry);
  } else if (s.theme === "shark_system") {
    const busy = telemetry ? telemetry.floorBusy[1] : 0;
    const rcx = 114;
    const rcy = 148;
    const rr = 72;
    const sw = (time * (busy > 0 ? 4.2 : 2.5)) % (Math.PI * 2);
    ctx.fillStyle = "rgba(6, 182, 212, 0.3)";
    ctx.beginPath();
    ctx.moveTo(rcx, rcy);
    ctx.arc(rcx, rcy, rr, sw - 0.65, sw);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#22d3ee";
    ctx.beginPath();
    ctx.moveTo(rcx - 24, rcy + 18);
    ctx.quadraticCurveTo(rcx - 8, rcy - 30, rcx + 22, rcy - 30);
    ctx.quadraticCurveTo(rcx + 6, rcy - 4, rcx + 24, rcy + 18);
    ctx.closePath();
    ctx.fill();

    for (let r = 0; r < 4; r++) {
      const ry = 66 + r * 42;
      for (let led = 0; led < 9; led++) {
        const on = Math.sin(time * (busy > 0 ? 8.2 : 5.8) + r * 2.1 + led * 1.5) > 0.05;
        ctx.fillStyle = on ? (led % 3 === 0 ? "#ffffff" : "#06b6d4") : "#1c2228";
        ctx.fillRect(228 + led * 27, ry + 8, 16, 12);
      }
    }
    paintFloorTelemetryOverlay(ctx, w, h, 1, "#06b6d4", time, telemetry);
  }

  s.texture.needsUpdate = true;
}

/** Paints live agent count, active tool ticker, and pulsing red error frame onto project floor wall screens */
function paintFloorTelemetryOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  floorIndex: number,
  accent: string,
  time: number,
  telemetry?: ScreenTelemetrySnapshot
) {
  if (!telemetry) return;
  const liveCount = telemetry.floorLive[floorIndex];
  const errCount = telemetry.floorErrors[floorIndex];
  const headline = telemetry.floorHeadline[floorIndex];
  if (liveCount === 0) return;

  // Compact live status strip at the bottom edge of the 512x256 screen
  const stripY = h - 34;
  ctx.fillStyle = errCount > 0 ? "rgba(127, 29, 29, 0.94)" : "rgba(6, 10, 14, 0.9)";
  roundRect(ctx, 14, stripY, w - 28, 24, 6);
  ctx.fill();
  ctx.strokeStyle = errCount > 0 ? "#ef4444" : accent;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const dotColor = errCount > 0 ? "#f87171" : "#10b981";
  ctx.fillStyle = dotColor;
  ctx.beginPath();
  ctx.arc(28, stripY + 12, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '700 11px "JetBrains Mono", monospace';
  ctx.fillStyle = "#ffffff";
  const label = `${liveCount} LIVE · ${headline || "Ativo"}`;
  ctx.fillText(label.slice(0, 56), 39, stripY + 16, w - 62);

  if (errCount > 0) {
    ctx.strokeStyle = `rgba(239, 68, 68, ${0.45 + 0.45 * Math.abs(Math.sin(time * 5.2))})`;
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 8, w - 16, h - 16);
  }
}

function createNeonMaterial(hexColor: number, emissiveIntensity = 1.5): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: hexColor,
    emissive: new THREE.Color(hexColor),
    emissiveIntensity,
    roughness: 0.2,
    metalness: 0.1,
    toneMapped: false,
  });
}

function createRadialDiscTexture(innerColor: string, outerColor: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  g.addColorStop(0, innerColor);
  g.addColorStop(1, outerColor);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCodeGlyphTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 128, 128);
  ctx.font = '800 32px "JetBrains Mono", monospace';
  ctx.fillStyle = "#ffffff";
  ctx.fillText(">_", 18, 46);
  ctx.fillStyle = "#34d399";
  ctx.fillText("{}", 62, 86);
  ctx.fillStyle = "#d4d4d8";
  ctx.font = '800 24px "JetBrains Mono", monospace';
  ctx.fillText("()", 28, 108);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createThinkingDotsTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 68;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "rgba(8, 8, 10, 0.94)";
  roundRect(ctx, 6, 6, 116, 56, 28);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(36 + i * 28, 34, 8, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFloorSurfaceTexture(theme: FloorTheme, accent: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d")!;

  if (theme === "penthouse") {
    ctx.fillStyle = "#1d1612";
    ctx.fillRect(0, 0, 512, 512);
    for (let y = 0; y < 512; y += 28) {
      ctx.fillStyle = y % 56 === 0 ? "#251c17" : "#18120e";
      ctx.fillRect(0, y, 512, 26);
      ctx.fillStyle = "rgba(0,0,0,0.34)";
      ctx.fillRect(0, y + 26, 512, 2);
    }
  } else if (theme === "lobby") {
    ctx.fillStyle = "#0f0f12";
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 2;
    for (let x = 0; x <= 512; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, x);
      ctx.lineTo(512, x);
      ctx.stroke();
    }
  } else {
    const baseBg =
      theme === "pratic_pet"
        ? "#0b0f14"
        : theme === "pdv_adega"
        ? "#14110e"
        : theme === "pdv_lojista"
        ? "#111015"
        : "#0b0e12";
    ctx.fillStyle = baseBg;
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle =
      theme === "pratic_pet" ? "rgba(16, 185, 129, 0.1)" : "rgba(255, 255, 255, 0.07)";
    ctx.lineWidth = 1.5;
    for (let p = 0; p <= 512; p += 48) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(512, p);
      ctx.stroke();
    }
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.16;
    ctx.fillRect(0, 488, 512, 16);
    ctx.globalAlpha = 1;
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createSkyscraperFacadeTexture(
  baseHex: string,
  winA: string,
  winB: string,
  seed: number
): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 512);

  for (let row = 0; row < 28; row++) {
    const ry = 10 + row * 18;
    const isBand = (row + seed * 3) % 9 === 0;
    if (isBand) {
      ctx.fillStyle = winA;
      ctx.globalAlpha = 0.2;
      ctx.fillRect(10, ry, 236, 5);
      ctx.globalAlpha = 1;
      continue;
    }
    for (let col = 0; col < 10; col++) {
      const h = (row * 19 + col * 13 + seed * 31) % 11;
      if (h === 0 || h === 3 || h === 7) {
        ctx.fillStyle = h === 7 ? winB : winA;
        ctx.globalAlpha = h === 0 ? 0.5 : 0.28;
        ctx.fillRect(12 + col * 24, ry, 14, 9);
      } else {
        ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
        ctx.globalAlpha = 1;
        ctx.fillRect(12 + col * 24, ry, 14, 9);
      }
    }
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createSignBannerTexture(title: string, sub: string, accent: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 156;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 640, 156);

  ctx.fillStyle = "#ffffff";
  ctx.font = '800 72px "Montserrat", "Inter", sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillText(title, 10, 58);

  ctx.fillStyle = accent;
  ctx.font = '600 20px "Montserrat", "JetBrains Mono", sans-serif';
  ctx.fillText(sub, 14, 118);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp architectural brushed-white typography plate mounted on the Penthouse feature wall */
function createPenthouseWallTitleTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 92;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 640, 92);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
  ctx.font = '800 24px "Montserrat", "Inter", sans-serif';
  ctx.fillText("TELTECH  ·  PERSONNALITÉ", 320, 30);

  ctx.fillStyle = "rgba(212, 212, 216, 0.68)";
  ctx.font = '600 13px "JetBrains Mono", monospace';
  ctx.fillText("DIRETORIA EXECUTIVA  ·  TARCÍSIO & LUCAS", 320, 62);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFloorPlateTexture(code: string, name: string, accent: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 60;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "rgba(8, 8, 10, 0.92)";
  roundRect(ctx, 4, 4, 504, 52, 14);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(28, 30, 7.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  ctx.font =
    name === "PRATIC PET"
      ? '700 23px "Sora", "Inter", sans-serif'
      : '800 23px "Montserrat", "Inter", sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillText(`${code} · ${name.toUpperCase()}`, 48, 31);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawExteriorFloorBadge(
  ctx: CanvasRenderingContext2D,
  code: string,
  accent: string,
  active: boolean
) {
  ctx.clearRect(0, 0, 128, 80);
  ctx.fillStyle = active ? accent : "rgba(8, 8, 10, 0.94)";
  roundRect(ctx, 6, 6, 116, 68, 14);
  ctx.fill();
  ctx.strokeStyle = active ? accent : "rgba(255, 255, 255, 0.24)";
  ctx.lineWidth = active ? 4 : 2.5;
  ctx.stroke();

  ctx.fillStyle = active ? "#050505" : "#ffffff";
  ctx.font = '700 34px "JetBrains Mono", monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(code, 64, 42);
}

function draw3DPillCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  dotColor: string,
  emphasized: boolean
) {
  const W = 512;
  const H = 64;
  ctx.clearRect(0, 0, W, H);

  ctx.font = emphasized ? '700 21px "Inter", sans-serif' : '600 20px "Inter", sans-serif';
  const tw = Math.min(430, ctx.measureText(text).width);
  const padX = 20;
  const w = Math.min(W - 8, tw + padX * 2 + 24);
  const h = 44;
  const x0 = (W - w) / 2;
  const y0 = (H - h) / 2;

  ctx.fillStyle = emphasized ? "rgba(8, 8, 10, 0.94)" : "rgba(8, 8, 10, 0.86)";
  roundRect(ctx, x0, y0, w, h, 22);
  ctx.fill();
  ctx.strokeStyle = emphasized ? dotColor : "rgba(255, 255, 255, 0.22)";
  ctx.lineWidth = emphasized ? 2.5 : 1.8;
  ctx.stroke();

  ctx.fillStyle = dotColor;
  ctx.beginPath();
  ctx.arc(x0 + padX + 4, H / 2, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x0 + padX + 20, H / 2 + 1, w - padX * 2 - 22);
}
