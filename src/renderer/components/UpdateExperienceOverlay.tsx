import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, RotateCw, X } from 'lucide-react';
import type { AppTheme, AppUpdateState } from '@shared/types';

const TELTECH_BLADE_1 =
  'M 12.0 10.0 L 188.8 10.4 L 165.2 36.0 L 154.0 40.4 L 137.6 48.8 L 126.0 56.4 L 113.6 66.4 L 100.0 79.6 L 91.2 89.6 L 79.2 106.4 L 73.6 116.4 L 72.8 116.4 L 49.2 97.6 L 58.8 82.4 L 70.8 67.2 L 83.6 54.0 L 102.4 38.8 L 38.4 38.4 L 14.4 14.0 L 11.2 10.4 Z';
const TELTECH_BLADE_2 =
  'M 157.6 56.8 L 174.0 78.0 L 161.6 85.2 L 148.4 94.4 L 128.8 112.0 L 120.0 122.4 L 111.6 134.4 L 98.0 159.2 L 98.4 160.4 L 105.2 154.8 L 121.2 145.2 L 131.2 140.8 L 144.4 136.4 L 138.8 164.4 L 117.6 175.6 L 98.0 190.4 L 81.6 206.8 L 63.6 230.0 L 64.4 199.2 L 68.0 175.6 L 75.2 150.8 L 85.6 127.2 L 93.6 113.6 L 99.6 105.2 L 110.4 92.4 L 119.2 83.6 L 131.2 73.2 L 140.0 66.8 Z';

const RING_RADIUS = 68;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS; // ~427.26

export type UpdateExperiencePhase = 'popup' | 'animating';

interface UpdateExperienceOverlayProps {
  updateState: AppUpdateState;
  theme: AppTheme;
  soundEnabled: boolean;
  phase: UpdateExperiencePhase;
  reminderCount: number;
  isReturning: boolean;
  onSnooze: () => void;
  onStartUpdate: () => void;
  onInstallAndRestart: () => Promise<boolean>;
  onRetry: () => void;
}

interface OrbitalParticle {
  angle: number;
  dist: number;
  speed: number;
  inward: number;
  size: number;
  alpha: number;
  emerald: boolean;
}

interface Shockwave {
  r: number;
  maxR: number;
  alpha: number;
  emerald: boolean;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  size: number;
  emerald: boolean;
}

function formatMegabytes(bytes: number | null | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2).replace('.', ',')} GB`;
  }
  return `${mb.toFixed(1).replace('.', ',')} MB`;
}

function formatSpeed(bytesPerSec: number | null | undefined): string | null {
  if (
    typeof bytesPerSec !== 'number' ||
    !Number.isFinite(bytesPerSec) ||
    bytesPerSec <= 0
  ) {
    return null;
  }
  const mbps = bytesPerSec / (1024 * 1024);
  if (mbps < 0.1) {
    const kbps = Math.max(1, Math.round(bytesPerSec / 1024));
    return `${kbps} KB/s`;
  }
  return `${mbps.toFixed(1).replace('.', ',')} MB/s`;
}

function playUpdateCue(
  cue: 'start' | 'lock' | 'done',
  audioCtxRef: React.MutableRefObject<AudioContext | null>,
  enabled: boolean,
): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtor();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;

    if (cue === 'start') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.24);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.3);
    } else if (cue === 'lock') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.exponentialRampToValueAtTime(1110, now + 0.14);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.24);
    } else {
      const chord = [523.25, 659.25, 783.99, 1046.5];
      chord.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.045);
        gain.gain.setValueAtTime(0.001, now + idx * 0.045);
        gain.gain.linearRampToValueAtTime(0.042, now + idx * 0.045 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.045 + 0.65);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.045);
        osc.stop(now + idx * 0.045 + 0.7);
      });
    }
  } catch {
    // Ignore audio context restrictions
  }
}

export const UpdateExperienceOverlay: React.FC<UpdateExperienceOverlayProps> = ({
  updateState,
  theme,
  soundEnabled,
  phase,
  reminderCount,
  isReturning,
  onSnooze,
  onStartUpdate,
  onInstallAndRestart,
  onRetry,
}) => {
  const isDark = theme !== 'light';
  const targetVersion = updateState.availableVersion || 'nova';
  const currentVersion = updateState.currentVersion || '0.0.0';
  const sizeBadge = useMemo(
    () => formatMegabytes(updateState.totalBytes),
    [updateState.totalBytes],
  );

  // Escape key snoozes pop-up gracefully (never permanently dismisses)
  useEffect(() => {
    if (phase !== 'popup') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onSnooze();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, onSnooze]);

  // Kinetic Reforge Animation Refs & State
  const stageRef = useRef<HTMLDivElement | null>(null);
  const coreRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const latestUpdateRef = useRef(updateState);
  latestUpdateRef.current = updateState;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const installFnRef = useRef(onInstallAndRestart);
  installFnRef.current = onInstallAndRestart;

  const [visualPercent, setVisualPercent] = useState(0);
  const [shaLocked, setShaLocked] = useState(false);
  const [reforgeComplete, setReforgeComplete] = useState(false);

  // Close audio context on unmount
  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  // 60fps Kinetic Reforge Engine when phase === 'animating' and not in error
  useEffect(() => {
    if (phase !== 'animating' || updateState.status === 'error') {
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId: number | null = null;
    let restartTimer: number | null = null;
    let currentPct = 2;
    let finalizeStartMs: number | null = null;
    let finalizeStartPct = 82;
    let localShaLocked = false;
    let localCompleted = false;
    let installTriggered = false;
    let sweepOffset = -1.2;

    setVisualPercent(2);
    setShaLocked(false);
    setReforgeComplete(false);

    const particles: OrbitalParticle[] = Array.from({ length: 52 }, (_, i) => ({
      angle: (i / 52) * Math.PI * 2 + Math.random() * 0.4,
      dist: 96 + Math.random() * 170,
      speed: 0.011 + Math.random() * 0.017,
      inward: 0.55 + Math.random() * 0.9,
      size: 0.9 + Math.random() * 1.45,
      alpha: 0.24 + Math.random() * 0.58,
      emerald: i % 5 === 0,
    }));
    const shockwaves: Shockwave[] = [{ r: 34, maxR: 250, alpha: 0.72, emerald: false }];
    const sparks: Spark[] = [];

    const spawnShockwave = (emerald: boolean) => {
      shockwaves.push({ r: 34, maxR: 260, alpha: 0.76, emerald });
    };

    const spawnSparks = (count: number, emeraldMix: boolean) => {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 2.2 + Math.random() * 4.8;
        sparks.push({
          x: 0,
          y: 0,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          life: 1,
          size: 1.2 + Math.random() * 1.7,
          emerald: emeraldMix && Math.random() > 0.35,
        });
      }
    };

    playUpdateCue('start', audioCtxRef, soundRef.current);

    const resizeCanvas = () => {
      const canvas = canvasRef.current;
      const stage = stageRef.current;
      if (!canvas || !stage) return;
      const rect = stage.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    let lastReactPushMs = 0;

    const tick = (now: number) => {
      const st = latestUpdateRef.current;

      // 1. Synchronize visual progress with real electron-updater state
      if (st.status === 'downloaded') {
        if (finalizeStartMs === null) {
          finalizeStartMs = now;
          finalizeStartPct = currentPct;
        }
        // Smooth cinematic ramp from currentPct -> 100% (~1.6s if already ~82%, ~2.1s if starting from already-downloaded)
        const rampDuration = finalizeStartPct < 40 ? 2050 : 1550;
        const t = Math.min(1, (now - finalizeStartMs) / rampDuration);
        const eased = 1 - Math.pow(1 - t, 2.3);
        currentPct = finalizeStartPct + (100 - finalizeStartPct) * eased;
      } else if (st.status === 'downloading' || st.status === 'available') {
        const rawDl =
          typeof st.downloadPercent === 'number' && Number.isFinite(st.downloadPercent)
            ? Math.max(0, Math.min(100, st.downloadPercent))
            : 0;
        // Map 0..100% real download to 4..82% visual ring (reserving 82..100% for SHA-512 & Reforge climax)
        const target = Math.max(4, Math.min(82, 4 + rawDl * 0.78));
        currentPct += (target - currentPct) * 0.14;
        if (Math.abs(target - currentPct) < 0.1) {
          currentPct = target;
        }
      }

      // 2. Milestone cues (SHA-512 lock at >= 84%, Reforge Climax at >= 99.6%)
      if (st.status === 'downloaded' && currentPct >= 84 && !localShaLocked) {
        localShaLocked = true;
        setShaLocked(true);
        playUpdateCue('lock', audioCtxRef, soundRef.current);
        spawnShockwave(true);
        spawnSparks(20, true);
      }

      if (st.status === 'downloaded' && currentPct >= 99.6 && !localCompleted) {
        currentPct = 100;
        localCompleted = true;
        setVisualPercent(100);
        setReforgeComplete(true);
        playUpdateCue('done', audioCtxRef, soundRef.current);
        spawnShockwave(true);
        spawnShockwave(false);
        spawnSparks(36, true);

        if (!installTriggered) {
          installTriggered = true;
          restartTimer = window.setTimeout(() => {
            void installFnRef.current();
          }, 1150);
        }
      } else if (now - lastReactPushMs >= 50) {
        lastReactPushMs = now;
        setVisualPercent(Math.round(currentPct));
      }

      // 3. Render 60fps Kinetic Reforge Canvas
      const canvas = canvasRef.current;
      const stage = stageRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && stage && ctx) {
        const rect = stage.getBoundingClientRect();
        const W = rect.width || 800;
        const H = rect.height || 540;
        // Measure exact pixel center of the SVG core ring so shockwaves & orbits are always concentric at any resolution
        let cx = W * 0.5;
        let cy = H * 0.45;
        const coreEl = coreRef.current;
        if (coreEl) {
          const coreRect = coreEl.getBoundingClientRect();
          cx = coreRect.left - rect.left + coreRect.width * 0.5;
          cy = coreRect.top - rect.top + coreRect.height * 0.5;
        }
        const darkMode = themeRef.current !== 'light';
        const inkRgb = darkMode ? '255,255,255' : '9,9,14';
        const okRgb = darkMode ? '16,185,129' : '5,150,105';

        ctx.clearRect(0, 0, W, H);

        // Precision architectural grid
        ctx.strokeStyle = `rgba(${inkRgb}, ${darkMode ? 0.042 : 0.052})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = cx % 42; x < W; x += 42) {
          ctx.moveTo(x + 0.5, 0);
          ctx.lineTo(x + 0.5, H);
        }
        for (let y = cy % 42; y < H; y += 42) {
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(W, y + 0.5);
        }
        ctx.stroke();

        // Technical corner crosshairs
        const pad = 22;
        const bl = 12;
        ctx.strokeStyle = `rgba(${inkRgb}, ${darkMode ? 0.22 : 0.2})`;
        ctx.beginPath();
        ctx.moveTo(pad, pad + bl);
        ctx.lineTo(pad, pad);
        ctx.lineTo(pad + bl, pad);
        ctx.moveTo(W - pad - bl, pad);
        ctx.lineTo(W - pad, pad);
        ctx.lineTo(W - pad, pad + bl);
        ctx.moveTo(pad, H - pad - bl);
        ctx.lineTo(pad, H - pad);
        ctx.lineTo(pad + bl, H - pad);
        ctx.moveTo(W - pad - bl, H - pad);
        ctx.lineTo(W - pad, H - pad);
        ctx.lineTo(W - pad, H - pad - bl);
        ctx.stroke();

        // Volumetric core aura
        const auraR = 165 + (prefersReducedMotion ? 0 : Math.sin(now * 0.004) * 12);
        const aura = ctx.createRadialGradient(cx, cy, 12, cx, cy, auraR);
        if (localCompleted) {
          aura.addColorStop(0, `rgba(${okRgb}, ${darkMode ? 0.28 : 0.16})`);
        } else if (localShaLocked) {
          aura.addColorStop(0, `rgba(${okRgb}, ${darkMode ? 0.18 : 0.11})`);
        } else {
          aura.addColorStop(0, `rgba(${inkRgb}, ${darkMode ? 0.1 : 0.055})`);
        }
        aura.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = aura;
        ctx.fillRect(0, 0, W, H);

        if (!prefersReducedMotion) {
          // Full-span 42-deg volumetric light shaft (zero rectangular cut-off edges)
          sweepOffset += localCompleted ? 0.026 : 0.012;
          if (sweepOffset > 2.2) sweepOffset = -1.6;
          const span = Math.hypot(W, H) * 0.75;
          const sx = cx + sweepOffset * Math.max(240, W * 0.28);
          ctx.save();
          ctx.translate(sx, cy);
          ctx.rotate(-0.73);
          const beam = ctx.createLinearGradient(-44, 0, 44, 0);
          beam.addColorStop(0, 'rgba(0,0,0,0)');
          beam.addColorStop(
            0.5,
            `rgba(${localShaLocked ? okRgb : inkRgb}, ${darkMode ? 0.085 : 0.055})`,
          );
          beam.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = beam;
          ctx.fillRect(-44, -span, 88, span * 2);
          ctx.restore();

          // Converging orbital delta data streams
          const speedMult = localCompleted ? 0.3 : 1 + currentPct * 0.014;
          for (const p of particles) {
            p.angle += p.speed * speedMult;
            p.dist -= p.inward * (localCompleted ? 0.2 : 1.15);
            if (p.dist < 38) {
              p.dist = 140 + Math.random() * 145;
              p.angle = Math.random() * Math.PI * 2;
            }
            const px = cx + Math.cos(p.angle) * p.dist;
            const py = cy + Math.sin(p.angle) * p.dist;
            const tailAngle = p.angle - p.speed * 4.5;
            const tx = cx + Math.cos(tailAngle) * (p.dist + 8);
            const ty = cy + Math.sin(tailAngle) * (p.dist + 8);

            const col = p.emerald || localShaLocked ? okRgb : inkRgb;
            const op =
              p.alpha * Math.min(1, (p.dist - 36) / 42) * (darkMode ? 0.85 : 0.55);
            ctx.strokeStyle = `rgba(${col}, ${op * 0.55})`;
            ctx.lineWidth = p.size * 0.85;
            ctx.beginPath();
            ctx.moveTo(tx, ty);
            ctx.lineTo(px, py);
            ctx.stroke();

            ctx.fillStyle = `rgba(${col}, ${op})`;
            ctx.beginPath();
            ctx.arc(px, py, p.size, 0, Math.PI * 2);
            ctx.fill();
          }

          // Expanding shockwaves
          for (let i = shockwaves.length - 1; i >= 0; i--) {
            const sw = shockwaves[i];
            sw.r += 5.8;
            sw.alpha *= 0.92;
            ctx.strokeStyle = `rgba(${sw.emerald ? okRgb : inkRgb}, ${sw.alpha})`;
            ctx.lineWidth = sw.emerald ? 2 : 1.4;
            ctx.beginPath();
            ctx.arc(cx, cy, sw.r, 0, Math.PI * 2);
            ctx.stroke();
            if (sw.alpha < 0.02 || sw.r > sw.maxR) {
              shockwaves.splice(i, 1);
            }
          }

          // Sparks
          for (let i = sparks.length - 1; i >= 0; i--) {
            const sp = sparks[i];
            sp.x += sp.vx;
            sp.y += sp.vy;
            sp.vx *= 0.94;
            sp.vy *= 0.94;
            sp.life -= 0.025;
            if (sp.life <= 0) {
              sparks.splice(i, 1);
              continue;
            }
            ctx.fillStyle = `rgba(${sp.emerald ? okRgb : inkRgb}, ${
              sp.life * (darkMode ? 0.95 : 0.72)
            })`;
            ctx.beginPath();
            ctx.arc(cx + sp.x, cy + sp.y, sp.size * sp.life, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.removeEventListener('resize', resizeCanvas);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (restartTimer !== null) window.clearTimeout(restartTimer);
    };
  }, [phase, updateState.status === 'error']);

  // Derive live stage labels
  const stageCopy = useMemo(() => {
    if (reforgeComplete) {
      return {
        title: `NavEasy v${targetVersion} pronto!`,
        detail: 'Atualização concluída · Reiniciando ambiente...',
        log: '> Sistema atualizado com sucesso [OK]',
      };
    }
    if (shaLocked || (updateState.status === 'downloaded' && visualPercent >= 84)) {
      if (visualPercent >= 93) {
        return {
          title: 'Aplicando atualização do núcleo...',
          detail: 'Preservando abas, perfis e preferências locais',
          log: '> Substituindo binários e preparando reinício limpo...',
        };
      }
      return {
        title: 'Validando assinatura SHA-512...',
        detail: 'Integridade criptográfica confirmada com latest.yml',
        log: '> SHA-512 digest verificado [OK] · preparando aplicação',
      };
    }
    const transferredStr = formatMegabytes(updateState.transferredBytes);
    const totalStr = formatMegabytes(updateState.totalBytes);
    const speedStr = formatSpeed(updateState.bytesPerSecond);
    const detailParts: string[] = [];
    if (transferredStr && totalStr) {
      detailParts.push(`${transferredStr} / ${totalStr}`);
    } else if (transferredStr) {
      detailParts.push(`${transferredStr} baixados`);
    } else {
      detailParts.push('Conectando ao servidor oficial...');
    }
    if (speedStr) detailParts.push(speedStr);

    return {
      title: 'Baixando atualização diferencial...',
      detail: detailParts.join(' · '),
      log: `> Baixando pacote verificado NavEasy v${targetVersion} (.blockmap)...`,
    };
  }, [
    reforgeComplete,
    shaLocked,
    targetVersion,
    updateState.bytesPerSecond,
    updateState.status,
    updateState.totalBytes,
    updateState.transferredBytes,
    visualPercent,
  ]);

  // =========================================================================
  // RENDER: PHASE 1 — Persistent Teltech Update Pop-up
  // =========================================================================
  if (phase === 'popup') {
    const isAlreadyDownloaded = updateState.status === 'downloaded';

    return (
      <div
        data-update-popup="true"
        className="fixed inset-0 z-[70] flex items-center justify-center p-4 backdrop-blur-md transition-opacity duration-200"
        style={{
          background: isDark
            ? 'rgba(4, 4, 6, 0.74)'
            : 'rgba(238, 238, 244, 0.78)',
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            onSnooze();
          }
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="naveasy-update-modal-title"
          className={`relative w-full max-w-[432px] overflow-hidden rounded-2xl border border-line-strong p-5 surface-modal ${
            isReturning ? 'update-modal-returning' : 'update-modal-enter'
          }`}
          style={{
            background: isDark
              ? 'linear-gradient(160deg, #121218 0%, #09090c 100%)'
              : 'linear-gradient(160deg, #ffffff 0%, #f5f5f9 100%)',
          }}
        >
          {/* Top Precision Specular Accent Line */}
          <div
            className="pointer-events-none absolute top-0 right-5 left-5 h-[2px] opacity-60"
            style={{
              background: isDark
                ? 'linear-gradient(90deg, transparent, #ffffff, #10b981, transparent)'
                : 'linear-gradient(90deg, transparent, #09090c, #059669, transparent)',
            }}
          />

          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="update-emblem-badge relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-elevated">
                <svg
                  viewBox="0 0 200 240"
                  width="22"
                  height="26"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d={TELTECH_BLADE_1}
                    fill={isDark ? '#ffffff' : '#09090c'}
                  />
                  <path
                    d={TELTECH_BLADE_2}
                    fill={isDark ? '#ffffff' : '#09090c'}
                  />
                </svg>
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-ok-solid" />
                  <span className="font-mono text-[10px] font-semibold tracking-[0.16em] text-ok uppercase">
                    {isAlreadyDownloaded
                      ? 'ATUALIZAÇÃO PRONTA'
                      : 'ATUALIZAÇÃO DISPONÍVEL'}
                  </span>
                  {reminderCount > 1 && (
                    <span className="rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[9.5px] text-ink-muted">
                      LEMBRETE #{reminderCount}
                    </span>
                  )}
                </div>
                <h2
                  id="naveasy-update-modal-title"
                  className="mt-0.5 font-brand text-[17px] leading-tight font-extrabold tracking-tight text-ink"
                >
                  Nova versão do NavEasy
                </h2>
              </div>
            </div>

            <button
              type="button"
              data-update-popup-close="true"
              onClick={onSnooze}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-transparent text-ink-muted transition hover:border-line hover:bg-elevated hover:text-ink"
              title="Fechar por enquanto (volta automaticamente até atualizar)"
              aria-label="Fechar por enquanto"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Version Diff & Integrity Bar */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-3 py-2.5">
            <div className="flex items-center gap-2 font-mono text-xs">
              <span className="text-ink-muted">v{currentVersion}</span>
              <span className="text-ink-subtle">→</span>
              <span className="font-bold text-ink">v{targetVersion}</span>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[10px]">
              <span className="rounded bg-elevated px-1.5 py-0.5 text-ink-secondary">
                {sizeBadge ? `DELTA · ${sizeBadge}` : 'DELTA .BLOCKMAP'}
              </span>
              <span className="rounded border border-ok-border bg-ok-bg px-1.5 py-0.5 font-semibold text-ok">
                SHA-512
              </span>
            </div>
          </div>

          {/* Release Notes / Summary */}
          {updateState.releaseNotes ? (
            <div className="mt-3 max-h-24 overflow-y-auto rounded-lg border border-line/70 bg-canvas/60 px-3 py-2 text-xs leading-relaxed whitespace-pre-line text-ink-secondary">
              {updateState.releaseNotes}
            </div>
          ) : (
            <p className="mt-3 text-xs leading-relaxed text-ink-muted">
              Melhorias de desempenho, segurança e atualizações oficiais da{' '}
              <strong className="font-semibold text-ink-secondary">
                Teltech
              </strong>
              . Suas abas, perfis e preferências locais são preservados.
            </p>
          )}

          {/* Persistent Reminder Disclosure */}
          <div className="mt-3 flex items-center gap-1.5 text-[11px] text-ink-subtle">
            <RotateCw className="h-3 w-3 shrink-0" />
            <span>
              Você pode fechar agora, mas este aviso volta automaticamente até a
              atualização concluir.
            </span>
          </div>

          {/* Footer Actions */}
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3.5">
            <button
              type="button"
              data-update-popup-snooze="true"
              onClick={onSnooze}
              className="rounded-xl border border-line bg-transparent px-3.5 py-2 text-xs font-semibold text-ink-secondary transition hover:border-line-strong hover:bg-elevated hover:text-ink"
            >
              Lembrar depois
            </button>
            <button
              type="button"
              data-update-popup-start="true"
              onClick={onStartUpdate}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-bold text-accent-fg transition hover:bg-accent-hover active:scale-[0.98]"
            >
              <span>
                {isAlreadyDownloaded
                  ? 'Reiniciar e atualizar'
                  : 'Atualizar agora'}
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // RENDER: PHASE 2 — Kinetic Reforge Full-Window Update Animation
  // =========================================================================
  const dashOffset =
    RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, visualPercent)) / 100);
  const activeRingStroke =
    shaLocked || reforgeComplete
      ? isDark
        ? '#10b981'
        : '#059669'
      : isDark
        ? '#ffffff'
        : '#09090c';

  return (
    <div
      ref={stageRef}
      data-update-animation="true"
      className="fixed inset-0 z-[70] flex flex-col items-center justify-between overflow-hidden px-7 py-6 select-none"
      style={{
        background: isDark
          ? 'radial-gradient(circle at 50% 44%, #14141c 0%, #050505 72%)'
          : 'radial-gradient(circle at 50% 44%, #ffffff 0%, #ececf2 74%)',
      }}
    >
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
      />

      {/* Top HUD Telemetry Bar (draggable in frameless Electron window) */}
      <div className="app-drag-region relative z-10 flex w-full items-center justify-between font-mono text-[11px]">
        <div className="flex items-center gap-2">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              updateState.status === 'error' ? 'bg-err-solid' : 'bg-ok-solid'
            }`}
          />
          <span className="tracking-[0.16em] text-ink-muted uppercase">
            &gt;_ NAVEASY_UPDATER // TELTECH
          </span>
        </div>
        <div
          className={`app-no-drag rounded-md border px-2.5 py-0.5 font-mono text-[11px] ${
            reforgeComplete
              ? 'border-ok-border bg-ok-bg font-semibold text-ok'
              : 'border-line bg-surface/90 text-ink-secondary'
          }`}
        >
          {reforgeComplete
            ? `✓ v${targetVersion} ATIVA`
            : `v${currentVersion} → v${targetVersion}`}
        </div>
      </div>

      {/* Center Core or Error Recovery */}
      {updateState.status === 'error' ? (
        <div className="relative z-10 w-full max-w-[420px] rounded-2xl border border-err-border bg-surface/95 p-5 shadow-2xl backdrop-blur">
          <div className="flex items-center gap-2 font-mono text-[10px] font-semibold tracking-[0.16em] text-err uppercase">
            <AlertCircle className="h-3.5 w-3.5" />
            <span>FALHA NA ATUALIZAÇÃO</span>
          </div>
          <h3 className="mt-1.5 font-brand text-lg font-extrabold tracking-tight text-ink">
            Não foi possível concluir agora
          </h3>
          <p className="mt-2 rounded-xl border border-err-border/60 bg-err-bg px-3 py-2.5 font-mono text-[11px] leading-relaxed text-err">
            {updateState.error || 'Erro de conexão durante o download.'}
          </p>
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3.5">
            <button
              type="button"
              onClick={onSnooze}
              className="rounded-xl border border-line px-3.5 py-2 text-xs font-semibold text-ink-secondary transition hover:border-line-strong hover:bg-elevated hover:text-ink"
            >
              Lembrar depois
            </button>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-bold text-accent-fg transition hover:bg-accent-hover"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span>Tentar novamente</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Center Kinetic Core Assembly */}
          <div
            ref={coreRef}
            className="relative z-10 flex h-[176px] w-[176px] items-center justify-center"
          >
            <svg
              className="absolute inset-0 h-[176px] w-[176px] -rotate-90"
              viewBox="0 0 176 176"
              aria-hidden="true"
            >
              {/* Outer Calibration Tick Orbit */}
              <circle
                cx="88"
                cy="88"
                r="81"
                fill="none"
                stroke={
                  isDark ? 'rgba(255,255,255,0.24)' : 'rgba(9,9,14,0.22)'
                }
                strokeWidth="1"
                strokeDasharray="2 8"
                className={
                  reforgeComplete
                    ? 'update-orbit-slow'
                    : 'update-orbit-fast'
                }
              />
              {/* Background Track */}
              <circle
                cx="88"
                cy="88"
                r={RING_RADIUS}
                fill="none"
                stroke={
                  isDark ? 'rgba(255,255,255,0.11)' : 'rgba(9,9,14,0.11)'
                }
                strokeWidth="3.5"
              />
              {/* Active Progress Arc */}
              <circle
                cx="88"
                cy="88"
                r={RING_RADIUS}
                fill="none"
                stroke={activeRingStroke}
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={dashOffset}
                style={{
                  transition: 'stroke 240ms ease',
                }}
              />
            </svg>

            {/* Official Teltech Dual-Blade Vector Emblem */}
            <div
              className={`relative flex h-20 w-16 items-center justify-center ${
                reforgeComplete ? 'update-forge-snap' : 'update-forge-float'
              }`}
            >
              <svg
                viewBox="0 0 200 240"
                width="60"
                height="72"
                fill="none"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient
                    id="naveasy-update-forge-grad"
                    x1="0%"
                    y1="0%"
                    x2="100%"
                    y2="100%"
                  >
                    <stop
                      offset="0%"
                      stopColor={isDark ? '#ffffff' : '#09090c'}
                    />
                    <stop
                      offset="50%"
                      stopColor={isDark ? '#34d399' : '#059669'}
                    />
                    <stop
                      offset="100%"
                      stopColor={isDark ? '#ffffff' : '#09090c'}
                    />
                  </linearGradient>
                </defs>
                <path
                  d={TELTECH_BLADE_1}
                  fill={
                    reforgeComplete
                      ? 'url(#naveasy-update-forge-grad)'
                      : isDark
                        ? '#ffffff'
                        : '#09090c'
                  }
                />
                <path
                  d={TELTECH_BLADE_2}
                  fill={
                    reforgeComplete
                      ? 'url(#naveasy-update-forge-grad)'
                      : isDark
                        ? '#ffffff'
                        : '#09090c'
                  }
                />
              </svg>
            </div>
          </div>

          {/* Bottom Progress Telemetry HUD */}
          <div className="relative z-10 w-full max-w-[460px] space-y-2.5">
            <div className="flex items-end justify-between gap-4">
              <div className="min-w-0">
                <div className="truncate font-brand text-[16px] font-extrabold tracking-tight text-ink">
                  {stageCopy.title}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                  {stageCopy.detail}
                </div>
              </div>
              <div className="shrink-0 font-mono text-[24px] leading-none font-bold text-ink tabular-nums">
                {visualPercent}%
              </div>
            </div>

            {/* Linear Progress Bar */}
            <div className="h-1.5 w-full overflow-hidden rounded-full border border-line bg-surface">
              <div
                className="h-full rounded-full transition-colors duration-200"
                style={{
                  width: `${Math.max(2, Math.min(100, visualPercent))}%`,
                  background: activeRingStroke,
                  boxShadow:
                    isDark && !reforgeComplete
                      ? '0 0 12px rgba(255,255,255,0.4)'
                      : shaLocked || reforgeComplete
                        ? '0 0 12px rgba(16,185,129,0.45)'
                        : 'none',
                }}
              />
            </div>

            {/* Single-line Console & Optional Background Minimize */}
            <div className="flex flex-col items-center gap-1.5">
              <div className="w-full truncate text-center font-mono text-[11px] text-ink-subtle">
                {stageCopy.log}
              </div>
              {!reforgeComplete && updateState.status !== 'downloaded' && (
                <button
                  type="button"
                  onClick={onSnooze}
                  className="text-[11px] font-medium text-ink-muted underline-offset-4 transition hover:text-ink hover:underline"
                >
                  Continuar baixando em segundo plano
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
