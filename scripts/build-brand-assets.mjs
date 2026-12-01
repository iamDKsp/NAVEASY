#!/usr/bin/env node
/**
 * Generates NavEasy's Teltech-aligned brand assets from Teltech's official symbol PNG:
 * - src/renderer/assets/teltech-symbol.png (256x256 pure-white transparent symbol, trimmed & optically centered)
 * - build/icon.png (512x512 Obsidian rounded tile + Teltech symbol)
 * - build/icon.ico (multi-resolution Windows ICO: 16, 24, 32, 48, 64, 128, 256 px)
 * - Prints a compact 64x64 base64 PNG data URI for standalone remote-relay/web-client.html
 *
 * Usage:
 *   node scripts/build-brand-assets.mjs [--source <path-to-raw-png>]
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const OFFICIAL_SYMBOL_URL =
  'https://manual.teltech.com.br/assets/logo_icone_sem_fundo.png';

const RENDERER_SYMBOL_OUT = path.join(
  ROOT,
  'src',
  'renderer',
  'assets',
  'teltech-symbol.png',
);
const BUILD_ICON_PNG = path.join(ROOT, 'build', 'icon.png');
const BUILD_ICON_ICO = path.join(ROOT, 'build', 'icon.ico');

function parseSourceArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--source' && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
    if (argv[i].startsWith('--source=')) {
      return path.resolve(argv[i].slice('--source='.length));
    }
  }
  return null;
}

/**
 * Wraps multiple PNG buffers (matching sizes array) into a standard multi-image Windows ICO container.
 */
function encodeMultiPngAsIco(entries) {
  const count = entries.length;
  const headerSize = 6 + count * 16;
  const header = Buffer.alloc(headerSize);

  // ICONDIR
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type = ICO
  header.writeUInt16LE(count, 4);

  let offset = headerSize;
  const chunks = [header];

  for (let i = 0; i < count; i += 1) {
    const { size, png } = entries[i];
    const dirOffset = 6 + i * 16;
    const dimByte = size >= 256 ? 0 : size;

    header.writeUInt8(dimByte, dirOffset + 0); // Width
    header.writeUInt8(dimByte, dirOffset + 1); // Height
    header.writeUInt8(0, dirOffset + 2); // Color count
    header.writeUInt8(0, dirOffset + 3); // Reserved
    header.writeUInt16LE(1, dirOffset + 4); // Color planes
    header.writeUInt16LE(32, dirOffset + 6); // Bits per pixel
    header.writeUInt32LE(png.length, dirOffset + 8); // Bytes in resource
    header.writeUInt32LE(offset, dirOffset + 12); // Offset

    offset += png.length;
    chunks.push(png);
  }

  return Buffer.concat(chunks);
}

async function main() {
  if (process.platform !== 'win32') {
    console.error('scripts/build-brand-assets.mjs currently requires Windows (.NET System.Drawing).');
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(RENDERER_SYMBOL_OUT), { recursive: true });
  fs.mkdirSync(path.dirname(BUILD_ICON_PNG), { recursive: true });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naveasy-brand-'));
  try {
    let sourcePath = parseSourceArg(process.argv.slice(2));
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      sourcePath = path.join(tmpDir, 'source-symbol.png');
      console.log(`Downloading official Teltech symbol from ${OFFICIAL_SYMBOL_URL}...`);
      const res = await fetch(OFFICIAL_SYMBOL_URL);
      if (!res.ok) {
        throw new Error(`Failed to fetch official symbol: HTTP ${res.status}`);
      }
      const arr = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(sourcePath, arr);
    }

    const webSymbolPath = path.join(tmpDir, 'web-symbol-64.png');
    const psScriptPath = path.join(tmpDir, 'render-assets.ps1');

    const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

$srcPath = $args[0]
$sym256Out = $args[1]
$sym64Out = $args[2]
$icon512Out = $args[3]
$icoWorkDir = $args[4]

$raw = [System.Drawing.Bitmap]::FromFile($srcPath)
$w = $raw.Width
$h = $raw.Height

# 1. Normalize non-transparent pixels to pure white (#FFFFFF) preserving exact alpha & detect tight bounding box
$clean = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$minX = $w; $minY = $h; $maxX = 0; $maxY = 0

for ($y = 0; $y -lt $h; $y++) {
  for ($x = 0; $x -lt $w; $x++) {
    $px = $raw.GetPixel($x, $y)
    if ($px.A -gt 8) {
      # Preserve exact alpha while removing dark fringe from background removal
      $clean.SetPixel($x, $y, [System.Drawing.Color]::FromArgb($px.A, 255, 255, 255))
      if ($x -lt $minX) { $minX = $x }
      if ($y -lt $minY) { $minY = $y }
      if ($x -gt $maxX) { $maxX = $x }
      if ($y -gt $maxY) { $maxY = $y }
    }
  }
}
$raw.Dispose()

$pad = 4
$cx = [Math]::Max(0, $minX - $pad)
$cy = [Math]::Max(0, $minY - $pad)
$cw = [Math]::Min($w - $cx, ($maxX - $minX + 1) + ($pad * 2))
$ch = [Math]::Min($h - $cy, ($maxY - $minY + 1) + ($pad * 2))
$cropRect = New-Object System.Drawing.Rectangle($cx, $cy, $cw, $ch)
$cropped = $clean.Clone($cropRect, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$clean.Dispose()

function Save-CenteredSymbol([System.Drawing.Bitmap]$sym, [int]$size, [float]$fillRatio, [string]$outPath) {
  $dst = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($dst)
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

  $maxDim = $size * $fillRatio
  $scale = [Math]::Min($maxDim / $sym.Width, $maxDim / $sym.Height)
  $dw = $sym.Width * $scale
  $dh = $sym.Height * $scale
  $dx = ($size - $dw) / 2.0
  $dy = ($size - $dh) / 2.0

  $g.DrawImage($sym, [float]$dx, [float]$dy, [float]$dw, [float]$dh)
  $g.Dispose()
  $dst.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $dst.Dispose()
}

function Save-TileIcon([System.Drawing.Bitmap]$sym, [int]$size, [string]$outPath) {
  $dst = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($dst)
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

  $inset = [Math]::Max(1.0, $size * 0.03)
  $tileW = $size - ($inset * 2)
  $tileH = $size - ($inset * 2)
  $radius = $tileW * 0.22
  $tilePath = New-RoundedRectPath $inset $inset $tileW $tileH $radius

  # Noble Black / Obsidian subtle depth gradient (#16161B -> #050505)
  $rectF = New-Object System.Drawing.RectangleF($inset, $inset, $tileW, $tileH)
  $topColor = [System.Drawing.Color]::FromArgb(255, 22, 22, 27)
  $botColor = [System.Drawing.Color]::FromArgb(255, 5, 5, 5)
  $gradBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rectF, $topColor, $botColor, [System.Drawing.Drawing2D.LinearGradientMode]::Vertical)
  $g.FillPath($gradBrush, $tilePath)
  $gradBrush.Dispose()

  # Crisp architectural inner hairline border clipped strictly inside tile silhouette
  $g.SetClip($tilePath)
  $strokeW = [Math]::Max(1.0, $size * 0.01)
  $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(52, 255, 255, 255), $strokeW)
  $borderInset = $inset + ($strokeW * 0.5)
  $borderPath = New-RoundedRectPath $borderInset $borderInset ($size - $borderInset * 2) ($size - $borderInset * 2) ([Math]::Max(1.0, $radius - ($strokeW * 0.5)))
  $g.DrawPath($borderPen, $borderPath)
  $g.ResetClip()
  $borderPen.Dispose()
  $borderPath.Dispose()
  $tilePath.Dispose()

  # Centered Teltech symbol with clear-space padding (62% of tile height)
  $fillRatio = if ($size -le 24) { 0.68 } else { 0.62 }
  $maxDim = $tileW * $fillRatio
  $scale = [Math]::Min($maxDim / $sym.Width, $maxDim / $sym.Height)
  $dw = $sym.Width * $scale
  $dh = $sym.Height * $scale
  # Subtle optical horizontal nudge (+1.5% right) because the upper T bar extends right and lower tail curves left
  $dx = ($size - $dw) / 2.0 + ($size * 0.008)
  $dy = ($size - $dh) / 2.0

  $g.DrawImage($sym, [float]$dx, [float]$dy, [float]$dw, [float]$dh)
  $g.Dispose()
  $dst.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $dst.Dispose()
}

Save-CenteredSymbol $cropped 256 0.88 $sym256Out
Save-CenteredSymbol $cropped 64 0.88 $sym64Out
Save-TileIcon $cropped 512 $icon512Out

$icoSizes = @(16, 24, 32, 48, 64, 128, 256)
foreach ($s in $icoSizes) {
  Save-TileIcon $cropped $s (Join-Path $icoWorkDir "tile-$s.png")
}

$cropped.Dispose()
Write-Output "OK"
`;

    fs.writeFileSync(psScriptPath, psScript, 'utf8');

    const res = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        psScriptPath,
        sourcePath,
        RENDERER_SYMBOL_OUT,
        webSymbolPath,
        BUILD_ICON_PNG,
        tmpDir,
      ],
      { encoding: 'utf8' },
    );

    if (res.status !== 0) {
      throw new Error(`Asset generation failed:\n${res.stdout}\n${res.stderr}`);
    }

    const icoSizes = [16, 24, 32, 48, 64, 128, 256];
    const entries = icoSizes.map((size) => ({
      size,
      png: fs.readFileSync(path.join(tmpDir, `tile-${size}.png`)),
    }));
    const icoBuf = encodeMultiPngAsIco(entries);
    fs.writeFileSync(BUILD_ICON_ICO, icoBuf);

    const webSymbolBase64 = fs.readFileSync(webSymbolPath).toString('base64');
    console.log(`Generated ${path.relative(ROOT, RENDERER_SYMBOL_OUT)} (${fs.statSync(RENDERER_SYMBOL_OUT).size} bytes)`);
    console.log(`Generated ${path.relative(ROOT, BUILD_ICON_PNG)} (${fs.statSync(BUILD_ICON_PNG).size} bytes)`);
    console.log(`Generated ${path.relative(ROOT, BUILD_ICON_ICO)} (${fs.statSync(BUILD_ICON_ICO).size} bytes)`);
    console.log(`WEB_SYMBOL_DATA_URI=data:image/png;base64,${webSymbolBase64}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
