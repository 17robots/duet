import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconPlus } from "./icons";
import { cleanPromptText } from "./MentionMenu";
import { importSourceLabel, type RunRecord } from "./types";

export type VerticalTabsFilter = "all" | "working" | "settled";

export interface ThreadTabsSidebarProps {
  open: boolean;
  pinned?: boolean;
  tab: VerticalTabsFilter;
  search: string;
  runs: RunRecord[];
  activeWorkspace: string;
  openRunIds: Set<string>;
  focusedRunId?: string;
  workingCount: number;
  settledCount: number;
  doneWorkingCount: number;
  onTabChange: (tab: VerticalTabsFilter) => void;
  onSearchChange: (q: string) => void;
  onTogglePin?: () => void;
  onClose: () => void;
  onOpenRun: (run: RunRecord) => void;
  onStackRun: (run: RunRecord) => void;
  onNewThread: () => void;
  onSettleRun: (runId: string) => void;
  onSweepAll: () => void;
  onDeleteRun: (runId: string) => void;
  onReorderRunColumns?: (dragRunId: string, targetRunId: string) => void;
}

function relativeTimeShort(ts: number): string {
  if (!ts) return "";
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
}

export function ThreadTabsSidebar(props: ThreadTabsSidebarProps) {
  const [wsOnly, setWsOnly] = createSignal(false);
  const [activeIdx, setActiveIdx] = createSignal(0);
  const [showAll, setShowAll] = createSignal(false);
  const [dragRunId, setDragRunId] = createSignal("");
  const [dragOverRunId, setDragOverRunId] = createSignal("");
  let searchRef: HTMLInputElement | undefined;

  createEffect(
    () => props.open,
    (isOpen) => {
      if (isOpen) {
        setActiveIdx(0);
        setShowAll(false);
        requestAnimationFrame(() => searchRef?.focus());
      }
    },
  );

  const filteredRuns = createMemo(() => {
    const q = props.search.trim().toLowerCase();
    const tab = props.tab;
    const onlyWs = wsOnly();
    const curWs = props.activeWorkspace;
    const list = props.runs
      .filter((r) => {
        if (r.thread_kind === "subagent") return false;
        if (tab === "working" && r.archived) return false;
        if (tab === "settled" && !r.archived) return false;
        if (onlyWs && (r.workspace || "main") !== curWs) return false;
        if (!q) return true;
        const src = importSourceLabel(r.external_ref, r.workflow_name).toLowerCase();
        return (
          (r.title || "").toLowerCase().includes(q) ||
          (r.prompt || "").toLowerCase().includes(q) ||
          (r.settle_note || "").toLowerCase().includes(q) ||
          (r.workspace || "").toLowerCase().includes(q) ||
          src.includes(q)
        );
      })
      .sort((a, b) => {
        // Active/running threads bubble to the top in All/Working views, then pinned, then most recent
        if (!a.archived !== !b.archived) return a.archived ? 1 : -1;
        const aRun = a.status === "running" ? 1 : 0;
        const bRun = b.status === "running" ? 1 : 0;
        if (aRun !== bRun) return bRun - aRun;
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0);
      });
    return list;
  });

  const visibleRuns = createMemo(() => {
    const all = filteredRuns();
    if (showAll() || props.search.trim().length > 0 || all.length <= 120) return all;
    return all.slice(0, 120);
  });

  createEffect(
    () => [props.search, props.tab, wsOnly()] as const,
    () => {
      setActiveIdx(0);
    },
  );

  const handleKeyDown = (e: KeyboardEvent) => {
    const list = visibleRuns();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (list.length > 0) setActiveIdx((i) => Math.min(list.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (list.length > 0) setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      const target = list[activeIdx()];
      if (target) {
        e.preventDefault();
        props.onOpenRun(target);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
    }
  };

  return (
    <Show when={props.open}>
      <aside
        class={`vtabs-sidebar ${props.pinned ? "is-pinned" : ""}`}
        aria-label="Threads Vertical Tabs"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div class="vtabs-head">
          <div class="vtabs-head-left">
            <span class="vtabs-title">Threads</span>
            <span class="vtabs-total">{filteredRuns().length}</span>
          </div>
          <div class="vtabs-head-actions">
            <Show when={props.tab !== "settled" && props.doneWorkingCount > 0}>
              <button
                type="button"
                class="mini-btn"
                title="Settle all completed unpinned threads in this workspace"
                onClick={() => props.onSweepAll()}
              >
                ✓ Sweep
              </button>
            </Show>
            <button
              type="button"
              class="mini-btn"
              title="Start a new thread"
              onClick={() => {
                props.onClose();
                props.onNewThread();
              }}
            >
              <IconPlus size={11} />
              <span>New</span>
            </button>
            <Show when={props.onTogglePin}>
              <button
                type="button"
                class={`icon-btn vtabs-pin-btn ${props.pinned ? "active" : ""}`}
                title={props.pinned ? "Unpin sidebar (return to overlay drawer)" : "Pin sidebar open alongside threads"}
                aria-label={props.pinned ? "Unpin threads sidebar" : "Pin threads sidebar"}
                onClick={() => props.onTogglePin?.()}
              >
                {props.pinned ? "⇤" : "⇥"}
              </button>
            </Show>
            <button
              type="button"
              class="icon-btn"
              title="Close threads sidebar (Esc)"
              aria-label="Close threads sidebar"
              onClick={() => props.onClose()}
            >
              ×
            </button>
          </div>
        </div>

        <div class="vtabs-search-wrap">
          <input
            ref={searchRef}
            class="vtabs-search-input"
            type="text"
            placeholder="Search active & prior threads…"
            value={props.search}
            onInput={(e) => props.onSearchChange(e.currentTarget.value)}
          />
          <Show when={props.search.length > 0}>
            <button
              type="button"
              class="vtabs-search-clear"
              aria-label="Clear search"
              onClick={() => {
                props.onSearchChange("");
                searchRef?.focus();
              }}
            >
              ×
            </button>
          </Show>
        </div>

        <div class="vtabs-controls">
          <div class="segmented-group vtabs-tabs">
            <button
              type="button"
              class={`seg-btn ${props.tab === "all" ? "active" : ""}`}
              onClick={() => props.onTabChange("all")}
            >
              <span>All</span>
              <span class="seg-count">{props.workingCount + props.settledCount}</span>
            </button>
            <button
              type="button"
              class={`seg-btn ${props.tab === "working" ? "active" : ""}`}
              onClick={() => props.onTabChange("working")}
            >
              <span>Working</span>
              <span class="seg-count">{props.workingCount}</span>
            </button>
            <button
              type="button"
              class={`seg-btn ${props.tab === "settled" ? "active" : ""}`}
              onClick={() => props.onTabChange("settled")}
            >
              <span>Settled</span>
              <span class="seg-count">{props.settledCount}</span>
            </button>
          </div>

          <button
            type="button"
            class={`vtabs-scope-btn ${wsOnly() ? "active" : ""}`}
            title="Toggle between all projects and the current workspace"
            onClick={() => setWsOnly((v) => !v)}
          >
            {wsOnly() ? `/${props.activeWorkspace}` : "All rows"}
          </button>
        </div>

        <div class="vtabs-list" role="listbox">
          <For
            each={visibleRuns()}
            keyed={(r) => r.id}
            fallback={
              <div class="vtabs-empty">
                {props.search.trim()
                  ? `No threads match "${props.search.trim()}"`
                  : props.tab === "settled"
                    ? "No settled threads yet."
                    : "No active threads."}
              </div>
            }
          >
            {(r, idx) => {
              const title = () =>
                (r().title || "").trim() ||
                cleanPromptText(r().prompt, r().workflow_name || "Thread");
              const isOpenInStrip = () => props.openRunIds.has(r().id);
              const isFocused = () => props.focusedRunId === r().id;
              const isHighlighted = () => idx() === activeIdx();
              const srcTag = () => importSourceLabel(r().external_ref, r().workflow_name);
              const relTime = () => relativeTimeShort(r().updated_at || r().created_at);
              return (
                <div
                  class={`vtab-row ${isFocused() ? "focused" : ""} ${isOpenInStrip() ? "in-strip" : ""} ${isHighlighted() ? "kb-active" : ""} ${r().archived ? "is-settled" : ""} ${dragOverRunId() === r().id ? "drag-over" : ""}`}
                  role="option"
                  aria-selected={isFocused() ? "true" : "false"}
                  draggable={isOpenInStrip() && Boolean(props.onReorderRunColumns) ? "true" : "false"}
                  onDragStart={(e) => {
                    if (!isOpenInStrip()) return;
                    setDragRunId(r().id);
                    e.dataTransfer?.setData("text/plain", r().id);
                    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    if (!dragRunId() || dragRunId() === r().id || !isOpenInStrip()) return;
                    e.preventDefault();
                    setDragOverRunId(r().id);
                  }}
                  onDragLeave={() => {
                    if (dragOverRunId() === r().id) setDragOverRunId("");
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const src = dragRunId();
                    setDragRunId("");
                    setDragOverRunId("");
                    if (src && src !== r().id && isOpenInStrip()) {
                      props.onReorderRunColumns?.(src, r().id);
                    }
                  }}
                  onDragEnd={() => {
                    setDragRunId("");
                    setDragOverRunId("");
                  }}
                  onMouseEnter={() => setActiveIdx(idx())}
                >
                  <button
                    type="button"
                    class="vtab-hit"
                    onClick={() => props.onOpenRun(r())}
                  >
                    <span
                      class={
                        r().status === "running"
                          ? "t-dot running"
                          : r().status === "waiting_approval" || r().status === "rate_limited"
                            ? "t-dot warn"
                            : r().archived
                              ? "t-dot settled"
                              : r().status === "completed"
                                ? "t-dot ok"
                                : "t-dot"
                      }
                    />
                    <span class="vtab-copy">
                      <span class="vtab-title-row">
                        <span class="vtab-title">
                          <Show when={r().pinned}>
                            <span class="tp-pin-inline">★</span>
                          </Show>
                          {title()}
                        </span>
                        <Show when={relTime()}>
                          <span class="vtab-time">{relTime()}</span>
                        </Show>
                      </span>
                      <span class="vtab-meta">
                        <span class="vtab-ws">/{r().workspace || "main"}</span>
                        <Show when={isOpenInStrip()}>
                          <span class="vtab-open-pill">open</span>
                        </Show>
                        <Show when={srcTag()}>
                          <span class="vtab-src">{srcTag()}</span>
                        </Show>
                        <Show when={r().settle_note}>
                          <span class="vtab-note">· {r().settle_note}</span>
                        </Show>
                      </span>
                    </span>
                  </button>

                  <div class="vtab-acts">
                    <button
                      type="button"
                      class="vtab-act-btn"
                      title="Stack below focused column"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onStackRun(r());
                      }}
                    >
                      ⤓
                    </button>
                    <Show
                      when={r().archived}
                      fallback={
                        <button
                          type="button"
                          class="vtab-act-btn"
                          title="Settle thread"
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onSettleRun(r().id);
                          }}
                        >
                          ✓
                        </button>
                      }
                    >
                      <button
                        type="button"
                        class="vtab-act-btn"
                        title="Restore thread to strip"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onOpenRun(r());
                        }}
                      >
                        ↺
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="vtab-act-btn del"
                      title="Delete thread permanently"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onDeleteRun(r().id);
                      }}
                    >
                      ×
                    </button>
                  </div>
                </div>
              );
            }}
          </For>

          <Show when={!showAll() && filteredRuns().length > visibleRuns().length}>
            <button
              type="button"
              class="vtabs-more-btn"
              onClick={() => setShowAll(true)}
            >
              Show all {filteredRuns().length} threads
            </button>
          </Show>
        </div>
      </aside>
    </Show>
  );
}
