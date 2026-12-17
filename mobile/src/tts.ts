import { requireOptionalNativeModule } from "expo-modules-core";

export const TTS_SPEEDS = [0.8, 1.0, 1.25, 1.5, 1.75, 2.0] as const;

export interface MobileTtsState {
  speaking: boolean;
  activeId: string | null;
  chunkIndex: number;
  chunkCount: number;
  rate: number;
  skipCode: boolean;
  supported: boolean;
}

interface ExpoSpeechNative {
  speak?: (
    id: string,
    text: string,
    options: { language?: string; pitch?: number; rate?: number; volume?: number },
  ) => void;
  stop?: () => Promise<void> | void;
  addListener?: (eventName: string, listener: (payload: { id?: string }) => void) => { remove?: () => void };
}

let nativeSpeech: ExpoSpeechNative | null = null;
try {
  nativeSpeech = requireOptionalNativeModule<ExpoSpeechNative>("ExpoSpeech");
} catch {
  nativeSpeech = null;
}

function getWebSpeech(): SpeechSynthesis | null {
  const g = globalThis as unknown as { speechSynthesis?: SpeechSynthesis };
  return g?.speechSynthesis ?? null;
}

export function isTtsSupported(): boolean {
  return Boolean(nativeSpeech?.speak || getWebSpeech());
}

let state: MobileTtsState = {
  speaking: false,
  activeId: null,
  chunkIndex: 0,
  chunkCount: 0,
  rate: 1.0,
  skipCode: true,
  supported: isTtsSupported(),
};

const listeners = new Set<(next: MobileTtsState) => void>();
let sessionSeq = 0;
let currentChunks: string[] = [];
let activeUtteranceId = "";
let nativeSubDone: { remove?: () => void } | null = null;
let nativeSubStop: { remove?: () => void } | null = null;
let nativeSubErr: { remove?: () => void } | null = null;

function emit(patch: Partial<MobileTtsState>) {
  state = { ...state, ...patch };
  for (const fn of listeners) {
    try {
      fn(state);
    } catch {
      // ignore subscriber error
    }
  }
}

export function getTtsState(): MobileTtsState {
  return state;
}

export function subscribeTts(fn: (next: MobileTtsState) => void): () => void {
  listeners.add(fn);
  fn(state);
  return () => {
    listeners.delete(fn);
  };
}

function cleanTextForSpeech(raw: string, skipCode: boolean): string {
  let s = raw || "";
  if (skipCode) {
    s = s.replace(/```[\s\S]*?```/g, " (code block skipped) ");
  } else {
    s = s.replace(/```[a-zA-Z0-9_-]*\n?/g, " ").replace(/```/g, " ");
  }
  s = s
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[*_~#>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function splitChunks(cleaned: string): string[] {
  if (!cleaned) return [];
  const sentences = cleaned.split(/(?<=[.!?])\s+/);
  const out: string[] = [];
  for (const sent of sentences) {
    const trimmed = sent.trim();
    if (!trimmed) continue;
    if (trimmed.length <= 240) {
      out.push(trimmed);
      continue;
    }
    const words = trimmed.split(/\s+/);
    let buf = "";
    for (const w of words) {
      if (buf.length + w.length + 1 > 220 && buf) {
        out.push(buf);
        buf = w;
      } else {
        buf = buf ? `${buf} ${w}` : w;
      }
    }
    if (buf) out.push(buf);
  }
  return out;
}

function clearNativeListeners() {
  try {
    nativeSubDone?.remove?.();
  } catch {}
  try {
    nativeSubStop?.remove?.();
  } catch {}
  try {
    nativeSubErr?.remove?.();
  } catch {}
  nativeSubDone = null;
  nativeSubStop = null;
  nativeSubErr = null;
}

export function stopTts(): void {
  sessionSeq += 1;
  activeUtteranceId = "";
  currentChunks = [];
  clearNativeListeners();
  try {
    void nativeSpeech?.stop?.();
  } catch {}
  try {
    getWebSpeech()?.cancel();
  } catch {}
  emit({ speaking: false, activeId: null, chunkIndex: 0, chunkCount: 0 });
}

function speakChunkAt(seq: number, idx: number): void {
  if (seq !== sessionSeq) return;
  if (idx >= currentChunks.length) {
    clearNativeListeners();
    emit({ speaking: false, activeId: null, chunkIndex: 0, chunkCount: 0 });
    return;
  }
  const chunk = currentChunks[idx];
  emit({ speaking: true, chunkIndex: idx, chunkCount: currentChunks.length });

  if (nativeSpeech?.speak) {
    const uid = `duet-tts-${seq}-${idx}`;
    activeUtteranceId = uid;
    clearNativeListeners();
    if (nativeSpeech.addListener) {
      nativeSubDone = nativeSpeech.addListener("Exponent.speakingDone", (ev) => {
        if (seq !== sessionSeq) return;
        if (ev?.id && ev.id !== activeUtteranceId) return;
        speakChunkAt(seq, idx + 1);
      });
      nativeSubErr = nativeSpeech.addListener("Exponent.speakingError", (ev) => {
        if (seq !== sessionSeq) return;
        if (ev?.id && ev.id !== activeUtteranceId) return;
        speakChunkAt(seq, idx + 1);
      });
      nativeSubStop = nativeSpeech.addListener("Exponent.speakingStopped", (ev) => {
        if (seq !== sessionSeq) return;
        if (ev?.id && ev.id !== activeUtteranceId) return;
        clearNativeListeners();
        emit({ speaking: false, activeId: null, chunkIndex: 0, chunkCount: 0 });
      });
    }
    try {
      nativeSpeech.speak(uid, chunk, { rate: state.rate, pitch: 1.0, volume: 1.0 });
    } catch {
      stopTts();
    }
    return;
  }

  const web = getWebSpeech();
  const Utter = (globalThis as unknown as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance })
    .SpeechSynthesisUtterance;
  if (web && Utter) {
    try {
      const u = new Utter(chunk);
      u.rate = state.rate;
      u.onend = () => speakChunkAt(seq, idx + 1);
      u.onerror = () => speakChunkAt(seq, idx + 1);
      web.speak(u);
    } catch {
      stopTts();
    }
    return;
  }

  emit({ speaking: false, activeId: null, chunkIndex: 0, chunkCount: 0 });
}

export function speakMessage(id: string, rawMarkdown: string): boolean {
  if (!isTtsSupported()) return false;
  if (state.speaking && state.activeId === id) {
    stopTts();
    return true;
  }
  stopTts();
  const cleaned = cleanTextForSpeech(rawMarkdown, state.skipCode);
  const chunks = splitChunks(cleaned);
  if (chunks.length === 0) return false;
  sessionSeq += 1;
  const seq = sessionSeq;
  currentChunks = chunks;
  emit({ speaking: true, activeId: id, chunkIndex: 0, chunkCount: chunks.length });
  speakChunkAt(seq, 0);
  return true;
}

export function cycleTtsSpeed(): number {
  const curIdx = TTS_SPEEDS.indexOf(state.rate as (typeof TTS_SPEEDS)[number]);
  const next = TTS_SPEEDS[(curIdx + 1) % TTS_SPEEDS.length];
  emit({ rate: next });
  return next;
}

export function toggleTtsSkipCode(): boolean {
  const next = !state.skipCode;
  emit({ skipCode: next });
  return next;
}
