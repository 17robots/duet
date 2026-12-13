import { Show, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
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

export interface VoiceInputButtonProps {
  soundEnabled?: boolean;
  onTranscript: (text: string) => void;
  onStatusChange?: (status: { recording: boolean; interim: string; transcribing: boolean }) => void;
  onError?: (msg: string) => void;
}

export function VoiceInputButton(props: VoiceInputButtonProps) {
  const [recording, setRecording] = createSignal(false);
  const [transcribing, setTranscribing] = createSignal(false);
  let recognition: SpeechRecognitionLike | null = null;
  let mediaRecorder: MediaRecorder | null = null;
  let mediaStream: MediaStream | null = null;
  let chunks: Blob[] = [];

  const emitStatus = (rec: boolean, interim: string, trans: boolean) => {
    props.onStatusChange?.({ recording: rec, interim, transcribing: trans });
  };

  const stopAll = () => {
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
    if (recording()) {
      setRecording(false);
      if (props.soundEnabled !== false) playVoiceTick(false);
      emitStatus(false, "", transcribing());
    }
  };

  onCleanup(() => stopAll());

  const startMediaFallback = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      props.onError?.("Microphone capture is not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStream = stream;
      chunks = [];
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
        const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
        chunks = [];
        for (const tr of stream.getTracks()) tr.stop();
        mediaStream = null;
        mediaRecorder = null;
        if (blob.size < 200) {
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
                props.onTranscript(res.text.trim());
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
      if (props.soundEnabled !== false) playVoiceTick(true);
      emitStatus(true, "Recording audio… click mic to transcribe", false);
    } catch (err) {
      props.onError?.(err instanceof Error ? err.message : "Microphone permission denied");
    }
  };

  const toggleVoice = () => {
    if (recording()) {
      stopAll();
      return;
    }
    if (transcribing()) return;

    const Speech = getSpeechCtor();
    if (Speech) {
      try {
        const rec = new Speech();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = navigator.language || "en-US";
        rec.onresult = (ev) => {
          let interim = "";
          let finalText = "";
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const r = ev.results[i];
            if (r.isFinal) finalText += r[0].transcript;
            else interim += r[0].transcript;
          }
          if (finalText.trim()) {
            props.onTranscript(finalText.trim());
          }
          emitStatus(true, interim.trim(), false);
        };
        rec.onerror = (ev) => {
          const code = ev.error || "";
          if (code === "not-allowed" || code === "service-not-allowed") {
            props.onError?.("Microphone access blocked — allow microphone permissions.");
            stopAll();
            return;
          }
          // On network / unavailable browser speech engine, fall back seamlessly to MediaRecorder + Whisper
          if (code === "network" || code === "language-not-supported" || code === "audio-capture") {
            recognition = null;
            setRecording(false);
            void startMediaFallback();
          }
        };
        rec.onend = () => {
          if (recognition === rec) {
            recognition = null;
            setRecording(false);
            emitStatus(false, "", false);
          }
        };
        recognition = rec;
        rec.start();
        setRecording(true);
        if (props.soundEnabled !== false) playVoiceTick(true);
        emitStatus(true, "", false);
        return;
      } catch {
        // Fallback to MediaRecorder
      }
    }

    void startMediaFallback();
  };

  return (
    <button
      type="button"
      class={`composer-pill quiet voice-btn ${recording() ? "recording" : ""} ${transcribing() ? "transcribing" : ""}`}
      title={
        recording()
          ? "Stop voice dictation"
          : transcribing()
            ? "Transcribing voice…"
            : "Voice dictation (live speech or Whisper)"
      }
      onClick={() => toggleVoice()}
    >
      <IconMic size={12} />
      <Show when={recording()}>
        <span class="voice-bars" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      </Show>
      <Show when={transcribing()}>
        <span class="voice-lbl">…</span>
      </Show>
    </button>
  );
}
