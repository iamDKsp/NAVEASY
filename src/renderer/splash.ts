import '@fontsource/montserrat/latin-700.css';
import '@fontsource/montserrat/latin-800.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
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

function applySplashTheme(theme: AppTheme): void {
  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
}

/**
 * Plays a clean, warm, minimalist 3-note chord chime via Web Audio API
 * (zero audio files, graceful no-op if audio output is unavailable).
 */
function playStartupChime(): ChimeController | null {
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
    master.gain.linearRampToValueAtTime(0.11, now + 0.04);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);
    master.connect(ctx.destination);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1650, now);
    filter.frequency.exponentialRampToValueAtTime(720, now + 0.95);
    filter.connect(master);

    // Subtle C major 9th interval (C5, G5, D6) with gentle stagger
    const notes: Array<{ freq: number; delay: number; gain: number }> = [
      { freq: 523.25, delay: 0.04, gain: 0.42 },
      { freq: 783.99, delay: 0.11, gain: 0.28 },
      { freq: 1174.66, delay: 0.19, gain: 0.14 },
    ];

    for (const note of notes) {
      const start = now + note.delay;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, start);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(note.gain, start + 0.035);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.85);

      osc.connect(g);
      g.connect(filter);
      osc.start(start);
      osc.stop(start + 0.9);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1300);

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

async function bootstrapSplash(): Promise<void> {
  const stageEl = document.getElementById('splash-stage');
  const versionEl = document.getElementById('splash-version');
  const statusEl = document.getElementById('boot-status');
  const progressEl = document.getElementById('progress-fill');

  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

    const minDurationMs = reducedMotion ? 600 : 1350;

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (exitStarted) return;
        stageEl?.classList.add('is-playing');

        if (config.soundEnabled && !reducedMotion) {
          chime = playStartupChime();
        }

        const startedAt = performance.now();
        const tickProgress = (now: number) => {
          if (exitStarted) return;
          const elapsed = now - startedAt;
          const rawRatio = Math.min(1, elapsed / minDurationMs);
          const eased = 1 - Math.pow(1 - rawRatio, 2.2);
          const targetPct = mainReady
            ? eased * 100
            : Math.min(92, eased * 94);

          const label =
            rawRatio >= 0.85 && mainReady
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
          progressRafId = window.requestAnimationFrame(tickProgress);
        };

        progressRafId = window.requestAnimationFrame(tickProgress);

        window.setTimeout(() => {
          minElapsed = true;
          maybeFinish();
        }, minDurationMs + 100);

        window.setTimeout(() => {
          mainReady = true;
          minElapsed = true;
          maybeFinish();
        }, 3600);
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
