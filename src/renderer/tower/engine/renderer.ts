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
  PARTNERS_DESK_CENTER_X,
  PARTNERS_DESK_WIDTH,
  PENTHOUSE_FLOOR_INDEX,
  ROOFTOP_TOP_Y,
  SLAB_THICKNESS,
  TOWER_TOP_Y,
  getFloor,
} from "./buildingConfig";
import type { CameraController } from "./camera";
import type { TowerSimulation } from "./simulation";
import {
  drawPetMascot2D,
  drawProceduralEscapistAgent,
  loadTowerAssets,
  roundRect,
  type LoadedAssets,
} from "./spriteHelpers";
import type { AgentEntity, FloorConfig, TimeOfDay } from "./types";

export { drawPetMascot2D, drawProceduralEscapistAgent, loadTowerAssets, roundRect, type LoadedAssets };

interface SkylineTower {
  x: number;
  w: number;
  h: number;
  seed: number;
  roofStyle: "flat" | "spire" | "stepped" | "slantLeft" | "slantRight";
  neonColor?: string;
  hasBillboard?: boolean;
}

const NEON_PALETTE = ["#ffffff", "#e5e5e5", "#d4d4d8", "#a1a1aa"];

/** Pre-generated starfield (Poeira Estelar Tecnológica), clouds, and multi-layer metropolis silhouettes */
const STARS = Array.from({ length: 180 }, (_, i) => ({
  x: ((i * 197.3) % 1) * 2800 - 600,
  y: ((i * 73.1) % 1) * 1450 - 300,
  r: 0.6 + ((i * 19) % 10) * 0.13,
  phase: i * 1.13,
  tint: i % 5 === 0 ? "#ffffff" : i % 7 === 0 ? "#e5e5e5" : "#d4d4d8",
}));

const CLOUDS = Array.from({ length: 9 }, (_, i) => ({
  x: -400 + i * 310,
  y: 48 + ((i * 67) % 210),
  w: 160 + ((i * 43) % 140),
  h: 26 + ((i * 17) % 22),
  speed: 6 + (i % 4) * 3.5,
}));

const ROOF_STYLES: SkylineTower["roofStyle"][] = ["flat", "spire", "stepped", "slantLeft", "slantRight"];

const SKYLINE_FAR: SkylineTower[] = Array.from({ length: 36 }, (_, i) => ({
  x: -1450 + i * 130 + ((i * 37) % 28),
  w: 76 + ((i * 53) % 74),
  h: 260 + ((i * 137) % 590),
  seed: i + 11,
  roofStyle: ROOF_STYLES[i % ROOF_STYLES.length],
  neonColor: i % 5 === 0 ? NEON_PALETTE[i % NEON_PALETTE.length] : undefined,
}));

const SKYLINE_MID: SkylineTower[] = Array.from({ length: 28 }, (_, i) => ({
  x: -1350 + i * 165 + ((i * 41) % 34),
  w: 94 + ((i * 67) % 90),
  h: 210 + ((i * 103) % 440),
  seed: i + 77,
  roofStyle: ROOF_STYLES[(i + 2) % ROOF_STYLES.length],
  neonColor: i % 4 === 0 ? NEON_PALETTE[(i + 1) % NEON_PALETTE.length] : undefined,
  hasBillboard: i % 6 === 2,
}));

const SKYLINE_NEAR: SkylineTower[] = [
  // Left neighboring district flanking TelTech Plaza
  { x: -960, w: 190, h: 640, seed: 201, roofStyle: "stepped", neonColor: "#e5e5e5", hasBillboard: true },
  { x: -750, w: 170, h: 520, seed: 202, roofStyle: "slantRight", neonColor: "#a1a1aa" },
  { x: -560, w: 185, h: 710, seed: 203, roofStyle: "spire", neonColor: "#ffffff" },
  { x: -355, w: 165, h: 430, seed: 204, roofStyle: "flat", neonColor: "#d4d4d8", hasBillboard: true },
  // Right neighboring district flanking TelTech Plaza
  { x: 1120, w: 175, h: 470, seed: 205, roofStyle: "slantLeft", neonColor: "#e5e5e5", hasBillboard: true },
  { x: 1315, w: 195, h: 690, seed: 206, roofStyle: "spire", neonColor: "#ffffff" },
  { x: 1530, w: 170, h: 540, seed: 207, roofStyle: "stepped", neonColor: "#d4d4d8" },
  { x: 1720, w: 200, h: 610, seed: 208, roofStyle: "flat", neonColor: "#a1a1aa" },
];

export class TowerRenderer {
  render(
    ctx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    sim: TowerSimulation,
    camera: CameraController,
    assets: LoadedAssets,
    time: number,
    timeOfDay: TimeOfDay,
    selectedAgentId: string | null,
    hoveredFloor: number | null,
    showAgentPills = true
  ) {
    ctx.save();

    // 1. Rich Sky backdrop + 4-layer parallax metropolis (bridge, skyline, monorail, searchlights)
    this.drawSkyAndParallaxCity(ctx, viewportW, viewportH, camera, time, timeOfDay);

    // 2. Apply world camera transform
    ctx.translate(viewportW / 2, viewportH / 2);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    // 3. Neighboring foreground urban blocks flanking TelTech Plaza
    this.drawFlankingNeighborhood(ctx, time, timeOfDay);

    // 4. Street avenue, wet-asphalt reflections, streetlamps, traffic & plaza landscaping
    this.drawGroundPlaza(ctx, time, timeOfDay);

    // 5. Tower exterior frame, shadow, and Rooftop Crown with glowing TelTech Logo
    this.drawTowerShellAndRooftop(ctx, assets, time, timeOfDay);

    // 6. Render each floor interior (Lobby 0 .. Penthouse 5)
    for (const floor of FLOORS) {
      const isFocused = camera.focusedFloor === null || camera.focusedFloor === floor.index;
      const isHovered = hoveredFloor === floor.index && camera.mode === "overview";
      this.drawFloorInterior(ctx, floor, assets, time, timeOfDay, isHovered);

      // Draw agents currently on this floor (and not inside elevator)
      const floorAgents = sim.agents
        .filter((a) => a.floor === floor.index && a.travelPhase !== "riding_elevator")
        .sort((a, b) => a.z - b.z);

      for (const agent of floorAgents) {
        this.drawAgent(ctx, agent, assets, time, camera.zoom, agent.id === selectedAgentId, false, showAgentPills);
      }

      // Spotlight dimming on non-focused floors when zoomed into a specific sector
      if (!isFocused && camera.zoom > 0.72) {
        const dimAlpha = Math.min(0.46, (camera.zoom - 0.72) * 0.65);
        ctx.fillStyle = `rgba(5, 8, 16, ${dimAlpha.toFixed(3)})`;
        ctx.fillRect(BUILDING_LEFT + 6, floor.topY, BUILDING_WIDTH - 12, floor.height);
      }
    }

    // 7. Vertical Fiber-Optic Conduit + live glowing data pulses
    this.drawFiberConduit(ctx, sim, time);

    // 8. Panoramic Glass Elevator Shaft & Cabin (with riders visible inside!)
    this.drawElevatorShaft(ctx, sim, assets, time, camera.zoom, selectedAgentId);

    // 9. Dust puffs
    for (const d of sim.dust) {
      const alpha = (1 - d.life / d.maxLife) * 0.45;
      ctx.fillStyle = `rgba(186, 204, 232, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.size * (1 + d.life), 0, Math.PI * 2);
      ctx.fill();
    }

    // 10. Exterior structural vertical glass mullions & floor code badges
    this.drawExteriorOverlay(ctx, camera, hoveredFloor);

    ctx.restore();
  }

  private drawSkyAndParallaxCity(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camera: CameraController,
    time: number,
    tod: TimeOfDay
  ) {
    // Rich multi-stop atmospheric sky gradient (Teltech Personnalité)
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    if (tod === "night") {
      grad.addColorStop(0, "#000000");
      grad.addColorStop(0.36, "#050506");
      grad.addColorStop(0.68, "#0b0b0e");
      grad.addColorStop(1, "#141418");
    } else if (tod === "sunset") {
      grad.addColorStop(0, "#0a090b");
      grad.addColorStop(0.34, "#241614");
      grad.addColorStop(0.66, "#663626");
      grad.addColorStop(0.86, "#ad6038");
      grad.addColorStop(1, "#d48c4e");
    } else {
      grad.addColorStop(0, "#272930");
      grad.addColorStop(0.38, "#6f747e");
      grad.addColorStop(0.76, "#cfd3da");
      grad.addColorStop(1, "#eef0f4");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Celestial body (Moon at night / Setting Sun at sunset / Bright Sun in day)
    const celestialX = w * 0.78 + (BUILDING_CENTER_X - camera.x) * 0.04;
    const celestialY = tod === "sunset" ? h * 0.46 : h * 0.17;
    if (tod === "night") {
      const moonGlow = ctx.createRadialGradient(celestialX, celestialY, 8, celestialX, celestialY, 150);
      moonGlow.addColorStop(0, "rgba(255, 255, 255, 0.24)");
      moonGlow.addColorStop(0.35, "rgba(255, 255, 255, 0.06)");
      moonGlow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = moonGlow;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, 150, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#040406";
      ctx.beginPath();
      ctx.arc(celestialX + 9, celestialY - 5, 20, 0, Math.PI * 2);
      ctx.fill();
    } else if (tod === "sunset") {
      const sunGlow = ctx.createRadialGradient(celestialX, celestialY, 12, celestialX, celestialY, 280);
      sunGlow.addColorStop(0, "rgba(254, 240, 198, 0.85)");
      sunGlow.addColorStop(0.25, "rgba(212, 140, 78, 0.42)");
      sunGlow.addColorStop(0.6, "rgba(102, 54, 38, 0.15)");
      sunGlow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = sunGlow;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, 280, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#fef3c7";
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, 44, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const sunGlow = ctx.createRadialGradient(celestialX, celestialY, 10, celestialX, celestialY, 240);
      sunGlow.addColorStop(0, "rgba(255, 255, 255, 0.9)");
      sunGlow.addColorStop(0.3, "rgba(229, 229, 229, 0.35)");
      sunGlow.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = sunGlow;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, 240, 0, Math.PI * 2);
      ctx.fill();
    }

    // Twinkling starfield + occasional gentle shooting star
    if (tod !== "day") {
      const starMult = tod === "night" ? 1 : 0.4;
      const px = -camera.x * 0.06;
      const py = -camera.y * 0.04;
      for (const s of STARS) {
        const sx = (((s.x + px) % (w + 220)) + (w + 220)) % (w + 220) - 110;
        const sy = (((s.y + py) % (h * 0.65)) + h * 0.65) % (h * 0.65);
        const tw = 0.38 + 0.62 * Math.sin(time * 1.9 + s.phase);
        ctx.globalAlpha = tw * 0.8 * starMult;
        ctx.fillStyle = s.tint;
        ctx.beginPath();
        ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Occasional shooting star in night mode
      if (tod === "night") {
        const cycle = time % 11;
        if (cycle < 1.1) {
          const p = cycle / 1.1;
          const sx = w * 0.18 + p * 260;
          const sy = h * 0.11 + p * 86;
          const alpha = Math.sin(p * Math.PI) * 0.85;
          const tail = ctx.createLinearGradient(sx, sy, sx - 90, sy - 30);
          tail.addColorStop(0, `rgba(224, 242, 254, ${alpha.toFixed(2)})`);
          tail.addColorStop(1, "rgba(56, 189, 248, 0)");
          ctx.strokeStyle = tail;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx - 90, sy - 30);
          ctx.stroke();
        }
      }
    }

    // Soft layered drifting clouds
    for (const c of CLOUDS) {
      const cx = (((c.x + time * c.speed - camera.x * 0.08) % (w + 520)) + (w + 520)) % (w + 520) - 260;
      const cy = c.y;
      ctx.fillStyle =
        tod === "night"
          ? "rgba(30, 58, 108, 0.2)"
          : tod === "sunset"
          ? "rgba(251, 146, 60, 0.22)"
          : "rgba(255, 255, 255, 0.38)";
      ctx.beginPath();
      ctx.ellipse(cx, cy, c.w * 0.52, c.h * 0.55, 0, 0, Math.PI * 2);
      ctx.ellipse(cx - c.w * 0.28, cy + 5, c.w * 0.32, c.h * 0.42, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + c.w * 0.3, cy + 4, c.w * 0.34, c.h * 0.44, 0, 0, Math.PI * 2);
      ctx.fill();
    }

      // Sweeping night sky searchlights behind skyline (architectural white)
    if (tod === "night") {
      const groundScreenY = (GROUND_Y - camera.y) * camera.zoom + h / 2;
      const beamSpecs = [
        { ox: w * 0.22, phase: 0, color: "rgba(255, 255, 255, 0.045)" },
        { ox: w * 0.76, phase: 2.1, color: "rgba(229, 229, 229, 0.038)" },
      ];
      for (const b of beamSpecs) {
        const angle = -Math.PI / 2 + Math.sin(time * 0.42 + b.phase) * 0.44;
        const len = Math.max(w, h) * 0.95;
        const tipX = b.ox + Math.cos(angle) * len;
        const tipY = groundScreenY + Math.sin(angle) * len;
        const bg = ctx.createLinearGradient(b.ox, groundScreenY, tipX, tipY);
        bg.addColorStop(0, b.color);
        bg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.moveTo(b.ox - 10, groundScreenY);
        ctx.lineTo(tipX - 82, tipY);
        ctx.lineTo(tipX + 82, tipY);
        ctx.lineTo(b.ox + 10, groundScreenY);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Horizon atmospheric glow behind tower
    const glowX = w / 2 + (BUILDING_CENTER_X - camera.x) * camera.zoom * 0.32;
    const groundScreenY = (GROUND_Y - camera.y) * camera.zoom + h / 2;
    const rad = ctx.createRadialGradient(glowX, groundScreenY - h * 0.25, 30, glowX, groundScreenY - h * 0.25, Math.max(w, h) * 0.65);
    if (tod === "night") {
      rad.addColorStop(0, "rgba(255, 255, 255, 0.06)");
      rad.addColorStop(0.45, "rgba(255, 255, 255, 0.02)");
      rad.addColorStop(1, "rgba(0,0,0,0)");
    } else if (tod === "sunset") {
      rad.addColorStop(0, "rgba(212, 140, 78, 0.24)");
      rad.addColorStop(0.55, "rgba(102, 54, 38, 0.08)");
      rad.addColorStop(1, "rgba(0,0,0,0)");
    } else {
      rad.addColorStop(0, "rgba(255, 255, 255, 0.34)");
      rad.addColorStop(1, "rgba(0,0,0,0)");
    }
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);

    // Distant cable-stayed suspension bridge spanning the far bay horizon
    this.drawDistantSuspensionBridge(ctx, w, h, camera, groundScreenY, time, tod);

    // Far Parallax Metropolis Layer 1
    this.drawSkylineLayer(
      ctx,
      w,
      h,
      camera,
      groundScreenY,
      SKYLINE_FAR,
      0.18,
      tod === "night" ? "#08080a" : tod === "sunset" ? "#1d1413" : "#4b505a",
      "rgba(255, 255, 255, 0.16)",
      time,
      tod,
      false
    );

    // Atmospheric Depth Mist between Far & Mid skyline
    const mistY = Math.min(h, groundScreenY + 40);
    const mist1 = ctx.createLinearGradient(0, mistY - 260, 0, mistY + 40);
    mist1.addColorStop(0, "rgba(0,0,0,0)");
    mist1.addColorStop(
      1,
      tod === "night"
        ? "rgba(12, 12, 16, 0.45)"
        : tod === "sunset"
        ? "rgba(173, 96, 56, 0.22)"
        : "rgba(212, 216, 224, 0.3)"
    );
    ctx.fillStyle = mist1;
    ctx.fillRect(0, mistY - 260, w, 300);

    // Mid Parallax Financial District Layer 2
    this.drawSkylineLayer(
      ctx,
      w,
      h,
      camera,
      groundScreenY,
      SKYLINE_MID,
      0.36,
      tod === "night" ? "#0d0d10" : tod === "sunset" ? "#161110" : "#3a3e46",
      "rgba(245, 245, 244, 0.22)",
      time,
      tod,
      true
    );

    // Elevated Futuristic Monorail / Skytrain Viaduct crossing behind TelTech Tower!
    this.drawElevatedMonorail(ctx, w, h, camera, groundScreenY, time, tod);

    // Distant aerial traffic / helicopter lights drifting smoothly
    for (let i = 0; i < 3; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      const speed = 28 + i * 14;
      const hx =
        dir > 0
          ? ((time * speed + i * 420) % (w + 180)) - 90
          : w + 90 - ((time * speed + i * 380) % (w + 180));
      const hy = h * (0.18 + i * 0.12) + Math.sin(time * 1.1 + i * 2) * 8;
      const blink = Math.sin(time * 5.2 + i * 1.7) > 0.15;
      ctx.fillStyle = blink ? "#f87171" : "#38bdf8";
      ctx.beginPath();
      ctx.arc(hx, hy, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = blink ? "rgba(248, 113, 113, 0.28)" : "rgba(56, 189, 248, 0.28)";
      ctx.beginPath();
      ctx.arc(hx, hy, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawDistantSuspensionBridge(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camera: CameraController,
    groundScreenY: number,
    time: number,
    tod: TimeOfDay
  ) {
    const deckY = Math.min(h - 40, groundScreenY - 75);
    const px = (BUILDING_CENTER_X - camera.x) * 0.12;
    const pylon1X = w * 0.14 + px;
    const pylon2X = w * 0.86 + px;
    const pylonTopY = deckY - 170;

    ctx.save();
    ctx.strokeStyle =
      tod === "night"
        ? "rgba(51, 78, 122, 0.42)"
        : tod === "sunset"
        ? "rgba(74, 34, 64, 0.42)"
        : "rgba(38, 79, 120, 0.32)";
    ctx.lineWidth = 3;

    // Bridge deck
    ctx.beginPath();
    ctx.moveTo(-40, deckY);
    ctx.lineTo(w + 40, deckY);
    ctx.stroke();

    // Twin bridge pylons & fan cables
    for (const pxPos of [pylon1X, pylon2X]) {
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(pxPos, deckY + 80);
      ctx.lineTo(pxPos, pylonTopY);
      ctx.stroke();

      ctx.lineWidth = 1;
      for (let c = 1; c <= 6; c++) {
        ctx.beginPath();
        ctx.moveTo(pxPos, pylonTopY + c * 10);
        ctx.lineTo(pxPos - c * 32, deckY);
        ctx.moveTo(pxPos, pylonTopY + c * 10);
        ctx.lineTo(pxPos + c * 32, deckY);
        ctx.stroke();
      }

      // Red aviation beacon atop bridge pylon
      const blink = 0.4 + 0.6 * Math.max(0, Math.sin(time * 2.8 + pxPos));
      ctx.fillStyle = `rgba(248, 113, 113, ${blink.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(pxPos, pylonTopY - 3, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSkylineLayer(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camera: CameraController,
    groundScreenY: number,
    buildings: SkylineTower[],
    parallax: number,
    fill: string,
    winColor: string,
    time: number,
    tod: TimeOfDay,
    detailed: boolean
  ) {
    const baseScale = Math.max(0.45, Math.min(1.12, camera.zoom * 0.88 + 0.28));
    const baseY = Math.min(h + 150, groundScreenY + (1 - parallax) * 110);

    for (const b of buildings) {
      const bx = w / 2 + (b.x + 800 - camera.x) * parallax * baseScale;
      const bw = b.w * baseScale;
      const bh = b.h * baseScale;
      const topY = baseY - bh;
      if (bx + bw < -60 || bx > w + 60) continue;

      ctx.fillStyle = fill;

      // Varied architectural roof silhouettes
      if (b.roofStyle === "slantLeft") {
        ctx.beginPath();
        ctx.moveTo(bx, topY + 28 * baseScale);
        ctx.lineTo(bx + bw, topY);
        ctx.lineTo(bx + bw, baseY + 300);
        ctx.lineTo(bx, baseY + 300);
        ctx.closePath();
        ctx.fill();
      } else if (b.roofStyle === "slantRight") {
        ctx.beginPath();
        ctx.moveTo(bx, topY);
        ctx.lineTo(bx + bw, topY + 28 * baseScale);
        ctx.lineTo(bx + bw, baseY + 300);
        ctx.lineTo(bx, baseY + 300);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(bx, topY, bw, bh + 300);
        if (b.roofStyle === "stepped") {
          ctx.fillRect(bx + bw * 0.16, topY - 22 * baseScale, bw * 0.68, 24 * baseScale);
          ctx.fillRect(bx + bw * 0.34, topY - 40 * baseScale, bw * 0.32, 20 * baseScale);
        } else if (b.roofStyle === "spire") {
          ctx.fillRect(bx + bw * 0.25, topY - 14 * baseScale, bw * 0.5, 16 * baseScale);
          ctx.fillRect(bx + bw * 0.48, topY - 62 * baseScale, Math.max(2, 3 * baseScale), 50 * baseScale);
          // Blinking aviation beacon on tall spire
          const blink = 0.3 + 0.7 * Math.max(0, Math.sin(time * 3.1 + b.seed));
          ctx.fillStyle = `rgba(248, 113, 113, ${blink.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(bx + bw * 0.49, topY - 63 * baseScale, 2.4 * baseScale + 0.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Subtle architectural neon vertical edge accent (night & sunset)
      if (b.neonColor && tod !== "day") {
        ctx.fillStyle = b.neonColor;
        ctx.globalAlpha = detailed ? 0.34 : 0.18;
        ctx.fillRect(bx + 2, topY + 14 * baseScale, Math.max(1.5, 2.5 * baseScale), bh * 0.72);
        ctx.fillRect(bx, topY, bw, Math.max(1.5, 2.2 * baseScale));
        ctx.globalAlpha = 1;
      }

      // Illuminated windows grid
      if (bw > 24) {
        const cols = Math.floor(bw / (detailed ? 11 : 14));
        const rows = Math.floor(bh / (detailed ? 14 : 18));
        const stepX = (bw - 10) / Math.max(1, cols);
        for (let r = 1; r < rows; r += detailed ? 1 : 2) {
          // Occasional horizontal illuminated executive floor band
          const isBand = detailed && ((b.seed + r) % 9 === 0);
          if (isBand && tod !== "day") {
            ctx.fillStyle = b.neonColor ? `${b.neonColor}44` : "rgba(186, 230, 253, 0.22)";
            ctx.fillRect(bx + 5, topY + 12 + r * 13, bw - 10, 4);
            continue;
          }
          for (let c = 0; c < cols; c++) {
            const hash = (b.seed * 31 + r * 17 + c * 13) % 11;
            if (hash === 0 || (detailed && hash === 4)) {
              const flicker = hash === 4 && Math.sin(time * 0.4 + b.seed + r) < -0.6 ? 0.3 : 1;
              ctx.fillStyle =
                tod === "day"
                  ? "rgba(186, 230, 253, 0.18)"
                  : hash === 4
                  ? "rgba(125, 211, 252, 0.28)"
                  : winColor;
              ctx.globalAlpha = flicker;
              ctx.fillRect(bx + 5 + c * stepX, topY + 12 + r * (detailed ? 13 : 16), Math.max(3, stepX * 0.52), 5);
            }
          }
        }
        ctx.globalAlpha = 1;
      }

      // Glowing rooftop neon billboard on selected mid-district skyscrapers
      if (detailed && b.hasBillboard && tod !== "day" && bw > 45) {
        const bbW = bw * 0.62;
        const bbH = 16 * baseScale;
        const bbX = bx + (bw - bbW) / 2;
        const bbY = topY - bbH - 5;
        ctx.fillStyle = "rgba(10, 16, 30, 0.88)";
        ctx.fillRect(bbX, bbY, bbW, bbH);
        ctx.strokeStyle = b.neonColor ?? "#38bdf8";
        ctx.lineWidth = 1.4;
        ctx.strokeRect(bbX, bbY, bbW, bbH);
        const pulse = 0.55 + 0.45 * Math.sin(time * 2.2 + b.seed);
        ctx.fillStyle = b.neonColor ?? "#38bdf8";
        ctx.globalAlpha = pulse * 0.75;
        ctx.fillRect(bbX + 4, bbY + bbH * 0.38, bbW - 8, Math.max(2, bbH * 0.24));
        ctx.globalAlpha = 1;
      }
    }
  }

  private drawElevatedMonorail(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camera: CameraController,
    groundScreenY: number,
    time: number,
    tod: TimeOfDay
  ) {
    const trackY = Math.min(h - 24, groundScreenY - 46 * Math.max(0.5, camera.zoom));
    if (trackY < -60 || trackY > h + 80) return;

    const parallaxX = ((BUILDING_CENTER_X - camera.x) * 0.52) % 180;

    // Support pillars (Monochrome Graphite)
    ctx.fillStyle = tod === "day" ? "#3f3f46" : "#0a0a0c";
    for (let px = parallaxX - 180; px < w + 180; px += 180) {
      ctx.fillRect(px - 6, trackY + 10, 12, 220);
    }

    // Viaduct concrete beam + crisp white architectural rail
    ctx.fillStyle = tod === "day" ? "#52525b" : "#121215";
    ctx.fillRect(0, trackY, w, 12);
    ctx.fillStyle = tod === "day" ? "rgba(255, 255, 255, 0.45)" : "rgba(255, 255, 255, 0.55)";
    ctx.fillRect(0, trackY + 2, w, 2);

    // Animated sleek obsidian skytrain gliding across the viaduct!
    const trainW = 240;
    const cycleW = w + trainW + 520;
    const trainX = ((time * 165) % cycleW) - trainW - 120;
    const trainY = trackY - 14;

    ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
    ctx.fillRect(trainX - 8, trackY - 2, trainW + 24, 5);

    ctx.fillStyle = tod === "day" ? "#f4f4f5" : "#161619";
    roundRect(ctx, trainX, trainY, trainW, 14, 5);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.52)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    for (let wx = trainX + 14; wx < trainX + trainW - 22; wx += 18) {
      ctx.fillRect(wx, trainY + 4, 11, 5);
    }

    const hl = ctx.createLinearGradient(trainX + trainW, trainY + 8, trainX + trainW + 68, trainY + 8);
    hl.addColorStop(0, "rgba(255, 255, 255, 0.55)");
    hl.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = hl;
    ctx.beginPath();
    ctx.moveTo(trainX + trainW, trainY + 4);
    ctx.lineTo(trainX + trainW + 68, trainY - 4);
    ctx.lineTo(trainX + trainW + 68, trainY + 18);
    ctx.lineTo(trainX + trainW, trainY + 12);
    ctx.closePath();
    ctx.fill();
  }

  /** Closer urban buildings flanking TelTech Plaza on left and right in world space */
  private drawFlankingNeighborhood(ctx: CanvasRenderingContext2D, time: number, tod: TimeOfDay) {
    for (const b of SKYLINE_NEAR) {
      const bx = BUILDING_LEFT + b.x;
      const topY = GROUND_Y - b.h;
      const fill = tod === "night" ? "#0d1629" : tod === "sunset" ? "#1e162b" : "#223b5c";

      ctx.fillStyle = fill;
      ctx.fillRect(bx, topY, b.w, b.h);
      ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, topY, b.w, b.h);

      // Curtain-wall glass grid
      const cols = 4;
      const colW = (b.w - 24) / cols;
      for (let r = 0; r < Math.floor((b.h - 40) / 34); r++) {
        for (let c = 0; c < cols; c++) {
          const lit = (b.seed * 19 + r * 11 + c * 7) % 5 === 0;
          if (!lit && tod === "night") {
            ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
          } else if (lit) {
            ctx.fillStyle =
              (r + c) % 3 === 0
                ? "rgba(253, 224, 71, 0.24)"
                : "rgba(125, 211, 252, 0.22)";
          } else {
            ctx.fillStyle = "rgba(148, 197, 255, 0.16)";
          }
          ctx.fillRect(bx + 12 + c * colW + 3, topY + 22 + r * 34, colW - 6, 20);
        }
      }

      // Neon crown accent strip
      if (b.neonColor) {
        const glow = 0.55 + 0.35 * Math.sin(time * 1.8 + b.seed);
        ctx.fillStyle = b.neonColor;
        ctx.globalAlpha = tod === "day" ? 0.35 : glow * 0.65;
        ctx.fillRect(bx + 8, topY + 6, b.w - 16, 4);
        ctx.globalAlpha = 1;
      }
    }
  }

  private drawGroundPlaza(ctx: CanvasRenderingContext2D, time: number, tod: TimeOfDay) {
    // Wide architectural street & avenue asphalt (Preto Nobre / Grafite)
    const roadGrad = ctx.createLinearGradient(0, GROUND_Y, 0, GROUND_Y + 260);
    if (tod === "day") {
      roadGrad.addColorStop(0, "#27272a");
      roadGrad.addColorStop(1, "#18181b");
    } else {
      roadGrad.addColorStop(0, "#0a0a0c");
      roadGrad.addColorStop(0.45, "#060608");
      roadGrad.addColorStop(1, "#030304");
    }
    ctx.fillStyle = roadGrad;
    ctx.fillRect(BUILDING_LEFT - 1400, GROUND_Y, BUILDING_WIDTH + 2800, 360);

    // Subtle monochrome wet-asphalt reflection of TelTech Tower at night/sunset
    if (tod !== "day") {
      const refl = ctx.createLinearGradient(0, GROUND_Y + 26, 0, GROUND_Y + 170);
      refl.addColorStop(0, "rgba(255, 255, 255, 0.08)");
      refl.addColorStop(0.5, "rgba(255, 255, 255, 0.03)");
      refl.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = refl;
      ctx.fillRect(BUILDING_LEFT + 30, GROUND_Y + 26, BUILDING_WIDTH - 60, 144);
    }

    // Sidewalk stone plaza slab + clean architectural white curb
    ctx.fillStyle = tod === "day" ? "#3f3f46" : "#141417";
    ctx.fillRect(BUILDING_LEFT - 900, GROUND_Y, BUILDING_WIDTH + 1800, 30);
    ctx.fillStyle = "rgba(255, 255, 255, 0.36)";
    ctx.fillRect(BUILDING_LEFT - 420, GROUND_Y + 28, BUILDING_WIDTH + 840, 2.5);

    // Zebra crosswalk stripes on left & right of TelTech Plaza
    ctx.fillStyle = "rgba(226, 232, 240, 0.18)";
    for (const cx of [BUILDING_LEFT - 170, BUILDING_RIGHT + 110]) {
      for (let s = 0; s < 5; s++) {
        ctx.fillRect(cx, GROUND_Y + 38 + s * 16, 56, 8);
      }
    }

    // Avenue lane dashes
    ctx.fillStyle = "rgba(148, 163, 184, 0.25)";
    for (let rx = BUILDING_LEFT - 1200; rx < BUILDING_RIGHT + 1200; rx += 92) {
      ctx.fillRect(rx, GROUND_Y + 74, 44, 4);
    }

    // Modern architectural streetlamps with soft volumetric cones of light!
    const lampPositions = [
      BUILDING_LEFT - 420,
      BUILDING_LEFT - 180,
      BUILDING_LEFT - 45,
      BUILDING_RIGHT + 45,
      BUILDING_RIGHT + 180,
      BUILDING_RIGHT + 420,
    ];
    for (const lx of lampPositions) {
      // Pole & arm
      ctx.fillStyle = "#334155";
      ctx.fillRect(lx - 3, GROUND_Y - 88, 6, 88);
      ctx.fillRect(lx - 3, GROUND_Y - 88, 20, 4);
      // LED fixture
      ctx.fillStyle = tod === "day" ? "#cbd5e1" : "#e0f2fe";
      ctx.fillRect(lx + 4, GROUND_Y - 84, 12, 3);

      // Volumetric light cone at night & sunset
      if (tod !== "day") {
        const cone = ctx.createLinearGradient(lx + 10, GROUND_Y - 82, lx + 10, GROUND_Y + 22);
        cone.addColorStop(0, "rgba(186, 230, 253, 0.24)");
        cone.addColorStop(1, "rgba(56, 189, 248, 0)");
        ctx.fillStyle = cone;
        ctx.beginPath();
        ctx.moveTo(lx + 4, GROUND_Y - 82);
        ctx.lineTo(lx + 16, GROUND_Y - 82);
        ctx.lineTo(lx + 54, GROUND_Y + 24);
        ctx.lineTo(lx - 34, GROUND_Y + 24);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Monochrome TelTech Entrance Monument Totem on left plaza
    const totemX = BUILDING_LEFT - 92;
    ctx.fillStyle = "#060608";
    roundRect(ctx, totemX, GROUND_Y - 62, 32, 62, 5);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(totemX + 6, GROUND_Y - 52, 20, 2.5);
    ctx.fillStyle = "#e5e5e5";
    ctx.font = '800 8px "Montserrat", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("T&L", totemX + 16, GROUND_Y - 34);
    ctx.textAlign = "left";

    // Stylized layered plaza trees
    for (const tx of [
      BUILDING_LEFT - 290,
      BUILDING_LEFT - 140,
      BUILDING_RIGHT + 140,
      BUILDING_RIGHT + 290,
    ]) {
      ctx.fillStyle = "#29201a";
      ctx.fillRect(tx - 5, GROUND_Y - 40, 10, 40);
      ctx.fillStyle = "#0f4526";
      ctx.beginPath();
      ctx.arc(tx + 5, GROUND_Y - 54, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#156035";
      ctx.beginPath();
      ctx.arc(tx - 3, GROUND_Y - 60, 25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1c7a45";
      ctx.beginPath();
      ctx.arc(tx - 8, GROUND_Y - 68, 15, 0, Math.PI * 2);
      ctx.fill();
      // Planter box
      ctx.fillStyle = "#1e293b";
      roundRect(ctx, tx - 16, GROUND_Y - 12, 32, 12, 3);
      ctx.fill();
    }

    // Subtle strolling sidewalk pedestrians
    const pedSpecs = [
      { speed: 34, offset: 120, dir: 1, color: "#38bdf8" },
      { speed: 28, offset: 960, dir: -1, color: "#a855f7" },
      { speed: 40, offset: 1620, dir: 1, color: "#10b981" },
    ];
    for (const p of pedSpecs) {
      const span = BUILDING_WIDTH + 900;
      const raw = (time * p.speed + p.offset) % span;
      const px = p.dir > 0 ? BUILDING_LEFT - 450 + raw : BUILDING_RIGHT + 450 - raw;
      const bob = Math.abs(Math.sin(time * 7 + p.offset)) * 2;
      ctx.fillStyle = p.color;
      roundRect(ctx, px - 4, GROUND_Y - 18 - bob, 8, 13, 3);
      ctx.fill();
      ctx.fillStyle = "#e2e8f0";
      ctx.beginPath();
      ctx.arc(px, GROUND_Y - 22 - bob, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Passing multi-lane vehicles with forward headlight cones & taillight streaks!
    const spanRoad = BUILDING_WIDTH + 2000;
    const vehicles = [
      { x: BUILDING_LEFT - 1000 + ((time * 260) % spanRoad), y: GROUND_Y + 42, w: 62, h: 19, dir: 1, body: "#1e293b", head: "rgba(224,242,254,0.9)" },
      { x: BUILDING_LEFT - 1000 + ((time * 185 + 950) % spanRoad), y: GROUND_Y + 40, w: 102, h: 22, dir: 1, body: "#0f2942", head: "rgba(186,230,253,0.9)", isBus: true },
      { x: BUILDING_RIGHT + 1000 - ((time * 225 + 420) % spanRoad), y: GROUND_Y + 86, w: 66, h: 19, dir: -1, body: "#111827", head: "rgba(254,240,138,0.9)" },
      { x: BUILDING_RIGHT + 1000 - ((time * 290 + 1650) % spanRoad), y: GROUND_Y + 86, w: 58, h: 18, dir: -1, body: "#1e1b4b", head: "rgba(224,242,254,0.9)" },
    ];
    for (const v of vehicles) {
      // Headlight beam cone on asphalt
      if (tod !== "day") {
        const beamStart = v.dir > 0 ? v.x + v.w : v.x;
        const beamEnd = beamStart + v.dir * 95;
        const bg = ctx.createLinearGradient(beamStart, v.y + 10, beamEnd, v.y + 10);
        bg.addColorStop(0, "rgba(224, 242, 254, 0.34)");
        bg.addColorStop(1, "rgba(56, 189, 248, 0)");
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.moveTo(beamStart, v.y + 5);
        ctx.lineTo(beamEnd, v.y - 8);
        ctx.lineTo(beamEnd, v.y + 26);
        ctx.lineTo(beamStart, v.y + 15);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = v.body;
      roundRect(ctx, v.x, v.y, v.w, v.h, 6);
      ctx.fill();
      if (v.isBus) {
        ctx.fillStyle = "rgba(56, 189, 248, 0.55)";
        for (let bw = v.x + 12; bw < v.x + v.w - 16; bw += 18) {
          ctx.fillRect(bw, v.y + 4, 12, 7);
        }
      } else {
        ctx.fillStyle = "rgba(148, 163, 184, 0.25)";
        roundRect(ctx, v.x + 14, v.y + 3, v.w - 28, 7, 3);
        ctx.fill();
      }
      // Headlight & taillight
      ctx.fillStyle = v.head;
      ctx.fillRect(v.dir > 0 ? v.x + v.w - 6 : v.x, v.y + 5, 6, 6);
      ctx.fillStyle = "rgba(248, 113, 113, 0.9)";
      ctx.fillRect(v.dir > 0 ? v.x : v.x + v.w - 5, v.y + 5, 5, 6);
    }
  }

  private drawTowerShellAndRooftop(
    ctx: CanvasRenderingContext2D,
    assets: LoadedAssets,
    time: number,
    _tod: TimeOfDay
  ) {
    // Deep architectural drop shadow behind building
    ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
    roundRect(ctx, BUILDING_LEFT - 14, TOWER_TOP_Y - 12, BUILDING_WIDTH + 28, GROUND_Y - TOWER_TOP_Y + 14, 14);
    ctx.fill();

    // Main exterior brushed obsidian-graphite steel shell
    const shellGrad = ctx.createLinearGradient(BUILDING_LEFT, 0, BUILDING_RIGHT, 0);
    shellGrad.addColorStop(0, "#0c0c0f");
    shellGrad.addColorStop(0.5, "#070709");
    shellGrad.addColorStop(1, "#0c0c0f");
    ctx.fillStyle = shellGrad;
    roundRect(ctx, BUILDING_LEFT, TOWER_TOP_Y, BUILDING_WIDTH, GROUND_Y - TOWER_TOP_Y, 10);
    ctx.fill();

    // === ARCHITECTURAL ROOFTOP CROWN (TELTECH PERSONNALITÉ — ZERO COLORED GLOW ON LOGO) ===
    const crownW = 730;
    const crownX = BUILDING_CENTER_X - crownW / 2;
    const crownY = ROOFTOP_TOP_Y + 56;
    const crownH = TOWER_TOP_Y - crownY;

    ctx.fillStyle = "#0e0e11";
    roundRect(ctx, BUILDING_LEFT + 24, TOWER_TOP_Y - 34, BUILDING_WIDTH - 48, 38, 8);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Rooftop communication spires with blinking red beacons
    for (const ax of [BUILDING_LEFT + 95, BUILDING_RIGHT - 95]) {
      ctx.strokeStyle = "#3f3f46";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(ax, TOWER_TOP_Y - 34);
      ctx.lineTo(ax, ROOFTOP_TOP_Y + 34);
      ctx.stroke();

      const blink = 0.35 + 0.65 * Math.max(0, Math.sin(time * 3.4));
      ctx.fillStyle = `rgba(239, 68, 68, ${blink.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(ax, ROOFTOP_TOP_Y + 32, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(239, 68, 68, ${(blink * 0.25).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(ax, ROOFTOP_TOP_Y + 32, 16, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center Monumental Preto Nobre Sign Box
    const signGrad = ctx.createLinearGradient(crownX, crownY, crownX, TOWER_TOP_Y - 12);
    signGrad.addColorStop(0, "#000000");
    signGrad.addColorStop(1, "#121214");
    ctx.fillStyle = signGrad;
    roundRect(ctx, crownX, crownY, crownW, crownH - 12, 16);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.38)";
    ctx.lineWidth = 2;
    ctx.stroke();

    if (assets.logo) {
      const logoSize = 104;
      ctx.drawImage(
        assets.logo,
        crownX + 58,
        crownY + (crownH - 12 - logoSize) / 2,
        logoSize,
        logoSize
      );
    }

    // Hairline vertical divider matching official lockup
    ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
    ctx.fillRect(crownX + 186, crownY + 26, 2, crownH - 64);

    ctx.fillStyle = "#ffffff";
    ctx.font = '800 58px "Montserrat", "Inter", sans-serif';
    ctx.textBaseline = "middle";
    ctx.fillText("TELTECH", crownX + 214, crownY + crownH * 0.38);

    ctx.fillStyle = "#d4d4d8";
    ctx.font = '600 16px "Montserrat", "JetBrains Mono", sans-serif';
    ctx.fillText("PERSONNALITÉ  ·  T & L TECNOLOGIA", crownX + 216, crownY + crownH * 0.72);
  }

  private drawFloorInterior(
    ctx: CanvasRenderingContext2D,
    floor: FloorConfig,
    assets: LoadedAssets,
    time: number,
    tod: TimeOfDay,
    isHovered: boolean
  ) {
    const left = BUILDING_LEFT + 12;
    const right = ELEVATOR_SHAFT_X - 8;
    const w = right - left;
    const top = floor.topY;
    const h = floor.height;

    const wallGrad = ctx.createLinearGradient(0, top, 0, top + h);
    if (floor.theme === "penthouse") {
      wallGrad.addColorStop(0, "#0b0b0d");
      wallGrad.addColorStop(1, "#151518");
    } else if (floor.theme === "pratic_pet") {
      wallGrad.addColorStop(0, "#0b0f14");
      wallGrad.addColorStop(1, "#0f1a1f");
    } else if (floor.theme === "lobby") {
      wallGrad.addColorStop(0, "#09090b");
      wallGrad.addColorStop(1, "#121215");
    } else {
      wallGrad.addColorStop(0, "#0a0a0c");
      wallGrad.addColorStop(1, "#121216");
    }
    ctx.fillStyle = wallGrad;
    ctx.fillRect(left, top, w, h - SLAB_THICKNESS);

    const wash = ctx.createLinearGradient(0, top, 0, top + 120);
    wash.addColorStop(0, floor.accentSoft);
    wash.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = wash;
    ctx.fillRect(left, top, w, 120);

    this.drawFloorWindows(ctx, left, top, w, h, floor, tod);

    switch (floor.theme) {
      case "penthouse":
        this.drawPenthouseDecor(ctx, floor, assets, time);
        break;
      case "pratic_pet":
        this.drawPraticPetDecor(ctx, floor, time);
        break;
      case "pdv_adega":
        this.drawPdvAdegaDecor(ctx, floor, time);
        break;
      case "pdv_lojista":
        this.drawPdvLojistaDecor(ctx, floor, time);
        break;
      case "shark_system":
        this.drawSharkSystemDecor(ctx, floor, time);
        break;
      case "lobby":
        this.drawLobbyDecor(ctx, floor, assets);
        break;
    }

    ctx.fillStyle = floor.theme === "penthouse" ? "#2d241e" : "#1e293b";
    ctx.fillRect(BUILDING_LEFT + 6, top + h - SLAB_THICKNESS, BUILDING_WIDTH - 12, SLAB_THICKNESS);
    ctx.fillStyle = floor.accent;
    ctx.globalAlpha = floor.theme === "penthouse" ? 0.65 : 0.38;
    ctx.fillRect(left, top + h - SLAB_THICKNESS, w, 2.5);
    ctx.globalAlpha = 1;

    ctx.fillStyle = "rgba(226, 232, 240, 0.72)";
    for (let lx = left + 120; lx < right - 120; lx += 240) {
      roundRect(ctx, lx, top + 5, 92, 4, 2);
      ctx.fill();
    }

    if (isHovered) {
      ctx.strokeStyle = floor.accent;
      ctx.lineWidth = 3;
      ctx.strokeRect(left + 2, top + 2, w - 4, h - SLAB_THICKNESS - 4);
    }
  }

  private drawFloorWindows(
    ctx: CanvasRenderingContext2D,
    left: number,
    top: number,
    w: number,
    h: number,
    floor: FloorConfig,
    tod: TimeOfDay
  ) {
    const winTop = top + 24;
    const winH = h - SLAB_THICKNESS - 52;
    const winColor =
      tod === "night"
        ? "rgba(8, 16, 34, 0.62)"
        : tod === "sunset"
        ? "rgba(124, 45, 68, 0.32)"
        : "rgba(96, 165, 250, 0.24)";

    if (floor.theme === "penthouse") {
      for (const [wx, ww] of [
        [left + 58, 310],
        [left + w - 368, 310],
      ]) {
        ctx.fillStyle = winColor;
        roundRect(ctx, wx, winTop - 6, ww, winH + 18, 6);
        ctx.fill();
        ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
        ctx.beginPath();
        ctx.moveTo(wx + 24, winTop + winH + 12);
        ctx.lineTo(wx + 95, winTop - 6);
        ctx.lineTo(wx + 135, winTop - 6);
        ctx.lineTo(wx + 64, winTop + winH + 12);
        ctx.fill();
      }
      return;
    }

    for (let wx = left + 76; wx < left + w - 180; wx += 260) {
      ctx.fillStyle = winColor;
      roundRect(ctx, wx, winTop, 180, winH - 22, 5);
      ctx.fill();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(wx + 90, winTop);
      ctx.lineTo(wx + 90, winTop + winH - 22);
      ctx.stroke();
    }
  }

  /** FLOOR 5: COBERTURA EXECUTIVA — SALA DOS SÓCIOS (TARCÍSIO & LUCAS DIVIDINDO A MESA!) */
  private drawPenthouseDecor(
    ctx: CanvasRenderingContext2D,
    floor: FloorConfig,
    assets: LoadedAssets,
    time: number
  ) {
    const fy = floor.floorY;
    const top = floor.topY;

    ctx.fillStyle = "rgba(120, 82, 48, 0.22)";
    ctx.fillRect(BUILDING_LEFT + 14, fy - 12, ELEVATOR_SHAFT_X - BUILDING_LEFT - 24, 14);

    const wallW = 460;
    const wallX = PARTNERS_DESK_CENTER_X - wallW / 2;
    const wallY = top + 18;
    const wallH = fy - wallY - 4;
    const wg = ctx.createLinearGradient(wallX, wallY, wallX, fy);
    wg.addColorStop(0, "#050506");
    wg.addColorStop(1, "#111114");
    ctx.fillStyle = wg;
    roundRect(ctx, wallX, wallY, wallW, wallH, 10);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#352319";
    for (let sx = 0; sx < 4; sx++) {
      ctx.fillRect(wallX + 12 + sx * 10, wallY + 10, 5, wallH - 20);
      ctx.fillRect(wallX + wallW - 17 - sx * 10, wallY + 10, 5, wallH - 20);
    }

    if (assets.logo) {
      ctx.save();
      ctx.globalAlpha = 0.96;
      ctx.drawImage(assets.logo, PARTNERS_DESK_CENTER_X - 28, wallY + 10, 56, 56);
      ctx.restore();
    }

    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.font = '700 10px "Montserrat", "JetBrains Mono", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("TELTECH PERSONNALITÉ  ·  TARCÍSIO & LUCAS", PARTNERS_DESK_CENTER_X, wallY + 80);
    ctx.textAlign = "left";

    const deskW = PARTNERS_DESK_WIDTH;
    const deskX = PARTNERS_DESK_CENTER_X - deskW / 2;
    const deskY = fy - 56;

    ctx.fillStyle = "rgba(20, 20, 24, 0.8)";
    roundRect(ctx, deskX - 44, fy - 12, deskW + 88, 12, 5);
    ctx.fill();

    ctx.fillStyle = "#0a0a0c";
    ctx.fillRect(deskX + 18, deskY + 14, 14, 42);
    ctx.fillRect(deskX + deskW - 32, deskY + 14, 14, 42);
    ctx.fillRect(PARTNERS_DESK_CENTER_X - 8, deskY + 14, 16, 42);

    ctx.fillStyle = "rgba(10, 10, 12, 0.9)";
    roundRect(ctx, deskX + 28, deskY + 14, deskW - 56, 30, 4);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
    ctx.fillRect(deskX + 32, deskY + 14, deskW - 64, 2);

    const topGrad = ctx.createLinearGradient(deskX, deskY, deskX, deskY + 16);
    topGrad.addColorStop(0, "#4a3121");
    topGrad.addColorStop(1, "#2f1e14");
    ctx.fillStyle = topGrad;
    roundRect(ctx, deskX, deskY, deskW, 16, 6);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = "#0a0a0c";
    ctx.fillRect(PARTNERS_DESK_CENTER_X - 24, deskY - 3, 48, 5);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(deskX + 26, deskY - 10, 9, 10);
    ctx.fillStyle = "#27272a";
    ctx.fillRect(deskX + deskW - 36, deskY - 10, 9, 10);

    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    roundRect(ctx, PARTNERS_DESK_CENTER_X - 72, deskY + 22, 144, 18, 5);
    ctx.fill();
    ctx.fillStyle = "#e5e5e5";
    ctx.font = '700 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = "center";
    ctx.fillText("MESA COMPARTILHADA", PARTNERS_DESK_CENTER_X, deskY + 34);
    ctx.textAlign = "left";

    // Left Zone: Live Executive KPI TV Screen showing the 4 active projects!
    const tvX = BUILDING_LEFT + 128;
    const tvY = top + 58;
    ctx.fillStyle = "#060608";
    roundRect(ctx, tvX, tvY, 178, 96, 8);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = '700 9.5px "Montserrat", "JetBrains Mono", sans-serif';
    ctx.fillText("TELTECH · 4 PROJETOS", tvX + 12, tvY + 18);
    const barCols = ["#10b981", "#f59e0b", "#a855f7", "#06b6d4"];
    barCols.forEach((col, i) => {
      const bh = 28 + Math.sin(time * 2 + i * 1.2) * 14 + i * 5;
      ctx.fillStyle = col;
      roundRect(ctx, tvX + 22 + i * 36, tvY + 84 - bh, 22, bh, 3);
      ctx.fill();
    });

    this.drawPlant(ctx, BUILDING_LEFT + 78, fy);

    const sofaX = BUILDING_LEFT + 985;
    ctx.fillStyle = "#1e293b";
    roundRect(ctx, sofaX, fy - 42, 140, 26, 8);
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    roundRect(ctx, sofaX - 6, fy - 24, 152, 24, 7);
    ctx.fill();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#334155";
    roundRect(ctx, sofaX + 158, fy - 36, 46, 36, 4);
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    roundRect(ctx, sofaX + 168, fy - 58, 26, 22, 4);
    ctx.fill();
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(sofaX + 174, fy - 52, 6, 3);
  }

  /** FLOOR 4: PRATIC PET */
  private drawPraticPetDecor(ctx: CanvasRenderingContext2D, floor: FloorConfig, time: number) {
    const fy = floor.floorY;
    const top = floor.topY;

    this.drawFloorHeaderBadge(ctx, floor);

    // Central PRATIC PET live telemetry wall panel with glowing paw emblem & grooming schedule
    const bx = BUILDING_LEFT + 530;
    const by = top + 48;
    const bw = 280;
    const bh = 114;
    ctx.fillStyle = "#081c16";
    roundRect(ctx, bx, by, bw, bh, 10);
    ctx.fill();
    ctx.strokeStyle = "rgba(16, 185, 129, 0.58)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "#6ee7b7";
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.fillText("PRATIC PET · BANHO, VET & PDV", bx + 14, by + 18);

    // Glowing paw emblem on left side of screen
    const px = bx + 54;
    const py = by + 68;
    const pawGlow = 0.72 + 0.28 * Math.sin(time * 3);
    ctx.fillStyle = `rgba(52, 211, 153, ${pawGlow.toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(px, py + 6, 15, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    for (const [ox, oy] of [
      [-15, -10],
      [-5, -16],
      [6, -16],
      [16, -10],
    ]) {
      ctx.beginPath();
      ctx.arc(px + ox, py + oy, 5.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Live grooming & vet queue cards on right side of screen
    const slots = ["BANHO", "TOSA", "CLÍNICA", "RAÇÕES"];
    slots.forEach((lbl, idx) => {
      const sy = by + 30 + idx * 19;
      ctx.fillStyle = "rgba(16, 185, 129, 0.16)";
      roundRect(ctx, bx + 98, sy, 166, 14, 4);
      ctx.fill();
      const fillW = 48 + ((Math.sin(time * 2.2 + idx * 1.4) + 1) * 0.5) * 62;
      ctx.fillStyle = idx % 2 === 0 ? "#10b981" : "#34d399";
      roundRect(ctx, bx + 152, sy + 3, fillW, 8, 3);
      ctx.fill();
      ctx.fillStyle = "#a7f3d0";
      ctx.font = '700 8px "JetBrains Mono", monospace';
      ctx.fillText(lbl, bx + 104, sy + 10);
    });

    this.drawWorkstationDesk(ctx, 345, fy, "#10B981");
    this.drawWorkstationDesk(ctx, 875, fy, "#34D399");
    this.drawPlant(ctx, BUILDING_LEFT + 82, fy);
  }

  /** FLOOR 3: PDV ADEGA */
  private drawPdvAdegaDecor(ctx: CanvasRenderingContext2D, floor: FloorConfig, time: number) {
    const fy = floor.floorY;
    const top = floor.topY;

    this.drawFloorHeaderBadge(ctx, floor);

    const sx = BUILDING_LEFT + 540;
    const sy = top + 48;
    const sw = 264;
    const sh = 114;
    ctx.fillStyle = "#19130b";
    roundRect(ctx, sx, sy, sw, sh, 10);
    ctx.fill();
    ctx.strokeStyle = "rgba(245, 158, 11, 0.6)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "#fcd34d";
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.fillText("PDV ADEGA · BEBIDAS & ESTOQUE", sx + 14, sy + 18);

    const bottleColors = ["#f59e0b", "#fbbf24", "#22d3ee", "#10b981", "#fb923c", "#fde047", "#38bdf8"];
    for (let shelf = 0; shelf < 2; shelf++) {
      const shelfY = sy + 58 + shelf * 41;
      ctx.fillStyle = "rgba(245, 158, 11, 0.42)";
      ctx.fillRect(sx + 16, shelfY, sw - 32, 3);
      for (let b = 0; b < 7; b++) {
        const bx = sx + 28 + b * 32;
        const glow = 0.65 + 0.35 * Math.sin(time * 2.4 + b + shelf);
        ctx.fillStyle = bottleColors[(b + shelf * 2) % bottleColors.length];
        ctx.globalAlpha = glow;
        roundRect(ctx, bx, shelfY - 22, 12, 22, 3);
        ctx.fill();
        ctx.fillRect(bx + 3.5, shelfY - 30, 5, 9);
      }
      ctx.globalAlpha = 1;
    }

    this.drawWorkstationDesk(ctx, 355, fy, "#F59E0B");
    this.drawWorkstationDesk(ctx, 870, fy, "#FBBF24");
    this.drawPlant(ctx, BUILDING_LEFT + 82, fy);
  }

  /** FLOOR 2: PDV LOJISTA */
  private drawPdvLojistaDecor(ctx: CanvasRenderingContext2D, floor: FloorConfig, time: number) {
    const fy = floor.floorY;
    const top = floor.topY;

    this.drawFloorHeaderBadge(ctx, floor);

    const lx = BUILDING_LEFT + 530;
    const ly = top + 48;
    const lw = 280;
    const lh = 114;
    ctx.fillStyle = "#150e28";
    roundRect(ctx, lx, ly, lw, lh, 10);
    ctx.fill();
    ctx.strokeStyle = "rgba(168, 85, 247, 0.58)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "#e9d5ff";
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.fillText("PDV LOJISTA · VAREJO & NFC-e", lx + 14, ly + 18);

    // Animated retail product cards + barcode scanner sweep
    const cardColors = ["#a855f7", "#c084fc", "#818cf8", "#e879f9"];
    for (let i = 0; i < 4; i++) {
      const cx = lx + 14 + i * 64;
      ctx.fillStyle = "rgba(30, 27, 75, 0.85)";
      roundRect(ctx, cx, ly + 28, 56, 48, 6);
      ctx.fill();
      ctx.fillStyle = cardColors[i];
      ctx.globalAlpha = 0.6 + 0.4 * Math.sin(time * 2.6 + i);
      roundRect(ctx, cx + 10, ly + 36, 36, 22, 4);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#cbd5e1";
      ctx.fillRect(cx + 12, ly + 64, 32, 4);
    }

    // Animated barcode laser scan bar below cards
    const scanY = ly + 86;
    ctx.fillStyle = "#090714";
    roundRect(ctx, lx + 14, scanY, lw - 28, 18, 4);
    ctx.fill();
    for (let b = 0; b < 32; b++) {
      const bw = b % 3 === 0 ? 3 : 1.5;
      ctx.fillStyle = "rgba(226, 232, 240, 0.55)";
      ctx.fillRect(lx + 24 + b * 7.2, scanY + 3, bw, 12);
    }
    const laserX = lx + 24 + ((Math.sin(time * 3.1) + 1) * 0.5) * (lw - 56);
    ctx.fillStyle = "#f43f5e";
    ctx.fillRect(laserX, scanY + 2, 3, 14);

    this.drawWorkstationDesk(ctx, 350, fy, "#A855F7");
    this.drawWorkstationDesk(ctx, 875, fy, "#C084FC");
    this.drawPlant(ctx, BUILDING_LEFT + 82, fy);
  }

  /** FLOOR 1: SHARK SYSTEM */
  private drawSharkSystemDecor(ctx: CanvasRenderingContext2D, floor: FloorConfig, time: number) {
    const fy = floor.floorY;
    const top = floor.topY;

    this.drawFloorHeaderBadge(ctx, floor);

    const mx = BUILDING_LEFT + 530;
    const my = top + 48;
    const mw = 280;
    const mh = 114;
    ctx.fillStyle = "#061624";
    roundRect(ctx, mx, my, mw, mh, 10);
    ctx.fill();
    ctx.strokeStyle = "rgba(6, 182, 212, 0.62)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "#67e8f9";
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.fillText("SHARK SYSTEM · CORE & SONAR", mx + 14, my + 18);

    // Left side: Animated circular sonar radar with shark dorsal fin silhouette
    const rcx = mx + 64;
    const rcy = my + 68;
    const rr = 34;
    ctx.strokeStyle = "rgba(34, 211, 238, 0.35)";
    ctx.lineWidth = 1;
    for (const rad of [rr, rr * 0.65, rr * 0.32]) {
      ctx.beginPath();
      ctx.arc(rcx, rcy, rad, 0, Math.PI * 2);
      ctx.stroke();
    }
    const sweep = (time * 2.4) % (Math.PI * 2);
    ctx.fillStyle = "rgba(6, 182, 212, 0.28)";
    ctx.beginPath();
    ctx.moveTo(rcx, rcy);
    ctx.arc(rcx, rcy, rr, sweep - 0.6, sweep);
    ctx.closePath();
    ctx.fill();

    // Crisp shark fin icon in center of radar
    ctx.fillStyle = "#22d3ee";
    ctx.beginPath();
    ctx.moveTo(rcx - 12, rcy + 10);
    ctx.quadraticCurveTo(rcx - 4, rcy - 14, rcx + 10, rcy - 14);
    ctx.quadraticCurveTo(rcx + 3, rcy - 2, rcx + 12, rcy + 10);
    ctx.closePath();
    ctx.fill();

    // Right side: blinking Shark cluster server telemetry blades
    for (let row = 0; row < 4; row++) {
      const ry = my + 30 + row * 19;
      ctx.fillStyle = "#0b2235";
      roundRect(ctx, mx + 114, ry, 152, 13, 3);
      ctx.fill();
      for (let led = 0; led < 7; led++) {
        const on = Math.sin(time * 6 + row * 2.1 + led * 1.6) > 0.05;
        ctx.fillStyle = on ? (led % 3 === 0 ? "#38bdf8" : "#06b6d4") : "#13354f";
        ctx.fillRect(mx + 122 + led * 19, ry + 4, 9, 5);
      }
    }

    this.drawServerRack(ctx, BUILDING_LEFT + 72, fy, "#06B6D4", time);
    this.drawWorkstationDesk(ctx, 355, fy, "#06B6D4");
    this.drawWorkstationDesk(ctx, 875, fy, "#22D3EE");
  }

  /** FLOOR 0: LOBBY TELTECH */
  private drawLobbyDecor(ctx: CanvasRenderingContext2D, floor: FloorConfig, assets: LoadedAssets) {
    const fy = floor.floorY;
    const top = floor.topY;

    const dx = BUILDING_LEFT + 120;
    ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
    roundRect(ctx, dx, top + 40, 190, fy - top - 40, 6);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(dx + 95, top + 40);
    ctx.lineTo(dx + 95, fy);
    ctx.stroke();

    const rx = PARTNERS_DESK_CENTER_X - 130;
    if (assets.logo) {
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.drawImage(assets.logo, PARTNERS_DESK_CENTER_X - 38, top + 28, 76, 76);
      ctx.restore();
    }
    ctx.fillStyle = "#121215";
    roundRect(ctx, rx, fy - 52, 260, 52, 8);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(rx + 18, fy - 42, 224, 2.5);
    ctx.fillStyle = "#ffffff";
    ctx.font = '800 14px "Montserrat", "Inter", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("RECEPÇÃO TELTECH", PARTNERS_DESK_CENTER_X, fy - 18);
    ctx.textAlign = "left";

    for (const gx of [BUILDING_LEFT + 980, BUILDING_LEFT + 1045]) {
      ctx.fillStyle = "#27272a";
      roundRect(ctx, gx, fy - 38, 18, 38, 4);
      ctx.fill();
      ctx.fillStyle = "#10b981";
      ctx.fillRect(gx + 5, fy - 34, 8, 4);
    }

    this.drawPlant(ctx, BUILDING_LEFT + 76, fy);
    this.drawPlant(ctx, BUILDING_LEFT + 340, fy);
  }

  private drawFloorHeaderBadge(ctx: CanvasRenderingContext2D, floor: FloorConfig) {
    const x = BUILDING_LEFT + 76;
    const y = floor.topY + 14;
    ctx.fillStyle = "rgba(8, 8, 10, 0.9)";
    roundRect(ctx, x, y, 274, 28, 8);
    ctx.fill();
    ctx.strokeStyle = floor.accent;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.fillStyle = floor.accent;
    ctx.beginPath();
    ctx.arc(x + 14, y + 14, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font =
      floor.theme === "pratic_pet"
        ? '700 11.5px "Sora", "Inter", sans-serif'
        : '700 11.5px "Montserrat", "Inter", sans-serif';
    ctx.fillText(`${floor.code} · ${floor.name.toUpperCase()}`, x + 26, y + 18);
  }

  private drawWorkstationDesk(ctx: CanvasRenderingContext2D, x: number, floorY: number, accent: string) {
    const w = 156;
    const deskY = floorY - 48;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(x + 10, deskY + 10, 8, 38);
    ctx.fillRect(x + w - 18, deskY + 10, 8, 38);
    ctx.fillStyle = "#263248";
    roundRect(ctx, x, deskY, w, 12, 4);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.6;
    ctx.fillRect(x + 12, deskY + 10, w - 24, 2);
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#0b1120";
    roundRect(ctx, x + w / 2 - 28, deskY - 34, 56, 30, 4);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#334155";
    ctx.fillRect(x + w / 2 - 4, deskY - 4, 8, 5);
  }

  private drawServerRack(ctx: CanvasRenderingContext2D, x: number, floorY: number, accent: string, time: number) {
    const h = 114;
    const y = floorY - h;
    ctx.fillStyle = "#0f172a";
    roundRect(ctx, x, y, 48, h, 6);
    ctx.fill();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    ctx.lineWidth = 1;
    ctx.stroke();
    for (let r = 0; r < 6; r++) {
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(x + 6, y + 10 + r * 16, 36, 10);
      const on = Math.sin(time * 5 + r * 1.4) > 0;
      ctx.fillStyle = on ? accent : "#334155";
      ctx.fillRect(x + 10, y + 13 + r * 16, 6, 4);
    }
  }

  private drawPlant(ctx: CanvasRenderingContext2D, x: number, floorY: number) {
    ctx.fillStyle = "#334155";
    roundRect(ctx, x - 14, floorY - 26, 28, 26, 5);
    ctx.fill();
    ctx.fillStyle = "#15803d";
    ctx.beginPath();
    ctx.ellipse(x - 10, floorY - 40, 10, 18, -0.45, 0, Math.PI * 2);
    ctx.ellipse(x + 10, floorY - 40, 10, 18, 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#22c55e";
    ctx.beginPath();
    ctx.ellipse(x, floorY - 46, 9, 20, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawFiberConduit(ctx: CanvasRenderingContext2D, sim: TowerSimulation, time: number) {
    const topY = getFloor(PENTHOUSE_FLOOR_INDEX).topY + 40;
    const botY = getFloor(1).floorY - 20;

    ctx.fillStyle = "rgba(10, 10, 12, 0.88)";
    roundRect(ctx, FIBER_CONDUIT_X - 7, topY, 14, botY - topY, 7);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const pulseA = 0.22 + 0.1 * Math.sin(time * 3);
    ctx.fillStyle = `rgba(255, 255, 255, ${pulseA.toFixed(3)})`;
    ctx.fillRect(FIBER_CONDUIT_X - 2, topY + 6, 4, botY - topY - 12);

    for (const p of sim.pulses) {
      ctx.save();
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 14;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(FIBER_CONDUIT_X, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      const tailDir = p.targetY < p.y ? 1 : -1;
      const tg = ctx.createLinearGradient(0, p.y, 0, p.y + tailDir * 36);
      tg.addColorStop(0, p.color);
      tg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.strokeStyle = tg;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(FIBER_CONDUIT_X, p.y);
      ctx.lineTo(FIBER_CONDUIT_X, p.y + tailDir * 36);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawElevatorShaft(
    ctx: CanvasRenderingContext2D,
    sim: TowerSimulation,
    assets: LoadedAssets,
    time: number,
    zoom: number,
    selectedAgentId: string | null
  ) {
    const shaftTop = TOWER_TOP_Y + 8;
    const shaftBot = GROUND_Y - 12;
    const sx = ELEVATOR_SHAFT_X;
    const sw = ELEVATOR_SHAFT_W;

    ctx.fillStyle = "rgba(6, 6, 8, 0.94)";
    ctx.fillRect(sx, shaftTop, sw, shaftBot - shaftTop);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.2)";
    ctx.lineWidth = 2;
    ctx.strokeRect(sx, shaftTop, sw, shaftBot - shaftTop);

    const cabH = 152;
    const cabY = sim.elevator.currentY - cabH;
    ctx.strokeStyle = "rgba(161, 161, 170, 0.36)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx + sw * 0.35, shaftTop);
    ctx.lineTo(sx + sw * 0.35, cabY);
    ctx.moveTo(sx + sw * 0.65, shaftTop);
    ctx.lineTo(sx + sw * 0.65, cabY);
    ctx.stroke();

    for (const f of FLOORS) {
      const isCurrent = sim.elevator.currentFloor === f.index;
      ctx.fillStyle = isCurrent ? f.accent : "rgba(255, 255, 255, 0.16)";
      ctx.fillRect(sx - 5, f.floorY - 72, 4, 24);
    }

    const cabX = sx + 8;
    const cabW = sw - 16;
    const cabGrad = ctx.createLinearGradient(cabX, cabY, cabX, cabY + cabH);
    cabGrad.addColorStop(0, "rgba(28, 28, 32, 0.78)");
    cabGrad.addColorStop(1, "rgba(10, 10, 12, 0.9)");
    ctx.fillStyle = cabGrad;
    roundRect(ctx, cabX, cabY, cabW, cabH, 8);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(cabX + 10, cabY + 4, cabW - 20, 2.5);

    for (const riderId of sim.elevator.riderIds) {
      const rider = sim.agents.find((a) => a.id === riderId);
      if (rider) {
        this.drawAgent(ctx, rider, assets, time, zoom, rider.id === selectedAgentId, true);
      }
    }

    const doorHalfW = (cabW / 2) * (1 - sim.elevator.doorOpen * 0.85);
    ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
    ctx.fillRect(cabX + 2, cabY + 8, doorHalfW, cabH - 16);
    ctx.fillRect(cabX + cabW - 2 - doorHalfW, cabY + 8, doorHalfW, cabH - 16);

    ctx.strokeStyle = "rgba(255, 255, 255, 0.48)";
    ctx.lineWidth = 1.8;
    roundRect(ctx, cabX, cabY, cabW, cabH, 8);
    ctx.stroke();

    ctx.fillStyle = "#08080a";
    roundRect(ctx, ELEVATOR_CENTER_X - 18, cabY - 22, 36, 18, 5);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.textAlign = "center";
    ctx.fillText(getFloor(sim.elevator.currentFloor).code, ELEVATOR_CENTER_X, cabY - 9);
    ctx.textAlign = "left";
  }

  private drawExteriorOverlay(
    ctx: CanvasRenderingContext2D,
    camera: CameraController,
    hoveredFloor: number | null
  ) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 2.5;
    roundRect(ctx, BUILDING_LEFT, TOWER_TOP_Y, BUILDING_WIDTH, GROUND_Y - TOWER_TOP_Y, 10);
    ctx.stroke();

    for (const floor of FLOORS) {
      const isActive = camera.focusedFloor === floor.index || hoveredFloor === floor.index;
      const tabW = 54;
      const tabH = 34;
      const tx = BUILDING_LEFT - tabW - 8;
      const ty = floor.topY + floor.height / 2 - tabH / 2;

      ctx.fillStyle = isActive ? floor.accent : "rgba(8, 8, 10, 0.92)";
      roundRect(ctx, tx, ty, tabW, tabH, 8);
      ctx.fill();
      ctx.strokeStyle = isActive ? floor.accent : "rgba(255, 255, 255, 0.22)";
      ctx.lineWidth = isActive ? 2 : 1;
      ctx.stroke();

      ctx.fillStyle = isActive ? "#050505" : "#ffffff";
      ctx.font = '700 14px "JetBrains Mono", monospace';
      ctx.textAlign = "center";
      ctx.fillText(floor.code, tx + tabW / 2, ty + 22);
      ctx.textAlign = "left";
    }
  }

  private drawAgent(
    ctx: CanvasRenderingContext2D,
    agent: AgentEntity,
    assets: LoadedAssets,
    time: number,
    zoom: number,
    isSelected: boolean,
    insideElevator = false,
    showAgentPills = true
  ) {
    const tp = time + agent.animOffset * 5.0;
    const sprH = agent.isPartner ? 148 : 122;

    let sx = 1;
    let sy = 1;
    let hop = 0;
    let lean = 0;
    let spriteName = "";

    if (agent.pose === "idle") {
      const b = Math.sin(tp * 2.6);
      sx = 1 - 0.015 * b;
      sy = 1 + 0.026 * b;
      spriteName = `${agent.spriteKey}_parado`;
    } else if (agent.pose === "walk") {
      const cycle = (tp * 2.2) % 1;
      const beat = Math.floor(cycle * 4) % 4;
      const frames = [
        `${agent.spriteKey}_andando`,
        `${agent.spriteKey}_parado`,
        `${agent.spriteKey}_andando_2`,
        `${agent.spriteKey}_parado`,
      ];
      spriteName = frames[beat];
      hop = Math.abs(Math.sin(cycle * Math.PI * 2)) * 9.5;
      lean = Math.sin(cycle * Math.PI * 2) * (agent.facingLeft ? -0.055 : 0.055);
    } else if (agent.pose === "working") {
      const step = Math.floor(tp * 5.2) % 2;
      spriteName = step === 0 ? `${agent.spriteKey}_trabalhando` : `${agent.spriteKey}_trabalhando_2`;
      sx = 1 + 0.008 * step;
      sy = 1 - 0.012 * step;
    } else {
      lean = Math.sin(tp * 2.0) * 0.036;
      hop = Math.sin(tp * 4.0) * 1.4;
      spriteName = `${agent.spriteKey}_pensando`;
    }

    ctx.fillStyle = "rgba(4, 7, 14, 0.45)";
    ctx.beginPath();
    ctx.ellipse(
      agent.x,
      agent.y + 1,
      Math.max(18, (agent.isPartner ? 34 : 26) - hop * 0.5),
      6.5,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();

    if (isSelected) {
      const pulse = 0.65 + 0.35 * Math.sin(time * 5);
      ctx.strokeStyle = agent.statusColor;
      ctx.lineWidth = 2.5;
      ctx.globalAlpha = pulse;
      ctx.beginPath();
      ctx.ellipse(agent.x, agent.y + 1, 44, 11, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (agent.pose === "working" && !insideElevator) {
      const glowA = Math.floor(tp * 5.2) % 2 === 1 ? 0.28 : 0.14;
      const g = ctx.createRadialGradient(
        agent.x + (agent.facingLeft ? -16 : 16),
        agent.y - 54,
        4,
        agent.x + (agent.facingLeft ? -16 : 16),
        agent.y - 54,
        52
      );
      g.addColorStop(0, `rgba(255, 255, 255, ${glowA})`);
      g.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(agent.x + (agent.facingLeft ? -16 : 16), agent.y - 54, 52, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(agent.x, agent.y - hop);
    ctx.rotate(lean);
    const shouldFlip =
      agent.pose === "working" && agent.isPartner && agent.floor === PENTHOUSE_FLOOR_INDEX
        ? agent.id === "partner-lucas"
        : agent.facingLeft && agent.pose !== "working";
    ctx.scale((shouldFlip ? -1 : 1) * sx, sy);

    const img = agent.spriteKey ? assets.sprites[spriteName] : undefined;
    if (img) {
      const drawW = sprH;
      const drawH = sprH;
      const padBottom = (1 - 0.953) * drawH;
      ctx.drawImage(img, -drawW / 2, -drawH + padBottom, drawW, drawH);
    } else {
      drawProceduralEscapistAgent(ctx, agent, tp);
    }
    ctx.restore();

    if (agent.pose === "thinking" && !insideElevator) {
      this.drawThinkingDots(ctx, agent.x + 36, agent.y - sprH + 14, tp);
    }

    if (agent.pose === "working" && !insideElevator && zoom >= 0.55) {
      const glyphs = [">_", "{}", "()"];
      ctx.font = '700 10px "JetBrains Mono", monospace';
      glyphs.forEach((g, i) => {
        const p = (tp * 0.7 + i * 0.33) % 1;
        const gx = agent.x + (shouldFlip ? -24 : 20) + Math.sin(p * 5 + i) * 10;
        const gy = agent.y - 76 - p * 36;
        const alpha = Math.sin(p * Math.PI) * 0.85;
        ctx.fillStyle =
          i % 2 === 0
            ? `rgba(103, 232, 249, ${alpha.toFixed(2)})`
            : `rgba(110, 231, 183, ${alpha.toFixed(2)})`;
        ctx.fillText(g, gx, gy);
      });
    }

    if (showAgentPills && !insideElevator && (zoom >= 0.56 || agent.isPartner || isSelected)) {
      const pillY = agent.y - sprH - 6 - hop * 0.5;
      const showFull = zoom >= 0.72 || (isSelected && zoom >= 0.55);
      const text = showFull ? `${agent.name} · ${agent.statusText}` : agent.name;
      const deskSpreadX =
        agent.isPartner && agent.floor === PENTHOUSE_FLOOR_INDEX && showFull
          ? agent.id === "partner-tarcisio"
            ? -54
            : 54
          : 0;
      this.drawStatusPill(ctx, agent.x + deskSpreadX, pillY, text, agent.statusColor, isSelected || agent.isPartner);
    }
  }

  private drawThinkingDots(ctx: CanvasRenderingContext2D, cx: number, cy: number, tp: number) {
    const w = 38;
    const h = 19;
    ctx.fillStyle = "rgba(8, 8, 10, 0.94)";
    roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 9.5);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
    ctx.lineWidth = 1;
    ctx.stroke();

    for (let i = 0; i < 3; i++) {
      const b = Math.max(0, Math.sin(tp * 4.5 - i * 0.85));
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.5 + b * 0.5).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(cx - 10 + i * 10, cy - b * 3.5, 2.3 + b * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawStatusPill(
    ctx: CanvasRenderingContext2D,
    cx: number,
    y: number,
    text: string,
    dotColor: string,
    emphasized: boolean
  ) {
    ctx.font = emphasized ? '700 11px "Inter", sans-serif' : '600 10px "Inter", sans-serif';
    const tw = ctx.measureText(text).width;
    const padX = 9;
    const w = tw + padX * 2 + 11;
    const h = 21;
    const x0 = cx - w / 2;
    const y0 = y - h;

    ctx.fillStyle = emphasized ? "rgba(8, 8, 10, 0.94)" : "rgba(8, 8, 10, 0.84)";
    roundRect(ctx, x0, y0, w, h, 10);
    ctx.fill();
    ctx.strokeStyle = emphasized ? dotColor : "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = emphasized ? 1.4 : 1;
    ctx.stroke();

    ctx.fillStyle = dotColor;
    ctx.beginPath();
    ctx.arc(x0 + padX + 2, y0 + h / 2, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x0 + padX + 10, y0 + h / 2 + 0.5);
    ctx.textBaseline = "alphabetic";
  }

  /** World-space hit testing for clicking agents or floors */
  hitTestAgent(worldX: number, worldY: number, agents: AgentEntity[]): AgentEntity | null {
    for (let i = agents.length - 1; i >= 0; i--) {
      const a = agents[i];
      const halfW = a.isPartner ? 46 : 36;
      const h = a.isPartner ? 148 : 122;
      if (worldX >= a.x - halfW && worldX <= a.x + halfW && worldY >= a.y - h && worldY <= a.y + 10) {
        return a;
      }
    }
    return null;
  }

  hitTestFloor(worldX: number, worldY: number): number | null {
    if (worldX < BUILDING_LEFT - 70 || worldX > BUILDING_RIGHT + 20) return null;
    for (const f of FLOORS) {
      if (worldY >= f.topY && worldY <= f.topY + f.height) {
        return f.index;
      }
    }
    return null;
  }
}
