import { Errored, Show, createSignal } from "solid-js";
import type { JSX } from "@solidjs/web";

export interface PaneErrorBoundaryProps {
  /** Human-readable label for the isolated pane or card (e.g. "Diff", "Terminal", "Turn"). */
  label?: string;
  /** Compact inline style for individual turn/markdown cards instead of full-pane layout. */
  compact?: boolean;
  /** Optional handler to close the failed pane from the fallback UI. */
  onClose?: () => void;
  children: JSX.Element;
}

function formatCaughtError(err: unknown): string {
  if (err instanceof Error) {
    return err.message || err.name || "Unexpected render error";
  }
  if (typeof err === "string" && err.trim()) return err.trim();
  try {
    return JSON.stringify(err);
  } catch {
    return String(err ?? "Unexpected render error");
  }
}

export function PaneErrorBoundary(props: PaneErrorBoundaryProps) {
  const [copied, setCopied] = createSignal(false);

  return (
    <Errored
      fallback={(err, reset) => {
        const caught = err();
        const msg = formatCaughtError(caught);
        const stack = caught instanceof Error && caught.stack ? caught.stack : msg;
        try {
          console.error(`[duet] PaneErrorBoundary (${props.label || "pane"}):`, caught);
        } catch {}
        return (
          <div
            class={`pane-error-boundary ${props.compact ? "is-compact" : ""}`}
            role="alert"
          >
            <div class="pane-error-head">
              <span class="pane-error-badge">Render error</span>
              <Show when={props.label}>
                <span class="pane-error-label">{props.label}</span>
              </Show>
            </div>
            <div class="pane-error-msg">{msg}</div>
            <div class="pane-error-actions">
              <button
                type="button"
                class="mini-btn primary"
                onClick={() => reset()}
              >
                Reload {props.compact ? "block" : "pane"}
              </button>
              <button
                type="button"
                class="mini-btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(stack).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1400);
                  });
                }}
              >
                {copied() ? "Copied" : "Copy details"}
              </button>
              <Show when={props.onClose}>
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => props.onClose?.()}
                >
                  Close
                </button>
              </Show>
            </div>
          </div>
        );
      }}
    >
      {props.children}
    </Errored>
  );
}
