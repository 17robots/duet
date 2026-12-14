import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { formatChord, matchChord } from "./keybinds";
import { IconMic } from "./icons";
import { playVoiceTick } from "./sound";

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Strips markdown/code fences for clean, natural spoken TTS replies. */
export function speakAssistantReply(raw: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, " code block omitted. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_~|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return;
  try {
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(cleaned.slice(0, 700));
    utt.rate = 1.06;
    utt.pitch = 1.0;
    window.speechSynthesis.speak(utt);
  } catch {
    // Ignore speech synthesis failures on headless platforms
  }
}

export function stopSpeakingReply(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {}
}

export interface VoiceInputButtonProps {
  soundEnabled?: boolean;
  activeShortcut?: boolean;
  shortcutChord?: string;
  onTranscript: (text: string) => void;
  onAutoSend?: (text: string) => void;
  onSpeakToggle?: (enabled: boolean) => void;
  speakEnabled?: boolean;
  onStatusChange?: (status: {
    recording: boolean;
    interim: string;
    transcribing: boolean;
    elapsedSec?: number;
    levels?: number[];
    autoSend?: boolean;
  }) => void;
  onError?: (msg: string) => void;
}

const WAVE_BARS = 18;
const IDLE_LEVELS = Array.from({ length: WAVE_BARS }, () => 0.14);

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

export function VoiceInputButton(props: VoiceInputButtonProps) {
  const [recording, setRecording] = createSignal(false);
  const [transcribing, setTranscribing] = createSignal(false);
  const [interimText, setInterimText] = createSignal("");
  const [bufferedFinal, setBufferedFinal] = createSignal("");
  const [elapsedSec, setElapsedSec] = createSignal(0);
  const [levels, setLevels] = createSignal<number[]>(IDLE_LEVELS);
  const [autoSend, setAutoSend] = createSignal(
    typeof localStorage !== "undefined" && localStorage.getItem("duet.voice.autosend") === "1",
  );

  let recognition: SpeechRecognitionLike | null = null;
  let mediaRecorder: MediaRecorder | null = null;
  let mediaStream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let waveRaf = 0;
  let timerId = 0;
  let silenceTimer = 0;
  let cancelled = false;
  let chunks: Blob[] = [];
  let holdStartedAt = 0;

  const emitStatus = (rec: boolean, interim: string, trans: boolean) => {
    props.onStatusChange?.({
      recording: rec,
      interim,
      transcribing: trans,
      elapsedSec: elapsedSec(),
      levels: levels(),
      autoSend: autoSend(),
    });
  };

  const stopWaveform = () => {
    if (waveRaf) {
      cancelAnimationFrame(waveRaf);
      waveRaf = 0;
    }
    if (timerId) {
      window.clearInterval(timerId);
      timerId = 0;
    }
    if (silenceTimer) {
      window.clearTimeout(silenceTimer);
      silenceTimer = 0;
    }
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
      analyser = null;
    }
    setLevels(IDLE_LEVELS);
    setElapsedSec(0);
  };

  const startWaveform = (stream?: MediaStream) => {
    stopWaveform();
    const t0 = Date.now();
    timerId = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - t0) / 1000));
    }, 500);

    if (stream && typeof AudioContext !== "undefined") {
      try {
        const ctx = new AudioContext();
        const src = ctx.createMediaStreamSource(stream);
        const an = ctx.createAnalyser();
        an.fftSize = 64;
        an.smoothingTimeConstant = 0.72;
        src.connect(an);
        audioCtx = ctx;
        analyser = an;
        const bins = new Uint8Array(an.frequencyBinCount);
        const loop = () => {
          if (!analyser) return;
          analyser.getByteFrequencyData(bins);
          const next: number[] = [];
          const step = Math.max(1, Math.floor(bins.length / WAVE_BARS));
          for (let i = 0; i < WAVE_BARS; i++) {
            const v = bins[Math.min(bins.length - 1, i * step)] / 255;
            next.push(Math.max(0.14, Math.min(1, v * 1.35)));
          }
          setLevels(next);
          waveRaf = requestAnimationFrame(loop);
        };
        waveRaf = requestAnimationFrame(loop);
        return;
      } catch {
        // Fall back to gentle animated wave
      }
    }

    // Subtle organic wave when using Web Speech without direct MediaStream access
    const loopFallback = (now: number) => {
      const next: number[] = [];
      for (let i = 0; i < WAVE_BARS; i++) {
        const phase = now / 220 + i * 0.55;
        const amp = 0.22 + 0.34 * (0.5 + 0.5 * Math.sin(phase)) * (0.65 + 0.35 * Math.cos(phase * 0.43));
        next.push(amp);
      }
      setLevels(next);
      waveRaf = requestAnimationFrame(loopFallback);
    };
    waveRaf = requestAnimationFrame(loopFallback);
  };

  const flushAndStop = (shouldCancel = false, forceSubmit = false) => {
    cancelled = shouldCancel;
    const accumulated = [bufferedFinal(), interimText()].filter(Boolean).join(" ").trim();
    if (recognition) {
      try {
        recognition.stop();
      } catch {}
      recognition = null;
    }
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      try {
        mediaRecorder.stop();
      } catch {}
    }
    if (mediaStream) {
      for (const tr of mediaStream.getTracks()) tr.stop();
      mediaStream = null;
    }
    stopWaveform();
    const wasRec = recording();
    setRecording(false);
    setInterimText("");
    setBufferedFinal("");
    if (wasRec && props.soundEnabled !== false) playVoiceTick(false);
    emitStatus(false, "", transcribing());

    if (!shouldCancel && accumulated) {
      if ((forceSubmit || autoSend()) && props.onAutoSend) {
        props.onAutoSend(accumulated);
      } else {
        props.onTranscript(accumulated);
      }
    }
  };

  onCleanup(() => flushAndStop(true));

  const startMediaFallback = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      props.onError?.("Microphone capture is not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStream = stream;
      chunks = [];
      cancelled = false;
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      mediaRecorder = mr;
      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      mr.onstop = () => {
        const wasCancelled = cancelled;
        const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
        chunks = [];
        for (const tr of stream.getTracks()) tr.stop();
        mediaStream = null;
        mediaRecorder = null;
        if (wasCancelled || blob.size < 200) {
          emitStatus(false, "", false);
          return;
        }
        setTranscribing(true);
        emitStatus(false, "", true);
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          void api
            .transcribeVoice(blob.type || "audio/webm", dataUrl)
            .then((res) => {
              if (res.ok && res.text.trim()) {
                const clean = res.text.trim();
                if (autoSend() && props.onAutoSend) props.onAutoSend(clean);
                else props.onTranscript(clean);
              } else if (res.error) {
                props.onError?.(res.error);
              }
            })
            .catch((err) => {
              props.onError?.(err instanceof Error ? err.message : "Voice transcription failed");
            })
            .finally(() => {
              setTranscribing(false);
              emitStatus(false, "", false);
            });
        };
        reader.readAsDataURL(blob);
      };
      mr.start();
      setRecording(true);
      startWaveform(stream);
      if (props.soundEnabled !== false) playVoiceTick(true);
      emitStatus(true, "Listening…", false);
    } catch (err) {
      props.onError?.(err instanceof Error ? err.message : "Microphone permission denied");
    }
  };

  const startVoice = () => {
    if (recording() || transcribing()) return;
    stopSpeakingReply();
    cancelled = false;
    setBufferedFinal("");
    setInterimText("");

    const Speech = getSpeechCtor();
    if (Speech) {
      try {
        const rec = new Speech();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = navigator.language || "en-US";
        rec.onresult = (ev) => {
          let interim = "";
          let finalChunk = "";
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const r = ev.results[i];
            if (r.isFinal) finalChunk += r[0].transcript;
            else interim += r[0].transcript;
          }
          if (finalChunk.trim()) {
            setBufferedFinal((prev) => (prev ? `${prev} ${finalChunk.trim()}` : finalChunk.trim()));
          }
          setInterimText(interim.trim());
          const combined = [bufferedFinal(), interim.trim()].filter(Boolean).join(" ").trim();
          emitStatus(true, combined, false);

          // In hands-free Auto-Send mode, cleanly auto-submit after 1.4s pause on a final chunk
          if (autoSend() && finalChunk.trim()) {
            if (silenceTimer) window.clearTimeout(silenceTimer);
            silenceTimer = window.setTimeout(() => {
              if (recording()) flushAndStop(false, true);
            }, 1400);
          }
        };
        rec.onerror = (ev) => {
          const code = ev.error || "";
          if (code === "not-allowed" || code === "service-not-allowed") {
            props.onError?.("Microphone access blocked — allow microphone permissions.");
            flushAndStop(true);
            return;
          }
          if (code === "network" || code === "language-not-supported" || code === "audio-capture") {
            recognition = null;
            setRecording(false);
            stopWaveform();
            void startMediaFallback();
          }
        };
        rec.onend = () => {
          if (recognition === rec) {
            recognition = null;
            const pending = bufferedFinal().trim();
            stopWaveform();
            setRecording(false);
            setInterimText("");
            setBufferedFinal("");
            emitStatus(false, "", false);
            if (!cancelled && pending) {
              if (autoSend() && props.onAutoSend) props.onAutoSend(pending);
              else props.onTranscript(pending);
            }
          }
        };
        recognition = rec;
        rec.start();
        setRecording(true);
        // Try grabbing mic stream purely for real-time audio waveform visualization
        if (navigator.mediaDevices?.getUserMedia) {
          void navigator.mediaDevices
            .getUserMedia({ audio: true })
            .then((s) => {
              if (!recording()) {
                for (const tr of s.getTracks()) tr.stop();
                return;
              }
              mediaStream = s;
              startWaveform(s);
            })
            .catch(() => startWaveform());
        } else {
          startWaveform();
        }
        if (props.soundEnabled !== false) playVoiceTick(true);
        emitStatus(true, "", false);
        return;
      } catch {
        // Fallback to MediaRecorder
      }
    }

    void startMediaFallback();
  };

  const toggleVoice = () => {
    if (recording()) flushAndStop(false, false);
    else startVoice();
  };

  // Voice shortcut when focused (default Alt+Space): toggle Codex Voice Mode, Esc cancels while recording
  createEffect(
    () => Boolean(props.activeShortcut),
    (enabled) => {
      if (!enabled) return;
      const onKey = (e: KeyboardEvent) => {
        const chord = props.shortcutChord || "Alt+Space";
        if (matchChord(e, chord)) {
          e.preventDefault();
          toggleVoice();
          return;
        }
        if (recording() && e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          flushAndStop(true);
          return;
        }
        if (recording() && e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          flushAndStop(false, true);
        }
      };
      window.addEventListener("keydown", onKey, true);
      return () => window.removeEventListener("keydown", onKey, true);
    },
  );

  const toggleAutoSend = () => {
    const next = !autoSend();
    setAutoSend(next);
    try {
      localStorage.setItem("duet.voice.autosend", next ? "1" : "0");
    } catch {}
  };

  return (
    <div class="codex-voice-wrap">
      <Show
        when={recording() || transcribing()}
        fallback={
          <button
            type="button"
            class="composer-pill quiet voice-btn"
            title={`Codex Voice Mode — Click or ${formatChord(props.shortcutChord || "Alt+Space")} (hold to push-to-talk)`}
            onPointerDown={() => {
              holdStartedAt = Date.now();
            }}
            onPointerUp={() => {
              const heldMs = Date.now() - holdStartedAt;
              if (heldMs > 380 && recording()) {
                flushAndStop(false, true);
              }
            }}
            onClick={() => toggleVoice()}
          >
            <IconMic size={12} />
            <span class="voice-idle-lbl">Voice</span>
          </button>
        }
      >
        <div class={`codex-voice-bar ${transcribing() ? "transcribing" : ""}`}>
          <span class="codex-voice-dot" />
          <div class="codex-wave" aria-hidden="true">
            <For each={levels()}>
              {(lvl) => (
                <span
                  class="codex-wave-bar"
                  style={{ height: `${Math.round(lvl * 18)}px` }}
                />
              )}
            </For>
          </div>
          <span class="codex-voice-timer">
            {transcribing() ? "Transcribing…" : formatSec(elapsedSec())}
          </span>
          <Show when={bufferedFinal() || interimText()}>
            <span class="codex-voice-preview" title={[bufferedFinal(), interimText()].filter(Boolean).join(" ")}>
              {[bufferedFinal(), interimText()].filter(Boolean).join(" ")}
            </span>
          </Show>
          <Show when={props.onAutoSend}>
            <button
              type="button"
              class={`codex-voice-opt ${autoSend() ? "active" : ""}`}
              title="Hands-free Auto-Send after pause"
              onClick={toggleAutoSend}
            >
              Auto
            </button>
          </Show>
          <Show when={props.onSpeakToggle}>
            <button
              type="button"
              class={`codex-voice-opt ${props.speakEnabled ? "active" : ""}`}
              title="Read assistant replies aloud"
              onClick={() => props.onSpeakToggle?.(!props.speakEnabled)}
            >
              Speak
            </button>
          </Show>
          <button
            type="button"
            class="codex-voice-act cancel"
            title="Cancel (Esc)"
            onClick={() => flushAndStop(true)}
          >
            ×
          </button>
          <button
            type="button"
            class="codex-voice-act send"
            disabled={transcribing()}
            title="Finish & insert/send (Enter)"
            onClick={() => flushAndStop(false, Boolean(props.onAutoSend && autoSend()))}
          >
            Done
          </button>
        </div>
      </Show>
    </div>
  );
}
