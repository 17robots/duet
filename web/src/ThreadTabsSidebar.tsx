import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconBranch, IconChevronDown, IconHome, IconSparkles, IconStar } from "./icons";
import { cleanPromptText } from "./MentionMenu";
import { HOME_WS } from "./stripState";
import { importSourceLabel, type RunRecord } from "./types";

export type VerticalTabsFilter = "inbox" | "all" | "working" | "parked" | "settled";
type StatusSubFilter = "all" | "running" | "waiting" | "unread";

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
  liveActivityById?: Record<string, string>;
  sideMeta?: Record<string, { parentRunId: string; parentTitle: string }>;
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
  onPrefetchRun?: (runId: string) => void;
  onOpenWorkspace?: (ws: string) => void;
  onParkRun?: (run: RunRecord) => void;
  onRestoreParkedRun?: (runId: string) => void;
  onStackRun: (run: RunRecord) => void;
  onNewThread: () => void;
  onNewWorktreeThread?: () => void;
  onSettleRun: (runId: string) => void;
  onApproveRun?: (runId: string) => void;
  onSweepAll: () => void;
  onDeleteRun: (runId: string) => void;
  onReorderRunColumns?: (dragRunId: string, targetRunId: string) => void;
  workspaceOrder?: string[];
  onReorderWorkspace?: (sourceWs: string, targetWs: string, pos: "before" | "after") => void;
  onMoveRunToWorkspace?: (runId: string, targetWs: string) => void;
  onMoveColumnToWorkspace?: (colId: string, targetWs: string) => void;
  pointerDragRunId?: string;
  pointerDropWs?: string;
  pointerDropRunId?: string;
  pointerDragWs?: string;
  pointerDropWsPos?: { ws: string; pos: "before" | "after" } | null;
  pointerDragActive?: boolean;
  onPointerDragRun?: (e: PointerEvent, run: RunRecord, title: string) => void;
  onPointerDragWs?: (e: PointerEvent, ws: string) => void;
  ctrlPeek?: boolean;
  altPeek?: boolean;
  onRegisterJumpIndex?: (fn: ((idx1Based: number) => boolean) | null) => void;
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
  const [statusFilter, setStatusFilter] = createSignal<StatusSubFilter>("all");
  const [grouped, setGrouped] = createSignal(
    localStorage.getItem("duet.ui.vtabsGrouped") !== "0",
  );
  const [collapsedGroups, setCollapsedGroups] = createSignal<Record<string, boolean>>({});
  const [expandedParents, setExpandedParents] = createSignal<Record<string, boolean>>({});
  const [expandedAllSubs, setExpandedAllSubs] = createSignal<Record<string, boolean>>({});
  const [activeRunId, setActiveRunId] = createSignal("");
  const [showAll, setShowAll] = createSignal(false);
  let searchRef: HTMLInputElement | undefined;

  const isLiveRunStatus = (st: string): boolean =>
    st === "running" || st === "pending" || st === "waiting_approval" || st === "waiting_input";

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
        setShowAll(false);
        setStatusFilter("all");
        requestAnimationFrame(() => searchRef?.focus());
      }
    },
  );

  // Index subagents and non-empty side chats by parent_run_id so desktop chat rows show their children
  const childrenByParent = createMemo(() => {
    const sideByParent = new Map<string, RunRecord[]>();
    const subByParent = new Map<string, RunRecord[]>();
    const meta = props.sideMeta ?? {};
    for (const r of props.runs) {
      if (r.thread_kind === "subagent") {
        if (!r.parent_run_id) continue;
        const arr = subByParent.get(r.parent_run_id) ?? [];
        arr.push(r);
        subByParent.set(r.parent_run_id, arr);
      } else if (!r.archived) {
        const pid =
          (r.thread_kind === "side" && r.parent_run_id) ||
          meta[r.id]?.parentRunId ||
          "";
        if (!pid || pid === r.id) continue;
        const hasContent = Boolean((r.title || "").trim() || (r.prompt || "").trim());
        if (!hasContent) continue;
        const arr = sideByParent.get(pid) ?? [];
        arr.push(r);
        sideByParent.set(pid, arr);
      }
    }
    const sortKids = (list: RunRecord[]) => {
      list.sort((a, b) => {
        const aLive = isLiveRunStatus(liveStatusOf(a)) ? 0 : 1;
        const bLive = isLiveRunStatus(liveStatusOf(b)) ? 0 : 1;
        if (aLive !== bLive) return aLive - bLive;
        return (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0);
      });
    };
    for (const arr of sideByParent.values()) sortKids(arr);
    for (const arr of subByParent.values()) sortKids(arr);
    return { sideByParent, subByParent };
  });

  const runMatchesQuery = (r: RunRecord, q: string): boolean => {
    if (!q) return true;
    const src = importSourceLabel(r.external_ref, r.workflow_name).toLowerCase();
    return (
      (r.title || "").toLowerCase().includes(q) ||
      (r.role || "").toLowerCase().includes(q) ||
      (r.prompt || "").toLowerCase().includes(q) ||
      (r.settle_note || "").toLowerCase().includes(q) ||
      (r.workspace || "").toLowerCase().includes(q) ||
      src.includes(q)
    );
  };

  // Base runs before status sub-filter (used for sub-filter chip counts)
  const tabScopedRuns = createMemo(() => {
    const q = props.search.trim().toLowerCase();
    const tab = props.tab;
    const onlyWs = wsOnly();
    const curWs = props.activeWorkspace;
    const meta = props.sideMeta ?? {};
    const { sideByParent, subByParent } = childrenByParent();

    // Pre-compute visible parent IDs in this tab so side chats nest cleanly under visible parents
    const visibleParentIds = new Set<string>();
    for (const r of props.runs) {
      if (r.thread_kind === "subagent") continue;
      if ((tab === "working" || tab === "inbox") && r.archived) continue;
      if (tab === "inbox" && isParked(r.id)) continue;
      if (tab === "parked" && (r.archived || !isParked(r.id))) continue;
      if (tab === "settled" && !r.archived) continue;
      if (onlyWs && (r.workspace || "main") !== curWs) continue;
      visibleParentIds.add(r.id);
    }

    return props.runs.filter((r) => {
      if (r.thread_kind === "subagent") return false;
      if ((tab === "working" || tab === "inbox") && r.archived) return false;
      if (tab === "inbox" && isParked(r.id)) return false;
      if (tab === "parked" && (r.archived || !isParked(r.id))) return false;
      if (tab === "settled" && !r.archived) return false;
      if (onlyWs && (r.workspace || "main") !== curWs) return false;

      // Nest non-archived side chats under their parent chat whenever the parent is in this view
      if (!r.archived) {
        const pid = (r.thread_kind === "side" && r.parent_run_id) || meta[r.id]?.parentRunId || "";
        if (pid && pid !== r.id && visibleParentIds.has(pid)) {
          return false;
        }
      }

      if (!q) return true;
      if (runMatchesQuery(r, q)) return true;
      const sides = sideByParent.get(r.id) ?? [];
      if (sides.some((sc) => runMatchesQuery(sc, q) || (subByParent.get(sc.id) ?? []).some((s) => runMatchesQuery(s, q)))) {
        return true;
      }
      const subs = subByParent.get(r.id) ?? [];
      return subs.some((s) => runMatchesQuery(s, q));
    });
  });

  const subFilterCounts = createMemo(() => {
    let running = 0;
    let waiting = 0;
    let unread = 0;
    for (const r of tabScopedRuns()) {
      if (r.archived) continue;
      const st = liveStatusOf(r);
      if (st === "running") running += 1;
      if (st === "waiting_input" || st === "waiting_approval" || st === "rate_limited") waiting += 1;
      if (isUnread(r.id)) unread += 1;
    }
    return { running, waiting, unread };
  });

  const filteredRuns = createMemo(() => {
    const sf = props.tab === "settled" ? "all" : statusFilter();
    const list = tabScopedRuns()
      .filter((r) => {
        if (sf === "all") return true;
        const st = liveStatusOf(r);
        if (sf === "running") return !r.archived && st === "running";
        if (sf === "waiting") {
          return !r.archived && (st === "waiting_input" || st === "waiting_approval" || st === "rate_limited");
        }
        if (sf === "unread") return !r.archived && isUnread(r.id);
        return true;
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

  const showInboxBuckets = createMemo(
    () => props.tab === "inbox" && props.search.trim().length === 0,
  );

  const inboxCount = createMemo(() => {
    let n = 0;
    for (const r of props.runs) {
      if (r.archived || r.thread_kind === "subagent" || isParked(r.id)) continue;
      const st = liveStatusOf(r);
      if (
        st === "waiting_approval" ||
        st === "waiting_input" ||
        st === "rate_limited" ||
        st === "failed" ||
        st === "running" ||
        isUnread(r.id)
      ) {
        n += 1;
      }
    }
    return n;
  });

  const inboxBuckets = createMemo(() => {
    const action: RunRecord[] = [];
    const review: RunRecord[] = [];
    const running: RunRecord[] = [];
    const open: RunRecord[] = [];
    for (const r of visibleRuns()) {
      if (r.archived || isParked(r.id)) continue;
      const st = liveStatusOf(r);
      if (
        st === "waiting_approval" ||
        st === "waiting_input" ||
        st === "rate_limited" ||
        st === "failed"
      ) {
        action.push(r);
      } else if (st === "running" || st === "pending") {
        running.push(r);
      } else if (isUnread(r.id)) {
        review.push(r);
      } else {
        open.push(r);
      }
    }
    const sections: Array<{
      id: "action" | "review" | "running" | "open";
      label: string;
      dotCls: string;
      runs: RunRecord[];
    }> = [];
    if (action.length > 0) sections.push({ id: "action", label: "Needs Action", dotCls: "t-dot warn", runs: action });
    if (review.length > 0) sections.push({ id: "review", label: "Ready to Review", dotCls: "t-dot ok", runs: review });
    if (running.length > 0) sections.push({ id: "running", label: "Running", dotCls: "t-dot running", runs: running });
    if (open.length > 0) sections.push({ id: "open", label: "Open", dotCls: "t-dot", runs: open });
    return sections;
  });

  const showGroupedMode = createMemo(
    () =>
      grouped() &&
      !wsOnly() &&
      props.search.trim().length === 0 &&
      props.tab !== "settled" &&
      props.tab !== "inbox",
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
    const order = props.workspaceOrder ?? [];
    // While dragging a thread or column, expose all registered workspaces (even empty ones) as drop targets.
    if (props.pointerDragRunId || props.pointerDropWs || props.pointerDragActive) {
      for (const ws of order) {
        if (!map.has(ws)) {
          map.set(ws, { ws, runs: [], running: 0, attn: 0, unread: 0, parked: 0 });
        }
      }
    }
    const groups = Array.from(map.values());
    groups.sort((a, b) => {
      if (a.ws === HOME_WS && b.ws !== HOME_WS) return -1;
      if (b.ws === HOME_WS && a.ws !== HOME_WS) return 1;
      const ai = order.indexOf(a.ws);
      const bi = order.indexOf(b.ws);
      if (ai >= 0 && bi >= 0 && ai !== bi) return ai - bi;
      if (ai >= 0 && bi < 0) return -1;
      if (bi >= 0 && ai < 0) return 1;
      const aTs = a.runs[0]?.updated_at || a.runs[0]?.created_at || 0;
      const bTs = b.runs[0]?.updated_at || b.runs[0]?.created_at || 0;
      return bTs - aTs;
    });
    return groups;
  });

  // Flat keyboard navigation order matching exact visual order (inbox buckets, grouped, or flat)
  const navOrderedRuns = createMemo<RunRecord[]>(() => {
    if (showInboxBuckets()) {
      const out: RunRecord[] = [];
      for (const sec of inboxBuckets()) {
        for (const r of sec.runs) out.push(r);
      }
      return out;
    }
    if (!showGroupedMode()) return visibleRuns();
    const collapsed = collapsedGroups();
    const out: RunRecord[] = [];
    for (const g of groupedByWorkspace()) {
      if (collapsed[g.ws]) continue;
      for (const r of g.runs) out.push(r);
    }
    return out;
  });

  const quickIdxByRunId = createMemo(() => {
    const map = new Map<string, number>();
    const list = navOrderedRuns();
    const limit = Math.min(9, list.length);
    for (let i = 0; i < limit; i++) {
      map.set(list[i].id, i + 1);
    }
    return map;
  });

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) {
        props.onRegisterJumpIndex?.(null);
        return;
      }
      props.onRegisterJumpIndex?.((idx1Based: number) => {
        const list = navOrderedRuns();
        if (list.length === 0 || idx1Based < 1 || idx1Based > 9) return false;
        const target = list[idx1Based - 1];
        if (!target) return false;
        setActiveRunId(target.id);
        props.onOpenRun(target);
        return true;
      });
    },
  );

  createEffect(
    () => navOrderedRuns(),
    (list) => {
      if (list.length === 0) {
        setActiveRunId("");
        return;
      }
      const cur = activeRunId();
      if (!cur || !list.some((r) => r.id === cur)) {
        setActiveRunId(list[0].id);
      }
    },
  );

  const handleKeyDown = (e: KeyboardEvent) => {
    const list = navOrderedRuns();
    const curIdx = Math.max(0, list.findIndex((r) => r.id === activeRunId()));
    const typingInSearch = document.activeElement === searchRef;

    if (e.key === "ArrowDown" || (!typingInSearch && e.key === "j")) {
      e.preventDefault();
      if (list.length > 0) {
        const next = list[Math.min(list.length - 1, curIdx + 1)];
        if (next) setActiveRunId(next.id);
      }
      return;
    }
    if (e.key === "ArrowUp" || (!typingInSearch && e.key === "k")) {
      e.preventDefault();
      if (list.length > 0) {
        const prev = list[Math.max(0, curIdx - 1)];
        if (prev) setActiveRunId(prev.id);
      }
      return;
    }
    if (e.key === "Enter") {
      const target = list[curIdx];
      if (target) {
        e.preventDefault();
        if (e.shiftKey) {
          props.onStackRun(target);
        } else {
          props.onOpenRun(target);
        }
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (typingInSearch && props.search.length > 0) {
        props.onSearchChange("");
      } else if (typingInSearch) {
        searchRef?.blur();
      } else {
        props.onClose();
      }
      return;
    }

    // Single-key quick triage when not actively typing a search query
    const allowTriageKey = !typingInSearch || props.search.length === 0;
    if (!allowTriageKey || e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.toLowerCase();
    const target = list[curIdx];

    if (!typingInSearch && key === "p" && target && !target.archived) {
      e.preventDefault();
      if (isParked(target.id)) {
        props.onRestoreParkedRun?.(target.id);
      } else {
        props.onParkRun?.(target);
      }
    } else if (!typingInSearch && (key === "s" || key === "e") && target && !target.archived) {
      e.preventDefault();
      const nextItem = list[curIdx + 1] ?? list[curIdx - 1];
      props.onSettleRun(target.id);
      if (nextItem) setActiveRunId(nextItem.id);
    } else if (!typingInSearch && key === "y" && target && !target.archived) {
      const st = liveStatusOf(target);
      if (st === "waiting_approval" || st === "waiting_input") {
        e.preventDefault();
        props.onApproveRun?.(target.id);
      }
    } else if (!typingInSearch && key === "r") {
      e.preventDefault();
      setStatusFilter((f) => (f === "running" ? "all" : "running"));
    } else if (!typingInSearch && key === "w") {
      e.preventDefault();
      setStatusFilter((f) => (f === "waiting" ? "all" : "waiting"));
    } else if (!typingInSearch && key === "u") {
      e.preventDefault();
      setStatusFilter((f) => (f === "unread" ? "all" : "unread"));
    } else if (!typingInSearch && key === "a") {
      e.preventDefault();
      setStatusFilter("all");
    } else if (!typingInSearch && key === "/") {
      e.preventDefault();
      searchRef?.focus();
    }
  };

  const renderRunRow = (r: () => RunRecord, hideWsTag = false) => {
    const title = () =>
      (r().title || "").trim() ||
      cleanPromptText(r().prompt, r().workflow_name || "Thread");
    const st = () => liveStatusOf(r());
    const parked = () => !r().archived && isParked(r().id);
    const unread = () => !r().archived && isUnread(r().id);
    const isOnStrip = () => !r().archived && !parked() && isOnAnyStrip(r().id);
    const isFocused = () => props.focusedRunId === r().id;
    const isHighlighted = () => activeRunId() === r().id;
    const srcTag = () => importSourceLabel(r().external_ref, r().workflow_name);
    const relTime = () => relativeTimeShort(r().updated_at || r().created_at);
    const isWaitingInput = () => st() === "waiting_input";
    const isWaitingApproval = () => st() === "waiting_approval";
    const livePreview = () => {
      if (r().archived) return "";
      const s = st();
      if (s !== "running" && s !== "waiting_input" && s !== "waiting_approval" && s !== "rate_limited") {
        return "";
      }
      return props.liveActivityById?.[r().id] ?? "";
    };

    const childSides = () => childrenByParent().sideByParent.get(r().id) ?? [];
    const childSubs = () => childrenByParent().subByParent.get(r().id) ?? [];
    const liveChildSubs = () => childSubs().filter((s) => isLiveRunStatus(liveStatusOf(s))).length;
    const hasNestedChildren = () => childSides().length > 0 || childSubs().length > 0;
    const isStandaloneSide = () =>
      r().thread_kind === "side" || Boolean(props.sideMeta?.[r().id]);
    const childrenExpanded = () => {
      if (!hasNestedChildren()) return false;
      const override = expandedParents()[r().id];
      if (override !== undefined) return override;
      const q = props.search.trim().toLowerCase();
      if (q) {
        if (childSides().some((sc) => runMatchesQuery(sc, q))) return true;
        if (childSubs().some((s) => runMatchesQuery(s, q))) return true;
      }
      if (liveChildSubs() > 0) return true;
      if (childSides().some((sc) => isLiveRunStatus(liveStatusOf(sc)))) return true;
      const fid = props.focusedRunId || "";
      if (fid) {
        if (childSides().some((sc) => sc.id === fid || (childrenByParent().subByParent.get(sc.id) ?? []).some((s) => s.id === fid))) {
          return true;
        }
        if (childSubs().some((s) => s.id === fid)) return true;
      }
      return false;
    };
    const toggleChildren = (e: MouseEvent) => {
      e.stopPropagation();
      const cur = childrenExpanded();
      setExpandedParents((prev) => ({ ...prev, [r().id]: !cur }));
    };

    return (
      <div class="vtab-node">
        <div
          data-vtabs-drop-run={r().id}
          data-vtabs-drop-run-ws={r().workspace || "main"}
          class={`vtab-row ${isFocused() ? "focused" : ""} ${isOnStrip() ? "in-strip" : ""} ${parked() ? "is-parked" : ""} ${isHighlighted() ? "kb-active" : ""} ${r().archived ? "is-settled" : ""} ${props.pointerDropRunId === r().id ? "drag-over" : ""} ${props.pointerDragRunId === r().id ? "is-drag-source" : ""}`}
          role="option"
          aria-selected={isFocused() ? "true" : "false"}
          onPointerDown={(e) => {
            if (r().archived || !props.onPointerDragRun) return;
            const target = e.target as HTMLElement | null;
            if (target?.closest(".vtab-acts, .vtab-act-btn, .vtab-child-pill")) return;
            props.onPointerDragRun(e, r(), title());
          }}
          onMouseEnter={() => {
            setActiveRunId(r().id);
            props.onPrefetchRun?.(r().id);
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
            <Show when={!props.pinned && quickIdxByRunId().get(r().id)}>
              {(num) => (
                <span
                  class={`vtab-idx-kbd ${props.ctrlPeek ? "peek" : ""}`}
                  title={`Jump directly with Ctrl+${num()}`}
                >
                  {num()}
                </span>
              )}
            </Show>
            <span class="vtab-copy">
              <span class="vtab-title-row">
                <span class="vtab-title">
                  <Show when={r().pinned}>
                    <span class="tp-pin-inline" title="Pinned">
                      <IconStar size={10} filled />
                    </span>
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
              <Show when={livePreview()}>
                <span class={`vtab-live-preview ${isWaitingInput() || isWaitingApproval() ? "warn" : ""}`}>
                  {livePreview()}
                </span>
              </Show>
              <span class="vtab-meta">
                <Show when={!hideWsTag}>
                  <span class="vtab-ws">
                    {r().workspace === HOME_WS ? "Home" : `/${r().workspace || "main"}`}
                  </span>
                </Show>
                <Show when={isStandaloneSide()}>
                  <span class="vtab-side-tag">
                    <IconBranch size={9} />
                    side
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
                <Show when={childSides().length > 0}>
                  <span
                    class={`vtab-child-pill ${childrenExpanded() ? "open" : ""}`}
                    role="button"
                    tabindex={-1}
                    title={`${childSides().length} side ${childSides().length === 1 ? "chat" : "chats"} — click to ${childrenExpanded() ? "collapse" : "expand"}`}
                    onClick={toggleChildren}
                  >
                    <IconBranch size={9} />
                    <span>{childSides().length}</span>
                  </span>
                </Show>
                <Show when={childSubs().length > 0}>
                  <span
                    class={`vtab-child-pill ${liveChildSubs() > 0 ? "is-live" : ""} ${childrenExpanded() ? "open" : ""}`}
                    role="button"
                    tabindex={-1}
                    title={`${childSubs().length} ${childSubs().length === 1 ? "subagent" : "subagents"} — click to ${childrenExpanded() ? "collapse" : "expand"}`}
                    onClick={toggleChildren}
                  >
                    <Show when={liveChildSubs() > 0} fallback={<IconSparkles size={9} />}>
                      <span class="subagent-live-dot" />
                    </Show>
                    <span>
                      {liveChildSubs() > 0 ? `${liveChildSubs()}/${childSubs().length}` : childSubs().length}
                    </span>
                  </span>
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
                title="Unpark back onto horizontal strip (p)"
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
                title="Park thread in rail without settling (p)"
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
                  title="Settle thread (s)"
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

        {/* Nested Side Chats & Subagents attached to this chat */}
        <Show when={childrenExpanded()}>
          <div class="vtab-children">
            <For each={childSides()} keyed={(sc) => sc.id}>
              {(sc) => {
                const scTitle = () =>
                  (sc().title || "").trim() || cleanPromptText(sc().prompt || "", "Side chat");
                const scSt = () => liveStatusOf(sc());
                const scSubs = () => childrenByParent().subByParent.get(sc().id) ?? [];
                const scLiveSubs = () => scSubs().filter((s) => isLiveRunStatus(liveStatusOf(s))).length;
                const scTime = () => relativeTimeShort(sc().updated_at || sc().created_at);
                return (
                  <div class="vtab-child-group">
                    <button
                      type="button"
                      class={`vtab-child-row is-side ${props.focusedRunId === sc().id ? "focused" : ""}`}
                      title={`Side chat: ${scTitle()}`}
                      onClick={() => props.onOpenRun(sc())}
                      onMouseEnter={() => props.onPrefetchRun?.(sc().id)}
                    >
                      <span
                        class={
                          scSt() === "running"
                            ? "t-dot running"
                            : scSt() === "waiting_approval" || scSt() === "waiting_input"
                              ? "t-dot warn"
                              : scSt() === "failed"
                                ? "t-dot err"
                                : "t-dot ok"
                        }
                      />
                      <IconBranch size={10} class="vtab-child-ico" />
                      <span class="vtab-child-title">{scTitle()}</span>
                      <Show when={scSubs().length > 0}>
                        <span class={`vtab-child-mini ${scLiveSubs() > 0 ? "is-live" : ""}`}>
                          <IconSparkles size={8} />
                          {scLiveSubs() > 0 ? `${scLiveSubs()}/${scSubs().length}` : scSubs().length}
                        </span>
                      </Show>
                      <Show when={scTime()}>
                        <span class="vtab-time">{scTime()}</span>
                      </Show>
                    </button>
                    <Show when={scSubs().length > 0}>
                      <div class="vtab-children nested">
                        <For each={scSubs()} keyed={(s) => s.id}>
                          {(sub) => {
                            const subSt = () => liveStatusOf(sub());
                            const subLabel = () => {
                              const role = (sub().role || "").trim();
                              const t = (sub().title || "").trim();
                              if (role && t && t.toLowerCase() !== role.toLowerCase()) return `${role} — ${t}`;
                              return role || t || cleanPromptText(sub().prompt || "", "Subagent");
                            };
                            return (
                              <button
                                type="button"
                                class={`vtab-child-row is-subagent ${props.focusedRunId === sub().id ? "focused" : ""} ${isLiveRunStatus(subSt()) ? "is-live" : ""}`}
                                title={`Subagent (${subSt()}): ${subLabel()}`}
                                onClick={() => props.onOpenRun(sub())}
                                onMouseEnter={() => props.onPrefetchRun?.(sub().id)}
                              >
                                <Show
                                  when={subSt() === "running"}
                                  fallback={
                                    <span
                                      class={
                                        subSt() === "failed" || subSt() === "rejected"
                                          ? "t-dot err"
                                          : subSt() === "waiting_approval" || subSt() === "waiting_input"
                                            ? "t-dot warn"
                                            : "t-dot ok"
                                      }
                                    />
                                  }
                                >
                                  <span class="mini-spinner" />
                                </Show>
                                <IconSparkles size={10} class="vtab-child-ico" />
                                <span class="vtab-child-title">{subLabel()}</span>
                                <span class="vtab-child-arrow" aria-hidden="true">↗</span>
                              </button>
                            );
                          }}
                        </For>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>

            <For
              each={(() => {
                const all = childSubs();
                if (expandedAllSubs()[r().id] || props.search.trim().length > 0 || all.length <= 6) {
                  return all;
                }
                const live = all.filter((s) => isLiveRunStatus(liveStatusOf(s)));
                const rest = all.filter((s) => !isLiveRunStatus(liveStatusOf(s)));
                return [...live, ...rest.slice(0, Math.max(0, 6 - live.length))];
              })()}
              keyed={(s) => s.id}
            >
              {(sub) => {
                const subSt = () => liveStatusOf(sub());
                const subLabel = () => {
                  const role = (sub().role || "").trim();
                  const t = (sub().title || "").trim();
                  if (role && t && t.toLowerCase() !== role.toLowerCase()) return `${role} — ${t}`;
                  return role || t || cleanPromptText(sub().prompt || "", "Subagent");
                };
                const subTime = () => relativeTimeShort(sub().updated_at || sub().created_at);
                return (
                  <button
                    type="button"
                    class={`vtab-child-row is-subagent ${props.focusedRunId === sub().id ? "focused" : ""} ${isLiveRunStatus(subSt()) ? "is-live" : ""}`}
                    title={`Subagent (${subSt()}): ${subLabel()}`}
                    onClick={() => props.onOpenRun(sub())}
                    onMouseEnter={() => props.onPrefetchRun?.(sub().id)}
                  >
                    <Show
                      when={subSt() === "running"}
                      fallback={
                        <span
                          class={
                            subSt() === "failed" || subSt() === "rejected"
                              ? "t-dot err"
                              : subSt() === "waiting_approval" || subSt() === "waiting_input"
                                ? "t-dot warn"
                                : "t-dot ok"
                          }
                        />
                      }
                    >
                      <span class="mini-spinner" />
                    </Show>
                    <IconSparkles size={10} class="vtab-child-ico" />
                    <span class="vtab-child-title">{subLabel()}</span>
                    <Show when={subTime()}>
                      <span class="vtab-time">{subTime()}</span>
                    </Show>
                    <span class="vtab-child-arrow" aria-hidden="true">↗</span>
                  </button>
                );
              }}
            </For>
            <Show when={childSubs().length > 6 && props.search.trim().length === 0}>
              <button
                type="button"
                class="vtab-child-row vtab-child-more"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedAllSubs((prev) => ({ ...prev, [r().id]: !prev[r().id] }));
                }}
              >
                <span class="vtab-child-title">
                  {expandedAllSubs()[r().id]
                    ? "Show fewer subagents"
                    : `Show all ${childSubs().length} subagents…`}
                </span>
              </button>
            </Show>
          </div>
        </Show>
      </div>
    );
  };

  return (
    <Show when={props.open}>
      <aside
        class={`vtabs-sidebar ${props.pinned ? "is-pinned" : ""}`}
        aria-label="Threads Mission Rail"
        tabindex={-1}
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
                Sweep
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
              <span>+ New</span>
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

        {/* Home · Live Strip Shortcut */}
        <Show when={props.onToggleLiveMode}>
          <button
            type="button"
            data-vtabs-drop-ws={HOME_WS}
            class={`vtabs-live-banner ${props.liveMode ? "active" : ""} ${props.pointerDropWs === HOME_WS ? "drop-run-target" : ""}`}
            title="Jump to Home — live running, waiting-for-input, and unread threads across all repos side-by-side (Alt+0 · Ctrl+Shift+L)"
            onClick={() => {
              if (!props.pinned) props.onClose();
              props.onToggleLiveMode?.();
            }}
          >
            <span class="vtabs-live-left">
              <span class={(props.runningCount ?? 0) > 0 ? "t-dot running" : (props.attentionCount ?? 0) > 0 ? "t-dot warn" : "t-dot ok"} />
              <strong>Home · Live</strong>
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

        <div class="vtabs-search-row">
          <div class="vtabs-search-wrap">
            <input
              ref={searchRef}
              class="vtabs-search-input"
              type="text"
              placeholder="Search threads…"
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
          <button
            type="button"
            class={`vtabs-scope-btn ${!wsOnly() && grouped() && props.tab !== "settled" ? "active" : ""}`}
            disabled={wsOnly() || props.tab === "settled"}
            title="Group threads by project workspace"
            aria-label="Group threads by project workspace"
            onClick={toggleGrouped}
          >
            ⊞
          </button>
          <button
            type="button"
            class={`vtabs-scope-btn ${wsOnly() ? "active" : ""}`}
            title={wsOnly() ? "Showing current workspace only — click for all projects" : "Showing all projects — click for current workspace only"}
            onClick={() => setWsOnly((v) => !v)}
          >
            {wsOnly() ? (props.activeWorkspace === HOME_WS ? <IconHome size={12} /> : `/${props.activeWorkspace}`) : "All"}
          </button>
        </div>

        <div class="vtabs-controls">
          <div class="segmented-group vtabs-tabs">
            <button
              type="button"
              class={`seg-btn ${props.tab === "inbox" ? "active" : ""}`}
              title="Prioritized thread inbox (Alt+A)"
              onClick={() => props.onTabChange("inbox")}
            >
              <span>Inbox</span>
              <Show when={inboxCount() > 0}>
                <span class="seg-count">{inboxCount()}</span>
              </Show>
            </button>
            <button
              type="button"
              class={`seg-btn ${props.tab === "working" ? "active" : ""}`}
              onClick={() => props.onTabChange("working")}
            >
              <span>Active</span>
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
          </div>
        </div>

        {/* Quick Status Filter Chips — shown only when active filters or running/waiting/unread items exist */}
        <Show
          when={
            props.tab !== "settled" &&
            (statusFilter() !== "all" ||
              subFilterCounts().running > 0 ||
              subFilterCounts().waiting > 0 ||
              subFilterCounts().unread > 0)
          }
        >
          <div class="vtabs-status-filters">
            <button
              type="button"
              class={`vtabs-filter-chip ${statusFilter() === "all" ? "active" : ""}`}
              title="Show all statuses (a)"
              onClick={() => setStatusFilter("all")}
            >
              All
            </button>
            <Show when={subFilterCounts().running > 0 || statusFilter() === "running"}>
              <button
                type="button"
                class={`vtabs-filter-chip ${statusFilter() === "running" ? "active" : ""}`}
                title="Filter running threads (r)"
                onClick={() => setStatusFilter((f) => (f === "running" ? "all" : "running"))}
              >
                <span class="t-dot running" />
                <span>Running</span>
                <Show when={subFilterCounts().running > 0}>
                  <strong>{subFilterCounts().running}</strong>
                </Show>
              </button>
            </Show>
            <Show when={subFilterCounts().waiting > 0 || statusFilter() === "waiting"}>
              <button
                type="button"
                class={`vtabs-filter-chip ${statusFilter() === "waiting" ? "active" : ""}`}
                title="Filter threads waiting for input or approval (w)"
                onClick={() => setStatusFilter((f) => (f === "waiting" ? "all" : "waiting"))}
              >
                <span class="t-dot warn" />
                <span>Needs you</span>
                <Show when={subFilterCounts().waiting > 0}>
                  <strong>{subFilterCounts().waiting}</strong>
                </Show>
              </button>
            </Show>
            <Show when={subFilterCounts().unread > 0 || statusFilter() === "unread"}>
              <button
                type="button"
                class={`vtabs-filter-chip ${statusFilter() === "unread" ? "active" : ""}`}
                title="Filter unread threads (u)"
                onClick={() => setStatusFilter((f) => (f === "unread" ? "all" : "unread"))}
              >
                <span>Unread</span>
                <Show when={subFilterCounts().unread > 0}>
                  <strong>{subFilterCounts().unread}</strong>
                </Show>
              </button>
            </Show>
          </div>
        </Show>

        <div class="vtabs-list" role="listbox">
          <Show
            when={showInboxBuckets()}
            fallback={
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
                        : statusFilter() !== "all"
                          ? `No ${statusFilter()} threads.`
                          : props.tab === "parked"
                            ? "No parked threads — click ⊟ on any active column to tuck it off your strip without settling."
                            : props.tab === "settled"
                              ? "No settled threads yet."
                              : "No active threads."}
                    </div>
                  }
                >
                  {(r) => renderRunRow(r, false)}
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
                  {statusFilter() !== "all"
                    ? `No ${statusFilter()} threads.`
                    : props.tab === "parked"
                      ? "No parked threads — click ⊟ on any active column to tuck it off your strip without settling."
                      : "No active threads."}
                </div>
              }
            >
              {(grp) => {
                const isCollapsed = () => Boolean(collapsedGroups()[grp().ws]);
                const isCurWs = () => !props.liveMode && props.activeWorkspace === grp().ws;
                const canDragWs = () =>
                  Boolean(props.onReorderWorkspace) &&
                  grp().ws !== HOME_WS &&
                  (props.workspaceOrder ?? []).includes(grp().ws);
                const dropPos = () => {
                  const d = props.pointerDropWsPos;
                  return d && d.ws === grp().ws ? d.pos : null;
                };
                return (
                  <div
                    data-vtabs-drop-ws={grp().ws}
                    class={`vtabs-group ${isCurWs() ? "is-active-ws" : ""} ${props.pointerDragWs === grp().ws ? "is-dragging-ws" : ""} ${dropPos() === "before" ? "drop-ws-before" : ""} ${dropPos() === "after" ? "drop-ws-after" : ""} ${props.pointerDropWs === grp().ws ? "drop-run-target" : ""}`}
                  >
                    <div class="vtabs-group-head">
                      <Show when={canDragWs()}>
                        <span
                          class="vtabs-group-grip"
                          title="Drag project group up or down to reorder workspaces"
                          onPointerDown={(e) => props.onPointerDragWs?.(e, grp().ws)}
                        >
                          ⋮⋮
                        </span>
                      </Show>
                      <button
                        type="button"
                        class="vtabs-group-toggle"
                        onClick={() => toggleGroupCollapsed(grp().ws)}
                      >
                        <span class={`vtabs-group-chev ${isCollapsed() ? "collapsed" : ""}`}>
                          <IconChevronDown size={11} />
                        </span>
                        <span class="vtabs-group-name">
                          {grp().ws === HOME_WS ? "Home" : `/${grp().ws}`}
                        </span>
                        <Show
                          when={(() => {
                            if (grp().ws === HOME_WS) return "0";
                            const ord = props.workspaceOrder ?? [];
                            const i = ord.indexOf(grp().ws);
                            if (i < 0) return "";
                            const num = ord[0] === HOME_WS ? i : i + 1;
                            return num >= 1 && num <= 9 ? String(num) : "";
                          })()}
                        >
                          {(wsNum) => (
                            <span
                              class={`vtabs-ws-kbd ${props.altPeek ? "lit" : ""}`}
                              title={`Jump to workspace with Alt+${wsNum()}`}
                            >
                              {wsNum()}
                            </span>
                          )}
                        </Show>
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
                          {(r) => renderRunRow(r, true)}
                        </For>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
          </Show>
            }
          >
            <For
              each={inboxBuckets()}
              keyed={(sec) => sec.id}
              fallback={
                <div class="vtabs-empty vtabs-inbox-zero">
                  <strong>Inbox zero</strong>
                  <span>All active threads are settled or parked.</span>
                  <div class="vtabs-inbox-zero-acts">
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => props.onNewThread()}
                    >
                      + New Thread
                    </button>
                    <Show when={props.onNewWorktreeThread}>
                      <button
                        type="button"
                        class="mini-btn"
                        title="Start a thread in an isolated git/jj worktree (Alt+Shift+W)"
                        onClick={() => props.onNewWorktreeThread?.()}
                      >
                        + Worktree
                      </button>
                    </Show>
                  </div>
                </div>
              }
            >
              {(sec) => (
                <div class={`vtabs-inbox-sec sec-${sec().id}`}>
                  <div class="vtabs-inbox-head">
                    <span class={sec().dotCls} />
                    <span class="vtabs-inbox-label">{sec().label}</span>
                    <span class="vtabs-group-cnt">{sec().runs.length}</span>
                  </div>
                  <div class="vtabs-group-rows">
                    <For each={sec().runs} keyed={(r) => r.id}>
                      {(r) => renderRunRow(r, false)}
                    </For>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </div>

        <div class="vtabs-kb-foot">
          <span>j/k nav</span>
          <span>↵ open</span>
          <span>e settle</span>
          <span>p park</span>
          <span>y approve</span>
        </div>
      </aside>
    </Show>
  );
}
