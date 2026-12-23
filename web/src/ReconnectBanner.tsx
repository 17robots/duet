import { Show } from "solid-js";

export function ReconnectBanner(props: {
  visible: boolean;
  queuedCount: number;
  onRetryNow: () => void;
  serverUpdated?: boolean;
  onReload?: () => void;
}) {
  return (
    <>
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
      <Show when={!props.visible && props.serverUpdated}>
        <div class="reconnect-banner" role="alert" aria-live="assertive">
          <span class="reconnect-dot" style="background:var(--warn);" />
          <span class="reconnect-text">
            Duet server restarted — reload to refresh your UI session so approvals, prompts, and settings work.
          </span>
          <button
            type="button"
            class="mini-btn primary"
            onClick={() => (props.onReload ? props.onReload() : window.location.reload())}
          >
            Reload now
          </button>
        </div>
      </Show>
    </>
  );
}
