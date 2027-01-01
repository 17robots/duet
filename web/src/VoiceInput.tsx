import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { formatChord, matchChord } from "./keybinds";
import { IconMic, IconSettings } from "./icons";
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

// ---------------------------------------------------------------------------
// Custom Dictionary & Transcript Post-Processing (STT)
// ---------------------------------------------------------------------------

const VOICE_DICT_KEY = "duet.voice.dict.v1";
const VOICE_MIC_KEY = "duet.voice.micId";
const VOICE_FILLERS_KEY = "duet.voice.cleanFillers";

export interface VoiceDictEntry {
  from: string;
  to: string;
}

export function loadVoiceDictionary(): VoiceDictEntry[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(VOICE_DICT_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((e): e is VoiceDictEntry => Boolean(e && typeof e.from === "string" && typeof e.to === "string"))
        .map((e) => ({ from: e.from.trim(), to: e.to }))
        .filter((e) => e.from.length > 0);
    }
    if (parsed && typeof parsed === "object") {
      return Object.entries(parsed as Record<string, unknown>)
        .filter(([k, v]) => k.trim().length > 0 && typeof v === "string")
        .map(([from, to]) => ({ from: from.trim(), to: to as string }));
    }
  } catch {
    // ignore malformed localStorage
  }
  return [];
}

export function saveVoiceDictionary(entries: VoiceDictEntry[]): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(VOICE_DICT_KEY, JSON.stringify(entries));
    }
  } catch {}
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Applies spoken "scratch that" correction cue, filler-word cleanup (um/uh/like),
 * and user custom dictionary replacements from duet.voice.dict.v1.
 */
export function postProcessTranscript(
  raw: string,
  opts?: { cleanFillers?: boolean; applyScratchThat?: boolean; dictionary?: VoiceDictEntry[] },
): string {
  let text = raw.trim();
  if (!text) return "";

  // 1. Spoken "scratch that" cue: erase the previous clause/sentence before each occurrence
  if (opts?.applyScratchThat !== false) {
    const scratchRe = /\bscratch\s+that\b[.,!?]*/i;
    while (scratchRe.test(text)) {
      const m = scratchRe.exec(text);
      if (!m) break;
      const before = text.slice(0, m.index).trimEnd();
      const after = text.slice(m.index + m[0].length).trimStart();
      // Remove back to the previous sentence/clause boundary (. ! ? ; ,) or erase the whole preceding clause
      const boundaryIdx = Math.max(
        before.lastIndexOf(". "),
        before.lastIndexOf("! "),
        before.lastIndexOf("? "),
        before.lastIndexOf("; "),
        before.lastIndexOf("\n"),
      );
      const keptBefore = boundaryIdx >= 0 ? before.slice(0, boundaryIdx + 1).trimEnd() : "";
      text = [keptBefore, after].filter(Boolean).join(" ").trim();
    }
  }

  // 2. Filler-word cleanup ("um", "uh", conversational filler "like")
  if (opts?.cleanFillers !== false) {
    text = text
      .replace(/(?:^|(?<=[\s,.;:!?]))(?:u+m+|u+h+|e+r+|h+m+)(?=$|[\s,.;:!?])/gi, "")
      .replace(/(?:^|,\s*)\blike,\s*/gi, (m) => (m.startsWith(",") ? ", " : ""))
      .replace(/\s+\blike\s+(?=(?:um|uh|you know|so|well|basically|actually)\b)/gi, " ");
  }

  // 3. Custom dictionary replacements
  const dict = opts?.dictionary ?? loadVoiceDictionary();
  for (const entry of dict) {
    if (!entry.from) continue;
    try {
      const re = new RegExp(`\\b${escapeRegExp(entry.from)}\\b`, "gi");
      text = text.replace(re, entry.to);
    } catch {
      // skip invalid pattern
    }
  }

  return text
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// Rich Read-Aloud TTS Engine (chunked by sentences, zero 700-char truncation)
// ---------------------------------------------------------------------------

const TTS_RATE_KEY = "duet.tts.rate";
const TTS_SKIP_CODE_KEY = "duet.tts.skipCode";
const TTS_VOICE_KEY = "duet.tts.voice";

export const TTS_SPEEDS = [0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0];

export interface SpeakTextRichOptions {
  rate?: number;
  pitch?: number;
  skipCode?: boolean;
  voiceURI?: string;
  onEnd?: () => void;
}

export interface ReadAloudState {
  active: boolean;
  paused: boolean;
  sentenceIndex: number;
  totalSentences: number;
  currentSentence: string;
  currentWord: string;
  rawText: string;
  rate: number;
  skipCode: boolean;
  voiceURI: string;
}

function loadSavedRate(): number {
  try {
    const v = Number(typeof localStorage !== "undefined" ? localStorage.getItem(TTS_RATE_KEY) : "");
    if (Number.isFinite(v) && v >= 0.8 && v <= 2.0) return v;
  } catch {}
  return 1.06;
}

function loadSavedSkipCode(): boolean {
  try {
    if (typeof localStorage !== "undefined") {
      return localStorage.getItem(TTS_SKIP_CODE_KEY) !== "0";
    }
  } catch {}
  return true;
}

function loadSavedVoice(): string {
  try {
    if (typeof localStorage !== "undefined") {
      return localStorage.getItem(TTS_VOICE_KEY) || "";
    }
  } catch {}
  return "";
}

const [ttsState, setTtsState] = createSignal<ReadAloudState>({
  active: false,
  paused: false,
  sentenceIndex: 0,
  totalSentences: 0,
  currentSentence: "",
  currentWord: "",
  rawText: "",
  rate: loadSavedRate(),
  skipCode: loadSavedSkipCode(),
  voiceURI: loadSavedVoice(),
});

let ttsSessionId = 0;
let ttsChunks: string[] = [];
let ttsCurrentIdx = 0;
let ttsOnEndCb: (() => void) | undefined;

function cleanForSpeech(raw: string, skipCode: boolean): string {
  let out = raw;
  if (skipCode) {
    out = out.replace(/```[\s\S]*?```/g, " Code block skipped. ");
  } else {
    out = out.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, " $1 ");
  }
  return out
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~|>]+/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitIntoSpeechChunks(cleaned: string): string[] {
  if (!cleaned) return [];
  const rawSentences = cleaned.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])|(?<=[.!?])$/g);
  const chunks: string[] = [];
  for (const s of rawSentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if (trimmed.length <= 220) {
      chunks.push(trimmed);
      continue;
    }
    // Break very long sentences cleanly at commas/spaces so Web Speech never drops audio
    let rest = trimmed;
    while (rest.length > 220) {
      let cut = rest.lastIndexOf(", ", 220);
      if (cut < 80) cut = rest.lastIndexOf(" ", 220);
      if (cut < 40) cut = 220;
      chunks.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) chunks.push(rest);
  }
  return chunks;
}

function findVoiceByUri(uri: string): SpeechSynthesisVoice | null {
  if (!uri || typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  return voices.find((v) => v.voiceURI === uri || v.name === uri) ?? null;
}

function speakChunkAt(sessionId: number, idx: number): void {
  if (sessionId !== ttsSessionId) return;
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  if (idx >= ttsChunks.length) {
    setTtsState((prev) => ({
      ...prev,
      active: false,
      paused: false,
      sentenceIndex: ttsChunks.length,
      currentWord: "",
    }));
    const cb = ttsOnEndCb;
    ttsOnEndCb = undefined;
    cb?.();
    return;
  }

  ttsCurrentIdx = idx;
  const sentence = ttsChunks[idx];
  const st = ttsState();
  setTtsState((prev) => ({
    ...prev,
    active: true,
    paused: false,
    sentenceIndex: idx,
    totalSentences: ttsChunks.length,
    currentSentence: sentence,
    currentWord: "",
  }));

  try {
    const utt = new SpeechSynthesisUtterance(sentence);
    utt.rate = Math.max(0.5, Math.min(2.5, st.rate || 1.0));
    utt.pitch = 1.0;
    const voice = findVoiceByUri(st.voiceURI);
    if (voice) utt.voice = voice;

    utt.onboundary = (ev) => {
      if (sessionId !== ttsSessionId) return;
      if (ev.name === "word" || typeof ev.charIndex === "number") {
        const start = ev.charIndex ?? 0;
        const len = ev.charLength && ev.charLength > 0
          ? ev.charLength
          : (sentence.slice(start).match(/^\S+/)?.[0]?.length ?? 0);
        const word = sentence.slice(start, start + len).trim();
        if (word) {
          setTtsState((prev) => ({ ...prev, currentWord: word }));
        }
      }
    };
    utt.onend = () => {
      if (sessionId !== ttsSessionId) return;
      speakChunkAt(sessionId, idx + 1);
    };
    utt.onerror = () => {
      if (sessionId !== ttsSessionId) return;
      // Advance past a single broken chunk rather than hanging
      speakChunkAt(sessionId, idx + 1);
    };
    window.speechSynthesis.speak(utt);
  } catch {
    setTtsState((prev) => ({ ...prev, active: false, paused: false }));
  }
}

export function speakTextRich(text: string, opts?: SpeakTextRichOptions): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const cur = ttsState();
  const rate = opts?.rate ?? cur.rate;
  const skipCode = opts?.skipCode ?? cur.skipCode;
  const voiceURI = opts?.voiceURI ?? cur.voiceURI;

  const cleaned = cleanForSpeech(text, skipCode);
  const chunks = splitIntoSpeechChunks(cleaned);
  if (chunks.length === 0) return;

  ttsSessionId += 1;
  const mySession = ttsSessionId;
  ttsChunks = chunks;
  ttsCurrentIdx = 0;
  ttsOnEndCb = opts?.onEnd;

  setTtsState({
    active: true,
    paused: false,
    sentenceIndex: 0,
    totalSentences: chunks.length,
    currentSentence: chunks[0],
    currentWord: "",
    rawText: text,
    rate,
    skipCode,
    voiceURI,
  });

  try {
    window.speechSynthesis.cancel();
  } catch {}
  speakChunkAt(mySession, 0);
}

export function stopSpeakingReply(): void {
  ttsSessionId += 1;
  ttsChunks = [];
  ttsCurrentIdx = 0;
  ttsOnEndCb = undefined;
  setTtsState((prev) => ({
    ...prev,
    active: false,
    paused: false,
    currentWord: "",
  }));
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {}
}

export function pauseOrResumeSpeaking(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const st = ttsState();
  if (!st.active) return;
  try {
    if (st.paused) {
      window.speechSynthesis.resume();
      setTtsState((prev) => ({ ...prev, paused: false }));
    } else {
      window.speechSynthesis.pause();
      setTtsState((prev) => ({ ...prev, paused: true }));
    }
  } catch {}
}

function restartFromCurrentChunk(patch: Partial<Pick<ReadAloudState, "rate" | "skipCode" | "voiceURI">>) {
  const prev = ttsState();
  const nextRate = patch.rate ?? prev.rate;
  const nextSkip = patch.skipCode ?? prev.skipCode;
  const nextVoice = patch.voiceURI ?? prev.voiceURI;
  try {
    if (patch.rate !== undefined) localStorage.setItem(TTS_RATE_KEY, String(nextRate));
    if (patch.skipCode !== undefined) localStorage.setItem(TTS_SKIP_CODE_KEY, nextSkip ? "1" : "0");
    if (patch.voiceURI !== undefined) localStorage.setItem(TTS_VOICE_KEY, nextVoice);
  } catch {}

  setTtsState((s) => ({ ...s, rate: nextRate, skipCode: nextSkip, voiceURI: nextVoice }));

  if (!prev.active || !prev.rawText) return;
  const resumeAt = patch.skipCode !== undefined ? 0 : ttsCurrentIdx;
  const cleaned = cleanForSpeech(prev.rawText, nextSkip);
  const chunks = splitIntoSpeechChunks(cleaned);
  if (chunks.length === 0) {
    stopSpeakingReply();
    return;
  }
  ttsSessionId += 1;
  const mySession = ttsSessionId;
  ttsChunks = chunks;
  try {
    window.speechSynthesis.cancel();
  } catch {}
  speakChunkAt(mySession, Math.min(resumeAt, chunks.length - 1));
}

export function useReadAloudState() {
  return ttsState;
}

export interface ReadAloudBarProps {
  alwaysShow?: boolean;
  class?: string;
}

/** Floating Read-Aloud controller bar with Pause/Resume, Stop, Speed, Skip-code, Voice picker, and progress. */
export function ReadAloudBar(props: ReadAloudBarProps) {
  const [voices, setVoices] = createSignal<SpeechSynthesisVoice[]>([]);

  createEffect(
    () => true,
    () => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
      const refresh = () => {
        try {
          setVoices(window.speechSynthesis.getVoices() || []);
        } catch {}
      };
      refresh();
      window.speechSynthesis.addEventListener?.("voiceschanged", refresh);
      return () => {
        window.speechSynthesis.removeEventListener?.("voiceschanged", refresh);
      };
    },
  );

  const progressPct = () => {
    const st = ttsState();
    if (st.totalSentences <= 0) return 0;
    return Math.min(100, Math.round(((st.sentenceIndex + 1) / st.totalSentences) * 100));
  };

  return (
    <Show when={ttsState().active || props.alwaysShow}>
      <div
        class={`read-aloud-bar ${props.class ?? ""}`}
        style="position:fixed;bottom:18px;right:20px;z-index:var(--z-floating, 50);max-width:520px;width:calc(100vw - 36px);background:var(--surface-elevated);border:1px solid var(--border-strong);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,0.45);padding:9px 12px;display:flex;flex-direction:column;gap:7px;font-size:12px;color:var(--text);"
      >
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span
            style={`width:7px;height:7px;border-radius:999px;background:${
              ttsState().active ? (ttsState().paused ? "var(--warn)" : "var(--ok)") : "var(--text-dim)"
            };flex-shrink:0;`}
          />
          <strong style="font-size:11.5px;font-weight:600;">Read Aloud</strong>
          <Show when={ttsState().totalSentences > 0}>
            <span style="font-size:11px;color:var(--text-muted);">
              {Math.min(ttsState().sentenceIndex + 1, ttsState().totalSentences)} / {ttsState().totalSentences}
            </span>
          </Show>
          <span class="spacer" />

          <button
            type="button"
            class="mini-btn"
            disabled={!ttsState().active}
            onClick={() => pauseOrResumeSpeaking()}
          >
            {ttsState().paused ? "Resume" : "Pause"}
          </button>
          <button
            type="button"
            class="mini-btn"
            disabled={!ttsState().active}
            onClick={() => stopSpeakingReply()}
          >
            Stop
          </button>

          <select
            aria-label="Speech speed"
            title="Playback speed"
            value={String(ttsState().rate)}
            onChange={(e) => {
              const r = Number(e.currentTarget.value);
              if (Number.isFinite(r)) restartFromCurrentChunk({ rate: r });
            }}
            style="background:var(--surface);border:1px solid var(--border);border-radius:6px;padding:2px 5px;font-size:11px;color:var(--text-soft);"
          >
            <For each={TTS_SPEEDS}>
              {(spd) => <option value={String(spd)}>{spd.toFixed(1)}x</option>}
            </For>
          </select>

          <button
            type="button"
            class={`mini-btn ${ttsState().skipCode ? "active" : ""}`}
            title="Skip fenced code blocks while reading aloud"
            onClick={() => restartFromCurrentChunk({ skipCode: !ttsState().skipCode })}
          >
            Skip code
          </button>
        </div>

        <Show when={voices().length > 0}>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:11px;color:var(--text-muted);flex-shrink:0;">Voice:</span>
            <select
              aria-label="TTS voice"
              value={ttsState().voiceURI}
              onChange={(e) => restartFromCurrentChunk({ voiceURI: e.currentTarget.value })}
              style="flex:1;min-width:0;background:var(--surface);border:1px solid var(--border);border-radius:6px;padding:2px 6px;font-size:11px;color:var(--text-soft);"
            >
              <option value="">System Default</option>
              <For each={voices()}>
                {(v) => (
                  <option value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                )}
              </For>
            </select>
          </div>
        </Show>

        <Show when={ttsState().currentSentence}>
          <div
            style="font-size:11.5px;color:var(--text-soft);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"
            title={ttsState().currentSentence}
          >
            <Show when={ttsState().currentWord}>
              <span style="color:var(--accent);font-weight:600;margin-right:6px;">
                [{ttsState().currentWord}]
              </span>
            </Show>
            {ttsState().currentSentence}
          </div>
          <div style="height:3px;width:100%;background:var(--surface-3);border-radius:999px;overflow:hidden;">
            <div style={`height:100%;width:${progressPct()}%;background:var(--accent);border-radius:999px;`} />
          </div>
        </Show>
      </div>
    </Show>
  );
}

// ---------------------------------------------------------------------------
// VoiceInputButton (STT + Mic Picker + Mic Test + Dictionary + Raw Audio)
// ---------------------------------------------------------------------------

export interface VoiceInputButtonProps {
  soundEnabled?: boolean;
  activeShortcut?: boolean;
  shortcutChord?: string;
  onTranscript: (text: string) => void;
  onAutoSend?: (text: string) => void;
  onSpeakToggle?: (enabled: boolean) => void;
  speakEnabled?: boolean;
  onAttachAudio?: (blob: Blob, filename: string) => void;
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
  const [attachAudioMode, setAttachAudioMode] = createSignal(false);
  const [cleanFillers, setCleanFillers] = createSignal(
    typeof localStorage === "undefined" || localStorage.getItem(VOICE_FILLERS_KEY) !== "0",
  );
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [mics, setMics] = createSignal<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = createSignal(
    typeof localStorage !== "undefined" ? localStorage.getItem(VOICE_MIC_KEY) || "" : "",
  );
  const [dictEntries, setDictEntries] = createSignal<VoiceDictEntry[]>(loadVoiceDictionary());
  const [dictFrom, setDictFrom] = createSignal("");
  const [dictTo, setDictTo] = createSignal("");

  // Mic test state (5s or 10s test recording + playback)
  const [micTestSecLeft, setMicTestSecLeft] = createSignal(0);
  const [micTestUrl, setMicTestUrl] = createSignal("");
  let micTestRecorder: MediaRecorder | null = null;
  let micTestStream: MediaStream | null = null;
  let micTestTimer = 0;

  let rootRef: HTMLDivElement | undefined;
  let recognition: SpeechRecognitionLike | null = null;
  let mediaRecorder: MediaRecorder | null = null;
  let mediaStream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let waveRaf = 0;
  let timerId = 0;
  let silenceTimer = 0;
  let cancelled = false;
  let disposed = false;
  let captureGen = 0;
  let micTestGen = 0;
  let chunks: Blob[] = [];
  let holdStartedAt = 0;
  let suppressNextClick = false;
  let suppressClickTimer = 0;
  let removePttListeners: (() => void) | null = null;

  const refreshMics = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setMics(devices.filter((d) => d.kind === "audioinput"));
    } catch {}
  };

  const audioConstraints = (): MediaTrackConstraints | boolean => {
    const id = selectedMicId();
    return id ? { deviceId: { exact: id } } : true;
  };

  const stopMicTest = () => {
    micTestGen += 1;
    if (micTestTimer) {
      window.clearInterval(micTestTimer);
      micTestTimer = 0;
    }
    if (micTestRecorder && micTestRecorder.state !== "inactive") {
      try {
        micTestRecorder.stop();
      } catch {}
    }
    if (micTestStream) {
      for (const tr of micTestStream.getTracks()) tr.stop();
      micTestStream = null;
    }
    setMicTestSecLeft(0);
  };

  const runMicTest = async (durationSec: 5 | 10) => {
    stopMicTest();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      props.onError?.("Microphone capture is not supported in this browser.");
      return;
    }
    if (micTestUrl()) {
      URL.revokeObjectURL(micTestUrl());
      setMicTestUrl("");
    }
    const gen = ++micTestGen;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints() });
      if (disposed || gen !== micTestGen) {
        for (const tr of stream.getTracks()) tr.stop();
        return;
      }
      micTestStream = stream;
      void refreshMics();
      const testChunks: Blob[] = [];
      const mr = new MediaRecorder(stream);
      micTestRecorder = mr;
      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) testChunks.push(ev.data);
      };
      mr.onstop = () => {
        for (const tr of stream.getTracks()) tr.stop();
        if (micTestStream === stream) micTestStream = null;
        if (micTestRecorder === mr) micTestRecorder = null;
        if (disposed) return;
        const blob = new Blob(testChunks, { type: mr.mimeType || "audio/webm" });
        if (blob.size > 0) {
          const prevUrl = micTestUrl();
          if (prevUrl) URL.revokeObjectURL(prevUrl);
          setMicTestUrl(URL.createObjectURL(blob));
        }
        setMicTestSecLeft(0);
      };
      mr.start();
      let left = durationSec;
      setMicTestSecLeft(left);
      micTestTimer = window.setInterval(() => {
        if (disposed || gen !== micTestGen) {
          stopMicTest();
          return;
        }
        left -= 1;
        setMicTestSecLeft(left);
        if (left <= 0) {
          stopMicTest();
        }
      }, 1000);
    } catch (err) {
      if (!disposed) {
        props.onError?.(err instanceof Error ? err.message : "Could not access microphone for test");
      }
    }
  };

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
    if (disposed) return;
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

  const deliverTranscript = (raw: string) => {
    const processed = postProcessTranscript(raw, {
      cleanFillers: cleanFillers(),
      applyScratchThat: true,
      dictionary: dictEntries(),
    });
    if (!processed) return;
    if (autoSend() && props.onAutoSend) {
      props.onAutoSend(processed);
    } else {
      props.onTranscript(processed);
    }
  };

  const stopMediaStream = () => {
    if (mediaStream) {
      for (const tr of mediaStream.getTracks()) tr.stop();
      mediaStream = null;
    }
  };

  const flushAndStop = (shouldCancel = false) => {
    captureGen += 1;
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
    stopMediaStream();
    stopWaveform();
    const wasRec = recording();
    setRecording(false);
    setInterimText("");
    setBufferedFinal("");
    if (wasRec && props.soundEnabled !== false) playVoiceTick(false);
    emitStatus(false, "", transcribing());

    if (!shouldCancel && accumulated) {
      deliverTranscript(accumulated);
    }
  };

  onCleanup(() => {
    disposed = true;
    captureGen += 1;
    micTestGen += 1;
    if (suppressClickTimer) {
      window.clearTimeout(suppressClickTimer);
      suppressClickTimer = 0;
    }
    if (removePttListeners) {
      removePttListeners();
      removePttListeners = null;
    }
    stopMicTest();
    if (micTestUrl()) {
      URL.revokeObjectURL(micTestUrl());
      setMicTestUrl("");
    }
    flushAndStop(true);
  });

  const startMediaFallback = async (rawAttachOnly = false) => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      props.onError?.("Microphone capture is not supported in this browser.");
      return;
    }
    const gen = ++captureGen;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints() });
      if (disposed || gen !== captureGen) {
        for (const tr of stream.getTracks()) tr.stop();
        return;
      }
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
        if (mediaStream === stream) mediaStream = null;
        if (mediaRecorder === mr) mediaRecorder = null;
        if (disposed || wasCancelled || blob.size < 200) {
          if (!disposed) emitStatus(false, "", false);
          return;
        }
        if (rawAttachOnly && props.onAttachAudio) {
          const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
          const fname = `voice-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.${ext}`;
          props.onAttachAudio(blob, fname);
          emitStatus(false, "", false);
          return;
        }
        setTranscribing(true);
        emitStatus(false, "", true);
        const reader = new FileReader();
        const onReadAbortOrError = () => {
          if (disposed) return;
          setTranscribing(false);
          emitStatus(false, "", false);
          props.onError?.("Failed to read recorded audio.");
        };
        reader.onerror = onReadAbortOrError;
        reader.onabort = onReadAbortOrError;
        reader.onload = () => {
          if (disposed) return;
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          void api
            .transcribeVoice(blob.type || "audio/webm", dataUrl)
            .then((res) => {
              if (disposed) return;
              if (res.ok && res.text.trim()) {
                deliverTranscript(res.text.trim());
              } else if (res.error) {
                props.onError?.(res.error);
              }
            })
            .catch((err) => {
              if (disposed) return;
              props.onError?.(err instanceof Error ? err.message : "Voice transcription failed");
            })
            .finally(() => {
              if (disposed) return;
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
      emitStatus(true, rawAttachOnly ? "Recording audio clip…" : "Listening…", false);
    } catch (err) {
      if (!disposed) {
        props.onError?.(err instanceof Error ? err.message : "Microphone permission denied");
      }
    }
  };

  const startVoice = () => {
    if (recording() || transcribing()) return;
    stopSpeakingReply();
    setSettingsOpen(false);
    cancelled = false;
    setBufferedFinal("");
    setInterimText("");

    if (attachAudioMode() && props.onAttachAudio) {
      void startMediaFallback(true);
      return;
    }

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
          const trimmedFinal = finalChunk.trim();
          let nextFinal = bufferedFinal();
          if (trimmedFinal) {
            nextFinal = nextFinal ? `${nextFinal} ${trimmedFinal}` : trimmedFinal;
            setBufferedFinal(nextFinal);
          }
          const nextInterim = interim.trim();
          setInterimText(nextInterim);
          const combined = [nextFinal, nextInterim].filter(Boolean).join(" ").trim();
          emitStatus(true, combined, false);

          // In hands-free Auto-Send mode, cleanly auto-submit after 1.4s pause on a final chunk
          if (autoSend() && finalChunk.trim()) {
            if (silenceTimer) window.clearTimeout(silenceTimer);
            silenceTimer = window.setTimeout(() => {
              if (recording() && autoSend()) flushAndStop(false);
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
            captureGen += 1;
            recognition = null;
            stopMediaStream();
            setRecording(false);
            stopWaveform();
            void startMediaFallback(false);
          }
        };
        rec.onend = () => {
          if (recognition === rec) {
            captureGen += 1;
            recognition = null;
            const pending = bufferedFinal().trim();
            stopMediaStream();
            stopWaveform();
            setRecording(false);
            setInterimText("");
            setBufferedFinal("");
            emitStatus(false, "", false);
            if (!cancelled && pending) {
              deliverTranscript(pending);
            }
          }
        };
        recognition = rec;
        const gen = ++captureGen;
        rec.start();
        setRecording(true);
        // Grab selected mic stream for real-time audio waveform visualization
        if (navigator.mediaDevices?.getUserMedia) {
          void navigator.mediaDevices
            .getUserMedia({ audio: audioConstraints() })
            .then((s) => {
              if (disposed || gen !== captureGen || !recording()) {
                for (const tr of s.getTracks()) tr.stop();
                return;
              }
              mediaStream = s;
              startWaveform(s);
            })
            .catch(() => {
              if (!disposed && gen === captureGen && recording()) startWaveform();
            });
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

    void startMediaFallback(false);
  };

  const toggleVoice = () => {
    if (recording()) flushAndStop(false);
    else startVoice();
  };

  // Close settings popover on outside click / Esc and clamp position inside viewport so narrow columns never clip it
  let popoverRef: HTMLDivElement | undefined;
  const [popoverStyle, setPopoverStyle] = createSignal(
    "position:fixed;right:12px;bottom:56px;z-index:var(--z-popover, 120);width:min(320px, calc(100vw - 16px));max-height:min(460px, calc(100vh - 24px));overflow-y:auto;padding:10px 12px;border-radius:10px;background:var(--surface-elevated);border:1px solid var(--border-strong);box-shadow:0 12px 32px rgba(0,0,0,0.45);display:flex;flex-direction:column;gap:10px;font-size:12px;",
  );

  const updatePopoverPosition = () => {
    if (typeof window === "undefined" || !rootRef) return;
    const rect = rootRef.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popW = Math.min(320, Math.max(220, vw - 16));
    const left = Math.max(8, Math.min(rect.right - popW, vw - popW - 8));
    const spaceAbove = rect.top - 12;
    const spaceBelow = vh - rect.bottom - 12;
    const openAbove = spaceAbove >= 220 || spaceAbove >= spaceBelow;
    const maxH = Math.min(460, Math.max(160, (openAbove ? spaceAbove : spaceBelow) - 8));
    const vertRule = openAbove
      ? `bottom:${Math.max(8, Math.round(vh - rect.top + 8))}px;`
      : `top:${Math.max(8, Math.round(rect.bottom + 8))}px;`;
    setPopoverStyle(
      `position:fixed;left:${Math.round(left)}px;${vertRule}z-index:var(--z-popover, 120);width:${Math.round(popW)}px;max-height:${Math.round(maxH)}px;overflow-y:auto;padding:10px 12px;border-radius:10px;background:var(--surface-elevated);border:1px solid var(--border-strong);box-shadow:0 12px 32px rgba(0,0,0,0.45);display:flex;flex-direction:column;gap:10px;font-size:12px;`,
    );
  };

  createEffect(
    () => settingsOpen(),
    (isOpen) => {
      if (!isOpen) return;
      void refreshMics();
      updatePopoverPosition();
      const raf = requestAnimationFrame(updatePopoverPosition);
      const onDocClick = (e: Event) => {
        const target = e.target as Node | null;
        if (!target) return;
        if (rootRef?.contains(target) || popoverRef?.contains(target)) return;
        setSettingsOpen(false);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setSettingsOpen(false);
        }
      };
      const onViewportChange = () => updatePopoverPosition();
      window.addEventListener("pointerdown", onDocClick, true);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("resize", onViewportChange);
      window.addEventListener("scroll", onViewportChange, true);
      return () => {
        cancelAnimationFrame(raf);
        window.removeEventListener("pointerdown", onDocClick, true);
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("resize", onViewportChange);
        window.removeEventListener("scroll", onViewportChange, true);
      };
    },
  );

  const ACTIVE_MODAL_SELECTOR =
    '[role="dialog"], [aria-modal="true"], .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .html-modal-backdrop';

  // Voice shortcut when focused (default Alt+Shift+V): toggle Voice Mode, Esc cancels while recording
  createEffect(
    () => Boolean(props.activeShortcut),
    (enabled) => {
      if (!enabled) return;
      const onKey = (e: KeyboardEvent) => {
        if (document.querySelector(ACTIVE_MODAL_SELECTOR)) return;
        const chord = props.shortcutChord || "Alt+Shift+V";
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
          flushAndStop(false);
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

  const toggleFillers = () => {
    const next = !cleanFillers();
    setCleanFillers(next);
    try {
      localStorage.setItem(VOICE_FILLERS_KEY, next ? "1" : "0");
    } catch {}
  };

  const addDictEntry = () => {
    const from = dictFrom().trim();
    const to = dictTo().trim();
    if (!from || !to) return;
    const next = [...dictEntries().filter((e) => e.from.toLowerCase() !== from.toLowerCase()), { from, to }];
    setDictEntries(next);
    saveVoiceDictionary(next);
    setDictFrom("");
    setDictTo("");
  };

  const removeDictEntry = (from: string) => {
    const next = dictEntries().filter((e) => e.from !== from);
    setDictEntries(next);
    saveVoiceDictionary(next);
  };

  return (
    <div ref={rootRef} class="codex-voice-wrap" style="position:relative;display:inline-flex;align-items:center;gap:2px;">
      <Show
        when={recording() || transcribing()}
        fallback={
          <>
            <button
              type="button"
              class="composer-pill quiet voice-btn"
              title={`Voice Mode — Click or ${formatChord(props.shortcutChord || "Alt+Shift+V")} (hold to push-to-talk; right-click for mic settings)`}
              onPointerDown={(e) => {
                if (e.button !== 0 || recording() || transcribing()) return;
                holdStartedAt = Date.now();
                if (suppressClickTimer) {
                  window.clearTimeout(suppressClickTimer);
                  suppressClickTimer = 0;
                }
                suppressNextClick = true;
                if (removePttListeners) {
                  removePttListeners();
                  removePttListeners = null;
                }
                startVoice();
                const onUp = () => {
                  if (removePttListeners) {
                    removePttListeners();
                    removePttListeners = null;
                  }
                  const heldMs = Date.now() - holdStartedAt;
                  if (heldMs >= 380 && recording()) {
                    flushAndStop(false);
                  }
                  if (suppressClickTimer) window.clearTimeout(suppressClickTimer);
                  suppressClickTimer = window.setTimeout(() => {
                    suppressClickTimer = 0;
                    suppressNextClick = false;
                  }, 0);
                };
                const onCancel = () => {
                  if (removePttListeners) {
                    removePttListeners();
                    removePttListeners = null;
                  }
                  if (suppressClickTimer) {
                    window.clearTimeout(suppressClickTimer);
                    suppressClickTimer = 0;
                  }
                  suppressNextClick = false;
                };
                window.addEventListener("pointerup", onUp, { once: true });
                window.addEventListener("pointercancel", onCancel, { once: true });
                removePttListeners = () => {
                  window.removeEventListener("pointerup", onUp);
                  window.removeEventListener("pointercancel", onCancel);
                };
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setSettingsOpen((v) => !v);
              }}
              onClick={() => {
                if (suppressNextClick) {
                  suppressNextClick = false;
                  if (suppressClickTimer) {
                    window.clearTimeout(suppressClickTimer);
                    suppressClickTimer = 0;
                  }
                  return;
                }
                toggleVoice();
              }}
            >
              <IconMic size={12} />
            </button>
            <button
              type="button"
              class={`composer-pill quiet ${settingsOpen() ? "open" : ""}`}
              title="Voice & Microphone Settings (mic device, 5s/10s mic test, dictionary, raw audio)"
              aria-label="Voice & Microphone Settings"
              style="padding:0 5px;min-width:22px;"
              onClick={() => setSettingsOpen((v) => !v)}
            >
              <IconSettings size={11} />
            </button>
          </>
        }
      >
        <div class={`codex-voice-bar ${transcribing() ? "transcribing" : ""}`}>
          <span class="codex-voice-dot" />
          <div class="codex-wave" aria-hidden="true">
            <For each={levels()} keyed={false}>
              {(lvl) => (
                <span
                  class="codex-wave-bar"
                  style={{ transform: `scaleY(${Math.max(0.16, Math.min(1, lvl()))})` }}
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
          <Show when={props.onAutoSend && !attachAudioMode()}>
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
            title={
              autoSend() && props.onAutoSend
                ? "Finish & auto-send (Enter)"
                : "Finish & insert into composer (Enter)"
            }
            onClick={() => flushAndStop(false)}
          >
            {attachAudioMode() ? "Attach" : "Done"}
          </button>
        </div>
      </Show>

      <Show when={settingsOpen()}>
        <div
          ref={(el) => (popoverRef = el)}
          role="dialog"
          aria-label="Voice and Microphone Settings"
          class="glass-menu"
          style={popoverStyle()}
        >
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <strong style="font-size:12.5px;">Voice &amp; Microphone</strong>
            <button type="button" class="mini-btn" onClick={() => setSettingsOpen(false)}>
              Done
            </button>
          </div>

          <div style="display:flex;flex-direction:column;gap:4px;">
            <label style="font-size:11px;color:var(--text-muted);">Input Microphone</label>
            <select
              value={selectedMicId()}
              onChange={(e) => {
                const v = e.currentTarget.value;
                setSelectedMicId(v);
                try {
                  localStorage.setItem(VOICE_MIC_KEY, v);
                } catch {}
              }}
              style="width:100%;background:var(--surface);border:1px solid var(--border);border-radius:6px;padding:4px 6px;font-size:11.5px;color:var(--text);"
            >
              <option value="">System Default Microphone</option>
              <For each={mics()}>
                {(d, idx) => (
                  <option value={d.deviceId}>
                    {d.label || `Microphone ${idx() + 1}`}
                  </option>
                )}
              </For>
            </select>
          </div>

          <div style="display:flex;flex-direction:column;gap:5px;">
            <span style="font-size:11px;color:var(--text-muted);">Test Microphone</span>
            <div style="display:flex;align-items:center;gap:6px;">
              <button
                type="button"
                class="mini-btn"
                disabled={micTestSecLeft() > 0}
                onClick={() => void runMicTest(5)}
              >
                {micTestSecLeft() > 0 ? `Recording (${micTestSecLeft()}s)…` : "Test 5s"}
              </button>
              <button
                type="button"
                class="mini-btn"
                disabled={micTestSecLeft() > 0}
                onClick={() => void runMicTest(10)}
              >
                Test 10s
              </button>
              <Show when={micTestSecLeft() > 0}>
                <button type="button" class="mini-btn" onClick={stopMicTest}>
                  Stop
                </button>
              </Show>
            </div>
            <Show when={micTestUrl()}>
              <audio controls src={micTestUrl()} style="width:100%;height:30px;margin-top:2px;" />
            </Show>
          </div>

          <div style="display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--border);padding-top:8px;">
            <label style="display:flex;align-items:center;gap:7px;cursor:pointer;font-size:11.5px;">
              <input type="checkbox" checked={cleanFillers()} onChange={toggleFillers} />
              <span>Clean filler words (“um”, “uh”, “like”)</span>
            </label>
            <div style="font-size:11px;color:var(--text-muted);">
              Tip: Say <code>“scratch that”</code> to erase the previous clause.
            </div>
            <Show when={props.onAttachAudio}>
              <label style="display:flex;align-items:center;gap:7px;cursor:pointer;font-size:11.5px;">
                <input
                  type="checkbox"
                  checked={attachAudioMode()}
                  onChange={(e) => setAttachAudioMode(e.currentTarget.checked)}
                />
                <span>Attach raw audio clip instead of transcribing</span>
              </label>
            </Show>
          </div>

          <div style="display:flex;flex-direction:column;gap:5px;border-top:1px solid var(--border);padding-top:8px;">
            <span style="font-size:11px;color:var(--text-muted);">Custom Dictionary Replacements</span>
            <div style="display:flex;gap:4px;">
              <input
                type="text"
                placeholder="Spoken…"
                value={dictFrom()}
                onInput={(e) => setDictFrom(e.currentTarget.value)}
                style="flex:1;min-width:0;background:var(--surface);border:1px solid var(--border);border-radius:5px;padding:3px 6px;font-size:11.5px;"
              />
              <input
                type="text"
                placeholder="Replace with…"
                value={dictTo()}
                onInput={(e) => setDictTo(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addDictEntry();
                  }
                }}
                style="flex:1;min-width:0;background:var(--surface);border:1px solid var(--border);border-radius:5px;padding:3px 6px;font-size:11.5px;"
              />
              <button type="button" class="mini-btn" onClick={addDictEntry}>
                Add
              </button>
            </div>
            <Show when={dictEntries().length > 0}>
              <div style="display:flex;flex-direction:column;gap:3px;max-height:110px;overflow-y:auto;">
                <For each={dictEntries()}>
                  {(entry) => (
                    <div style="display:flex;align-items:center;gap:6px;padding:2px 6px;border-radius:5px;background:var(--surface-2);font-size:11px;">
                      <span style="color:var(--text-muted);">{entry.from}</span>
                      <span style="color:var(--text-dim);">→</span>
                      <span style="color:var(--text);font-weight:500;">{entry.to}</span>
                      <span class="spacer" />
                      <button
                        type="button"
                        class="mini-btn"
                        style="padding:0 5px;"
                        onClick={() => removeDictEntry(entry.from)}
                      >
                        ×
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}
