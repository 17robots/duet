import { createSignal, onCleanup } from "solid-js";
import type { JSX } from "@solidjs/web";

export interface RedactedTextProps {
  text?: string;
  children?: JSX.Element;
  defaultRevealed?: boolean;
  class?: string;
  mono?: boolean;
  autoHideMs?: number;
  label?: string;
}

export function RedactedText(props: RedactedTextProps) {
  const [revealed, setRevealed] = createSignal(Boolean(props.defaultRevealed));
  let hideTimer = 0;

  const clearHideTimer = () => {
    if (hideTimer) {
      window.clearTimeout(hideTimer);
      hideTimer = 0;
    }
  };

  onCleanup(clearHideTimer);

  const toggle = (e: Event) => {
    e.stopPropagation();
    clearHideTimer();
    const next = !revealed();
    setRevealed(next);
    if (next && props.autoHideMs && props.autoHideMs > 0) {
      hideTimer = window.setTimeout(() => {
        setRevealed(false);
        hideTimer = 0;
      }, props.autoHideMs);
    }
  };

  return (
    <span
      role="button"
      tabindex={0}
      class={`redacted-text ${revealed() ? "is-revealed" : "is-redacted"} ${props.class ?? ""}`}
      title={revealed() ? "Click to hide" : "Click to reveal"}
      aria-label={
        props.label
          ? `${props.label}: ${revealed() ? "Click to hide" : "Click to reveal"}`
          : revealed()
            ? "Click to hide"
            : "Click to reveal"
      }
      aria-pressed={revealed() ? "true" : "false"}
      onClick={toggle}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggle(e);
        }
      }}
      style={`display:inline-flex;align-items:center;gap:4px;cursor:pointer;border-radius:4px;padding:0 4px;background:${
        revealed() ? "rgba(255,255,255,0.04)" : "rgba(255,255,255,0.06)"
      };border:1px solid ${
        revealed() ? "var(--border)" : "var(--border-strong)"
      };${props.mono ? "font-family:var(--mono);" : ""}`}
    >
      <span
        aria-hidden={!revealed() ? "true" : undefined}
        style={`user-select:${revealed() ? "text" : "none"};`}
      >
        {revealed() ? (props.text ?? props.children) : "••••••••••••"}
      </span>
    </span>
  );
}
