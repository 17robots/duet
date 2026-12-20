import { For, Loading, Show, createEffect, createMemo, createSignal, lazy, onCleanup } from "solid-js";
import { api } from "./api";
import {
  IconBranch,
  IconChevronDown,
  IconHome,
  IconSparkles,
  IconStar,
  ProviderIcon,
} from "./icons";
import { cleanPromptText } from "./MentionMenu";
import { HOME_WS } from "./stripState";
import {
  importSourceLabel,
  type ProjectMetaRecord,
  type RunRecord,
  type RunSearchHit,
  type ThreadGroupRecord,
} from "./types";
import { safeCssColor } from "./urlSafety";

const SnoozeModal = lazy(() => import("./SnoozeModal"), { export: "SnoozeModal" });
const ThreadGroupModal = lazy(() => import("./ThreadGroupModal"), { export: "ThreadGroupModal" });

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function formatWakeTime(untilMs: number): string {
  if (!untilMs || untilMs <= 0) return "";
  const d = new Date(untilMs);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (sameDay) return `Today ${hh}:${mm}`;
  if (isTomorrow) return `Tomorrow ${hh}:${mm}`;
  const day = WEEKDAY_SHORT[d.getDay()];
  const mon = d.toLocaleString(undefined, { month: "short" });
  return `${day}, ${mon} ${d.getDate()} ${hh}:${mm}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || "").trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  } else if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return `rgba(99, 102, 241, ${alpha})`;
}

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

const cleanPromptCache = new WeakMap<RunRecord, string>();
function cachedCleanPrompt(r: RunRecord, fallback: string): string {
  let cached = cleanPromptCache.get(r);
  if (cached === undefined) {
    cached = cleanPromptText(r.prompt || "", "");
    cleanPromptCache.set(r, cached);
  }
  return cached || fallback;
}

export type VerticalTabsFilter =
  | "inbox"
  | "all"
  | "working"
  | "parked"
  | "snoozed"
  | "settled";

type StatusSubFilter = "all" | "running" | "waiting" | "unread";
type SortOrderMode = "updated" | "created";
type DensityMode = "comfortable" | "compact";

const CONFIRM_DELETE_KEY = "duet.confirm.deleteThread";
const RECENT_SEARCHES_KEY = "duet.recentSearches.v1";
const DENSITY_KEY = "duet.ui.vtabsDensity";
const SORT_KEY = "duet.ui.vtabsSortBy";
const WORKING_SHELF_KEY = "duet.ui.vtabsWorkingCollapsed";

const PROJ_ICONS = ["", "🚀", "⚡", "🛠️", "📦", "🌐", "🤖", "🔬", "🎨", "📱", "🔒", "📊"] as const;
const PROJ_COLORS = ["", "#6366f1", "#7dd3fc", "#34d399", "#fbbf24", "#fb7185", "#c084fc", "#f97316", "#14b8a6"] as const;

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
  // Optional parity extension hooks (all backwards-compatible)
  onRefreshRuns?: () => void;
  onMarkUnread?: (runId: string) => void;
  onNewThreadInWorkspace?: (ws: string) => void;
  workspaceDirs?: Record<string, string>;
  providerByRunId?: Record<string, string>;
  onToast?: (msg: string) => void;
}

type RowCtxState = {
  kind: "run";
  x: number;
  y: number;
  run: RunRecord;
  submenu: "" | "group" | "move" | "copy";
};

type WsCtxState = {
  kind: "workspace";
  x: number;
  y: number;
  ws: string;
};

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

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      return arr.filter((s): s is string => typeof s === "string" && s.trim().length > 0).slice(0, 8);
    }
  } catch {
    // ignore
  }
  return [];
}

function saveRecentSearches(list: string[]): void {
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list.slice(0, 8)));
  } catch {
    // ignore
  }
}

function deriveProviderTag(r: RunRecord, explicit?: string): string {
  if (explicit && explicit.trim()) return explicit.trim();
  const ref = (r.external_ref || "").trim().toLowerCase();
  if (ref.startsWith("claude:")) return "claude";
  if (ref.startsWith("codex:")) return "codex";
  if (ref.startsWith("cursor:")) return "cursor";
  if (ref.startsWith("opencode:")) return "opencode";
  if (ref.startsWith("t3code:")) return "t3code";
  return "";
}

function clampMenuPos(x: number, y: number, w = 232, h = 340): { x: number; y: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  return {
    x: Math.max(8, Math.min(x, vw - w - 10)),
    y: Math.max(8, Math.min(y, vh - h - 10)),
  };
}

export function ThreadTabsSidebar(props: ThreadTabsSidebarProps) {
  // Core UI state signals
  const [wsOnly, setWsOnly] = createSignal(false);
  const [statusFilter, setStatusFilter] = createSignal<StatusSubFilter>("all");
  const [grouped, setGrouped] = createSignal(
    safeStorageGet("duet.ui.vtabsGrouped") !== "0",
  );
  const [sortBy, setSortBy] = createSignal<SortOrderMode>(
    safeStorageGet(SORT_KEY) === "created" ? "created" : "updated",
  );
  const [density, setDensity] = createSignal<DensityMode>(
    safeStorageGet(DENSITY_KEY) === "compact" ? "compact" : "comfortable",
  );
  const [workingShelfCollapsed, setWorkingShelfCollapsed] = createSignal(
    safeStorageGet(WORKING_SHELF_KEY) !== "0",
  );
  const [openShelfOverride, setOpenShelfOverride] = createSignal<boolean | null>(null);
  const [filtersOpen, setFiltersOpen] = createSignal(false);
  const [collapsedGroups, setCollapsedGroups] = createSignal<Record<string, boolean>>({});
  const [expandedParents, setExpandedParents] = createSignal<Record<string, boolean>>({});
  const [expandedAllSubs, setExpandedAllSubs] = createSignal<Record<string, boolean>>({});
  const [activeRunId, setActiveRunId] = createSignal("");
  const [showAll, setShowAll] = createSignal(false);
  const [showArchivedProjects, setShowArchivedProjects] = createSignal(false);

  // Clock tick for snooze expiration display
  const [nowTick, setNowTick] = createSignal(Date.now());

  // Delete 2-click inline confirmation
  const [confirmDeleteId, setConfirmDeleteId] = createSignal("");

  // Multi-select & bulk triage state
  const [selectedIds, setSelectedIds] = createSignal<Set<string>>(new Set());
  const [lastSelectedId, setLastSelectedId] = createSignal("");
  const [bulkGroupMenuOpen, setBulkGroupMenuOpen] = createSignal(false);
  const [bulkBusy, setBulkBusy] = createSignal(false);

  // Thread Groups & Project Meta
  const [threadGroups, setThreadGroups] = createSignal<ThreadGroupRecord[]>([]);
  const [activeGroupFilter, setActiveGroupFilter] = createSignal("");
  const [projectMetaList, setProjectMetaList] = createSignal<ProjectMetaRecord[]>([]);

  // Modals & Editors
  const [snoozeTarget, setSnoozeTarget] = createSignal<{ runIds: string[]; title?: string } | null>(null);
  const [groupModalState, setGroupModalState] = createSignal<{ open: boolean; group: ThreadGroupRecord | null }>({
    open: false,
    group: null,
  });
  const [projectEditWs, setProjectEditWs] = createSignal<string | null>(null);
  const [projectEditIcon, setProjectEditIcon] = createSignal("");
  const [projectEditColor, setProjectEditColor] = createSignal("");
  const [projectEditTitle, setProjectEditTitle] = createSignal("");
  const [projectEditSaving, setProjectEditSaving] = createSignal(false);

  // Context Menu
  const [ctxMenu, setCtxMenu] = createSignal<RowCtxState | WsCtxState | null>(null);

  // Full-text Search & Recent Searches
  const [remoteSearchHits, setRemoteSearchHits] = createSignal<RunSearchHit[]>([]);
  const [searchingRemote, setSearchingRemote] = createSignal(false);
  const [recentSearches, setRecentSearches] = createSignal<string[]>(loadRecentSearches());
  const [searchFocused, setSearchFocused] = createSignal(false);

  // Optimistic local patches & notices
  const [localPatches, setLocalPatches] = createSignal<Record<string, Partial<RunRecord>>>({});
  const [localDeletedIds, setLocalDeletedIds] = createSignal<Set<string>>(new Set());
  const [noticeText, setNoticeText] = createSignal("");

  let searchRef: HTMLInputElement | undefined;
  let confirmDeleteTimer: ReturnType<typeof setTimeout> | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let recentSearchSaveTimer: ReturnType<typeof setTimeout> | null = null;

  // Helpers (pure / signal-only, declared before memos)
  const isLiveRunStatus = (st: string): boolean =>
    st === "running" || st === "pending" || st === "waiting_approval" || st === "waiting_input";

  const liveStatusOf = (r: RunRecord): string =>
    props.liveStatusById?.[r.id] ?? r.status;

  const isParked = (id: string): boolean => Boolean(props.parkedRunIds?.has(id));

  const isUnread = (id: string): boolean => Boolean(props.unreadRunIds?.has(id));

  const isSnoozed = (r: RunRecord): boolean =>
    Boolean(r.snoozed_until && r.snoozed_until > nowTick());

  const isOnAnyStrip = (id: string): boolean =>
    Boolean(props.allOpenRunIds ? props.allOpenRunIds.has(id) : props.openRunIds.has(id));

  const shouldConfirmDelete = (): boolean => {
    try {
      return localStorage.getItem(CONFIRM_DELETE_KEY) !== "0";
    } catch {
      return true;
    }
  };

  const notify = (msg: string) => {
    if (props.onToast) {
      props.onToast(msg);
      return;
    }
    setNoticeText(msg);
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      setNoticeText("");
    }, 2400);
  };

  const recordRecentSearch = (raw: string) => {
    const clean = raw.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((s) => s.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
      saveRecentSearches(next);
      return next;
    });
  };

  const patchRunLocal = (runId: string, patch: Partial<RunRecord>) => {
    setLocalPatches((prev) => ({
      ...prev,
      [runId]: { ...(prev[runId] ?? {}), ...patch },
    }));
  };

  const snapshotLocalPatches = (runIds: string[]) => {
    const cur = localPatches();
    return runIds.map((id) => [id, cur[id]] as const);
  };

  const restoreLocalPatches = (
    snap: ReadonlyArray<readonly [string, Partial<RunRecord> | undefined]>,
  ) => {
    setLocalPatches((prev) => {
      const next = { ...prev };
      for (const [id, oldVal] of snap) {
        if (oldVal === undefined) delete next[id];
        else next[id] = oldVal;
      }
      return next;
    });
  };

  const loadSidebarMetadata = async () => {
    try {
      const [gRes, mRes] = await Promise.all([
        api.threadGroupsList().catch(() => ({ groups: [] as ThreadGroupRecord[] })),
        api.projectMetaList().catch(() => ({ projects: [] as ProjectMetaRecord[] })),
      ]);
      if (Array.isArray(gRes?.groups)) setThreadGroups(gRes.groups);
      if (Array.isArray(mRes?.projects)) setProjectMetaList(mRes.projects);
    } catch {
      // ignore transient load failures
    }
  };

  // Memos in strict topological order (zero forward references)
  const effectiveRuns = createMemo<RunRecord[]>(() => {
    if (!props.open) return [];
    const patches = localPatches();
    const deleted = localDeletedIds();
    const hasPatches = Object.keys(patches).length > 0;
    const hasDeleted = deleted.size > 0;
    if (!hasPatches && !hasDeleted) return props.runs;
    const out: RunRecord[] = [];
    for (const r of props.runs) {
      if (hasDeleted && deleted.has(r.id)) continue;
      const p = hasPatches ? patches[r.id] : undefined;
      out.push(p ? { ...r, ...p } : r);
    }
    return out;
  });

  const threadGroupsMap = createMemo(() => {
    const map = new Map<string, ThreadGroupRecord>();
    for (const g of threadGroups()) {
      map.set(g.id, g);
    }
    return map;
  });

  const projectMetaMap = createMemo(() => {
    const map = new Map<string, ProjectMetaRecord>();
    for (const pm of projectMetaList()) {
      map.set(pm.workspace, pm);
    }
    return map;
  });

  const searchHitByRunId = createMemo(() => {
    const map = new Map<string, RunSearchHit>();
    for (const h of remoteSearchHits()) {
      if (h.run?.id && !map.has(h.run.id)) {
        map.set(h.run.id, h);
      }
    }
    return map;
  });

  const allWorkspaces = createMemo<string[]>(() => {
    const set = new Set<string>();
    for (const ws of props.workspaceOrder ?? []) {
      if (ws) set.add(ws);
    }
    for (const r of effectiveRuns()) {
      set.add(r.workspace || "main");
    }
    return Array.from(set);
  });

  const snoozedCount = createMemo(() => {
    let n = 0;
    for (const r of effectiveRuns()) {
      if (r.thread_kind === "subagent" || r.archived) continue;
      if (isSnoozed(r)) n += 1;
    }
    return n;
  });

  const groupCounts = createMemo(() => {
    const counts = new Map<string, number>();
    for (const r of effectiveRuns()) {
      if (r.thread_kind === "subagent" || r.archived) continue;
      const gid = r.thread_group_id || "";
      if (gid) counts.set(gid, (counts.get(gid) ?? 0) + 1);
    }
    return counts;
  });

  const workingShelfRuns = createMemo<RunRecord[]>(() => {
    const onlyWs = wsOnly();
    const curWs = props.activeWorkspace;
    const out: RunRecord[] = [];
    for (const r of effectiveRuns()) {
      if (r.thread_kind === "subagent" || r.archived || isSnoozed(r)) continue;
      if (onlyWs && (r.workspace || "main") !== curWs) continue;
      const st = liveStatusOf(r);
      if (st === "running" || st === "waiting_approval" || st === "waiting_input" || st === "rate_limited") {
        out.push(r);
      }
    }
    out.sort((a, b) => {
      const aSt = liveStatusOf(a);
      const bSt = liveStatusOf(b);
      const aRank = aSt === "waiting_approval" || aSt === "waiting_input" ? 0 : aSt === "running" ? 1 : 2;
      const bRank = bSt === "waiting_approval" || bSt === "waiting_input" ? 0 : bSt === "running" ? 1 : 2;
      if (aRank !== bRank) return aRank - bRank;
      return (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0);
    });
    return out;
  });

  const childrenByParent = createMemo(() => {
    const sideByParent = new Map<string, RunRecord[]>();
    const subByParent = new Map<string, RunRecord[]>();
    const meta = props.sideMeta ?? {};
    for (const r of effectiveRuns()) {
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
      (r.worktree_branch || "").toLowerCase().includes(q) ||
      src.includes(q)
    );
  };

  // Base runs before status sub-filter (used for sub-filter chip counts)
  const tabScopedRuns = createMemo(() => {
    if (!props.open) return [];
    const q = props.search.trim().toLowerCase();
    const tab = props.tab;
    const onlyWs = wsOnly();
    const curWs = props.activeWorkspace;
    const grpFilter = activeGroupFilter();
    const meta = props.sideMeta ?? {};
    const { sideByParent, subByParent } = childrenByParent();
    const remoteHits = searchHitByRunId();
    const runs = effectiveRuns();

    const visibleParentIds = new Set<string>();
    const scopedCandidates: RunRecord[] = [];
    for (const r of runs) {
      if (r.thread_kind === "subagent") continue;
      if (tab === "snoozed" && (r.archived || !isSnoozed(r))) continue;
      if (tab === "inbox" && (r.archived || isParked(r.id) || isSnoozed(r))) continue;
      if (tab === "working" && (r.archived || isSnoozed(r))) continue;
      if (tab === "parked" && (r.archived || !isParked(r.id))) continue;
      if (tab === "settled" && !r.archived) continue;
      if (onlyWs && (r.workspace || "main") !== curWs) continue;
      if (grpFilter && (r.thread_group_id || "") !== grpFilter) continue;
      visibleParentIds.add(r.id);
      scopedCandidates.push(r);
    }

    const baseMatches = scopedCandidates.filter((r) => {
      if (!r.archived) {
        const pid = (r.thread_kind === "side" && r.parent_run_id) || meta[r.id]?.parentRunId || "";
        if (pid && pid !== r.id && visibleParentIds.has(pid)) {
          return false;
        }
      }

      if (!q) return true;
      if (runMatchesQuery(r, q)) return true;
      if (remoteHits.has(r.id)) return true;
      const sides = sideByParent.get(r.id) ?? [];
      if (
        sides.some(
          (sc) =>
            runMatchesQuery(sc, q) ||
            remoteHits.has(sc.id) ||
            (subByParent.get(sc.id) ?? []).some((s) => runMatchesQuery(s, q) || remoteHits.has(s.id)),
        )
      ) {
        return true;
      }
      const subs = subByParent.get(r.id) ?? [];
      return subs.some((s) => runMatchesQuery(s, q) || remoteHits.has(s.id));
    });

    // If full-text search returned runs not currently in props.runs (e.g. older runs), merge them in
    if (q.length >= 2 && remoteHits.size > 0) {
      const seen = new Set(baseMatches.map((r) => r.id));
      for (const hit of remoteSearchHits()) {
        const hr = hit.run;
        if (!hr || seen.has(hr.id) || hr.thread_kind === "subagent") continue;
        if (onlyWs && (hr.workspace || "main") !== curWs) continue;
        if (grpFilter && (hr.thread_group_id || "") !== grpFilter) continue;
        if (tab === "settled" && !hr.archived) continue;
        if (tab === "snoozed" && !isSnoozed(hr)) continue;
        if ((tab === "inbox" || tab === "working") && hr.archived) continue;
        seen.add(hr.id);
        baseMatches.push(hr);
      }
    }

    return baseMatches;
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
    const sf = props.tab === "settled" || props.tab === "snoozed" ? "all" : statusFilter();
    const orderMode = sortBy();
    const tsOf = (r: RunRecord) =>
      orderMode === "created" ? r.created_at || r.updated_at || 0 : r.updated_at || r.created_at || 0;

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
        if (props.tab === "snoozed") {
          return (a.snoozed_until || 0) - (b.snoozed_until || 0);
        }
        if (!a.archived !== !b.archived) return a.archived ? 1 : -1;
        const aSt = liveStatusOf(a);
        const bSt = liveStatusOf(b);
        const rank = (r: RunRecord, st: string) => {
          if (st === "waiting_approval" || st === "waiting_input") return 0;
          if (st === "running") return 1;
          if (st === "rate_limited" || st === "failed") return 2;
          if (r.woke_from_snooze) return 2.5;
          if (isUnread(r.id)) return 3;
          if (isParked(r.id)) return 5;
          return 4;
        };
        const ra = rank(a, aSt);
        const rb = rank(b, bSt);
        if (ra !== rb) return ra - rb;
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return tsOf(b) - tsOf(a);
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

  // Honest Inbox count: only items that genuinely need your attention (never background spinning agents)
  const inboxCount = createMemo(() => {
    let n = 0;
    for (const r of effectiveRuns()) {
      if (r.archived || r.thread_kind === "subagent" || isParked(r.id) || isSnoozed(r)) continue;
      const st = liveStatusOf(r);
      if (
        st === "waiting_approval" ||
        st === "waiting_input" ||
        st === "rate_limited" ||
        st === "failed" ||
        r.woke_from_snooze ||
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
      if (r.archived || isParked(r.id) || isSnoozed(r)) continue;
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
      } else if (isUnread(r.id) || r.woke_from_snooze) {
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
    if (running.length > 0) sections.push({ id: "running", label: "Working", dotCls: "t-dot running", runs: running });
    if (open.length > 0) sections.push({ id: "open", label: "Open", dotCls: "t-dot", runs: open });
    return sections;
  });

  const inboxNeedsYouCount = createMemo(() => {
    let n = 0;
    for (const sec of inboxBuckets()) {
      if (sec.id === "action" || sec.id === "review") n += sec.runs.length;
    }
    return n;
  });

  const isOpenShelfCollapsed = createMemo(() => {
    const ov = openShelfOverride();
    if (ov !== null) return ov;
    return inboxNeedsYouCount() > 0;
  });

  const hasActiveViewOverrides = createMemo(
    () =>
      sortBy() === "created" ||
      density() === "compact" ||
      activeGroupFilter() !== "" ||
      wsOnly() ||
      statusFilter() !== "all",
  );

  const showGroupedMode = createMemo(
    () =>
      grouped() &&
      !wsOnly() &&
      props.search.trim().length === 0 &&
      props.tab !== "settled" &&
      props.tab !== "snoozed" &&
      props.tab !== "inbox",
  );

  const groupedByWorkspace = createMemo(() => {
    const pmMap = projectMetaMap();
    const orderMode = sortBy();
    const tsOf = (r?: RunRecord) =>
      !r ? 0 : orderMode === "created" ? r.created_at || r.updated_at || 0 : r.updated_at || r.created_at || 0;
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
    if (props.pointerDragRunId || props.pointerDropWs || props.pointerDragActive) {
      for (const ws of order) {
        if (!map.has(ws)) {
          map.set(ws, { ws, runs: [], running: 0, attn: 0, unread: 0, parked: 0 });
        }
      }
    }
    let groups = Array.from(map.values());
    if (!showArchivedProjects()) {
      groups = groups.filter((g) => !pmMap.get(g.ws)?.archived);
    }
    groups.sort((a, b) => {
      if (a.ws === HOME_WS && b.ws !== HOME_WS) return -1;
      if (b.ws === HOME_WS && a.ws !== HOME_WS) return 1;
      const aPinned = Boolean(pmMap.get(a.ws)?.pinned);
      const bPinned = Boolean(pmMap.get(b.ws)?.pinned);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      const ai = order.indexOf(a.ws);
      const bi = order.indexOf(b.ws);
      if (ai >= 0 && bi >= 0 && ai !== bi) return ai - bi;
      if (ai >= 0 && bi < 0) return -1;
      if (bi >= 0 && ai < 0) return 1;
      return tsOf(b.runs[0]) - tsOf(a.runs[0]);
    });
    return groups;
  });

  const archivedProjectsCount = createMemo(() => {
    const pmMap = projectMetaMap();
    const seen = new Set<string>();
    for (const r of visibleRuns()) {
      const ws = r.workspace || "main";
      if (pmMap.get(ws)?.archived) seen.add(ws);
    }
    return seen.size;
  });

  const navOrderedRuns = createMemo<RunRecord[]>(() => {
    if (showInboxBuckets()) {
      const out: RunRecord[] = [];
      const workCollapsed = workingShelfCollapsed();
      const openCollapsed = isOpenShelfCollapsed();
      for (const sec of inboxBuckets()) {
        if (sec.id === "running" && workCollapsed) continue;
        if (sec.id === "open" && openCollapsed) continue;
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

  // Effects (all after memos & signals!)
  createEffect(
    () => props.open,
    (isOpen) => {
      if (isOpen) {
        setShowAll(false);
        setStatusFilter("all");
        setNowTick(Date.now());
        void loadSidebarMetadata();
        requestAnimationFrame(() => searchRef?.focus({ preventScroll: true }));
        const tickId = setInterval(() => setNowTick(Date.now()), 30000);
        return () => clearInterval(tickId);
      } else {
        setCtxMenu(null);
        setConfirmDeleteId("");
        setBulkGroupMenuOpen(false);
      }
    },
  );

  // Clear local optimistic patches when parent runs list refreshes
  createEffect(
    () => props.runs,
    () => {
      setLocalPatches({});
      setLocalDeletedIds(new Set<string>());
    },
  );

  // Close context menu on outside mousedown or Escape
  createEffect(
    () => ctxMenu(),
    (menu) => {
      if (!menu) return;
      const onDown = () => setCtxMenu(null);
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          setCtxMenu(null);
        }
      };
      window.addEventListener("mousedown", onDown);
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("mousedown", onDown);
        window.removeEventListener("keydown", onKey, true);
      };
    },
  );

  // Debounced full-text message search (250ms) + recent searches persistence
  createEffect(
    () => ({ open: props.open, q: props.search }),
    ({ open, q }) => {
      if (searchDebounceTimer) {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = null;
      }
      if (recentSearchSaveTimer) {
        clearTimeout(recentSearchSaveTimer);
        recentSearchSaveTimer = null;
      }
      const trimmed = q.trim();
      if (!open || trimmed.length < 2) {
        setRemoteSearchHits([]);
        setSearchingRemote(false);
        return;
      }
      setSearchingRemote(true);
      let cancelled = false;
      searchDebounceTimer = setTimeout(() => {
        searchDebounceTimer = null;
        void api
          .searchRuns(trimmed)
          .then((hits) => {
            if (!cancelled) {
              setRemoteSearchHits(Array.isArray(hits) ? hits.slice(0, 25) : []);
            }
          })
          .catch(() => {
            if (!cancelled) setRemoteSearchHits([]);
          })
          .finally(() => {
            if (!cancelled) setSearchingRemote(false);
          });
      }, 250);
      recentSearchSaveTimer = setTimeout(() => {
        recentSearchSaveTimer = null;
        if (!cancelled) recordRecentSearch(trimmed);
      }, 1100);
      return () => {
        cancelled = true;
        if (searchDebounceTimer) {
          clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        if (recentSearchSaveTimer) {
          clearTimeout(recentSearchSaveTimer);
          recentSearchSaveTimer = null;
        }
      };
    },
  );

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
    () => (props.open ? navOrderedRuns() : null),
    (list) => {
      if (!list) return;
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

  onCleanup(() => {
    props.onRegisterJumpIndex?.(null);
    if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
    if (noticeTimer) clearTimeout(noticeTimer);
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    if (recentSearchSaveTimer) clearTimeout(recentSearchSaveTimer);
  });

  // Action Handlers
  const toggleGrouped = () => {
    setGrouped((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("duet.ui.vtabsGrouped", next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  const toggleSortBy = () => {
    setSortBy((prev) => {
      const next: SortOrderMode = prev === "updated" ? "created" : "updated";
      try {
        localStorage.setItem(SORT_KEY, next);
      } catch {}
      return next;
    });
  };

  const toggleDensity = () => {
    setDensity((prev) => {
      const next: DensityMode = prev === "comfortable" ? "compact" : "comfortable";
      try {
        localStorage.setItem(DENSITY_KEY, next);
      } catch {}
      return next;
    });
  };

  const toggleWorkingShelf = () => {
    setWorkingShelfCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(WORKING_SHELF_KEY, next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  const toggleGroupCollapsed = (ws: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [ws]: !prev[ws] }));
  };

  const clearSelection = () => {
    setSelectedIds(new Set<string>());
    setLastSelectedId("");
    setBulkGroupMenuOpen(false);
  };

  const handleRowSelectOrOpen = (e: MouseEvent, run: RunRecord) => {
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      e.stopPropagation();
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(run.id)) next.delete(run.id);
        else next.add(run.id);
        return next;
      });
      setLastSelectedId(run.id);
      return;
    }
    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const ordered = navOrderedRuns();
      const targetIdx = ordered.findIndex((x) => x.id === run.id);
      const anchorId = lastSelectedId() || activeRunId();
      const anchorIdx = ordered.findIndex((x) => x.id === anchorId);
      if (targetIdx >= 0 && anchorIdx >= 0) {
        const start = Math.min(anchorIdx, targetIdx);
        const end = Math.max(anchorIdx, targetIdx);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (let i = start; i <= end; i++) {
            next.add(ordered[i].id);
          }
          return next;
        });
      } else {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.add(run.id);
          return next;
        });
      }
      setLastSelectedId(run.id);
      return;
    }
    if (props.search.trim().length >= 2) {
      recordRecentSearch(props.search);
    }
    props.onOpenRun(run);
  };

  const requestInlineDelete = (runId: string) => {
    if (!shouldConfirmDelete()) {
      setConfirmDeleteId("");
      props.onDeleteRun(runId);
      return;
    }
    if (confirmDeleteId() === runId) {
      if (confirmDeleteTimer) {
        clearTimeout(confirmDeleteTimer);
        confirmDeleteTimer = null;
      }
      setConfirmDeleteId("");
      props.onDeleteRun(runId);
      return;
    }
    setConfirmDeleteId(runId);
    if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
    confirmDeleteTimer = setTimeout(() => {
      confirmDeleteTimer = null;
      setConfirmDeleteId("");
    }, 3500);
  };

  const [pendingConfirmDelete, setPendingConfirmDelete] = createSignal<
    null | { kind: "single"; runId: string; label: string } | { kind: "bulk"; ids: string[] }
  >(null);

  const requestConfirmDialogDelete = (run: RunRecord) => {
    const label = (run.title || "").trim() || cleanPromptText(run.prompt, "this thread");
    if (shouldConfirmDelete()) {
      setPendingConfirmDelete({ kind: "single", runId: run.id, label });
      return;
    }
    props.onDeleteRun(run.id);
  };

  const handleWakeRun = async (runId: string) => {
    const snap = snapshotLocalPatches([runId]);
    patchRunLocal(runId, { snoozed_until: 0, woke_from_snooze: true });
    try {
      await api.wakeRun(runId);
      props.onRefreshRuns?.();
      notify("Thread woken");
    } catch {
      restoreLocalPatches(snap);
      notify("Failed to wake thread");
    }
  };

  const handleTogglePinRun = async (run: RunRecord) => {
    const nextPinned = !run.pinned;
    const snap = snapshotLocalPatches([run.id]);
    patchRunLocal(run.id, { pinned: nextPinned });
    try {
      await api.updateRunMeta(run.id, { pinned: nextPinned });
      props.onRefreshRuns?.();
      notify(nextPinned ? "Pinned thread" : "Unpinned thread");
    } catch {
      restoreLocalPatches(snap);
      notify("Failed to update pin");
    }
  };

  const handleRegenerateTitle = async (run: RunRecord) => {
    notify("Regenerating title…");
    try {
      const res = await api.regenerateTitle(run.id);
      if (res.ok && res.title) {
        patchRunLocal(run.id, { title: res.title });
        props.onRefreshRuns?.();
        notify(`Renamed: ${res.title}`);
      } else {
        notify("Could not regenerate title");
      }
    } catch {
      notify("Failed to regenerate title");
    }
  };

  const handleAssignGroup = async (runIds: string[], groupId: string) => {
    if (runIds.length === 0) return;
    const snap = snapshotLocalPatches(runIds);
    for (const id of runIds) patchRunLocal(id, { thread_group_id: groupId });
    try {
      await api.bulkTriageRuns({
        run_ids: runIds,
        action: groupId ? "group" : "ungroup",
        group_id: groupId,
      });
      props.onRefreshRuns?.();
      notify(groupId ? "Updated group" : "Removed from group");
    } catch {
      restoreLocalPatches(snap);
      notify("Failed to update group");
    }
  };

  const handleMoveToProject = async (run: RunRecord, targetWs: string) => {
    const cwd = props.workspaceDirs?.[targetWs] ?? "";
    const snap = snapshotLocalPatches([run.id]);
    patchRunLocal(run.id, { workspace: targetWs });
    try {
      await api.moveWorkspace(run.id, targetWs, cwd);
      props.onMoveRunToWorkspace?.(run.id, targetWs);
      props.onRefreshRuns?.();
      notify(`Moved to /${targetWs}`);
    } catch {
      restoreLocalPatches(snap);
      notify("Failed to move thread");
    }
  };

  const handleVaultArchive = async (run: RunRecord) => {
    const isVaulted = Boolean(run.vault_archived_at && run.vault_archived_at > 0);
    const snap = snapshotLocalPatches([run.id]);
    if (isVaulted) {
      patchRunLocal(run.id, { vault_archived_at: 0, archived: false });
      try {
        await api.vaultUnarchiveRun(run.id);
        props.onRefreshRuns?.();
        notify("Restored from vault");
      } catch {
        restoreLocalPatches(snap);
        notify("Failed to restore from vault");
      }
    } else {
      patchRunLocal(run.id, { vault_archived_at: Date.now(), archived: true });
      try {
        await api.vaultArchiveRun(run.id);
        props.onRefreshRuns?.();
        notify("Archived to vault");
      } catch {
        restoreLocalPatches(snap);
        notify("Failed to archive to vault");
      }
    }
  };

  const handleReopenRun = async (run: RunRecord) => {
    const snap = snapshotLocalPatches([run.id]);
    patchRunLocal(run.id, { archived: false, vault_archived_at: 0, snoozed_until: 0 });
    try {
      await api.unarchiveRun(run.id);
      props.onRefreshRuns?.();
      notify("Reopened thread");
    } catch {
      restoreLocalPatches(snap);
      props.onOpenRun(run);
    }
  };

  const copyText = (text: string, label: string) => {
    if (!text) {
      notify(`No ${label.toLowerCase()} available`);
      return;
    }
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(
        () => notify(`Copied ${label}`),
        () => notify(`Copy failed`),
      );
    } else {
      notify(text);
    }
  };

  const handleBulkAction = async (
    action: "settle" | "pin" | "vault_archive" | "delete" | "wake",
    confirmed = false,
  ) => {
    const ids = Array.from(selectedIds());
    if (ids.length === 0 || bulkBusy()) return;
    if (action === "delete" && shouldConfirmDelete() && !confirmed) {
      setPendingConfirmDelete({ kind: "bulk", ids });
      return;
    }
    setPendingConfirmDelete(null);
    setBulkBusy(true);
    try {
      await api.bulkTriageRuns({ run_ids: ids, action });
      if (action === "delete") {
        setLocalDeletedIds((prev) => {
          const next = new Set(prev);
          for (const id of ids) next.add(id);
          return next;
        });
      } else if (action === "settle") {
        for (const id of ids) patchRunLocal(id, { archived: true });
      } else if (action === "pin") {
        for (const id of ids) patchRunLocal(id, { pinned: true });
      } else if (action === "vault_archive") {
        for (const id of ids) patchRunLocal(id, { archived: true, vault_archived_at: Date.now() });
      } else if (action === "wake") {
        for (const id of ids) patchRunLocal(id, { snoozed_until: 0, woke_from_snooze: true });
      }
      clearSelection();
      props.onRefreshRuns?.();
      notify(`Updated ${ids.length} thread${ids.length === 1 ? "" : "s"}`);
    } catch {
      notify("Bulk action failed");
    } finally {
      setBulkBusy(false);
    }
  };

  const handleProjectMetaToggle = async (ws: string, field: "pinned" | "archived") => {
    const cur = projectMetaMap().get(ws);
    const nextVal = !Boolean(cur?.[field]);
    try {
      await api.projectMetaUpsert({
        ...(cur ?? {}),
        workspace: ws,
        [field]: nextVal,
      });
      await loadSidebarMetadata();
      notify(
        field === "pinned"
          ? nextVal
            ? `Pinned /${ws}`
            : `Unpinned /${ws}`
          : nextVal
            ? `Archived /${ws}`
            : `Unarchived /${ws}`,
      );
    } catch {
      notify("Failed to update project settings");
    }
  };

  const openProjectStyleEditor = (ws: string) => {
    const cur = projectMetaMap().get(ws);
    setProjectEditWs(ws);
    setProjectEditIcon(cur?.icon ?? "");
    setProjectEditColor(cur?.color ?? "");
    setProjectEditTitle(cur?.custom_title ?? "");
  };

  const saveProjectStyleEditor = async (e: Event) => {
    e.preventDefault();
    const ws = projectEditWs();
    if (!ws || projectEditSaving()) return;
    setProjectEditSaving(true);
    try {
      const cur = projectMetaMap().get(ws);
      await api.projectMetaUpsert({
        ...(cur ?? {}),
        workspace: ws,
        icon: projectEditIcon().trim(),
        color: projectEditColor().trim(),
        custom_title: projectEditTitle().trim(),
      });
      await loadSidebarMetadata();
      setProjectEditWs(null);
      notify(`Updated /${ws} appearance`);
    } catch {
      notify("Failed to save project appearance");
    } finally {
      setProjectEditSaving(false);
    }
  };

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
      if (typingInSearch && props.search.trim().length >= 2) {
        recordRecentSearch(props.search);
      }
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
      if (ctxMenu()) {
        setCtxMenu(null);
      } else if (selectedIds().size > 0) {
        clearSelection();
      } else if (confirmDeleteId()) {
        setConfirmDeleteId("");
      } else if (typingInSearch && props.search.length > 0) {
        props.onSearchChange("");
      } else if (typingInSearch) {
        searchRef?.blur();
      } else {
        props.onClose();
      }
      return;
    }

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
    } else if (!typingInSearch && key === "z" && target && !target.archived) {
      e.preventDefault();
      setSnoozeTarget({ runIds: [target.id], title: target.title || cleanPromptText(target.prompt, "Thread") });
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

  const renderEmptyState = (headline: string, subtext?: string) => (
    <div class="vtabs-empty vtabs-inbox-zero" style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:24px 14px;text-align:center;">
      <strong style="font-size:13px;color:var(--text);">{headline}</strong>
      <Show when={subtext}>
        <span style="font-size:11.5px;color:var(--text-muted);max-width:240px;">{subtext}</span>
      </Show>
      <div class="vtabs-inbox-zero-acts" style="display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin-top:4px;">
        <Show when={props.search.trim().length > 0}>
          <button
            type="button"
            class="mini-btn"
            onClick={() => {
              props.onSearchChange("");
              searchRef?.focus();
            }}
          >
            Clear search
          </button>
        </Show>
        <Show when={wsOnly()}>
          <button
            type="button"
            class="mini-btn"
            onClick={() => setWsOnly(false)}
          >
            Show all projects
          </button>
        </Show>
        <Show when={statusFilter() !== "all" || activeGroupFilter() !== ""}>
          <button
            type="button"
            class="mini-btn"
            onClick={() => {
              setStatusFilter("all");
              setActiveGroupFilter("");
            }}
          >
            Reset filters
          </button>
        </Show>
        <button
          type="button"
          class="mini-btn"
          onClick={() => {
            if (!props.pinned) props.onClose();
            props.onNewThread();
          }}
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
  );

  const renderRunRow = (r: () => RunRecord, hideWsTag = false) => {
    const title = () =>
      (r().title || "").trim() ||
      cachedCleanPrompt(r(), r().workflow_name || "Thread");
    const st = () => liveStatusOf(r());
    const parked = () => !r().archived && isParked(r().id);
    const unread = () => !r().archived && isUnread(r().id);
    const snoozed = () => !r().archived && isSnoozed(r());
    const woke = () => !r().archived && !snoozed() && Boolean(r().woke_from_snooze);
    const isOnStrip = () => !r().archived && !parked() && isOnAnyStrip(r().id);
    const isFocused = () => props.focusedRunId === r().id;
    const isHighlighted = () => activeRunId() === r().id;
    const isMultiSelected = () => selectedIds().has(r().id);
    const isConfirmingDel = () => confirmDeleteId() === r().id;
    const srcTag = () => importSourceLabel(r().external_ref, r().workflow_name);
    const provTag = () => deriveProviderTag(r(), props.providerByRunId?.[r().id]);
    const grp = () => {
      const gid = r().thread_group_id || "";
      return gid ? threadGroupsMap().get(gid) ?? null : null;
    };
    const searchSnippet = () => {
      if (props.search.trim().length < 2) return "";
      return searchHitByRunId().get(r().id)?.snippet ?? "";
    };
    const relTime = () =>
      relativeTimeShort(
        sortBy() === "created"
          ? r().created_at || r().updated_at
          : r().updated_at || r().created_at,
      );
    const isWaitingInput = () => st() === "waiting_input";
    const isWaitingApproval = () => st() === "waiting_approval";
    const isCompact = () => density() === "compact";
    const livePreview = () => {
      if (r().archived || isCompact()) return "";
      const s = st();
      if (s !== "running" && s !== "waiting_input" && s !== "waiting_approval" && s !== "rate_limited") {
        return "";
      }
      return props.liveActivityById?.[r().id] ?? "";
    };

    const rowStyle = () => {
      const parts: string[] = [];
      const g = grp();
      if (isMultiSelected()) {
        parts.push("outline:1px solid var(--accent);background:var(--accent-soft);");
      } else if (g && g.tint) {
        const gColor = safeCssColor(g.color);
        if (gColor) {
          parts.push(`background:${hexToRgba(gColor, 0.11)};border-left:2px solid ${gColor};`);
        }
      }
      if (isCompact()) {
        parts.push("padding-top:3px;padding-bottom:3px;min-height:30px;");
      }
      return parts.join("");
    };

    const childSides = () => childrenByParent().sideByParent.get(r().id) ?? [];
    const childSubs = () => childrenByParent().subByParent.get(r().id) ?? [];
    const liveChildSubs = () => childSubs().filter((s) => isLiveRunStatus(liveStatusOf(s))).length;
    const hasNestedChildren = () => childSides().length > 0 || childSubs().length > 0;
    const isStandaloneSide = () =>
      r().thread_kind === "side" || Boolean(props.sideMeta?.[r().id]);
    const childrenExpanded = createMemo(() => {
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
        if (
          childSides().some(
            (sc) =>
              sc.id === fid ||
              (childrenByParent().subByParent.get(sc.id) ?? []).some((s) => s.id === fid),
          )
        ) {
          return true;
        }
        if (childSubs().some((s) => s.id === fid)) return true;
      }
      return false;
    });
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
          class={`vtab-row ${isFocused() ? "focused" : ""} ${isOnStrip() ? "in-strip" : ""} ${parked() ? "is-parked" : ""} ${isHighlighted() ? "kb-active" : ""} ${r().archived ? "is-settled" : ""} ${isMultiSelected() ? "is-selected" : ""} ${isCompact() ? "is-compact" : ""} ${props.pointerDropRunId === r().id ? "drag-over" : ""} ${props.pointerDragRunId === r().id ? "is-drag-source" : ""}`}
          style={rowStyle()}
          role="option"
          aria-selected={isFocused() || isMultiSelected() ? "true" : "false"}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const pos = clampMenuPos(e.clientX, e.clientY, 240, 380);
            setCtxMenu({ kind: "run", x: pos.x, y: pos.y, run: r(), submenu: "" });
          }}
          onPointerDown={(e) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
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
            onClick={(e) => handleRowSelectOrOpen(e, r())}
          >
            <Show
              when={selectedIds().size > 0}
              fallback={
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
              }
            >
              <span
                style={`width:13px;height:13px;border-radius:4px;border:1px solid ${isMultiSelected() ? "var(--accent)" : "var(--border-strong)"};background:${isMultiSelected() ? "var(--accent)" : "transparent"};color:#09090b;font-size:9px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;`}
              >
                {isMultiSelected() ? "✓" : ""}
              </span>
            </Show>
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
                  <Show when={grp()}>
                    {(g) => (
                      <span
                        title={`Group: ${g().name}`}
                        style={{
                          display: "inline-block",
                          width: "7px",
                          height: "7px",
                          "border-radius": "999px",
                          background: safeCssColor(g().color) || "var(--accent)",
                          "margin-right": "4px",
                          "flex-shrink": "0",
                          "vertical-align": "middle",
                        }}
                      />
                    )}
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

              <Show when={searchSnippet()}>
                <span
                  style="display:block;font-size:11px;color:var(--text-soft);background:rgba(125,211,252,0.08);border-left:2px solid var(--accent);padding:2px 6px;border-radius:3px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                  title={searchSnippet()}
                >
                  {searchSnippet()}
                </span>
              </Show>

              <Show when={livePreview() && !searchSnippet()}>
                <span class={`vtab-live-preview ${isWaitingInput() || isWaitingApproval() ? "warn" : ""}`}>
                  {livePreview()}
                </span>
              </Show>

              <Show when={!isCompact() || snoozed() || woke() || isWaitingInput() || isWaitingApproval()}>
                <span class="vtab-meta">
                  <Show when={!hideWsTag}>
                    <span class="vtab-ws">
                      {r().workspace === HOME_WS ? "Home" : `/${r().workspace || "main"}`}
                    </span>
                  </Show>
                  <Show when={r().worktree_branch}>
                    <span
                      title={`Branch: ${r().worktree_branch}`}
                      style="display:inline-flex;align-items:center;gap:2px;padding:0 5px;border-radius:999px;background:var(--surface-2);border:1px solid var(--border);font-family:var(--mono);font-size:9.5px;color:var(--text-soft);max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                    >
                      <IconBranch size={8} />
                      <span style="overflow:hidden;text-overflow:ellipsis;">{r().worktree_branch}</span>
                    </span>
                  </Show>
                  <Show when={provTag()}>
                    {(pv) => (
                      <span
                        title={`Provider: ${pv()}`}
                        style="display:inline-flex;align-items:center;gap:2px;padding:0 4px;border-radius:4px;background:var(--surface-2);font-size:9.5px;color:var(--text-muted);"
                      >
                        <ProviderIcon provider={pv()} size={9} />
                        <span>{pv()}</span>
                      </span>
                    )}
                  </Show>
                  <Show when={grp()}>
                    {(g) => {
                      const safeCol = () => safeCssColor(g().color) || "var(--accent)";
                      return (
                        <span
                          style={{
                            display: "inline-flex",
                            "align-items": "center",
                            gap: "2px",
                            padding: "0 5px",
                            "border-radius": "999px",
                            border: `1px solid ${hexToRgba(safeCol(), 0.35)}`,
                            background: hexToRgba(safeCol(), 0.12),
                            color: "var(--text-soft)",
                            "font-size": "9.5px",
                          }}
                        >
                          <span>{g().icon}</span>
                          <span>{g().name}</span>
                        </span>
                      );
                    }}
                  </Show>
                  <Show when={snoozed()}>
                    <span
                      title={`Snoozed until ${formatWakeTime(r().snoozed_until || 0)}`}
                      style="display:inline-flex;align-items:center;gap:3px;padding:0 5px;border-radius:999px;background:var(--warn-soft);border:1px solid var(--warn-border);color:var(--warn);font-family:var(--mono);font-size:9.5px;"
                    >
                      ⏰ {formatWakeTime(r().snoozed_until || 0)}
                    </span>
                  </Show>
                  <Show when={woke()}>
                    <span
                      title="Woke from snooze"
                      style="display:inline-flex;align-items:center;gap:2px;padding:0 5px;border-radius:999px;background:rgba(52,211,153,0.12);border:1px solid rgba(52,211,153,0.34);color:var(--ok);font-size:9.5px;font-weight:560;"
                    >
                      Woke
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
                  <Show when={srcTag() && !provTag()}>
                    <span class="vtab-src">{srcTag()}</span>
                  </Show>
                  <Show when={r().settle_note}>
                    <span class="vtab-note">· {r().settle_note}</span>
                  </Show>
                </span>
              </Show>
            </span>
          </button>

          <div class="vtab-acts" style={isConfirmingDel() || snoozed() ? "opacity:1;" : undefined}>
            <Show when={snoozed()}>
              <button
                type="button"
                class="vtab-act-btn"
                title="Wake thread now"
                style="width:auto;padding:0 6px;font-size:10px;color:var(--ok);border-color:rgba(52,211,153,0.35);"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleWakeRun(r().id);
                }}
              >
                Wake
              </button>
            </Show>
            <Show when={!r().archived && !snoozed() && !isConfirmingDel()}>
              <button
                type="button"
                class="vtab-act-btn"
                title="Snooze thread (z)"
                onClick={(e) => {
                  e.stopPropagation();
                  setSnoozeTarget({ runIds: [r().id], title: title() });
                }}
              >
                ⏰
              </button>
            </Show>
            <Show when={!r().archived && parked() && props.onRestoreParkedRun && !isConfirmingDel()}>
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
            <Show when={!r().archived && !parked() && isOnStrip() && props.onParkRun && !isConfirmingDel()}>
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
            <Show when={!isConfirmingDel()}>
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
            </Show>
            <button
              type="button"
              class={`vtab-act-btn del ${isConfirmingDel() ? "confirming" : ""}`}
              style={
                isConfirmingDel()
                  ? "width:auto;padding:0 6px;font-size:10px;font-weight:600;color:#fff;background:var(--err);border-color:var(--err);"
                  : undefined
              }
              title={isConfirmingDel() ? "Click again to permanently delete" : "Delete thread"}
              onClick={(e) => {
                e.stopPropagation();
                requestInlineDelete(r().id);
              }}
            >
              {isConfirmingDel() ? "Confirm?" : "×"}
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
        class={`vtabs-sidebar ${props.pinned ? "is-pinned" : ""} ${density() === "compact" ? "is-compact" : ""}`}
        aria-label="Threads Mission Rail"
        tabindex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div class="vtabs-head">
          <div class="vtabs-head-left">
            <span class="vtabs-title">{props.tab === "inbox" ? "Inbox" : "Threads"}</span>
            <span class="vtabs-total">
              {props.tab === "inbox" ? inboxCount() : filteredRuns().length}
            </span>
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
            <button
              type="button"
              class={`icon-btn ${filtersOpen() || hasActiveViewOverrides() ? "active" : ""}`}
              style="position:relative;font-size:12px;"
              title={filtersOpen() ? "Hide view & filter options" : "View, sort, density & groups"}
              aria-label="View and filter options"
              onClick={() => setFiltersOpen((v) => !v)}
            >
              <span>☰</span>
              <Show when={hasActiveViewOverrides() && !filtersOpen()}>
                <span style="position:absolute;top:3px;right:3px;width:5px;height:5px;border-radius:999px;background:var(--accent);" />
              </Show>
            </button>
            <Show when={props.onTogglePin}>
              <button
                type="button"
                class={`icon-btn vtabs-pin-btn ${props.pinned ? "active" : ""}`}
                title={props.pinned ? "Unpin rail (return to overlay drawer)" : "Pin Inbox Rail open alongside threads"}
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

        {/* Collapsible View / Sort / Density / Groups Drawer (tucked away by default for calm) */}
        <Show when={filtersOpen()}>
          <div class="vtabs-filters-drawer">
            <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
              <button
                type="button"
                class={`mini-btn ${wsOnly() ? "active" : ""}`}
                style="padding:0 7px;font-size:10.5px;"
                title={wsOnly() ? "Showing current workspace only — click for all projects" : "Showing all projects — click for current workspace only"}
                onClick={() => setWsOnly((v) => !v)}
              >
                {wsOnly() ? (props.activeWorkspace === HOME_WS ? "Home only" : `/${props.activeWorkspace}`) : "All projects"}
              </button>
              <button
                type="button"
                class={`mini-btn ${sortBy() === "created" ? "active" : ""}`}
                style="padding:0 7px;font-size:10.5px;"
                title={sortBy() === "updated" ? "Sorted by Updated — click to sort by Created" : "Sorted by Created — click to sort by Updated"}
                onClick={toggleSortBy}
              >
                {sortBy() === "updated" ? "↕ Updated" : "↕ Created"}
              </button>
              <button
                type="button"
                class={`mini-btn ${density() === "compact" ? "active" : ""}`}
                style="padding:0 7px;font-size:10.5px;"
                title={density() === "compact" ? "Compact density — click for Comfortable" : "Comfortable density — click for Compact"}
                onClick={toggleDensity}
              >
                {density() === "compact" ? "Compact" : "Comfy"}
              </button>
              <Show when={!wsOnly() && props.tab !== "settled" && props.tab !== "snoozed" && props.tab !== "inbox"}>
                <button
                  type="button"
                  class={`mini-btn ${grouped() ? "active" : ""}`}
                  style="padding:0 7px;font-size:10.5px;"
                  title="Group threads by project workspace"
                  onClick={toggleGrouped}
                >
                  ⊞ By project
                </button>
              </Show>
            </div>

            {/* Thread Groups Bar */}
            <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
              <Show when={threadGroups().length > 0}>
                <button
                  type="button"
                  class={`vtabs-filter-chip ${activeGroupFilter() === "" ? "active" : ""}`}
                  onClick={() => setActiveGroupFilter("")}
                >
                  All Groups
                </button>
                <For each={threadGroups()} keyed={(g) => g.id}>
                  {(g) => {
                    const isActive = () => activeGroupFilter() === g().id;
                    const cnt = () => groupCounts().get(g().id) ?? 0;
                    return (
                      <button
                        type="button"
                        class={`vtabs-filter-chip ${isActive() ? "active" : ""}`}
                        style={{
                          "border-color": isActive()
                            ? safeCssColor(g().color) || "var(--accent)"
                            : hexToRgba(safeCssColor(g().color) || "var(--accent)", 0.32),
                          background: isActive()
                            ? hexToRgba(safeCssColor(g().color) || "var(--accent)", 0.2)
                            : "var(--surface-2)",
                        }}
                        title={`Filter by ${g().name} (right-click to edit)`}
                        onClick={() => setActiveGroupFilter((cur) => (cur === g().id ? "" : g().id))}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setGroupModalState({ open: true, group: g() });
                        }}
                      >
                        <span>{g().icon}</span>
                        <span>{g().name}</span>
                        <Show when={cnt() > 0}>
                          <strong>{cnt()}</strong>
                        </Show>
                      </button>
                    );
                  }}
                </For>
              </Show>
              <button
                type="button"
                class="vtabs-filter-chip"
                style="color:var(--text-muted);"
                title="Create or manage thread groups"
                onClick={() => setGroupModalState({ open: true, group: null })}
              >
                + Group
              </button>
            </div>
          </div>
        </Show>

        {/* Inline Notice Pill */}
        <Show when={noticeText()}>
          <div style="margin:0 10px 4px;padding:4px 9px;border-radius:7px;background:var(--accent-soft);border:1px solid var(--focus-border);font-size:11px;color:var(--accent);text-align:center;">
            {noticeText()}
          </div>
        </Show>

        {/* Home · Live Strip Shortcut (shown on Active view to keep Inbox calm) */}
        <Show when={props.onToggleLiveMode && props.tab !== "inbox"}>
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

        {/* Inline delete confirmation bar (FS-4: replaces synchronous window.confirm) */}
        <Show when={pendingConfirmDelete()}>
          {(pend) => (
            <div
              role="alert"
              style="margin:0 10px 8px;padding:8px 10px;border-radius:8px;border:1px solid rgba(251,113,133,0.4);background:rgba(251,113,133,0.1);display:flex;flex-direction:column;gap:6px;font-size:11.5px;"
            >
              <span style="color:var(--text);">
                {pend().kind === "single"
                  ? `Delete "${(pend() as { kind: "single"; runId: string; label: string }).label}" permanently?`
                  : `Delete ${(pend() as { kind: "bulk"; ids: string[] }).ids.length} selected thread${(pend() as { kind: "bulk"; ids: string[] }).ids.length === 1 ? "" : "s"} permanently?`}
              </span>
              <div style="display:flex;justify-content:flex-end;gap:6px;">
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => setPendingConfirmDelete(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  class="mini-btn danger-text"
                  onClick={() => {
                    const cur = pend();
                    setPendingConfirmDelete(null);
                    if (cur.kind === "single") {
                      props.onDeleteRun(cur.runId);
                    } else {
                      void handleBulkAction("delete", true);
                    }
                  }}
                >
                  Delete permanently
                </button>
              </div>
            </div>
          )}
        </Show>

        {/* Search Input (clean single bar — scope/grouping moved to View drawer) */}
        <div class="vtabs-search-row">
          <div class="vtabs-search-wrap">
            <input
              ref={searchRef}
              class="vtabs-search-input"
              type="text"
              placeholder="Search threads…"
              value={props.search}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 140)}
              onInput={(e) => props.onSearchChange(e.currentTarget.value)}
            />
            <Show when={searchingRemote()}>
              <span
                class="mini-spinner"
                style="position:absolute;right:24px;top:50%;transform:translateY(-50%);pointer-events:none;"
              />
            </Show>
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
          <Show when={wsOnly()}>
            <button
              type="button"
              class="vtabs-scope-btn active"
              title="Showing current workspace only — click for all projects"
              onClick={() => setWsOnly(false)}
            >
              {props.activeWorkspace === HOME_WS ? <IconHome size={12} /> : `/${props.activeWorkspace}`}
            </button>
          </Show>
        </div>

        {/* Recent Searches Chips */}
        <Show when={props.search.trim().length === 0 && recentSearches().length > 0 && searchFocused()}>
          <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding:0 10px 6px;">
            <span style="font-size:10px;color:var(--text-dim);">Recent:</span>
            <For each={recentSearches()}>
              {(term) => (
                <button
                  type="button"
                  style="height:20px;padding:0 7px;border-radius:999px;border:1px solid var(--border);background:var(--surface-2);color:var(--text-soft);font-size:10.5px;cursor:pointer;"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    props.onSearchChange(term);
                  }}
                >
                  {term}
                </button>
              )}
            </For>
            <button
              type="button"
              style="height:20px;padding:0 6px;border:none;background:transparent;color:var(--text-dim);font-size:10px;cursor:pointer;margin-left:auto;"
              onMouseDown={(e) => {
                e.preventDefault();
                setRecentSearches([]);
                saveRecentSearches([]);
              }}
            >
              Clear
            </button>
          </div>
        </Show>

        {/* Clean Tabs — hide Parked & Snooze when empty to reduce visual clutter */}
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
            <Show when={(props.parkedCount ?? 0) > 0 || props.tab === "parked"}>
              <button
                type="button"
                class={`seg-btn ${props.tab === "parked" ? "active" : ""}`}
                onClick={() => props.onTabChange("parked")}
              >
                <span>Parked</span>
                <span class="seg-count">{props.parkedCount ?? 0}</span>
              </button>
            </Show>
            <Show when={snoozedCount() > 0 || props.tab === "snoozed"}>
              <button
                type="button"
                class={`seg-btn ${props.tab === "snoozed" ? "active" : ""}`}
                title="Snoozed threads waiting to wake"
                onClick={() => props.onTabChange("snoozed")}
              >
                <span>Snooze</span>
                <Show when={snoozedCount() > 0}>
                  <span class="seg-count">{snoozedCount()}</span>
                </Show>
              </button>
            </Show>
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

        {/* Bulk Triage Floating/Top Action Bar */}
        <Show when={selectedIds().size > 0}>
          <div style="margin:0 10px 6px;padding:7px 8px;border-radius:9px;background:var(--surface-elevated);border:1px solid var(--focus-border);box-shadow:0 6px 20px rgba(0,0,0,0.35);display:flex;flex-direction:column;gap:6px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
              <strong style="font-size:11.5px;color:var(--accent);">
                {selectedIds().size} selected
              </strong>
              <button
                type="button"
                class="mini-btn"
                style="height:20px;font-size:10.5px;padding:0 6px;"
                onClick={clearSelection}
              >
                Clear
              </button>
            </div>
            <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
              <button
                type="button"
                class="mini-btn"
                disabled={bulkBusy()}
                onClick={() =>
                  setSnoozeTarget({
                    runIds: Array.from(selectedIds()),
                  })
                }
              >
                Snooze
              </button>
              <button
                type="button"
                class="mini-btn"
                disabled={bulkBusy()}
                onClick={() => void handleBulkAction("settle")}
              >
                Settle
              </button>
              <button
                type="button"
                class="mini-btn"
                disabled={bulkBusy()}
                onClick={() => void handleBulkAction("pin")}
              >
                Pin
              </button>
              <button
                type="button"
                class={`mini-btn ${bulkGroupMenuOpen() ? "active" : ""}`}
                disabled={bulkBusy()}
                onClick={() => setBulkGroupMenuOpen((v) => !v)}
              >
                Group ▾
              </button>
              <button
                type="button"
                class="mini-btn"
                disabled={bulkBusy()}
                onClick={() => void handleBulkAction("vault_archive")}
              >
                Vault
              </button>
              <button
                type="button"
                class="mini-btn"
                style="color:var(--err);border-color:rgba(251,113,133,0.35);"
                disabled={bulkBusy()}
                onClick={() => void handleBulkAction("delete")}
              >
                Delete
              </button>
            </div>
            <Show when={bulkGroupMenuOpen()}>
              <div style="display:flex;flex-wrap:wrap;gap:4px;padding-top:5px;border-top:1px solid var(--border);">
                <For each={threadGroups()} keyed={(g) => g.id}>
                  {(g) => (
                    <button
                      type="button"
                      class="vtabs-filter-chip"
                      style={`border-color:${hexToRgba(g().color, 0.4)};`}
                      onClick={() => {
                        const ids = Array.from(selectedIds());
                        setBulkGroupMenuOpen(false);
                        void handleAssignGroup(ids, g().id).then(() => clearSelection());
                      }}
                    >
                      <span>{g().icon}</span>
                      <span>{g().name}</span>
                    </button>
                  )}
                </For>
                <button
                  type="button"
                  class="vtabs-filter-chip"
                  onClick={() => {
                    const ids = Array.from(selectedIds());
                    setBulkGroupMenuOpen(false);
                    void handleAssignGroup(ids, "").then(() => clearSelection());
                  }}
                >
                  Ungroup
                </button>
                <button
                  type="button"
                  class="vtabs-filter-chip"
                  onClick={() => {
                    setBulkGroupMenuOpen(false);
                    setGroupModalState({ open: true, group: null });
                  }}
                >
                  + New…
                </button>
              </div>
            </Show>
          </div>
        </Show>

        {/* Quick Status Filter Chips (shown on Active view or when a sub-filter is active) */}
        <Show
          when={
            props.tab !== "settled" &&
            props.tab !== "snoozed" &&
            props.tab !== "inbox" &&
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
          {/* Foldable Working Shelf */}
          <Show
            when={
              props.tab !== "settled" &&
              props.tab !== "snoozed" &&
              props.tab !== "inbox" &&
              props.search.trim().length === 0 &&
              workingShelfRuns().length > 0
            }
          >
            <div
              class="vtabs-working-shelf"
              style="margin-bottom:8px;border:1px solid var(--border);border-radius:9px;background:rgba(125,211,252,0.03);overflow:hidden;"
            >
              <button
                type="button"
                style="width:100%;display:flex;align-items:center;gap:6px;padding:6px 8px;border:none;background:transparent;color:var(--text-soft);cursor:pointer;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;"
                onClick={toggleWorkingShelf}
              >
                <span class={`vtabs-group-chev ${workingShelfCollapsed() ? "collapsed" : ""}`}>
                  <IconChevronDown size={11} />
                </span>
                <span class="t-dot running" />
                <span>Working</span>
                <span class="vtabs-group-cnt" style="margin-left:auto;">
                  {workingShelfRuns().length}
                </span>
              </button>
              <Show when={!workingShelfCollapsed()}>
                <div class="vtabs-group-rows" style="padding:0 3px 4px;">
                  <For each={workingShelfRuns()} keyed={(r) => r.id}>
                    {(r) => renderRunRow(r, false)}
                  </For>
                </div>
              </Show>
            </div>
          </Show>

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
                      fallback={renderEmptyState(
                        props.search.trim()
                          ? `No matches for "${props.search.trim()}"`
                          : props.tab === "snoozed"
                            ? "No snoozed threads"
                            : props.tab === "parked"
                              ? "No parked threads"
                              : props.tab === "settled"
                                ? "No settled threads yet"
                                : statusFilter() !== "all"
                                  ? `No ${statusFilter()} threads`
                                  : "No active threads",
                        props.tab === "snoozed"
                          ? "Right-click any thread or press z to snooze it until later."
                          : props.tab === "parked"
                            ? "Click ⊟ on any active column to tuck it off your strip without settling."
                            : undefined,
                      )}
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
                  fallback={renderEmptyState(
                    statusFilter() !== "all"
                      ? `No ${statusFilter()} threads`
                      : props.tab === "parked"
                        ? "No parked threads"
                        : "No active threads",
                    props.tab === "parked"
                      ? "Click ⊟ on any active column to tuck it off your strip without settling."
                      : undefined,
                  )}
                >
                  {(grp) => {
                    const isCollapsed = () => Boolean(collapsedGroups()[grp().ws]);
                    const isCurWs = () => !props.liveMode && props.activeWorkspace === grp().ws;
                    const pm = () => projectMetaMap().get(grp().ws);
                    const wsDisplayName = () => {
                      const custom = pm()?.custom_title?.trim();
                      if (custom) return custom;
                      return grp().ws === HOME_WS ? "Home" : `/${grp().ws}`;
                    };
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
                        <div
                          class="vtabs-group-head"
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const pos = clampMenuPos(e.clientX, e.clientY, 210, 180);
                            setCtxMenu({ kind: "workspace", x: pos.x, y: pos.y, ws: grp().ws });
                          }}
                        >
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
                            <Show when={pm()?.pinned}>
                              <span title="Pinned project" style="color:var(--warn);display:inline-flex;">
                                <IconStar size={10} filled />
                              </span>
                            </Show>
                            <Show when={pm()?.icon}>
                              <span style="font-size:12px;line-height:1;">{pm()?.icon}</span>
                            </Show>
                            <Show when={safeCssColor(pm()?.color)}>
                              {(c) => (
                                <span
                                  style={{
                                    width: "7px",
                                    height: "7px",
                                    "border-radius": "999px",
                                    background: c(),
                                    "flex-shrink": "0",
                                  }}
                                />
                              )}
                            </Show>
                            <span class="vtabs-group-name">{wsDisplayName()}</span>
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
                                title={`Switch strip to ${wsDisplayName()}`}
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

                <Show when={archivedProjectsCount() > 0}>
                  <button
                    type="button"
                    class="vtabs-more-btn"
                    onClick={() => setShowArchivedProjects((v) => !v)}
                  >
                    {showArchivedProjects()
                      ? "Hide archived projects"
                      : `Show ${archivedProjectsCount()} archived project${archivedProjectsCount() === 1 ? "" : "s"}`}
                  </button>
                </Show>
              </Show>
            }
          >
            <>
              <Show when={inboxNeedsYouCount() === 0 && inboxBuckets().length > 0}>
                <div class="vtabs-inbox-clear">
                  <span class="t-dot ok" />
                  <div class="vtabs-inbox-clear-copy">
                    <strong>All clear</strong>
                    <span>Nothing needs your attention right now.</span>
                  </div>
                </div>
              </Show>
              <For
                each={inboxBuckets()}
                keyed={(sec) => sec.id}
                fallback={renderEmptyState(
                  "Inbox zero",
                  "All clear — nothing waiting on you.",
                )}
              >
                {(sec) => {
                  const isWorkingSec = () => sec().id === "running";
                  const isOpenSec = () => sec().id === "open";
                  const isCollapsible = () => isWorkingSec() || isOpenSec();
                  const isCollapsed = () =>
                    isWorkingSec()
                      ? workingShelfCollapsed()
                      : isOpenSec()
                        ? isOpenShelfCollapsed()
                        : false;
                  const toggleSec = () => {
                    if (isWorkingSec()) {
                      toggleWorkingShelf();
                    } else if (isOpenSec()) {
                      setOpenShelfOverride((cur) => {
                        const effective = cur !== null ? cur : inboxNeedsYouCount() > 0;
                        return !effective;
                      });
                    }
                  };
                  return (
                    <div class={`vtabs-inbox-sec sec-${sec().id} ${isCollapsible() ? "is-shelf" : ""}`}>
                      <Show
                        when={isCollapsible()}
                        fallback={
                          <div class="vtabs-inbox-head">
                            <span class={sec().dotCls} />
                            <span class="vtabs-inbox-label">{sec().label}</span>
                            <span class="vtabs-group-cnt">{sec().runs.length}</span>
                          </div>
                        }
                      >
                        <div class="vtabs-inbox-shelf-head">
                          <button
                            type="button"
                            class="vtabs-inbox-shelf-toggle"
                            onClick={toggleSec}
                          >
                            <span class={`vtabs-group-chev ${isCollapsed() ? "collapsed" : ""}`}>
                              <IconChevronDown size={11} />
                            </span>
                            <span class={sec().dotCls} />
                            <span class="vtabs-inbox-label">{sec().label}</span>
                            <span class="vtabs-group-cnt">{sec().runs.length}</span>
                          </button>
                          <Show when={isOpenSec() && props.doneWorkingCount > 0}>
                            <button
                              type="button"
                              class="mini-btn"
                              style="height:20px;padding:0 6px;font-size:10px;"
                              title="Settle all completed unpinned threads"
                              onClick={() => props.onSweepAll()}
                            >
                              Settle done
                            </button>
                          </Show>
                        </div>
                      </Show>
                      <Show when={!isCollapsed()}>
                        <div class="vtabs-group-rows">
                          <For each={sec().runs} keyed={(r) => r.id}>
                            {(r) => renderRunRow(r, false)}
                          </For>
                        </div>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </>
          </Show>
        </div>

        <div class="vtabs-kb-foot">
          <span>j/k nav</span>
          <span>↵ open</span>
          <span>z snooze</span>
          <span>e settle</span>
          <span>⌘-click multi</span>
        </div>

        {/* Context Menu (Thread Row or Workspace Header) */}
        <Show when={ctxMenu()}>
          {(menu) => (
            <div
              class="glass-menu duet-ctx-menu"
              style={`position:fixed;left:${menu().x}px;top:${menu().y}px;z-index:1300;min-width:214px;max-width:260px;`}
              onMouseDown={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.preventDefault()}
            >
              <Show
                when={menu().kind === "run"}
                fallback={(() => {
                  const ws = () => (menu() as WsCtxState).ws;
                  const pm = () => projectMetaMap().get(ws());
                  return (
                    <>
                      <div class="ctx-menu-head">
                        {ws() === HOME_WS ? "Home Workspace" : `Project /${ws()}`}
                      </div>
                      <div class="menu-list">
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const targetWs = ws();
                            setCtxMenu(null);
                            if (props.onNewThreadInWorkspace) {
                              props.onNewThreadInWorkspace(targetWs);
                            } else {
                              props.onOpenWorkspace?.(targetWs);
                              props.onNewThread();
                            }
                          }}
                        >
                          <span class="menu-row-label">+ New thread in project</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const targetWs = ws();
                            setCtxMenu(null);
                            void handleProjectMetaToggle(targetWs, "pinned");
                          }}
                        >
                          <span class="menu-row-label">
                            {pm()?.pinned ? "Unpin project" : "Pin project"}
                          </span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const targetWs = ws();
                            setCtxMenu(null);
                            openProjectStyleEditor(targetWs);
                          }}
                        >
                          <span class="menu-row-label">Edit icon / color…</span>
                        </button>
                        <div class="menu-divider" />
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const targetWs = ws();
                            setCtxMenu(null);
                            void handleProjectMetaToggle(targetWs, "archived");
                          }}
                        >
                          <span class="menu-row-label">
                            {pm()?.archived ? "Unarchive project" : "Archive project"}
                          </span>
                        </button>
                      </div>
                    </>
                  );
                })()}
              >
                {(() => {
                  const m = () => menu() as RowCtxState;
                  const run = () => m().run;
                  const runTitle = () =>
                    (run().title || "").trim() ||
                    cleanPromptText(run().prompt, run().workflow_name || "Thread");
                  const runSnoozed = () => isSnoozed(run());
                  const runVaulted = () => Boolean((run().vault_archived_at ?? 0) > 0);
                  const setSub = (sub: "" | "group" | "move" | "copy") => {
                    setCtxMenu((prev) =>
                      prev && prev.kind === "run"
                        ? { ...prev, submenu: prev.submenu === sub ? "" : sub }
                        : prev,
                    );
                  };
                  return (
                    <>
                      <div class="ctx-menu-head" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        {runTitle()}
                      </div>
                      <div class="menu-list">
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const r0 = run();
                            setCtxMenu(null);
                            void handleTogglePinRun(r0);
                          }}
                        >
                          <span class="menu-row-label">{run().pinned ? "Unpin" : "Pin"}</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const r0 = run();
                            const t0 = runTitle();
                            setCtxMenu(null);
                            setSnoozeTarget({ runIds: [r0.id], title: t0 });
                          }}
                        >
                          <span class="menu-row-label">Snooze…</span>
                          <span class="spacer" />
                          <span class="kbd">z</span>
                        </button>
                        <Show when={runSnoozed()}>
                          <button
                            type="button"
                            class="menu-row"
                            onClick={() => {
                              const r0 = run();
                              setCtxMenu(null);
                              void handleWakeRun(r0.id);
                            }}
                          >
                            <span class="menu-row-label">Wake now</span>
                          </button>
                        </Show>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const r0 = run();
                            setCtxMenu(null);
                            if (r0.archived) {
                              void handleReopenRun(r0);
                            } else {
                              props.onSettleRun(r0.id);
                            }
                          }}
                        >
                          <span class="menu-row-label">{run().archived ? "Reopen" : "Settle"}</span>
                          <span class="spacer" />
                          <span class="kbd">e</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const r0 = run();
                            setCtxMenu(null);
                            props.onMarkUnread?.(r0.id);
                            notify("Marked unread");
                          }}
                        >
                          <span class="menu-row-label">Mark unread</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const r0 = run();
                            setCtxMenu(null);
                            void handleRegenerateTitle(r0);
                          }}
                        >
                          <span class="menu-row-label">Regenerate title</span>
                        </button>

                        <div class="menu-divider" />

                        {/* Group submenu */}
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => setSub("group")}
                        >
                          <span class="menu-row-label">
                            {run().thread_group_id ? "Change / remove group" : "Add to group"}
                          </span>
                          <span class="spacer" />
                          <span style="color:var(--text-dim);font-size:10px;">
                            {m().submenu === "group" ? "▾" : "▸"}
                          </span>
                        </button>
                        <Show when={m().submenu === "group"}>
                          <div style="padding:3px 4px 5px 12px;display:flex;flex-direction:column;gap:2px;border-left:1px solid var(--border);margin-left:8px;">
                            <For each={threadGroups()} keyed={(g) => g.id}>
                              {(g) => (
                                <button
                                  type="button"
                                  class="menu-row"
                                  style="min-height:26px;font-size:11.5px;"
                                  onClick={() => {
                                    const r0 = run();
                                    setCtxMenu(null);
                                    void handleAssignGroup([r0.id], g().id);
                                  }}
                                >
                                  <span style="margin-right:5px;">{g().icon}</span>
                                  <span class="menu-row-label">{g().name}</span>
                                  <Show when={run().thread_group_id === g().id}>
                                    <span class="spacer" />
                                    <span style="color:var(--accent);">✓</span>
                                  </Show>
                                </button>
                              )}
                            </For>
                            <Show when={run().thread_group_id}>
                              <button
                                type="button"
                                class="menu-row"
                                style="min-height:26px;font-size:11.5px;color:var(--text-muted);"
                                onClick={() => {
                                  const r0 = run();
                                  setCtxMenu(null);
                                  void handleAssignGroup([r0.id], "");
                                }}
                              >
                                <span class="menu-row-label">Remove from group</span>
                              </button>
                            </Show>
                            <button
                              type="button"
                              class="menu-row"
                              style="min-height:26px;font-size:11.5px;color:var(--accent);"
                              onClick={() => {
                                setCtxMenu(null);
                                setGroupModalState({ open: true, group: null });
                              }}
                            >
                              <span class="menu-row-label">+ New group…</span>
                            </button>
                          </div>
                        </Show>

                        {/* Move to project submenu */}
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => setSub("move")}
                        >
                          <span class="menu-row-label">Move to project</span>
                          <span class="spacer" />
                          <span style="color:var(--text-dim);font-size:10px;">
                            {m().submenu === "move" ? "▾" : "▸"}
                          </span>
                        </button>
                        <Show when={m().submenu === "move"}>
                          <div style="padding:3px 4px 5px 12px;max-height:140px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;border-left:1px solid var(--border);margin-left:8px;">
                            <For each={allWorkspaces()}>
                              {(ws) => (
                                <button
                                  type="button"
                                  class="menu-row"
                                  style="min-height:26px;font-size:11.5px;"
                                  disabled={(run().workspace || "main") === ws}
                                  onClick={() => {
                                    const r0 = run();
                                    setCtxMenu(null);
                                    void handleMoveToProject(r0, ws);
                                  }}
                                >
                                  <span class="menu-row-label">
                                    {ws === HOME_WS ? "Home" : `/${ws}`}
                                  </span>
                                  <Show when={(run().workspace || "main") === ws}>
                                    <span class="spacer" />
                                    <span style="color:var(--text-dim);">current</span>
                                  </Show>
                                </button>
                              )}
                            </For>
                          </div>
                        </Show>

                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const r0 = run();
                            setCtxMenu(null);
                            window.open(
                              `/?popout=${encodeURIComponent(r0.id)}`,
                              "_blank",
                              "width=920,height=840,noopener,noreferrer",
                            );
                          }}
                        >
                          <span class="menu-row-label">Pop out into window</span>
                          <span class="spacer" />
                          <span style="color:var(--text-dim);font-size:11px;">↗</span>
                        </button>

                        {/* Copy submenu */}
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => setSub("copy")}
                        >
                          <span class="menu-row-label">Copy</span>
                          <span class="spacer" />
                          <span style="color:var(--text-dim);font-size:10px;">
                            {m().submenu === "copy" ? "▾" : "▸"}
                          </span>
                        </button>
                        <Show when={m().submenu === "copy"}>
                          <div style="padding:3px 4px 5px 12px;display:flex;flex-direction:column;gap:2px;border-left:1px solid var(--border);margin-left:8px;">
                            <button
                              type="button"
                              class="menu-row"
                              style="min-height:26px;font-size:11.5px;"
                              onClick={() => {
                                const id = run().id;
                                setCtxMenu(null);
                                copyText(id, "Thread ID");
                              }}
                            >
                              <span class="menu-row-label">Thread ID</span>
                            </button>
                            <Show when={run().worktree_branch}>
                              <button
                                type="button"
                                class="menu-row"
                                style="min-height:26px;font-size:11.5px;"
                                onClick={() => {
                                  const br = run().worktree_branch || "";
                                  setCtxMenu(null);
                                  copyText(br, "Branch");
                                }}
                              >
                                <span class="menu-row-label">Branch</span>
                              </button>
                            </Show>
                            <button
                              type="button"
                              class="menu-row"
                              style="min-height:26px;font-size:11.5px;"
                              onClick={() => {
                                const p =
                                  run().worktree_path ||
                                  run().cwd ||
                                  props.workspaceDirs?.[run().workspace || "main"] ||
                                  "";
                                setCtxMenu(null);
                                copyText(p, "Path");
                              }}
                            >
                              <span class="menu-row-label">Path</span>
                            </button>
                          </div>
                        </Show>

                        <div class="menu-divider" />

                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const r0 = run();
                            setCtxMenu(null);
                            void handleVaultArchive(r0);
                          }}
                        >
                          <span class="menu-row-label">
                            {runVaulted() ? "Restore from vault" : "Archive to vault"}
                          </span>
                        </button>
                        <button
                          type="button"
                          class="menu-row danger"
                          onClick={() => {
                            const r0 = run();
                            setCtxMenu(null);
                            requestConfirmDialogDelete(r0);
                          }}
                        >
                          <span class="menu-row-label">Delete</span>
                        </button>
                      </div>
                    </>
                  );
                })()}
              </Show>
            </div>
          )}
        </Show>

        {/* Snooze Modal (lazy-loaded on demand) */}
        <Show when={Boolean(snoozeTarget())}>
          <Loading fallback={null}>
            <SnoozeModal
              open={Boolean(snoozeTarget())}
              runIds={snoozeTarget()?.runIds ?? []}
              runTitle={snoozeTarget()?.title}
              onClose={() => setSnoozeTarget(null)}
              onDone={(untilMs) => {
                const ids = snoozeTarget()?.runIds ?? [];
                for (const id of ids) {
                  patchRunLocal(id, { snoozed_until: untilMs, woke_from_snooze: false });
                }
                if (ids.length > 1) clearSelection();
                props.onRefreshRuns?.();
                notify(`Snoozed until ${formatWakeTime(untilMs)}`);
              }}
            />
          </Loading>
        </Show>

        {/* Thread Group Modal (lazy-loaded on demand) */}
        <Show when={groupModalState().open}>
          <Loading fallback={null}>
            <ThreadGroupModal
              open={groupModalState().open}
              group={groupModalState().group}
              onClose={() => setGroupModalState({ open: false, group: null })}
              onSaved={() => {
                void loadSidebarMetadata();
                notify("Saved thread group");
              }}
              onDeleted={(deletedId) => {
                if (activeGroupFilter() === deletedId) setActiveGroupFilter("");
                void loadSidebarMetadata();
                props.onRefreshRuns?.();
                notify("Deleted thread group");
              }}
            />
          </Loading>
        </Show>

        {/* Inline Project Icon / Color Editor Modal */}
        <Show when={projectEditWs()}>
          {(ws) => (
            <div
              class="ql-backdrop"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setProjectEditWs(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setProjectEditWs(null);
                }
              }}
            >
              <div
                class="ql-modal proj-modal"
                role="dialog"
                aria-label="Edit Project Appearance"
                style="width:min(420px, 100%);"
                onMouseDown={(e) => e.stopPropagation()}
              >
                <div class="proj-modal-head">
                  <strong style="font-size:13.5px;font-weight:600;">
                    Edit Project · {ws() === HOME_WS ? "Home" : `/${ws()}`}
                  </strong>
                  <button
                    type="button"
                    class="icon-btn"
                    title="Close"
                    onClick={() => setProjectEditWs(null)}
                  >
                    ×
                  </button>
                </div>
                <form class="proj-create-form" onSubmit={(e) => void saveProjectStyleEditor(e)}>
                  <label class="proj-field">
                    <span>Display title (optional)</span>
                    <input
                      class="proj-input"
                      type="text"
                      placeholder={ws()}
                      value={projectEditTitle()}
                      onInput={(e) => setProjectEditTitle(e.currentTarget.value)}
                    />
                  </label>
                  <div style="display:flex;flex-direction:column;gap:5px;">
                    <span style="font-size:11px;color:var(--text-muted);">Icon</span>
                    <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                      {PROJ_ICONS.map((em) => (
                        <button
                          type="button"
                          style={`height:26px;min-width:26px;padding:0 5px;border-radius:6px;border:1px solid ${projectEditIcon() === em ? "var(--accent)" : "var(--border)"};background:${projectEditIcon() === em ? "var(--accent-soft)" : "var(--surface-2)"};font-size:12px;cursor:pointer;color:var(--text-soft);`}
                          onClick={() => setProjectEditIcon(em)}
                        >
                          {em || "None"}
                        </button>
                      ))}
                      <input
                        class="proj-input"
                        style="height:26px;width:48px;text-align:center;font-size:13px;padding:0 4px;"
                        type="text"
                        maxlength={4}
                        placeholder="✨"
                        value={projectEditIcon()}
                        onInput={(e) => setProjectEditIcon(e.currentTarget.value)}
                      />
                    </div>
                  </div>
                  <div style="display:flex;flex-direction:column;gap:5px;">
                    <span style="font-size:11px;color:var(--text-muted);">Accent color</span>
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      {PROJ_COLORS.map((hex) => (
                        <button
                          type="button"
                          title={hex || "Default"}
                          style={`width:22px;height:22px;border-radius:999px;border:2px solid ${projectEditColor().toLowerCase() === hex ? "#fff" : "transparent"};background:${hex || "var(--surface-3)"};cursor:pointer;box-shadow:0 0 0 1px var(--border-strong);font-size:10px;color:var(--text-muted);display:flex;align-items:center;justify-content:center;`}
                          onClick={() => setProjectEditColor(hex)}
                        >
                          {hex ? "" : "×"}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div class="proj-create-foot">
                    <span class="proj-hint">Saved across sessions</span>
                    <div style="display:flex;align-items:center;gap:8px;">
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() => setProjectEditWs(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        class="send-btn primary"
                        disabled={projectEditSaving()}
                      >
                        {projectEditSaving() ? "Saving…" : "Save ↵"}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </div>
          )}
        </Show>
      </aside>
    </Show>
  );
}
