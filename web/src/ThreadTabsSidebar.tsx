import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconChevronDown, IconPlus } from "./icons";
import { cleanPromptText } from "./MentionMenu";
import { HOME_WS } from "./stripState";
import { importSourceLabel, type RunRecord } from "./types";

export type VerticalTabsFilter = "all" | "working" | "parked" | "settled";

export interface ThreadTabsSidebarProps {
  open: boolean;
  pinned?: boolean;
  tab: VerticalTabsFilter;
  search: string;
  runs: RunRecord[];
  activeWorkspace: string;
  liveMode?: boolean;
  liveActiveCount?: number;
  runningCount?: number;
  attentionCount?: number;
  openRunIds: Set<string>;
  allOpenRunIds?: Set<string>;
  parkedRunIds?: Set<string>;
  unreadRunIds?: Set<string>;
  liveStatusById?: Record<string, string>;
  focusedRunId?: string;
  workingCount: number;
  parkedCount?: number;
  settledCount: number;
  doneWorkingCount: number;
  onTabChange: (tab: VerticalTabsFilter) => void;
  onSearchChange: (q: string) => void;
  onToggleLiveMode?: () => void;
  onTogglePin?: () => void;
  onClose: () => void;
  onOpenRun: (run: RunRecord) => void;
  onOpenWorkspace?: (ws: string) => void;
  onParkRun?: (run: RunRecord) => void;
  onRestoreParkedRun?: (runId: string) => void;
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
  const [grouped, setGrouped] = createSignal(
    localStorage.getItem("duet.ui.vtabsGrouped") !== "0",
  );
  const [collapsedGroups, setCollapsedGroups] = createSignal<Record<string, boolean>>({});
  const [activeIdx, setActiveIdx] = createSignal(0);
  const [showAll, setShowAll] = createSignal(false);
  const [dragRunId, setDragRunId] = createSignal("");
  const [dragOverRunId, setDragOverRunId] = createSignal("");
  let searchRef: HTMLInputElement | undefined;

  const toggleGrouped = () => {
    setGrouped((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("duet.ui.vtabsGrouped", next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  const toggleGroupCollapsed = (ws: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [ws]: !prev[ws] }));
  };

  const liveStatusOf = (r: RunRecord): string =>
    props.liveStatusById?.[r.id] ?? r.status;

  const isParked = (id: string): boolean => Boolean(props.parkedRunIds?.has(id));
  const isUnread = (id: string): boolean => Boolean(props.unreadRunIds?.has(id));
  const isOnAnyStrip = (id: string): boolean =>
    Boolean(props.allOpenRunIds ? props.allOpenRunIds.has(id) : props.openRunIds.has(id));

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
        if (tab === "parked" && (r.archived || !isParked(r.id))) return false;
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
        if (!a.archived !== !b.archived) return a.archived ? 1 : -1;
        const aSt = liveStatusOf(a);
        const bSt = liveStatusOf(b);
        const rank = (r: RunRecord, st: string) => {
          if (st === "waiting_approval" || st === "waiting_input") return 0;
          if (st === "running") return 1;
          if (st === "rate_limited" || st === "failed") return 2;
          if (isUnread(r.id)) return 3;
          if (isParked(r.id)) return 5;
          return 4;
        };
        const ra = rank(a, aSt);
        const rb = rank(b, bSt);
        if (ra !== rb) return ra - rb;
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

  const showGroupedMode = createMemo(
    () =>
      grouped() &&
      !wsOnly() &&
      props.search.trim().length === 0 &&
      props.tab !== "settled",
  );

  const groupedByWorkspace = createMemo(() => {
    const map = new Map<
      string,
      { ws: string; runs: RunRecord[]; running: number; attn: number; unread: number; parked: number }
    >();
    for (const r of visibleRuns()) {
      const ws = r.workspace || "main";
      let entry = map.get(ws);
      if (!entry) {
        entry = { ws, runs: [], running: 0, attn: 0, unread: 0, parked: 0 };
        map.set(ws, entry);
      }
      entry.runs.push(r);
      if (!r.archived) {
        const st = liveStatusOf(r);
        if (st === "running") entry.running += 1;
        else if (st === "waiting_approval" || st === "waiting_input" || st === "rate_limited") {
          entry.attn += 1;
        }
        if (isUnread(r.id)) entry.unread += 1;
        if (isParked(r.id)) entry.parked += 1;
      }
    }
    const groups = Array.from(map.values());
    groups.sort((a, b) => {
      // Active workspace or urgent/running projects bubble to the top; Home first when tied
      if (a.attn !== b.attn) return b.attn - a.attn;
      if (a.running !== b.running) return b.running - a.running;
      if (a.ws === props.activeWorkspace && b.ws !== props.activeWorkspace) return -1;
      if (b.ws === props.activeWorkspace && a.ws !== props.activeWorkspace) return 1;
      if (a.ws === HOME_WS && b.ws !== HOME_WS) return -1;
      if (b.ws === HOME_WS && a.ws !== HOME_WS) return 1;
      const aTs = a.runs[0]?.updated_at || a.runs[0]?.created_at || 0;
      const bTs = b.runs[0]?.updated_at || b.runs[0]?.created_at || 0;
      return bTs - aTs;
    });
    return groups;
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

  const renderRunRow = (r: () => RunRecord, idx: () => number, hideWsTag = false) => {
    const title = () =>
      (r().title || "").trim() ||
      cleanPromptText(r().prompt, r().workflow_name || "Thread");
    const st = () => liveStatusOf(r());
    const parked = () => !r().archived && isParked(r().id);
    const unread = () => !r().archived && isUnread(r().id);
    const isOpenInActiveStrip = () => props.openRunIds.has(r().id);
    const isOnStrip = () => !r().archived && !parked() && isOnAnyStrip(r().id);
    const isFocused = () => props.focusedRunId === r().id;
    const isHighlighted = () => !showGroupedMode() && idx() === activeIdx();
    const srcTag = () => importSourceLabel(r().external_ref, r().workflow_name);
    const relTime = () => relativeTimeShort(r().updated_at || r().created_at);
    const isWaitingInput = () => st() === "waiting_input";
    const isWaitingApproval = () => st() === "waiting_approval";

    return (
      <div
        class={`vtab-row ${isFocused() ? "focused" : ""} ${isOnStrip() ? "in-strip" : ""} ${parked() ? "is-parked" : ""} ${isHighlighted() ? "kb-active" : ""} ${r().archived ? "is-settled" : ""} ${dragOverRunId() === r().id ? "drag-over" : ""}`}
        role="option"
        aria-selected={isFocused() ? "true" : "false"}
        draggable={isOpenInActiveStrip() && Boolean(props.onReorderRunColumns) ? "true" : "false"}
        onDragStart={(e) => {
          if (!isOpenInActiveStrip()) return;
          setDragRunId(r().id);
          e.dataTransfer?.setData("text/plain", r().id);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(e) => {
          if (!dragRunId() || dragRunId() === r().id || !isOpenInActiveStrip()) return;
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
          if (src && src !== r().id && isOpenInActiveStrip()) {
            props.onReorderRunColumns?.(src, r().id);
          }
        }}
        onDragEnd={() => {
          setDragRunId("");
          setDragOverRunId("");
        }}
        onMouseEnter={() => {
          if (!showGroupedMode()) setActiveIdx(idx());
        }}
      >
        <button
          type="button"
          class="vtab-hit"
          onClick={() => props.onOpenRun(r())}
        >
          <span
            class={
              st() === "running"
                ? "t-dot running"
                : isWaitingApproval() || isWaitingInput() || st() === "rate_limited"
                  ? "t-dot warn"
                  : st() === "failed"
                    ? "t-dot err"
                    : r().archived
                      ? "t-dot settled"
                      : st() === "completed"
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
                <Show when={unread()}>
                  <span class="vtab-unread-dot" title="Unread reply" />
                </Show>
                {title()}
              </span>
              <Show when={relTime()}>
                <span class="vtab-time">{relTime()}</span>
              </Show>
            </span>
            <span class="vtab-meta">
              <Show when={!hideWsTag}>
                <span class="vtab-ws">
                  {r().workspace === HOME_WS ? "⌂ Home" : `/${r().workspace || "main"}`}
                </span>
              </Show>
              <Show when={isWaitingInput()}>
                <span class="vtab-attn-pill">input</span>
              </Show>
              <Show when={isWaitingApproval()}>
                <span class="vtab-attn-pill">approve</span>
              </Show>
              <Show when={parked()}>
                <span class="vtab-parked-pill">parked</span>
              </Show>
              <Show when={isOnStrip()}>
                <span class="vtab-open-pill">on strip</span>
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
          <Show when={!r().archived && parked() && props.onRestoreParkedRun}>
            <button
              type="button"
              class="vtab-act-btn"
              title="Unpark back onto horizontal strip"
              onClick={(e) => {
                e.stopPropagation();
                props.onRestoreParkedRun?.(r().id);
              }}
            >
              ↗
            </button>
          </Show>
          <Show when={!r().archived && !parked() && isOnStrip() && props.onParkRun}>
            <button
              type="button"
              class="vtab-act-btn"
              title="Park thread in rail (hide from strip without settling)"
              onClick={(e) => {
                e.stopPropagation();
                props.onParkRun?.(r());
              }}
            >
              ⊟
            </button>
          </Show>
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
  };

  return (
    <Show when={props.open}>
      <aside
        class={`vtabs-sidebar ${props.pinned ? "is-pinned" : ""}`}
        aria-label="Threads Mission Rail"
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
                if (!props.pinned) props.onClose();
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
                title={props.pinned ? "Unpin rail (return to overlay drawer)" : "Pin Mission Rail open alongside threads"}
                aria-label={props.pinned ? "Unpin threads rail" : "Pin threads rail"}
                onClick={() => props.onTogglePin?.()}
              >
                {props.pinned ? "⇤" : "⇥"}
              </button>
            </Show>
            <button
              type="button"
              class="icon-btn"
              title="Close threads rail (Esc)"
              aria-label="Close threads rail"
              onClick={() => props.onClose()}
            >
              ×
            </button>
          </div>
        </div>

        {/* ⌂ Home · ⚡ Live Strip Shortcut */}
        <Show when={props.onToggleLiveMode}>
          <button
            type="button"
            class={`vtabs-live-banner ${props.liveMode ? "active" : ""}`}
            title="Jump to ⌂ Home — live running, waiting-for-input, and unread threads across all repos side-by-side (Alt+0)"
            onClick={() => {
              if (!props.pinned) props.onClose();
              props.onToggleLiveMode?.();
            }}
          >
            <span class="vtabs-live-left">
              <span class={(props.runningCount ?? 0) > 0 ? "t-dot running" : (props.attentionCount ?? 0) > 0 ? "t-dot warn" : "t-dot ok"} />
              <strong>⌂ Home · ⚡ Live</strong>
              <span class="vtabs-live-sub">All repos</span>
            </span>
            <span class="vtabs-live-counts">
              <Show when={(props.runningCount ?? 0) > 0}>
                <span class="ws-peek-badge running">{props.runningCount}●</span>
              </Show>
              <Show when={(props.attentionCount ?? 0) > 0}>
                <span class="ws-peek-badge warn">{props.attentionCount}!</span>
              </Show>
              <span class="vtabs-live-num">{props.liveActiveCount ?? 0}</span>
            </span>
          </button>
        </Show>

        <div class="vtabs-search-wrap">
          <input
            ref={searchRef}
            class="vtabs-search-input"
            type="text"
            placeholder="Search active, parked & settled…"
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
              class={`seg-btn ${props.tab === "working" ? "active" : ""}`}
              onClick={() => props.onTabChange("working")}
            >
              <span>Working</span>
              <span class="seg-count">{props.workingCount}</span>
            </button>
            <button
              type="button"
              class={`seg-btn ${props.tab === "parked" ? "active" : ""}`}
              onClick={() => props.onTabChange("parked")}
            >
              <span>Parked</span>
              <span class="seg-count">{props.parkedCount ?? 0}</span>
            </button>
            <button
              type="button"
              class={`seg-btn ${props.tab === "settled" ? "active" : ""}`}
              onClick={() => props.onTabChange("settled")}
            >
              <span>Settled</span>
              <span class="seg-count">{props.settledCount}</span>
            </button>
            <button
              type="button"
              class={`seg-btn ${props.tab === "all" ? "active" : ""}`}
              onClick={() => props.onTabChange("all")}
            >
              <span>All</span>
            </button>
          </div>
        </div>

        <div class="vtabs-subcontrols">
          <button
            type="button"
            class={`vtabs-scope-btn ${!wsOnly() && grouped() && props.tab !== "settled" ? "active" : ""}`}
            disabled={wsOnly() || props.tab === "settled"}
            title="Group threads by project workspace"
            onClick={toggleGrouped}
          >
            ⊞ By project
          </button>
          <button
            type="button"
            class={`vtabs-scope-btn ${wsOnly() ? "active" : ""}`}
            title="Filter to current workspace only"
            onClick={() => setWsOnly((v) => !v)}
          >
            {wsOnly() ? (props.activeWorkspace === HOME_WS ? "⌂ Home only" : `/${props.activeWorkspace} only`) : "All projects"}
          </button>
        </div>

        <div class="vtabs-list" role="listbox">
          <Show
            when={showGroupedMode()}
            fallback={
              <>
                <For
                  each={visibleRuns()}
                  keyed={(r) => r.id}
                  fallback={
                    <div class="vtabs-empty">
                      {props.search.trim()
                        ? `No threads match "${props.search.trim()}"`
                        : props.tab === "parked"
                          ? "No parked threads — click ⊟ on any active column to tuck it off your strip without settling."
                          : props.tab === "settled"
                            ? "No settled threads yet."
                            : "No active threads."}
                    </div>
                  }
                >
                  {(r, idx) => renderRunRow(r, idx, false)}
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
              </>
            }
          >
            <For
              each={groupedByWorkspace()}
              keyed={(g) => g.ws}
              fallback={
                <div class="vtabs-empty">
                  {props.tab === "parked"
                    ? "No parked threads — click ⊟ on any active column to tuck it off your strip without settling."
                    : "No active threads."}
                </div>
              }
            >
              {(grp) => {
                const isCollapsed = () => Boolean(collapsedGroups()[grp().ws]);
                const isCurWs = () => !props.liveMode && props.activeWorkspace === grp().ws;
                return (
                  <div class={`vtabs-group ${isCurWs() ? "is-active-ws" : ""}`}>
                    <div class="vtabs-group-head">
                      <button
                        type="button"
                        class="vtabs-group-toggle"
                        onClick={() => toggleGroupCollapsed(grp().ws)}
                      >
                        <span class={`vtabs-group-chev ${isCollapsed() ? "collapsed" : ""}`}>
                          <IconChevronDown size={11} />
                        </span>
                        <span class="vtabs-group-name">
                          {grp().ws === HOME_WS ? "⌂ Home" : `/${grp().ws}`}
                        </span>
                        <span class="vtabs-group-cnt">{grp().runs.length}</span>
                      </button>
                      <div class="vtabs-group-badges">
                        <Show when={grp().running > 0}>
                          <span class="ws-peek-badge running">{grp().running}●</span>
                        </Show>
                        <Show when={grp().attn > 0}>
                          <span class="ws-peek-badge warn">{grp().attn}!</span>
                        </Show>
                        <Show when={grp().unread > 0}>
                          <span class="ws-peek-badge unread">•{grp().unread}</span>
                        </Show>
                        <Show when={props.onOpenWorkspace}>
                          <button
                            type="button"
                            class="vtabs-group-jump"
                            title={`Switch strip to ${grp().ws === HOME_WS ? "Home" : `/${grp().ws}`}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!props.pinned) props.onClose();
                              props.onOpenWorkspace?.(grp().ws);
                            }}
                          >
                            ↗
                          </button>
                        </Show>
                      </div>
                    </div>
                    <Show when={!isCollapsed()}>
                      <div class="vtabs-group-rows">
                        <For each={grp().runs} keyed={(r) => r.id}>
                          {(r, idx) => renderRunRow(r, idx, true)}
                        </For>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
          </Show>
        </div>
      </aside>
    </Show>
  );
}
