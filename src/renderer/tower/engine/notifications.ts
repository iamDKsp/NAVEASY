import { resolveTowerAsset } from "../assetUrl";

/**
 * Subtle synthesized Web Audio chimes + optional Browser Notification API alerts
 * for live agent completion and error events. Zero external audio files needed.
 */

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playTowerChime(kind: "done" | "error") {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const tones =
    kind === "done"
      ? [
          { freq: 587.33, start: 0, dur: 0.14, gain: 0.055 }, // D5
          { freq: 880.0, start: 0.11, dur: 0.22, gain: 0.06 }, // A5
        ]
      : [
          { freq: 311.13, start: 0, dur: 0.14, gain: 0.065 }, // Eb4
          { freq: 233.08, start: 0.14, dur: 0.22, gain: 0.065 }, // Bb3
        ];

  for (const tone of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === "done" ? "sine" : "triangle";
    osc.frequency.setValueAtTime(tone.freq, now + tone.start);

    gain.gain.setValueAtTime(0.0001, now + tone.start);
    gain.gain.exponentialRampToValueAtTime(tone.gain, now + tone.start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.start + tone.dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + tone.start);
    osc.stop(now + tone.start + tone.dur + 0.02);
  }
}

export function requestBrowserNotificationPermission() {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission === "default") {
    Notification.requestPermission().catch(() => {});
  }
}

export function notifyAgentOutcome(
  enabled: boolean,
  kind: "done" | "error",
  agentName: string,
  summary: string
) {
  if (!enabled) return;
  playTowerChime(kind);

  if (
    typeof document !== "undefined" &&
    document.hidden &&
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    try {
      const title =
        kind === "error"
          ? `TelTech Tower · Erro em ${agentName}`
          : `TelTech Tower · ${agentName} concluiu`;
      new Notification(title, {
        body: summary.slice(0, 140),
        icon: resolveTowerAsset("teltech-logo.png"),
        silent: true,
      });
    } catch {
      // ignore notification restrictions
    }
  }
}
