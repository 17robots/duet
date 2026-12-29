import { Show, createMemo, createSignal } from "solid-js";
import { IconGitPr } from "./icons";
import { WIDTH_LABELS } from "./paneWidths";
import {
  type PrReference,
  fetchPrInspectCached,
  getCachedPr,
  openInExternalBrowser,
  prCacheKey,
  prStateKind,
  prStateLabel,
} from "./PrCard";
import { PrPeekDrawer } from "./PrPeekDrawer";
import { Spinner } from "./PrShared";
import type { ColumnWidthPreset } from "./types";

export interface PrPaneProps {
  pr: PrReference;
  dir: string;
  activeRunId?: string;
  focused: boolean;
  zenFocused: boolean;
  overviewMode: boolean;
  columnWidth: ColumnWidthPreset;
  isStacked: boolean;
  canConsumeRight: boolean;
  onFocus: () => void;
  onToggleZenFocus: () => void;
  onCycleWidth: () => void;
  onConsumeRight: () => void;
  onExpel: () => void;
  onClosePane: () => void;
  onOpenDiffColumn?: (dir: string) => void;
  onFixCi?: (prompt: string) => void;
  onAddToChat?: (prompt: string) => void;
  onSelectPr?: (pr: PrReference) => void;
  onCheckoutPr?: (prNumber: string, path: string, branch: string) => void;
  onOpenRun?: (runId: string) => void;
  onNotify?: (msg: string) => void;
  onMerged?: (info: { prNumber: string; headBranch?: string; dir: string; sourceRunId?: string }) => void;
}

export function PrPane(props: PrPaneProps) {
  const [refreshing, setRefreshing] = createSignal(false);
  const [refreshToken, setRefreshToken] = createSignal(0);
  const info = createMemo(() => getCachedPr(prCacheKey(props.pr)));
  const kind = createMemo(() => prStateKind(info(), props.pr.draftHint));

  const handleRefresh = async () => {
    if (refreshing()) return;
    setRefreshing(true);
    setRefreshToken((v) => v + 1);
    try {
      await fetchPrInspectCached(props.pr, props.dir, { force: true });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <article
      class={`thread-pane pr-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => props.onFocus()}
    >
      <header class="tp-header">
        <div class="tp-header-left">
          <span class={`pr-inline-icon compact st-${kind()}`} aria-hidden="true">
            <IconGitPr size={13} />
          </span>
          <span class="tp-title pr-pane-title" title={`${info()?.repo || props.pr.repo} #${props.pr.number}`}>
            {info()?.repo || props.pr.repo} #{props.pr.number}
          </span>
          <span class={`pr-state-pill st-${kind()}`}>{prStateLabel(kind())}</span>
        </div>

        <div class="tp-header-right">
          <button
            type="button"
            class="icon-btn"
            title={refreshing() ? "Refreshing PR status & CI checks…" : "Refresh PR status & CI checks"}
            disabled={refreshing()}
            onClick={(e) => {
              e.stopPropagation();
              void handleRefresh();
            }}
          >
            <Show when={refreshing()} fallback="↻">
              <Spinner size={12} />
            </Show>
          </button>
          <Show when={props.onOpenDiffColumn}>
            <button
              type="button"
              class="icon-btn"
              title="Open full Git / PR diff in an adjacent column"
              onClick={(e) => {
                e.stopPropagation();
                props.onOpenDiffColumn?.(props.dir);
              }}
            >
              ±
            </button>
          </Show>
          <button
            type="button"
            class="pr-peek-open-btn"
            title={`Open ${info()?.url || props.pr.url} in browser`}
            onClick={(e) => {
              e.stopPropagation();
              openInExternalBrowser(info()?.url || props.pr.url);
            }}
          >
            Open ↗
          </button>
          <Show when={!props.overviewMode}>
            <button
              type="button"
              class="icon-btn"
              title={props.zenFocused ? "Return to strip (Alt+F)" : "Focus pane (Alt+F)"}
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleZenFocus();
              }}
            >
              {props.zenFocused ? "⤡" : "⤢"}
            </button>
          </Show>
          <Show when={!props.zenFocused && !props.overviewMode}>
            <button
              type="button"
              class="icon-btn width-btn"
              title="Cycle column width (Alt+R)"
              onClick={(e) => {
                e.stopPropagation();
                props.onCycleWidth();
              }}
            >
              {WIDTH_LABELS[props.columnWidth]}
            </button>
            <Show when={props.isStacked}>
              <button
                type="button"
                class="icon-btn"
                title="Expel pane (Alt+E)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onExpel();
                }}
              >
                ↗
              </button>
            </Show>
            <Show when={props.canConsumeRight}>
              <button
                type="button"
                class="icon-btn"
                title="Stack right column (Alt+C)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onConsumeRight();
                }}
              >
                ⊞
              </button>
            </Show>
          </Show>
          <button
            type="button"
            class="icon-btn"
            title="Close PR window (Alt+W)"
            onClick={(e) => {
              e.stopPropagation();
              props.onClosePane();
            }}
          >
            ×
          </button>
        </div>
      </header>

      <div class="pr-pane-body">
        <PrPeekDrawer
          embedded
          pr={props.pr}
          dir={props.dir}
          activeRunId={props.activeRunId}
          refreshToken={refreshToken()}
          onClose={() => props.onClosePane()}
          onOpenDiffColumn={props.onOpenDiffColumn}
          onFixCi={props.onFixCi}
          onAddToChat={props.onAddToChat}
          onSelectPr={props.onSelectPr}
          onCheckoutPr={props.onCheckoutPr}
          onOpenRun={props.onOpenRun}
          onNotify={props.onNotify}
          onMerged={props.onMerged}
        />
      </div>
    </article>
  );
}
