import { resolveTowerAsset, resolveTowerSprite } from "../assetUrl";
import type { AgentEntity, PetMascotEntity } from "./types";

export interface LoadedAssets {
  logo: HTMLImageElement | null;
  praticLogo: HTMLImageElement | null;
  praticWordmark: HTMLImageElement | null;
  /** Individual 2D fallback sprites (populated when mode === "2d" or if sheet load falls back) */
  sprites: Record<string, HTMLImageElement>;
  /** Lossless 3x2 partner sprite sheets (1536x1024, 512x512 per frame) used by the 3D WebGL engine */
  spriteSheets?: Partial<Record<"tarcisio" | "lucas", HTMLImageElement>>;
  ready: boolean;
}

/** Tile index inside each 3x2 lossless partner sprite sheet (row-major: 0..2 top, 3..5 bottom) */
export const PARTNER_SHEET_COLS = 3;
export const PARTNER_SHEET_ROWS = 2;

export const PARTNER_SHEET_INDEX = {
  parado: 0,
  andando: 1,
  andando_2: 2,
  trabalhando: 3,
  trabalhando_2: 4,
  pensando: 5,
} as const;

export type PartnerPoseKey = keyof typeof PARTNER_SHEET_INDEX;

const SPRITE_NAMES = [
  "tarcisio_parado",
  "tarcisio_andando",
  "tarcisio_andando_2",
  "tarcisio_trabalhando",
  "tarcisio_trabalhando_2",
  "tarcisio_pensando",
  "lucas_parado",
  "lucas_andando",
  "lucas_andando_2",
  "lucas_trabalhando",
  "lucas_trabalhando_2",
  "lucas_pensando",
];

function loadImageDecoded(src: string): Promise<HTMLImageElement | null> {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (typeof img.decode === "function") {
        img.decode().then(() => resolve(img), () => resolve(img));
      } else {
        resolve(img);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function loadWithFallback(primary: string, fallback: string): Promise<HTMLImageElement | null> {
  return (await loadImageDecoded(primary)) ?? (await loadImageDecoded(fallback));
}

export async function loadTowerAssets(mode: "3d" | "2d" = "3d"): Promise<LoadedAssets> {
  if (mode === "3d") {
    const [logo, praticWordmark, tarcisioSheet, lucasSheet] = await Promise.all([
      loadWithFallback(resolveTowerAsset("teltech-logo-3d.webp"), resolveTowerAsset("teltech-logo.png")),
      loadWithFallback(resolveTowerAsset("pratic-wordmark-3d.webp"), resolveTowerAsset("pratic-wordmark.png")),
      loadImageDecoded(resolveTowerSprite("tarcisio_sheet.webp")),
      loadImageDecoded(resolveTowerSprite("lucas_sheet.webp")),
    ]);

    const spriteSheets: Partial<Record<"tarcisio" | "lucas", HTMLImageElement>> = {};
    if (tarcisioSheet) spriteSheets.tarcisio = tarcisioSheet;
    if (lucasSheet) spriteSheets.lucas = lucasSheet;

    // Fallback to individual PNGs only if either sheet failed to load
    const sprites: Record<string, HTMLImageElement> = {};
    if (!tarcisioSheet || !lucasSheet) {
      const needed = SPRITE_NAMES.filter(
        (n) => (!tarcisioSheet && n.startsWith("tarcisio_")) || (!lucasSheet && n.startsWith("lucas_"))
      );
      const loaded = await Promise.all(needed.map((n) => loadImageDecoded(resolveTowerSprite(`${n}.png`))));
      needed.forEach((n, i) => {
        if (loaded[i]) sprites[n] = loaded[i]!;
      });
    }

    return { logo, praticLogo: null, praticWordmark, sprites, spriteSheets, ready: true };
  }

  const sprites: Record<string, HTMLImageElement> = {};
  const [logo, praticLogo, praticWordmark, ...loadedSprites] = await Promise.all([
    loadWithFallback(resolveTowerAsset("teltech-logo-3d.webp"), resolveTowerAsset("teltech-logo.png")),
    loadWithFallback(resolveTowerAsset("pratic-logo-hud.webp"), resolveTowerAsset("pratic-logo.png")),
    loadWithFallback(resolveTowerAsset("pratic-wordmark-3d.webp"), resolveTowerAsset("pratic-wordmark.png")),
    ...SPRITE_NAMES.map((n) => loadImageDecoded(resolveTowerSprite(`${n}.png`))),
  ]);

  SPRITE_NAMES.forEach((n, idx) => {
    const img = loadedSprites[idx];
    if (img) sprites[n] = img;
  });

  return { logo, praticLogo, praticWordmark, sprites, ready: true };
}

/**
 * Shared 2D Escapists-2 character drawer — used by both the 2D TowerRenderer
 * AND the 3D HD-2D Billboard Sprite engine so characters stay 100% consistent!
 */
export function drawProceduralEscapistAgent(
  ctx: CanvasRenderingContext2D,
  agent: AgentEntity,
  tp: number
) {
  const app = agent.appearance ?? {
    skin: "#D9A87E",
    hair: "#1F2937",
    hairStyle: "spiky" as const,
    outfit: "#1E293B",
    accent: "#38BDF8",
  };
  const walkSwing = agent.pose === "walk" ? Math.sin(tp * Math.PI * 4.4) * 7 : 0;

  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  ctx.fillStyle = "#111827";
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = 5;
  roundRect(ctx, -18, -32 + Math.max(0, walkSwing), 15, 30, 4);
  ctx.fill();
  ctx.stroke();
  roundRect(ctx, 3, -32 + Math.max(0, -walkSwing), 15, 30, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = app.outfit;
  roundRect(ctx, -24, -68, 48, 39, 6);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = app.accent;
  ctx.globalAlpha = 0.55;
  ctx.fillRect(-19, -64, 5, 30);
  ctx.globalAlpha = 1;

  const armY = agent.pose === "working" ? -52 + (Math.floor(tp * 5.2) % 2) * 3 : -60;
  ctx.fillStyle = app.outfit;
  roundRect(ctx, -33, armY, 12, 24, 4);
  ctx.fill();
  ctx.stroke();
  roundRect(ctx, 21, armY - (agent.pose === "thinking" ? 14 : 0), 12, 24, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = app.skin;
  roundRect(ctx, -32, armY + 18, 10, 10, 3);
  ctx.fill();
  ctx.stroke();
  roundRect(ctx, 22, armY + 18 - (agent.pose === "thinking" ? 14 : 0), 10, 10, 3);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = app.skin;
  ctx.beginPath();
  ctx.moveTo(-28, -108);
  ctx.lineTo(28, -108);
  ctx.lineTo(28, -76);
  ctx.lineTo(22, -76);
  ctx.lineTo(22, -67);
  ctx.lineTo(-22, -67);
  ctx.lineTo(-22, -76);
  ctx.lineTo(-28, -76);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = app.hair;
  ctx.beginPath();
  if (app.hairStyle === "curly") {
    for (let i = -24; i <= 24; i += 12) {
      ctx.arc(i, -112, 12, 0, Math.PI * 2);
    }
    ctx.arc(-18, -120, 11, 0, Math.PI * 2);
    ctx.arc(0, -123, 12, 0, Math.PI * 2);
    ctx.arc(18, -120, 11, 0, Math.PI * 2);
  } else {
    roundRect(ctx, -31, -122, 62, 20, 9);
  }
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-26, -120);
  ctx.lineTo(-10, -124);
  ctx.stroke();

  ctx.fillStyle = "#090b10";
  roundRect(ctx, -13, -94, 7, 15, 3.5);
  ctx.fill();
  roundRect(ctx, 6, -94, 7, 15, 3.5);
  ctx.fill();

  // Sector-themed 2D character accessories!
  if (app.accessory === "pet_apron") {
    ctx.fillStyle = "#10b981";
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 3.5;
    roundRect(ctx, -16, -60, 32, 28, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ecfdf5";
    ctx.beginPath();
    ctx.arc(0, -45, 4.5, 0, Math.PI * 2);
    ctx.arc(-5, -51, 2.1, 0, Math.PI * 2);
    ctx.arc(0, -53, 2.1, 0, Math.PI * 2);
    ctx.arc(5, -51, 2.1, 0, Math.PI * 2);
    ctx.fill();
  } else if (app.accessory === "adega_apron") {
    ctx.fillStyle = "#92400e";
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 3.5;
    roundRect(ctx, -17, -56, 34, 24, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fbbf24";
    ctx.fillRect(-13, -51, 26, 4);
  } else if (app.accessory === "retail_badge") {
    ctx.strokeStyle = "#e879f9";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-7, -67);
    ctx.lineTo(0, -52);
    ctx.lineTo(7, -67);
    ctx.stroke();
    ctx.fillStyle = "#f5f3ff";
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 2.5;
    roundRect(ctx, -6, -53, 12, 14, 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#a855f7";
    ctx.fillRect(-4, -50, 8, 4);
  }

  if (app.glasses) {
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 2;
    ctx.strokeRect(-18, -96, 15, 18);
    ctx.strokeRect(3, -96, 15, 18);
    ctx.beginPath();
    ctx.moveTo(-3, -88);
    ctx.lineTo(3, -88);
    ctx.stroke();
  }

  if (app.accessory === "shark_visor") {
    ctx.fillStyle = "rgba(34, 211, 238, 0.72)";
    ctx.strokeStyle = "#083344";
    ctx.lineWidth = 2.5;
    roundRect(ctx, -23, -97, 46, 14, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ecfeff";
    ctx.fillRect(-17, -94, 16, 3);
  }

  if (agent.pose === "working") {
    ctx.fillStyle = "#334155";
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 4;
    roundRect(ctx, -16, -46, 38, 22, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = app.accent;
    ctx.fillRect(-10, -40, 26, 10);
  }
}

/** Draws Bolinha, the adorable animated 2D Escapists-2-style puppy mascot roaming PRATIC PET! */
export function drawPetMascot2D(ctx: CanvasRenderingContext2D, pet: PetMascotEntity, time: number) {
  const trot = pet.state === "trot" ? Math.sin(time * 16) * 5 : 0;
  const wag = Math.sin(time * (pet.state === "happy" ? 18 : 10)) * 0.45;

  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = 5;

  ctx.save();
  ctx.translate(-22, -26);
  ctx.rotate(-0.6 + wag);
  ctx.fillStyle = "#d97706";
  roundRect(ctx, -14, -5, 16, 9, 4);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = "#fde68a";
  roundRect(ctx, -19, -15 + Math.max(0, trot), 11, 14, 4);
  ctx.fill();
  ctx.stroke();
  roundRect(ctx, 8, -15 + Math.max(0, -trot), 11, 14, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#f59e0b";
  roundRect(ctx, -24, -36, 46, 26, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#10b981";
  roundRect(ctx, 10, -37, 14, 20, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#fde047";
  ctx.beginPath();
  ctx.arc(20, -24, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#fbbf24";
  roundRect(ctx, 8, -60, 32, 28, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#b45309";
  roundRect(ctx, 5, -56, 12, 18, 5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#090b10";
  roundRect(ctx, 21, -52, 5, 8, 2.5);
  ctx.fill();
  roundRect(ctx, 31, -52, 5, 8, 2.5);
  ctx.fill();
  ctx.fillStyle = "#1c1917";
  roundRect(ctx, 35, -45, 7, 5, 2);
  ctx.fill();
  if (pet.state !== "sit") {
    ctx.fillStyle = "#fb7185";
    roundRect(ctx, 29, -39, 6, 7, 3);
    ctx.fill();
  }
}

export function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
