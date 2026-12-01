import '@fontsource/montserrat/latin-700.css';
import '@fontsource/montserrat/latin-800.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/latin-600.css';
import type { AppTheme, SplashConfig } from '@shared/types';

interface ChimeController {
  fadeOut: () => void;
}

const DEFAULT_CONFIG: SplashConfig = {
  version: '0.1.0',
  soundEnabled: true,
  mode: 'startup',
  theme: 'dark',
  autoPlay: false,
};

const ANIMATION_DURATION_MS = 2350;
const REDUCED_DURATION_MS = 680;
const IMPACT_TIME_S = 0.88;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const range = (t: number, a: number, b: number): number =>
  clamp01((t - a) / (b - a));
const easeOutExpo = (x: number): number =>
  x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
const easeOutCubic = (x: number): number => 1 - Math.pow(1 - x, 3);
const easeInOutCubic = (x: number): number =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const easeOutBack = (x: number): number => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

function applySplashTheme(theme: AppTheme): void {
  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
}

/**
 * Procedural Web Audio API Motion Sting ("Kinetic Forging"):
 * Sub-bass kinetic riser -> titanium blade lock transient -> warm Cmaj9 precision chord.
 * Zero audio files, graceful no-op if audio output is unavailable.
 */
function playKineticSting(): ChimeController | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.125, now + 0.06);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 2.15);
    master.connect(ctx.destination);

    // 1. Subtle low-pass sub-bass convergence swell
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(54, now);
    sub.frequency.exponentialRampToValueAtTime(116, now + IMPACT_TIME_S);
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.28, now + IMPACT_TIME_S * 0.85);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + IMPACT_TIME_S + 0.24);
    sub.connect(subGain);
    subGain.connect(master);
    sub.start(now);
    sub.stop(now + IMPACT_TIME_S + 0.28);

    // 2. Crisp titanium precision click at blade lock
    const clickOsc = ctx.createOscillator();
    const clickGain = ctx.createGain();
    clickOsc.type = 'triangle';
    clickOsc.frequency.setValueAtTime(1460, now + IMPACT_TIME_S);
    clickOsc.frequency.exponentialRampToValueAtTime(320, now + IMPACT_TIME_S + 0.085);
    clickGain.gain.setValueAtTime(0.0001, now + IMPACT_TIME_S);
    clickGain.gain.linearRampToValueAtTime(0.24, now + IMPACT_TIME_S + 0.008);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + IMPACT_TIME_S + 0.11);
    clickOsc.connect(clickGain);
    clickGain.connect(master);
    clickOsc.start(now + IMPACT_TIME_S);
    clickOsc.stop(now + IMPACT_TIME_S + 0.13);

    // 3. Crystalline Teltech Cmaj9 harmonic chord at ignition
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2200, now + IMPACT_TIME_S);
    filter.frequency.exponentialRampToValueAtTime(740, now + IMPACT_TIME_S + 1.15);
    filter.connect(master);

    const notes: Array<{ freq: number; delay: number; gain: number }> = [
      { freq: 523.25, delay: 0.0, gain: 0.34 },
      { freq: 783.99, delay: 0.055, gain: 0.24 },
      { freq: 987.77, delay: 0.11, gain: 0.16 },
      { freq: 1174.66, delay: 0.16, gain: 0.12 },
    ];

    for (const note of notes) {
      const start = now + IMPACT_TIME_S + note.delay;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, start);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(note.gain, start + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.95);

      osc.connect(g);
      g.connect(filter);
      osc.start(start);
      osc.stop(start + 1.0);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 2400);

    return {
      fadeOut: () => {
        try {
          if (ctx.state === 'closed') return;
          const t = ctx.currentTime;
          master.gain.cancelScheduledValues(t);
          master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), t);
          master.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
          window.setTimeout(() => {
            void ctx.close().catch(() => {});
          }, 110);
        } catch {
          // Ignore teardown audio errors
        }
      },
    };
  } catch {
    return null;
  }
}

interface AmbientParticle {
  angle: number;
  dist: number;
  speed: number;
  size: number;
  alpha: number;
  twinkle: number;
}

interface ImpactSpark {
  angle: number;
  maxDist: number;
  size: number;
  accent: boolean;
}

function createKineticRenderer() {
  const canvas = document.getElementById('fx-canvas') as HTMLCanvasElement | null;
  const ctx = canvas?.getContext('2d') ?? null;

  const logoWrap = document.getElementById('logo-wrap');
  const blade1Group = document.getElementById('blade-1-group');
  const blade2Group = document.getElementById('blade-2-group');
  const blade1Fill = document.getElementById('blade-1-fill');
  const blade2Fill = document.getElementById('blade-2-fill');
  const blade1Stroke = document.getElementById(
    'blade-1-stroke',
  ) as SVGPathElement | null;
  const blade2Stroke = document.getElementById(
    'blade-2-stroke',
  ) as SVGPathElement | null;
  const sheenGroup = document.getElementById('sheen-group');
  const sheenBar = document.getElementById('sheen-bar');

  const lockupDivider = document.getElementById('lockup-divider');
  const wordmarkWrap = document.getElementById('wordmark-wrap');
  const wordmarkRule = document.getElementById('wordmark-rule');
  const wordmarkSub = document.getElementById('wordmark-sub');
  const letterGlyphs = Array.from(
    document.querySelectorAll<HTMLElement>('.letter-glyph'),
  );

  const hudTl = document.getElementById('hud-tl');
  const hudTr = document.getElementById('hud-tr');
  const hudBl = document.getElementById('hud-bl');
  const hudBr = document.getElementById('hud-br');

  const len1 = blade1Stroke ? blade1Stroke.getTotalLength() : 600;
  const len2 = blade2Stroke ? blade2Stroke.getTotalLength() : 650;
  if (blade1Stroke) blade1Stroke.style.strokeDasharray = `${len1}`;
  if (blade2Stroke) blade2Stroke.style.strokeDasharray = `${len2}`;

  // Deterministic seeded pseudo-random so every launch feels intentional & balanced
  let seed = 4219;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const ambientParticles: AmbientParticle[] = Array.from({ length: 72 }, (_, i) => {
    const angle = (i / 72) * Math.PI * 2 + (rand() - 0.5) * 0.24;
    return {
      angle,
      dist: 95 + rand() * 210,
      speed: 0.72 + rand() * 0.55,
      size: 0.85 + rand() * 1.4,
      alpha: 0.26 + rand() * 0.62,
      twinkle: rand() * Math.PI * 2,
    };
  });

  const impactSparks: ImpactSpark[] = Array.from({ length: 26 }, (_, i) => {
    const aligned = i < 12;
    const baseAngle = aligned
      ? (i % 2 === 0 ? -0.68 : Math.PI - 0.68) + (rand() - 0.5) * 0.34
      : (i / 26) * Math.PI * 2 + rand() * 0.22;
    return {
      angle: baseAngle,
      maxDist: aligned ? 68 + rand() * 84 : 44 + rand() * 60,
      size: 1.05 + rand() * 1.45,
      accent: i === 2 || i === 9 || i === 17 || i === 23,
    };
  });

  const syncThemeSvgStyles = (): boolean => {
    const isLight = document.documentElement.dataset.theme === 'light';
    const ink = isLight ? '#09090c' : '#ffffff';
    const strokeInk = isLight ? '#18181b' : '#ffffff';

    blade1Fill?.setAttribute('fill', ink);
    blade2Fill?.setAttribute('fill', ink);
    blade1Stroke?.setAttribute('stroke', strokeInk);
    blade2Stroke?.setAttribute('stroke', strokeInk);

    // Crisp architectural wireframe without muddy blur in Light Mode; subtle glow in Dark Mode
    if (blade1Stroke && blade2Stroke) {
      if (isLight) {
        blade1Stroke.removeAttribute('filter');
        blade2Stroke.removeAttribute('filter');
        blade1Stroke.setAttribute('stroke-width', '2.35');
        blade2Stroke.setAttribute('stroke-width', '2.35');
      } else {
        blade1Stroke.setAttribute('filter', 'url(#wire-glow)');
        blade2Stroke.setAttribute('filter', 'url(#wire-glow)');
        blade1Stroke.setAttribute('stroke-width', '2.55');
        blade2Stroke.setAttribute('stroke-width', '2.55');
      }
    }

    sheenBar?.setAttribute(
      'fill',
      isLight ? 'url(#titanium-sheen)' : 'url(#chrome-sheen)',
    );
    return isLight;
  };

  let canvasW = 484;
  let canvasH = 256;

  const resizeCanvas = (): void => {
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasW = Math.max(1, rect.width || 484);
    canvasH = Math.max(1, rect.height || 256);
    canvas.width = Math.round(canvasW * dpr);
    canvas.height = Math.round(canvasH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const renderWordmark = (p: number): void => {
    const wEase = easeOutExpo(range(p, 0, 0.72));
    if (wordmarkWrap) {
      wordmarkWrap.style.width = `${Math.round(wEase * 192)}px`;
      wordmarkWrap.style.opacity = `${clamp01(p * 3.5)}`;
    }

    const divEase = easeOutCubic(range(p, 0, 0.55));
    if (lockupDivider) {
      lockupDivider.style.height = `${Math.round(divEase * 58)}px`;
      lockupDivider.style.margin = `0 ${Math.round(divEase * 18)}px`;
      lockupDivider.style.opacity = `${divEase}`;
    }

    letterGlyphs.forEach((el, idx) => {
      const lp = easeOutExpo(range(p, idx * 0.05, 0.46 + idx * 0.05));
      el.style.transform = `translateY(${((1 - lp) * 112).toFixed(1)}%)`;
      el.style.opacity = `${clamp01(lp * 1.4)}`;
    });

    if (wordmarkRule) {
      wordmarkRule.style.width = `${(easeOutExpo(range(p, 0.25, 0.8)) * 100).toFixed(1)}%`;
    }

    if (wordmarkSub) {
      const subP = easeOutCubic(range(p, 0.35, 0.95));
      wordmarkSub.style.opacity = `${subP}`;
      wordmarkSub.style.transform = `translateY(${((1 - subP) * 6).toFixed(1)}px)`;
      wordmarkSub.style.letterSpacing = `${(0.34 - subP * 0.11).toFixed(3)}em`;
    }
  };

  const renderFrame = (tSec: number): void => {
    const isLight = syncThemeSvgStyles();
    const W = canvasW;
    const H = canvasH;
    const cx = W / 2;
    const cy = H / 2;
    const rgb = isLight ? '12,12,18' : '255,255,255';
    const durS = ANIMATION_DURATION_MS / 1000;

    if (ctx) {
      ctx.clearRect(0, 0, W, H);

      // 1. Studio lighting halo (Dark: center light bloom | Light: architectural platinum rim framing)
      const spotP = easeOutCubic(range(tSec, 0.0, 0.85));
      if (isLight) {
        const lightHalo = ctx.createRadialGradient(
          cx,
          cy,
          24,
          cx,
          cy,
          Math.max(W, H) * 0.64,
        );
        lightHalo.addColorStop(0, `rgba(255, 255, 255, ${0.42 * spotP})`);
        lightHalo.addColorStop(0.68, 'rgba(244, 244, 247, 0)');
        lightHalo.addColorStop(1, `rgba(12, 12, 20, ${0.055 * spotP})`);
        ctx.fillStyle = lightHalo;
        ctx.fillRect(0, 0, W, H);
      } else {
        const darkHalo = ctx.createRadialGradient(
          cx,
          cy * 0.72,
          8,
          cx,
          cy,
          Math.max(W, H) * 0.65,
        );
        darkHalo.addColorStop(0, `rgba(255, 255, 255, ${0.08 * spotP})`);
        darkHalo.addColorStop(0.55, `rgba(255, 255, 255, ${0.02 * spotP})`);
        darkHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = darkHalo;
        ctx.fillRect(0, 0, W, H);
      }

      // 2. Architectural precision coordinate grid
      const gridAlpha =
        range(tSec, 0.0, 0.3) *
        (1 - range(tSec, durS * 0.56, durS * 0.92) * 0.58) *
        (isLight ? 0.058 : 0.068);
      if (gridAlpha > 0.002) {
        ctx.save();
        ctx.strokeStyle = `rgba(${rgb}, ${gridAlpha})`;
        ctx.lineWidth = 1;
        const step = 36;
        const ox = cx % step;
        const oy = cy % step;
        ctx.beginPath();
        for (let x = ox; x < W; x += step) {
          ctx.moveTo(x + 0.5, 0);
          ctx.lineTo(x + 0.5, H);
        }
        for (let y = oy; y < H; y += step) {
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(W, y + 0.5);
        }
        ctx.stroke();

        // Center precision crosshair
        ctx.strokeStyle = `rgba(${rgb}, ${gridAlpha * 2.4})`;
        ctx.beginPath();
        ctx.moveTo(cx - 10, cy);
        ctx.lineTo(cx + 10, cy);
        ctx.moveTo(cx, cy - 10);
        ctx.lineTo(cx, cy + 10);
        ctx.stroke();
        ctx.restore();
      }

      // 3. Corner viewfinder brackets
      const bracketP = easeOutExpo(range(tSec, 0.06, 0.48));
      const bAlpha = bracketP * (isLight ? 0.28 : 0.22);
      if (bAlpha > 0.01) {
        const inset = 12 + (1 - bracketP) * 14;
        const blen = 11;
        ctx.save();
        ctx.strokeStyle = `rgba(${rgb}, ${bAlpha})`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(inset, inset + blen);
        ctx.lineTo(inset, inset);
        ctx.lineTo(inset + blen, inset);

        ctx.moveTo(W - inset - blen, inset);
        ctx.lineTo(W - inset, inset);
        ctx.lineTo(W - inset, inset + blen);

        ctx.moveTo(inset, H - inset - blen);
        ctx.lineTo(inset, H - inset);
        ctx.lineTo(inset + blen, H - inset);

        ctx.moveTo(W - inset - blen, H - inset);
        ctx.lineTo(W - inset, H - inset);
        ctx.lineTo(W - inset, H - inset - blen);
        ctx.stroke();
        ctx.restore();
      }

      // 4. Converging vortex particles -> calm drift after impact
      const convP = easeInOutCubic(range(tSec, 0.0, IMPACT_TIME_S));
      const settleFade = 1 - range(tSec, IMPACT_TIME_S, IMPACT_TIME_S + 0.5) * 0.52;
      ctx.save();
      for (const p of ambientParticles) {
        const spiral = p.angle + convP * 1.15 * p.speed + tSec * 0.08;
        const curDist =
          tSec < IMPACT_TIME_S
            ? p.dist * (1 - convP * 0.88)
            : p.dist * 0.12 +
              easeOutCubic(range(tSec, IMPACT_TIME_S, durS)) * p.dist * 0.72;
        const px = cx + Math.cos(spiral) * curDist;
        const py = cy + Math.sin(spiral) * curDist * 0.72;
        const a =
          p.alpha *
          settleFade *
          (0.48 + 0.52 * Math.sin(tSec * 4.2 + p.twinkle));
        ctx.fillStyle = `rgba(${rgb}, ${a * (isLight ? 0.62 : 0.85)})`;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 5. Diagonal 42-degree precision laser slash across blade seam
      const lockupShift = easeOutExpo(range(tSec, 1.18, 1.82));
      const emblemX = cx - lockupShift * 106;

      const slashP = range(tSec, 0.72, 1.1);
      if (slashP > 0 && slashP < 1) {
        const alpha = Math.sin(slashP * Math.PI) * (isLight ? 0.92 : 0.86);
        const len = 112 * easeOutExpo(slashP);
        ctx.save();
        ctx.translate(emblemX, cy + 3);
        ctx.rotate(-0.72);
        const g = ctx.createLinearGradient(-len, 0, len, 0);
        g.addColorStop(0, `rgba(${rgb}, 0)`);
        g.addColorStop(0.5, `rgba(${rgb}, ${alpha})`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.strokeStyle = g;
        ctx.lineWidth = isLight ? 2.2 : 1.6;
        ctx.beginPath();
        ctx.moveTo(-len, 0);
        ctx.lineTo(len, 0);
        ctx.stroke();

        // Crisp white specular core glint on Light Mode slash
        if (isLight) {
          const core = ctx.createLinearGradient(-len * 0.7, 0, len * 0.7, 0);
          core.addColorStop(0, 'rgba(255,255,255,0)');
          core.addColorStop(0.5, `rgba(255,255,255,${alpha * 0.9})`);
          core.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.strokeStyle = core;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(-len * 0.7, 0);
          ctx.lineTo(len * 0.7, 0);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 6. Concentric precision shockwave rings + micro-sparks at blade lock
      const ringP = range(tSec, IMPACT_TIME_S, IMPACT_TIME_S + 0.58);
      if (ringP > 0 && ringP < 1) {
        const e = easeOutExpo(ringP);
        const alpha = (1 - ringP) * (isLight ? 0.34 : 0.42);
        ctx.save();
        ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
        ctx.lineWidth = 1.5 * (1 - ringP * 0.55);
        ctx.beginPath();
        ctx.arc(emblemX, cy, 16 + e * 92, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(${rgb}, ${alpha * 0.55})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(emblemX, cy, 8 + e * 58, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      const sparkP = range(tSec, IMPACT_TIME_S, IMPACT_TIME_S + 0.52);
      if (sparkP > 0 && sparkP < 1) {
        const e = easeOutExpo(sparkP);
        const alpha = (1 - sparkP) * (isLight ? 0.74 : 0.85);
        ctx.save();
        for (const sp of impactSparks) {
          const r = e * sp.maxDist;
          const px = emblemX + Math.cos(sp.angle) * r;
          const py = cy + Math.sin(sp.angle) * r;
          ctx.fillStyle =
            isLight && sp.accent
              ? `rgba(16, 185, 129, ${alpha})`
              : `rgba(${rgb}, ${alpha})`;
          ctx.beginPath();
          ctx.arc(px, py, sp.size * (1 - sparkP * 0.48), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 7. HUD fade-in
    const hudFade = range(tSec, 0.12, 0.44);
    if (hudTl) hudTl.style.opacity = `${hudFade}`;
    if (hudTr) hudTr.style.opacity = `${hudFade}`;
    if (hudBl) hudBl.style.opacity = `${hudFade}`;
    if (hudBr) hudBr.style.opacity = `${range(tSec, 1.15, 1.75)}`;

    // 8. Dual-blade wireframe laser draw + counter-diagonal assembly + solid ignition
    const draw1 = easeOutCubic(range(tSec, 0.2, 0.84));
    const draw2 = easeOutCubic(range(tSec, 0.28, 0.9));
    const assemble = easeOutBack(range(tSec, 0.26, 0.9));
    const fillSnap = easeOutExpo(range(tSec, IMPACT_TIME_S - 0.02, IMPACT_TIME_S + 0.18));
    const strokeFade = 1 - range(tSec, IMPACT_TIME_S + 0.04, IMPACT_TIME_S + 0.28);

    const bladeOff = (1 - assemble) * 24;
    if (logoWrap) {
      logoWrap.style.opacity = `${clamp01(range(tSec, 0.16, 0.28))}`;
      const scale =
        0.86 +
        easeOutExpo(range(tSec, 0.2, 0.96)) * 0.14 -
        easeOutCubic(range(tSec, 1.18, 1.82)) * 0.12;
      logoWrap.style.transform = `scale(${scale.toFixed(4)})`;
    }

    if (blade1Group) {
      blade1Group.style.transform = `translate(${(-bladeOff).toFixed(1)}px, ${(-bladeOff * 0.75).toFixed(1)}px)`;
    }
    if (blade2Group) {
      blade2Group.style.transform = `translate(${bladeOff.toFixed(1)}px, ${(bladeOff * 0.75).toFixed(1)}px)`;
    }

    if (blade1Stroke) {
      blade1Stroke.style.strokeDashoffset = `${(len1 * (1 - draw1)).toFixed(1)}`;
      blade1Stroke.style.opacity = `${strokeFade}`;
    }
    if (blade2Stroke) {
      blade2Stroke.style.strokeDashoffset = `${(len2 * (1 - draw2)).toFixed(1)}`;
      blade2Stroke.style.opacity = `${strokeFade}`;
    }

    blade1Fill?.setAttribute('fill-opacity', `${fillSnap.toFixed(3)}`);
    blade2Fill?.setAttribute('fill-opacity', `${fillSnap.toFixed(3)}`);

    // 9. Specular metallic light sweep across solid blades
    const sheenP = range(tSec, IMPACT_TIME_S + 0.08, IMPACT_TIME_S + 0.66);
    if (sheenGroup && sheenBar) {
      if (sheenP > 0 && sheenP < 1) {
        const peak = isLight ? 1 : 0.95;
        sheenGroup.setAttribute(
          'opacity',
          `${(Math.sin(sheenP * Math.PI) * peak).toFixed(3)}`,
        );
        sheenBar.setAttribute(
          'x',
          `${(-230 + easeInOutCubic(sheenP) * 495).toFixed(1)}`,
        );
      } else {
        sheenGroup.setAttribute('opacity', '0');
      }
    }

    // 10. Split-lockup & masked typography reveal
    renderWordmark(range(tSec, 1.18, 2.08));
  };

  return { resizeCanvas, renderFrame };
}

async function bootstrapSplash(): Promise<void> {
  const stageEl = document.getElementById('splash-stage');
  const versionEl = document.getElementById('splash-version');
  const statusEl = document.getElementById('boot-status');
  const progressEl = document.getElementById('progress-fill');

  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const renderer = createKineticRenderer();

  let config: SplashConfig = { ...DEFAULT_CONFIG };
  let configReady = false;
  let playRequested = false;
  let mainReady = !window.naveasySplash;
  let playbackStarted = false;
  let minElapsed = false;
  let skipped = false;
  let exitStarted = false;
  let chime: ChimeController | null = null;
  let progressRafId = 0;

  const setProgress = (pct: number, statusText?: string) => {
    if (progressEl) {
      progressEl.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
    }
    if (statusText && statusEl) {
      statusEl.textContent = statusText;
    }
  };

  const triggerExit = (fast: boolean) => {
    if (exitStarted) return;
    exitStarted = true;
    window.cancelAnimationFrame(progressRafId);
    renderer.renderFrame(ANIMATION_DURATION_MS / 1000);
    setProgress(100, 'Pronto');
    if (fast) {
      chime?.fadeOut();
      stageEl?.classList.add('exiting-fast');
    }
    stageEl?.classList.add('exiting');

    const exitDurationMs = fast ? 130 : 220;
    window.setTimeout(() => {
      void window.naveasySplash?.notifyFinished().catch(() => {});
    }, exitDurationMs);
  };

  const maybeFinish = () => {
    if (exitStarted || !playbackStarted) return;
    if (skipped && mainReady) {
      triggerExit(true);
      return;
    }
    if (minElapsed && mainReady) {
      triggerExit(false);
    }
  };

  const tryStartPlayback = () => {
    if (playbackStarted || !playRequested || !configReady) return;
    playbackStarted = true;

    const minDurationMs = reducedMotion
      ? REDUCED_DURATION_MS
      : ANIMATION_DURATION_MS;

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (exitStarted) return;
        renderer.resizeCanvas();
        stageEl?.classList.add('is-playing');

        if (config.soundEnabled && !reducedMotion) {
          chime = playKineticSting();
        }

        const startedAt = performance.now();
        const tickFrame = (now: number) => {
          if (exitStarted) return;
          const elapsedMs = now - startedAt;
          const rawRatio = Math.min(1, elapsedMs / minDurationMs);
          const eased = 1 - Math.pow(1 - rawRatio, 2.2);
          const targetPct = mainReady
            ? eased * 100
            : Math.min(92, eased * 94);

          const animTimeSec = reducedMotion
            ? ANIMATION_DURATION_MS / 1000
            : Math.min(ANIMATION_DURATION_MS / 1000, elapsedMs / 1000);
          renderer.renderFrame(animTimeSec);

          const label =
            rawRatio >= 0.86 && mainReady
              ? 'Pronto'
              : rawRatio >= 0.45
                ? 'Preparando abas...'
                : 'Iniciando...';
          setProgress(targetPct, label);

          if (rawRatio >= 1) {
            minElapsed = true;
            maybeFinish();
            return;
          }
          progressRafId = window.requestAnimationFrame(tickFrame);
        };

        progressRafId = window.requestAnimationFrame(tickFrame);

        window.setTimeout(() => {
          minElapsed = true;
          maybeFinish();
        }, minDurationMs + 120);

        window.setTimeout(() => {
          mainReady = true;
          minElapsed = true;
          maybeFinish();
        }, 4200);
      });
    });
  };

  // Subscribe BEFORE calling getConfig() so no IPC event is missed
  const unsubPlay = window.naveasySplash?.onPlay(() => {
    playRequested = true;
    tryStartPlayback();
  });

  const unsubMainReady = window.naveasySplash?.onMainReady(() => {
    mainReady = true;
    maybeFinish();
  });

  try {
    const fetched = await window.naveasySplash?.getConfig();
    if (fetched) {
      config = fetched;
      applySplashTheme(fetched.theme);
      if (fetched.mode === 'preview') {
        mainReady = true;
      }
      if (fetched.autoPlay) {
        playRequested = true;
      }
    }
  } catch {
    applySplashTheme(DEFAULT_CONFIG.theme);
  }

  configReady = true;
  if (versionEl) {
    versionEl.textContent = `v${config.version}`;
  }
  renderer.resizeCanvas();
  renderer.renderFrame(0);
  tryStartPlayback();

  // Safety fallback if running outside Electron or onPlay arrived early
  window.setTimeout(() => {
    playRequested = true;
    tryStartPlayback();
  }, 420);

  const requestSkip = () => {
    if (skipped || exitStarted) return;
    skipped = true;
    if (!playbackStarted) {
      playbackStarted = true;
      stageEl?.classList.add('is-playing');
    }
    if (mainReady) {
      triggerExit(true);
    } else {
      window.setTimeout(() => {
        mainReady = true;
        triggerExit(true);
      }, 200);
    }
  };

  stageEl?.addEventListener('click', requestSkip);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      requestSkip();
    }
  });

  window.addEventListener('beforeunload', () => {
    window.cancelAnimationFrame(progressRafId);
    chime?.fadeOut();
    unsubPlay?.();
    unsubMainReady?.();
  });
}

void bootstrapSplash();
