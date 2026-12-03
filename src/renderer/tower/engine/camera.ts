import {
  BUILDING_CENTER_X,
  BUILDING_WIDTH,
  GROUND_Y,
  PARTNERS_DESK_CENTER_X,
  PENTHOUSE_FLOOR_INDEX,
  ROOFTOP_TOP_Y,
  getFloor,
} from "./buildingConfig";
import type { AgentEntity, CameraPreset, CameraSnapshot, CameraStage } from "./types";

export const MIN_ZOOM = 0.22;
export const MAX_ZOOM = 2.85;

/** Zoom range over which the unified 3D camera continuously morphs from flat Telephoto Building -> Deep 3D Diorama */
export const BLEND_3D_START_ZOOM = 0.56;
export const BLEND_3D_FULL_ZOOM = 0.96;

/** Ordered left-to-right magnetic 3D camera angle locks (curated architectural arc with zero wall clipping) */
export const CAMERA_ANGLE_ORDER: readonly CameraPreset[] = [
  "lateral_left",
  "diorama_left",
  "frontal",
  "diorama_right",
  "lateral_right",
];

export const PRESET_ANGLES: Record<CameraPreset, { yaw: number; pitch: number }> = {
  lateral_left: { yaw: -0.46, pitch: 0.16 },
  diorama_left: { yaw: -0.22, pitch: 0.19 },
  frontal: { yaw: 0.0, pitch: 0.07 },
  diorama_right: { yaw: 0.22, pitch: 0.19 },
  lateral_right: { yaw: 0.46, pitch: 0.16 },
};

interface FloorCloseupSpec {
  label: string;
  worldX: number;
  /** Offset above floor.floorY in world pixels */
  yAboveFloor: number;
  focusZ: number;
  zoom: number;
  preset: CameraPreset;
}

/** Curated centered Stage 2 ("Close no Destaque") framing for Floors 0..4 (Floor 5 uses goToPartnersDesk) */
const FLOOR_CLOSEUP_SPECS: Record<number, FloorCloseupSpec> = {
  4: {
    label: "Centro PRATIC PET",
    worldX: BUILDING_CENTER_X - 25,
    yAboveFloor: 118,
    focusZ: -1.35,
    zoom: 1.62,
    preset: "diorama_left",
  },
  3: {
    label: "Adega & Balcão",
    worldX: BUILDING_CENTER_X - 25,
    yAboveFloor: 112,
    focusZ: -1.45,
    zoom: 1.64,
    preset: "frontal",
  },
  2: {
    label: "Vitrine & Caixa",
    worldX: BUILDING_CENTER_X - 20,
    yAboveFloor: 116,
    focusZ: -1.35,
    zoom: 1.62,
    preset: "diorama_right",
  },
  1: {
    label: "Holograma SHARK",
    worldX: BUILDING_CENTER_X - 20,
    yAboveFloor: 104,
    focusZ: -0.65,
    zoom: 1.66,
    preset: "diorama_right",
  },
  0: {
    label: "Recepção TelTech",
    worldX: PARTNERS_DESK_CENTER_X,
    yAboveFloor: 100,
    focusZ: -0.85,
    zoom: 1.58,
    preset: "frontal",
  },
};

/**
 * Critically-damped unified camera controller for TelTech Tower HD-2D.
 * Drives ONE seamless Three.js camera that physically morphs via Dolly-Zoom:
 *   - Stage 0 (`overview`, blend3D = 0): Centered flat telephoto skyscraper elevation
 *   - Stage 1 (`floor`, blend3D = 1): Centered full-floor 3D cutaway diorama
 *   - Stage 2 (`partners` / `prop`): Centered executive close-up on the floor highlight
 *
 * When `guidedMode` is active (default ON), zoom steps smoothly through the 3 centered stages
 * and 3D orbiting snaps magnetically across the 5 curated angle locks.
 */
export class CameraController {
  x = BUILDING_CENTER_X;
  y = (ROOFTOP_TOP_Y + GROUND_Y) / 2;
  zoom = 0.44;

  targetX = BUILDING_CENTER_X;
  targetY = (ROOFTOP_TOP_Y + GROUND_Y) / 2;
  targetZoom = 0.44;

  /** Smooth 0..1 morph between flat skyscraper facade (0) and deep 3D perspective diorama (1) */
  blend3D = 0;

  /** 3D camera orbit angles (radians) */
  orbitYaw = PRESET_ANGLES.diorama_left.yaw;
  orbitPitch = PRESET_ANGLES.diorama_left.pitch;
  targetOrbitYaw = PRESET_ANGLES.diorama_left.yaw;
  targetOrbitPitch = PRESET_ANGLES.diorama_left.pitch;
  preset: CameraPreset = "diorama_left";

  /** Subtle Z focus offset inside deep 3D rooms (when focusing a front counter vs back screen) */
  focusZ = 0;
  targetFocusZ = 0;

  /** Pan velocity for inertial glide after dragging (Free Mode) */
  velX = 0;
  velY = 0;
  isDragging = false;
  isOrbiting = false;

  /** Guided Magnetic Rail mode (default ON): centered zoom stages + 5 magnetic angle locks */
  guidedMode = true;

  mode: CameraSnapshot["mode"] = "overview";
  focusedFloor: number | null = null;
  followAgentId: string | null = null;

  /** Remembers last visited floor so button "+" from Overview smoothly enters it */
  private lastFocusedFloor = PENTHOUSE_FLOOR_INDEX;
  private orbitDragStartPreset: CameraPreset = "diorama_left";
  /** Subtle elastic preview offset while dragging in Guided Mode (springs back cleanly on release) */
  private guidedElasticX = 0;
  private guidedElasticY = 0;

  tourActive = false;
  tourTimer = 0;
  tourStep = 0;

  private viewportW = 1280;
  private viewportH = 720;

  setViewport(w: number, h: number, snapIfFirst = false) {
    this.viewportW = Math.max(320, w);
    this.viewportH = Math.max(240, h);
    if (snapIfFirst) {
      if (this.mode === "home") {
        this.goToPartnersHome(true);
      } else {
        this.goToOverview(true);
      }
    } else if (this.mode === "home") {
      this.goToPartnersHome(false);
    } else if (this.mode === "overview") {
      this.goToOverview(false);
    } else if (this.mode === "floor" && this.focusedFloor !== null) {
      this.goToFloor(this.focusedFloor, true);
    }
  }

  /** Discrete centered scenario stage: 0 = Prédio, 1 = Andar 3D, 2 = Close no Destaque */
  getZoomStage(): CameraStage {
    if (this.mode === "overview") return 0;
    if (
      this.mode === "partners" ||
      this.mode === "prop" ||
      this.mode === "follow" ||
      this.mode === "home"
    )
      return 2;
    if (this.mode === "floor") return 1;
    // Free mode fallback classification
    if (this.targetZoom < 0.72) return 0;
    if (this.targetZoom >= 1.48) return 2;
    return 1;
  }

  /** Toggle between Guided Magnetic Mode (auto-centered stages + 5 angle locks) and Free Mode */
  setGuidedMode(enabled: boolean) {
    if (this.guidedMode === enabled) return;
    this.guidedMode = enabled;
    this.guidedElasticX = 0;
    this.guidedElasticY = 0;
    this.velX = 0;
    this.velY = 0;

    if (enabled) {
      // Smoothly re-center & lock current view into the nearest curated stage + angle detent
      const stage = this.getZoomStage();
      if (stage === 0) {
        this.goToOverview(false);
      } else {
        const floorIdx = this.focusedFloor ?? this.nearestFloorToY(this.targetY) ?? this.lastFocusedFloor;
        const snappedPreset = this.nearestPresetForYaw(this.targetOrbitYaw);
        this.preset = snappedPreset;
        if (stage === 2) {
          if (this.mode === "partners") {
            this.goToPartnersDesk(true);
            this.applyPreset(snappedPreset, true);
          } else if (this.mode === "follow" && this.followAgentId) {
            this.applyPreset(snappedPreset, true);
          } else {
            this.goToFloorCloseup(floorIdx, true);
            this.applyPreset(snappedPreset, true);
          }
        } else {
          this.goToFloor(floorIdx, true);
          this.applyPreset(snappedPreset, true);
        }
      }
    }
  }

  /** Smoothly morph back to flat front-on full skyscraper view (Stage 0 · Prédio) */
  goToOverview(instant = false) {
    this.mode = "overview";
    this.focusedFloor = null;
    this.followAgentId = null;
    this.velX = 0;
    this.velY = 0;
    this.guidedElasticX = 0;
    this.guidedElasticY = 0;

    const totalH = GROUND_Y - ROOFTOP_TOP_Y + 140;
    const totalW = BUILDING_WIDTH + 340;
    const usableW = Math.max(320, this.viewportW - 120);
    const usableH = Math.max(240, this.viewportH - 142);

    const fitZoom = Math.min(usableW / totalW, usableH / totalH);
    this.targetZoom = clamp(fitZoom, MIN_ZOOM, 0.54);
    this.targetX = BUILDING_CENTER_X;
    this.targetY = (ROOFTOP_TOP_Y + GROUND_Y) / 2 - 22;
    this.targetFocusZ = 0;

    if (instant) {
      this.x = this.targetX;
      this.y = this.targetY;
      this.zoom = this.targetZoom;
      this.blend3D = 0;
      this.focusZ = 0;
      this.preset = "diorama_left";
      this.orbitYaw = PRESET_ANGLES.diorama_left.yaw;
      this.orbitPitch = PRESET_ANGLES.diorama_left.pitch;
      this.targetOrbitYaw = this.orbitYaw;
      this.targetOrbitPitch = this.orbitPitch;
    }
  }

  /** Smooth Dolly-Zoom morph directly into a centered 3D sector diorama (Stage 1 · Andar 3D) */
  goToFloor(floorIndex: number, keepCurrentPreset = false) {
    const f = getFloor(clamp(Math.round(floorIndex), 0, PENTHOUSE_FLOOR_INDEX));
    this.mode = "floor";
    this.focusedFloor = f.index;
    this.lastFocusedFloor = f.index;
    this.followAgentId = null;
    this.velX = 0;
    this.velY = 0;
    this.guidedElasticX = 0;
    this.guidedElasticY = 0;

    const usableW = Math.max(420, this.viewportW - 440);
    const usableH = Math.max(280, this.viewportH - 130);
    const fitW = usableW / (BUILDING_WIDTH + 40);
    const fitH = usableH / (f.height * 1.38);
    this.targetZoom = clamp(Math.max(1.08, Math.min(fitW, fitH) * 1.18), 1.08, 1.48);
    this.targetX = BUILDING_CENTER_X + 12;
    this.targetY = f.topY + f.height * 0.56;
    this.targetFocusZ = 0;

    const targetPreset: CameraPreset = keepCurrentPreset
      ? this.preset
      : f.index % 2 === 0
      ? "diorama_left"
      : "diorama_right";
    this.preset = targetPreset;
    this.targetOrbitYaw = PRESET_ANGLES[targetPreset].yaw;
    this.targetOrbitPitch = PRESET_ANGLES[targetPreset].pitch;
  }

  /** Executive 3D close-up onto Tarcísio & Lucas's shared walnut desk in the Penthouse (Stage 2 · Floor 5) */
  goToPartnersDesk(keepCurrentPreset = false) {
    const penthouse = getFloor(PENTHOUSE_FLOOR_INDEX);
    this.mode = "partners";
    this.focusedFloor = PENTHOUSE_FLOOR_INDEX;
    this.lastFocusedFloor = PENTHOUSE_FLOOR_INDEX;
    this.followAgentId = null;
    this.velX = 0;
    this.velY = 0;
    this.guidedElasticX = 0;
    this.guidedElasticY = 0;

    this.targetZoom = 1.54;
    this.targetX = PARTNERS_DESK_CENTER_X;
    this.targetY = penthouse.floorY - 96;
    this.targetFocusZ = -1.15;

    if (keepCurrentPreset) {
      const ang = PRESET_ANGLES[this.preset];
      this.targetOrbitYaw = ang.yaw;
      this.targetOrbitPitch = ang.pitch;
    } else {
      // Signature centered executive portrait angle (nearest detent: frontal)
      this.preset = "frontal";
      this.targetOrbitYaw = 0.08;
      this.targetOrbitPitch = 0.15;
    }
  }

  /**
   * Symmetrical frontal framing of Floor 5 (Cobertura · Sala dos Sócios) for NavEasy's Home Search overlay:
   * Tarcísio sits cleanly on the LEFT and Lucas on the RIGHT with generous center space for the search bar.
   */
  goToPartnersHome(instant = false) {
    const penthouse = getFloor(PENTHOUSE_FLOOR_INDEX);
    this.mode = "home";
    this.focusedFloor = PENTHOUSE_FLOOR_INDEX;
    this.lastFocusedFloor = PENTHOUSE_FLOOR_INDEX;
    this.followAgentId = null;
    this.tourActive = false;
    this.velX = 0;
    this.velY = 0;
    this.guidedElasticX = 0;
    this.guidedElasticY = 0;

    // Target ~2.55m visible height at the partners' Z plane (-1.64m) so they symmetrically flank the search UI
    const desiredZoom = (this.viewportH * 0.01) / 2.55;
    this.targetZoom = clamp(desiredZoom, 1.95, 3.6);
    this.targetX = PARTNERS_DESK_CENTER_X;
    this.targetY = penthouse.floorY - 110;
    this.targetFocusZ = -1.64;
    this.preset = "frontal";
    this.targetOrbitYaw = 0.0;
    this.targetOrbitPitch = 0.08;

    if (instant) {
      this.x = this.targetX;
      this.y = this.targetY;
      this.zoom = this.targetZoom;
      this.focusZ = this.targetFocusZ;
      this.orbitYaw = this.targetOrbitYaw;
      this.orbitPitch = this.targetOrbitPitch;
      this.blend3D = 1;
    }
  }

  /** Curated centered Stage 2 ("Close no Destaque") for any floor 0..5 */
  goToFloorCloseup(floorIndex: number, keepCurrentPreset = false) {
    const clampedFloor = clamp(Math.round(floorIndex), 0, PENTHOUSE_FLOOR_INDEX);
    if (clampedFloor === PENTHOUSE_FLOOR_INDEX) {
      this.goToPartnersDesk(keepCurrentPreset);
      return;
    }

    const f = getFloor(clampedFloor);
    const spec = FLOOR_CLOSEUP_SPECS[clampedFloor] ?? FLOOR_CLOSEUP_SPECS[1];

    this.mode = "prop";
    this.focusedFloor = f.index;
    this.lastFocusedFloor = f.index;
    this.followAgentId = null;
    this.velX = 0;
    this.velY = 0;
    this.guidedElasticX = 0;
    this.guidedElasticY = 0;

    this.targetZoom = spec.zoom;
    this.targetX = spec.worldX;
    this.targetY = f.floorY - spec.yAboveFloor;
    this.targetFocusZ = spec.focusZ;

    const chosenPreset = keepCurrentPreset ? this.preset : spec.preset;
    this.preset = chosenPreset;
    this.targetOrbitYaw = PRESET_ANGLES[chosenPreset].yaw;
    this.targetOrbitPitch = PRESET_ANGLES[chosenPreset].pitch;
  }

  /** Smooth close-up onto a clickable 3D hero prop (animated wall screen, Shark hologram, Adega bottles, etc.) */
  focusProp3D(floorIndex: number, worldX: number, worldY: number, focusZ3D: number, yawHint = 0) {
    this.tourActive = false;
    this.mode = "prop";
    this.focusedFloor = floorIndex;
    this.lastFocusedFloor = floorIndex;
    this.followAgentId = null;
    this.velX = 0;
    this.velY = 0;
    this.guidedElasticX = 0;
    this.guidedElasticY = 0;

    this.targetZoom = 1.72;
    this.targetX = worldX;
    this.targetY = worldY;
    this.targetFocusZ = clamp(focusZ3D, -3.2, 2.6);

    const snappedPreset = this.nearestPresetForYaw(yawHint);
    this.preset = snappedPreset;
    if (this.guidedMode) {
      this.targetOrbitYaw = PRESET_ANGLES[snappedPreset].yaw;
      this.targetOrbitPitch = PRESET_ANGLES[snappedPreset].pitch;
    } else {
      this.targetOrbitYaw = clamp(yawHint, -0.55, 0.55);
      this.targetOrbitPitch = 0.16;
    }
  }

  /** Lock smooth 3D tracking onto any agent (even riding the 3D glass elevator!) */
  followAgent(agentId: string) {
    this.mode = "follow";
    this.followAgentId = agentId;
    this.velX = 0;
    this.velY = 0;
    this.guidedElasticX = 0;
    this.guidedElasticY = 0;
    this.targetZoom = clamp(Math.max(this.targetZoom, 1.56), 1.42, 2.05);
    this.targetOrbitPitch = PRESET_ANGLES[this.preset].pitch;
  }

  /**
   * Step smoothly across the 3 centered Zoom Stages:
   *   Stage 0 (Prédio) <-> Stage 1 (Andar 3D) <-> Stage 2 (Close no Destaque)
   */
  stepZoomStage(direction: 1 | -1, floorHint?: number | null) {
    this.tourActive = false;
    const stage = this.getZoomStage();

    if (direction > 0) {
      if (stage === 0) {
        const targetFloor =
          typeof floorHint === "number" ? floorHint : this.lastFocusedFloor ?? PENTHOUSE_FLOOR_INDEX;
        this.goToFloor(targetFloor);
      } else if (stage === 1) {
        const targetFloor = this.focusedFloor ?? this.lastFocusedFloor ?? PENTHOUSE_FLOOR_INDEX;
        this.goToFloorCloseup(targetFloor, false);
      }
      // Already at Stage 2 (Close): stay cleanly locked without clipping into walls
    } else {
      if (stage === 2) {
        const targetFloor = this.focusedFloor ?? this.lastFocusedFloor ?? PENTHOUSE_FLOOR_INDEX;
        this.goToFloor(targetFloor, true);
      } else if (stage === 1) {
        this.goToOverview(false);
      }
      // Already at Stage 0 (Prédio): stay cleanly centered
    }
  }

  /** Apply one of the 5 curated 3D camera angle locks */
  applyPreset(preset: CameraPreset, stayInCurrentStage = false) {
    this.tourActive = false;
    this.preset = preset;
    const angles = PRESET_ANGLES[preset];
    this.targetOrbitYaw = angles.yaw;
    this.targetOrbitPitch = angles.pitch;
    if (!stayInCurrentStage && this.blend3D < 0.5) {
      // Clicking a 3D angle lock while in Overview smoothly enters the active/Penthouse floor in 3D!
      this.goToFloor(this.focusedFloor ?? this.lastFocusedFloor ?? PENTHOUSE_FLOOR_INDEX, true);
    }
  }

  /** Smoothly step left (-1) or right (+1) across the 5 locked 3D camera angles */
  stepPreset(delta: -1 | 1) {
    const idx = CAMERA_ANGLE_ORDER.indexOf(this.preset);
    const cur = idx >= 0 ? idx : 2;
    const next = clamp(cur + delta, 0, CAMERA_ANGLE_ORDER.length - 1);
    this.applyPreset(CAMERA_ANGLE_ORDER[next]);
  }

  /** Smoothly glide up (+1) or down (-1) one floor while keeping the locked 3D camera angle */
  stepFloor(delta: -1 | 1) {
    this.tourActive = false;
    const base = this.focusedFloor ?? this.lastFocusedFloor ?? PENTHOUSE_FLOOR_INDEX;
    const next = clamp(base + delta, 0, PENTHOUSE_FLOOR_INDEX);
    if (this.mode === "overview") {
      this.goToFloor(next, false);
    } else {
      this.goToFloor(next, true);
    }
  }

  resetOrbit() {
    this.applyPreset("frontal");
  }

  setTourActive(active: boolean) {
    this.tourActive = active;
    if (active) {
      this.tourTimer = 0.1;
      this.tourStep = 0;
    }
  }

  beginOrbitDrag() {
    this.isOrbiting = true;
    this.tourActive = false;
    this.orbitDragStartPreset = this.preset;
  }

  /** Orbit 3D camera smoothly around the zoomed sector */
  orbitBy(dxScreen: number, dyScreen: number) {
    this.tourActive = false;
    if (this.guidedMode) {
      this.targetOrbitYaw = clamp(this.targetOrbitYaw - dxScreen * 0.0048, -0.56, 0.56);
      this.targetOrbitPitch = clamp(this.targetOrbitPitch + dyScreen * 0.0024, 0.04, 0.27);
    } else {
      this.targetOrbitYaw = clamp(this.targetOrbitYaw - dxScreen * 0.0052, -0.82, 0.82);
      this.targetOrbitPitch = clamp(this.targetOrbitPitch + dyScreen * 0.0038, 0.03, 0.62);
    }
    this.preset = this.nearestPresetForYaw(this.targetOrbitYaw);
  }

  /** On pointer release in Guided Mode, magnetically lock to the nearest angle detent (or switch floor on vertical swipe) */
  endOrbitDrag(totalDx: number, totalDy: number) {
    this.isOrbiting = false;
    if (!this.guidedMode) return;

    const absX = Math.abs(totalDx);
    const absY = Math.abs(totalDy);

    // Clear vertical drag switches floor smoothly (drag down -> upper floor, drag up -> lower floor)
    if (absY >= 68 && absY > absX * 1.35) {
      this.preset = this.orbitDragStartPreset;
      this.targetOrbitYaw = PRESET_ANGLES[this.orbitDragStartPreset].yaw;
      this.targetOrbitPitch = PRESET_ANGLES[this.orbitDragStartPreset].pitch;
      this.stepFloor(totalDy > 0 ? 1 : -1);
      return;
    }

    this.snapToNearestPreset(totalDx, this.orbitDragStartPreset);
  }

  /** Snap smoothly to the closest of the 5 curated angle locks (advancing 1 lock on intentional short flicks) */
  snapToNearestPreset(swipeDx = 0, startPreset?: CameraPreset) {
    let targetPreset = this.nearestPresetForYaw(this.targetOrbitYaw);

    if (startPreset && targetPreset === startPreset && Math.abs(swipeDx) >= 34) {
      const startIdx = CAMERA_ANGLE_ORDER.indexOf(startPreset);
      if (startIdx >= 0) {
        // Dragging right (swipeDx > 0) reduces yaw -> moves left in CAMERA_ANGLE_ORDER
        const step = swipeDx > 0 ? -1 : 1;
        const nextIdx = clamp(startIdx + step, 0, CAMERA_ANGLE_ORDER.length - 1);
        targetPreset = CAMERA_ANGLE_ORDER[nextIdx];
      }
    }

    this.preset = targetPreset;
    this.targetOrbitYaw = PRESET_ANGLES[targetPreset].yaw;
    this.targetOrbitPitch = PRESET_ANGLES[targetPreset].pitch;
  }

  /** Continuous Dolly-Zoom via mouse wheel (Free Mode) or smart centered stage step (Guided Mode) */
  zoomAtScreenPoint(sx: number, sy: number, factor: number, floorHint?: number | null) {
    this.tourActive = false;

    if (this.guidedMode) {
      const resolvedFloor =
        typeof floorHint === "number"
          ? floorHint
          : this.mode === "overview"
          ? this.nearestFloorToScreenY(sy)
          : this.focusedFloor;
      this.stepZoomStage(factor > 1 ? 1 : -1, resolvedFloor);
      return;
    }

    const worldBefore = this.screenToWorld(sx, sy);
    const nextZoom = clamp(this.targetZoom * factor, MIN_ZOOM, MAX_ZOOM);
    this.targetZoom = nextZoom;

    if (this.mode !== "follow") {
      if (nextZoom <= 0.56 && factor < 1) {
        this.mode = "free";
        this.focusedFloor = null;
        this.targetFocusZ = 0;
        this.targetX = lerp(this.targetX, BUILDING_CENTER_X, 0.28);
        this.targetY = lerp(this.targetY, (ROOFTOP_TOP_Y + GROUND_Y) / 2 + 8, 0.2);
      } else {
        this.mode = "free";
        if (this.blend3D < 0.45) {
          this.targetX = worldBefore.x - (sx - this.viewportW / 2) / nextZoom;
          this.targetY = worldBefore.y - (sy - this.viewportH / 2) / nextZoom;
        }
        this.clampTargets();
        this.focusedFloor = nextZoom >= BLEND_3D_START_ZOOM ? this.nearestFloorToY(this.targetY) : null;
        if (this.focusedFloor !== null) this.lastFocusedFloor = this.focusedFloor;
      }
    }
  }

  zoomByStep(deltaMultiplier: number) {
    if (this.guidedMode) {
      this.stepZoomStage(deltaMultiplier > 1 ? 1 : -1, this.focusedFloor ?? this.lastFocusedFloor);
      return;
    }
    this.zoomAtScreenPoint(this.viewportW / 2, this.viewportH / 2, deltaMultiplier);
  }

  startDrag() {
    this.isDragging = true;
    this.tourActive = false;
    this.velX = 0;
    this.velY = 0;
    this.guidedElasticX = 0;
    this.guidedElasticY = 0;
    if (!this.guidedMode && this.blend3D < 0.45 && this.mode !== "free") {
      this.mode = "free";
      this.followAgentId = null;
    }
  }

  /** Pan across world X/Y (Free Mode) or gentle elastic feedback that snaps back centered (Guided Mode) */
  dragBy(dxScreen: number, dyScreen: number, dt: number) {
    if (this.guidedMode) {
      const scale = 0.28 / Math.max(0.4, this.zoom);
      this.guidedElasticX = clamp(this.guidedElasticX - dxScreen * scale, -44, 44);
      this.guidedElasticY = clamp(this.guidedElasticY - dyScreen * scale, -54, 54);
      return;
    }

    if (this.mode !== "free") {
      this.mode = "free";
      this.followAgentId = null;
    }
    const dxWorld = -dxScreen / this.zoom;
    const dyWorld = -dyScreen / this.zoom;
    this.targetX += dxWorld;
    this.targetY += dyWorld;
    this.x += dxWorld * 0.85;
    this.y += dyWorld * 0.85;

    const safeDt = Math.max(dt, 0.008);
    this.velX = (dxWorld / safeDt) * 0.4;
    this.velY = (dyWorld / safeDt) * 0.4;
    this.clampTargets();
    this.focusedFloor = this.targetZoom >= BLEND_3D_START_ZOOM ? this.nearestFloorToY(this.targetY) : null;
    if (this.focusedFloor !== null) this.lastFocusedFloor = this.focusedFloor;
  }

  endDrag(totalDx = 0, totalDy = 0) {
    this.isDragging = false;
    if (this.guidedMode) {
      this.guidedElasticX = 0;
      this.guidedElasticY = 0;
      // In 3D pan-drag (right-click / Shift+drag), vertical drag switches floors smoothly
      if (this.blend3D >= 0.4 && Math.abs(totalDy) >= 68 && Math.abs(totalDy) > Math.abs(totalDx) * 1.2) {
        this.stepFloor(totalDy > 0 ? 1 : -1);
      }
    }
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: this.x + (sx - this.viewportW / 2) / this.zoom,
      y: this.y + (sy - this.viewportH / 2) / this.zoom,
    };
  }

  nearestFloorToScreenY(sy: number): number | null {
    const world = this.screenToWorld(this.viewportW / 2, sy);
    return this.nearestFloorToY(world.y);
  }

  nearestPresetForYaw(yaw: number): CameraPreset {
    let best: CameraPreset = "frontal";
    let bestDist = Infinity;
    for (const key of CAMERA_ANGLE_ORDER) {
      const d = Math.abs(yaw - PRESET_ANGLES[key].yaw);
      if (d < bestDist) {
        bestDist = d;
        best = key;
      }
    }
    return best;
  }

  private nearestFloorToY(wy: number): number | null {
    if (wy < ROOFTOP_TOP_Y || wy > GROUND_Y + 40) return null;
    let best = PENTHOUSE_FLOOR_INDEX;
    let bestDist = Infinity;
    for (let i = 0; i <= PENTHOUSE_FLOOR_INDEX; i++) {
      const f = getFloor(i);
      const mid = f.topY + f.height / 2;
      const d = Math.abs(wy - mid);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  private clampTargets() {
    this.targetX = clamp(this.targetX, BUILDING_CENTER_X - 900, BUILDING_CENTER_X + 900);
    this.targetY = clamp(this.targetY, ROOFTOP_TOP_Y - 120, GROUND_Y + 140);
  }

  update(dt: number, agents: AgentEntity[], time: number) {
    // Automated Cinematic Tour showcasing smooth centered transitions across Building -> Floors -> Highlights!
    if (this.tourActive) {
      this.tourTimer -= dt;
      if (this.tourTimer <= 0) {
        const script: Array<() => void> = [
          () => this.goToOverview(false),
          () => this.goToPartnersDesk(false),
          () => this.goToFloor(4), // PRATIC PET
          () => this.goToFloorCloseup(4),
          () => this.goToFloor(3), // PDV ADEGA
          () => this.followAgent("partner-tarcisio"),
          () => this.goToFloor(2), // PDV LOJISTA
          () => this.goToFloor(1), // SHARK SYSTEM
          () => this.goToFloorCloseup(1),
          () => this.followAgent("partner-lucas"),
        ];
        script[this.tourStep % script.length]();
        this.tourStep++;
        this.tourTimer = 6.2;
      }
    }

    // Dynamic 3D agent tracking (even inside glass elevator!)
    if (this.mode === "follow" && this.followAgentId) {
      const target = agents.find((a) => a.id === this.followAgentId);
      if (target) {
        this.targetX = target.x;
        this.targetY = target.y - 78;
        this.targetFocusZ = target.z * 3.1;
        this.focusedFloor = target.travelPhase === "riding_elevator" ? null : target.floor;
        if (this.focusedFloor !== null) this.lastFocusedFloor = this.focusedFloor;
      }
    }

    // Inertial pan glide when released (Free Mode only)
    if (!this.guidedMode && !this.isDragging && this.mode === "free") {
      if (Math.hypot(this.velX, this.velY) > 1.5) {
        this.targetX += this.velX * dt;
        this.targetY += this.velY * dt;
        const decay = Math.exp(-5.5 * dt);
        this.velX *= decay;
        this.velY *= decay;
        this.clampTargets();
      } else {
        this.velX = 0;
        this.velY = 0;
      }
    }

    // Smoothly decay elastic drag preview when not actively dragging
    if (!this.isDragging && (Math.abs(this.guidedElasticX) > 0.05 || Math.abs(this.guidedElasticY) > 0.05)) {
      const spring = Math.exp(-10 * dt);
      this.guidedElasticX *= spring;
      this.guidedElasticY *= spring;
    } else if (!this.isDragging) {
      this.guidedElasticX = 0;
      this.guidedElasticY = 0;
    }

    // Subtle cinematic breathing & gentle 3D sway during auto-tour
    let driftX = 0;
    let driftY = 0;
    let tourYawOffset = 0;
    if (this.tourActive && (this.mode === "overview" || this.mode === "floor" || this.mode === "partners" || this.mode === "prop")) {
      driftX = Math.sin(time * 0.45) * 14;
      driftY = Math.cos(time * 0.35) * 6;
      tourYawOffset = Math.sin(time * 0.55) * 0.22;
    }

    // Critically-damped glide: snappy while dragging/following, silky plush during guided transitions
    const posRate = this.isDragging || this.mode === "follow" ? 9.0 : 7.0;
    const zoomRate = 6.2;
    const orbitRate = this.isOrbiting ? 12.0 : 7.2;

    const smoothPos = 1 - Math.exp(-posRate * dt);
    const smoothZoom = 1 - Math.exp(-zoomRate * dt);
    const smoothOrbit = 1 - Math.exp(-orbitRate * dt);

    this.x += (this.targetX + this.guidedElasticX + driftX - this.x) * smoothPos;
    this.y += (this.targetY + this.guidedElasticY + driftY - this.y) * smoothPos;
    this.focusZ += (this.targetFocusZ - this.focusZ) * smoothPos;

    const logCur = Math.log(Math.max(0.05, this.zoom));
    const logDst = Math.log(Math.max(0.05, this.targetZoom));
    this.zoom = Math.exp(logCur + (logDst - logCur) * smoothZoom);

    this.orbitYaw += (this.targetOrbitYaw + tourYawOffset - this.orbitYaw) * smoothOrbit;
    this.orbitPitch += (this.targetOrbitPitch - this.orbitPitch) * smoothOrbit;

    // Continuous smooth morph driver: 0 = flat Telephoto Building Elevation, 1 = deep 3D Perspective Diorama
    const targetBlend =
      this.mode === "overview"
        ? 0
        : this.mode === "home"
        ? 1
        : smoothstep(BLEND_3D_START_ZOOM, BLEND_3D_FULL_ZOOM, this.zoom);
    const smoothBlend = 1 - Math.exp(-6.4 * dt);
    this.blend3D += (targetBlend - this.blend3D) * smoothBlend;
    if (this.blend3D < 0.002 && targetBlend === 0) this.blend3D = 0;
    if (this.blend3D > 0.998 && targetBlend === 1) this.blend3D = 1;
  }

  snapshot(): CameraSnapshot {
    return {
      x: this.x,
      y: this.y,
      zoom: this.zoom,
      mode: this.mode,
      focusedFloor: this.focusedFloor,
      followAgentId: this.followAgentId,
      tourActive: this.tourActive,
      blend3D: this.blend3D,
      is3DActive: this.blend3D > 0.35,
      orbitYaw: this.orbitYaw,
      orbitPitch: this.orbitPitch,
      preset: this.preset,
      guidedMode: this.guidedMode,
      zoomStage: this.getZoomStage(),
    };
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
