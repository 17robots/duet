import { Show } from "solid-js";
import { WIDTH_LABELS } from "./paneWidths";
import type { ColumnWidthPreset } from "./types";

export interface PaneHeaderActionsProps {
  zenFocused?: boolean;
  overviewMode?: boolean;
  columnWidth?: ColumnWidthPreset;
  isStacked?: boolean;
  canConsumeRight?: boolean;
  focusTitle?: string;
  focusAriaLabel?: string;
  unfocusAriaLabel?: string;
  closeTitle?: string;
  closeAriaLabel?: string;
  closeAlwaysVisible?: boolean;
  widthBtnClass?: string;
  consumeIcon?: string;
  allowConsumeWhenStacked?: boolean;
  onToggleZenFocus?: () => void;
  onCycleWidth?: () => void;
  onExpel?: () => void;
  onConsumeRight?: () => void;
  onClose: () => void;
}

export function PaneHeaderActions(props: PaneHeaderActionsProps) {
  const showWindowControls = () => !props.zenFocused && !props.overviewMode;
  const closeBtn = () => (
    <button
      type="button"
      class="icon-btn"
      title={props.closeTitle ?? "Close pane (Alt+W)"}
      aria-label={props.closeAriaLabel}
      onClick={(e) => {
        e.stopPropagation();
        props.onClose();
      }}
    >
      ×
    </button>
  );

  return (
    <>
      <Show when={!props.overviewMode && props.onToggleZenFocus}>
        <button
          type="button"
          class={`icon-btn ${props.zenFocused ? "active" : ""}`}
          title={props.focusTitle ?? (props.zenFocused ? "Return to strip (Alt+F)" : "Focus pane (Alt+F)")}
          aria-label={props.zenFocused ? props.unfocusAriaLabel : props.focusAriaLabel}
          onClick={(e) => {
            e.stopPropagation();
            props.onToggleZenFocus?.();
          }}
        >
          {props.zenFocused ? "⤡" : "⤢"}
        </button>
      </Show>
      <Show when={showWindowControls()}>
        <Show when={props.onCycleWidth && props.columnWidth}>
          <button
            type="button"
            class={props.widthBtnClass ?? "icon-btn"}
            title="Cycle column width (Alt+R)"
            aria-label="Cycle column width"
            onClick={(e) => {
              e.stopPropagation();
              props.onCycleWidth?.();
            }}
          >
            {WIDTH_LABELS[props.columnWidth!]}
          </button>
        </Show>
        <Show when={props.isStacked && props.onExpel}>
          <button
            type="button"
            class="icon-btn"
            title="Expel pane (Alt+E)"
            aria-label="Expel pane"
            onClick={(e) => {
              e.stopPropagation();
              props.onExpel?.();
            }}
          >
            ↗
          </button>
        </Show>
        <Show when={(props.allowConsumeWhenStacked || !props.isStacked) && props.canConsumeRight && props.onConsumeRight}>
          <button
            type="button"
            class="icon-btn"
            title="Stack right column (Alt+C)"
            aria-label="Stack right column"
            onClick={(e) => {
              e.stopPropagation();
              props.onConsumeRight?.();
            }}
          >
            {props.consumeIcon ?? "⇳"}
          </button>
        </Show>
        <Show when={!props.closeAlwaysVisible}>{closeBtn()}</Show>
      </Show>
      <Show when={props.closeAlwaysVisible}>{closeBtn()}</Show>
    </>
  );
}
