import { Show } from "solid-js";

export function ReconnectBanner(props: {
  visible: boolean;
  queuedCount: number;
  onRetryNow: () => void;
}) {
  return (
    <Show when={props.visible}>
      <div class="reconnect-banner" role="status" aria-live="polite">
        <span class="reconnect-dot" />
        <span class="reconnect-text">
          Reconnecting to duet server…
          <Show when={props.queuedCount > 0}>
            {" "}
            ({props.queuedCount} queued message{props.queuedCount === 1 ? "" : "s"} will auto-send)
          </Show>
        </span>
        <button type="button" class="mini-btn" onClick={() => props.onRetryNow()}>
          Retry
        </button>
      </div>
    </Show>
  );
}
