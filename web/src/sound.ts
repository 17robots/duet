// Whisper-quiet synthesized glass chimes using Web Audio API (zero external audio files).

let audioCtx: AudioContext | null = null;
let activeTones = 0;
let idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;

function clearIdleSuspend() {
  if (idleSuspendTimer !== null) {
    clearTimeout(idleSuspendTimer);
    idleSuspendTimer = null;
  }
}

function scheduleIdleSuspend() {
  clearIdleSuspend();
  if (activeTones > 0 || !audioCtx || audioCtx.state !== "running") return;
  idleSuspendTimer = setTimeout(() => {
    idleSuspendTimer = null;
    if (activeTones === 0 && audioCtx && audioCtx.state === "running") {
      void audioCtx.suspend().catch(() => {});
    }
  }, 5000);
}

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  clearIdleSuspend();
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq: number, delaySec: number, durSec: number, gainPeak: number) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  activeTones++;
  osc.onended = () => {
    try {
      osc.disconnect();
    } catch {}
    try {
      gain.disconnect();
    } catch {}
    activeTones = Math.max(0, activeTones - 1);
    if (activeTones === 0) {
      scheduleIdleSuspend();
    }
  };
  osc.start(now);
  osc.stop(now + durSec + 0.02);
}

/** Gentle two-note ascending glass chime when a thread finishes cleanly. */
export function playDoneChime() {
  playTone(659.25, 0, 0.24, 0.045); // E5
  playTone(880.0, 0.09, 0.34, 0.04); // A5
}

/** Soft warm two-note alert when a thread pauses at an approval gate or limit. */
export function playAttentionChime() {
  playTone(523.25, 0, 0.2, 0.045); // C5
  playTone(622.25, 0.11, 0.28, 0.04); // Eb5
}

/** Subtle click tick when starting/stopping voice recording. */
export function playVoiceTick(start: boolean) {
  playTone(start ? 740 : 520, 0, 0.09, 0.03);
}
