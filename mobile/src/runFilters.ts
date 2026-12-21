import {
  classifyMobileRunState,
  isMobileRunActive,
  isMobileRunWaiting,
  isRunActiveOnStage,
  type MobileRunState,
  type RunRecord,
  type WorkspacePaneItem,
} from "./types";

export type MobileTileKind =
  | "chat"
  | "side"
  | "term"
  | "files"
  | "diff"
  | "web"
  | "lab"
  | "scr"
  | "dev";

export type MobileStateFilter =
  | "all"
  | "active"
  | "waiting"
  | Exclude<MobileRunState, "">;

export type DrawerBucket = "active" | "parked" | "snoozed" | "settled" | "vault";
export type DrawerSubFilter = "all" | "active" | "waiting";
export type DrawerSortMode = "updated" | "created";
export type RunStatusTone = "warn" | "accent" | "err" | "ok" | "dim";

export function paneKindToBadge(k: WorkspacePaneItem["kind"]): MobileTileKind {
  switch (k) {
    case "term":
      return "term";
    case "files":
      return "files";
    case "diff":
      return "diff";
    case "preview":
      return "web";
    case "lab":
      return "lab";
    case "screen":
      return "scr";
    case "devices":
      return "dev";
  }
}

export function cleanSnippet(raw: string): string {
  return (raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[Attached (?:image|file):[^\]]+\]\([^)]+\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatAgo(ts: number, now = Date.now()): string {
  if (!ts || ts <= 0) return "";
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 60) return "now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86400)}d`;
}

export function runDisplayTitle(r: Pick<RunRecord, "title" | "prompt">, fallback = "Untitled thread"): string {
  const t = (r.title || "").trim();
  if (t) return t;
  const cleaned = cleanSnippet(r.prompt || "");
  if (cleaned) return cleaned.slice(0, 72);
  return fallback;
}

/** Consistent settled check across Drawer, Overview, and Strip. */
export function isRunSettled(r: RunRecord): boolean {
  return Boolean(r.archived || (r.settled_at && r.settled_at > 0));
}

/** Unified status dot/badge tone so waiting_input, rate_limited, and woke never color green. */
export function computeRunStatusTone(r: RunRecord): RunStatusTone {
  const st = classifyMobileRunState(r);
  if (st === "input" || st === "woke" || st === "limited") return "warn";
  if (st === "working") return "accent";
  if (st === "failed") return "err";
  if (st === "done") return "ok";
  return "dim";
}

export function runStatusToneColor(
  tone: RunStatusTone,
  theme: { warn: string; err: string; accent: string; ok: string; textMuted: string },
): string {
  switch (tone) {
    case "warn":
      return theme.warn;
    case "err":
      return theme.err;
    case "accent":
      return theme.accent;
    case "ok":
      return theme.ok;
    default:
      return theme.textMuted;
  }
}

function isRunInDrawerBucket(
  r: RunRecord,
  threadBucket: DrawerBucket,
  parkedRunIds: Record<string, boolean>,
  now: number,
): boolean {
  if (r.thread_kind === "subagent") return false;
  if (r.vault_archived_at && r.vault_archived_at > 0) return false;
  const settled = isRunSettled(r);
  const snoozed = Boolean(r.snoozed_until && r.snoozed_until > now);
  if (threadBucket === "parked") return !settled && Boolean(parkedRunIds[r.id]);
  if (threadBucket === "snoozed") return !settled && snoozed;
  if (threadBucket === "active") return !settled && !snoozed && !parkedRunIds[r.id];
  if (threadBucket === "settled") return settled;
  return false;
}

export function computeDrawerScopeCounts(opts: {
  runs: RunRecord[];
  threadBucket: DrawerBucket;
  selectedWsFilter: string | null;
  parkedRunIds: Record<string, boolean>;
  unreadRunIds: Record<string, boolean>;
  now?: number;
}): { activeScopeCount: number; waitingScopeCount: number } {
  if (opts.threadBucket === "vault") {
    return { activeScopeCount: 0, waitingScopeCount: 0 };
  }
  const now = opts.now ?? Date.now();
  let activeScopeCount = 0;
  let waitingScopeCount = 0;
  for (const r of opts.runs) {
    if (!isRunInDrawerBucket(r, opts.threadBucket, opts.parkedRunIds, now)) continue;
    if (opts.selectedWsFilter && (r.workspace || "home") !== opts.selectedWsFilter) continue;
    const unread = Boolean(opts.unreadRunIds[r.id]);
    if (isMobileRunActive(r, unread)) activeScopeCount += 1;
    if (isMobileRunWaiting(r, unread)) waitingScopeCount += 1;
  }
  return { activeScopeCount, waitingScopeCount };
}

export function computeBucketCounts(
  runs: RunRecord[],
  parkedRunIds: Record<string, boolean>,
  unreadRunIds: Record<string, boolean>,
  now = Date.now(),
): {
  working: number;
  parked: number;
  snoozed: number;
  settled: number;
  activeScopeCount: number;
  waitingScopeCount: number;
} {
  let working = 0;
  let parked = 0;
  let snoozed = 0;
  let settled = 0;
  let activeScopeCount = 0;
  let waitingScopeCount = 0;
  for (const r of runs) {
    if (r.thread_kind === "subagent") continue;
    if (r.vault_archived_at && r.vault_archived_at > 0) continue;
    if (isRunSettled(r)) {
      settled += 1;
    } else if (parkedRunIds[r.id]) {
      parked += 1;
    } else if (r.snoozed_until && r.snoozed_until > now) {
      snoozed += 1;
    } else {
      working += 1;
      const unread = Boolean(unreadRunIds[r.id]);
      if (isMobileRunActive(r, unread)) activeScopeCount += 1;
      if (isMobileRunWaiting(r, unread)) waitingScopeCount += 1;
    }
  }
  return { working, parked, snoozed, settled, activeScopeCount, waitingScopeCount };
}

export function filterDrawerRuns(opts: {
  runs: RunRecord[];
  vaultRuns: RunRecord[];
  threadBucket: DrawerBucket;
  selectedWsFilter: string | null;
  drawerSubFilter: DrawerSubFilter;
  drawerSort: DrawerSortMode;
  parkedRunIds: Record<string, boolean>;
  unreadRunIds: Record<string, boolean>;
  searchQuery: string;
  ftsHits: Record<string, boolean>;
  now?: number;
}): RunRecord[] {
  if (opts.threadBucket === "vault") return opts.vaultRuns;
  const now = opts.now ?? Date.now();
  const q = opts.searchQuery.trim().toLowerCase();
  const matchesDrawerFilters = (r: RunRecord) => {
    if (!isRunInDrawerBucket(r, opts.threadBucket, opts.parkedRunIds, now)) return false;
    if (opts.selectedWsFilter && (r.workspace || "home") !== opts.selectedWsFilter) return false;
    const isUnread = Boolean(opts.unreadRunIds[r.id]);
    if (opts.drawerSubFilter === "active" && !isMobileRunActive(r, isUnread)) return false;
    if (opts.drawerSubFilter === "waiting" && !isMobileRunWaiting(r, isUnread)) return false;
    return true;
  };
  const visibleIds = new Set(opts.runs.filter(matchesDrawerFilters).map((r) => r.id));
  const list = opts.runs.filter((r) => {
    if (!matchesDrawerFilters(r)) return false;
    if (!q && r.thread_kind === "side" && r.parent_run_id && visibleIds.has(r.parent_run_id)) {
      return false;
    }
    if (!q) return true;
    return (
      Boolean(opts.ftsHits[r.id]) ||
      (r.title || "").toLowerCase().includes(q) ||
      (r.prompt || "").toLowerCase().includes(q) ||
      (r.workspace || "").toLowerCase().includes(q)
    );
  });
  return list.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    if (opts.drawerSort === "created") return (b.created_at || 0) - (a.created_at || 0);
    return (b.updated_at || 0) - (a.updated_at || 0);
  });
}

export function computeNextWaitingRun(
  runs: RunRecord[],
  currentRunId: string | null,
  unreadRunIds: Record<string, boolean>,
  parkedRunIds: Record<string, boolean>,
  now = Date.now(),
): { waiting: RunRecord[]; next: RunRecord | null } {
  const waiting = runs
    .filter((r) => isRunActiveOnStage(r, now) && !parkedRunIds[r.id] && isMobileRunWaiting(r, Boolean(unreadRunIds[r.id])))
    .sort((a, b) => {
      const rank = (r: RunRecord) => {
        const st = classifyMobileRunState(r);
        if (st === "input") return 0;
        if (st === "woke") return 1;
        if (st === "failed" || st === "limited") return 2;
        return 3;
      };
      const dr = rank(a) - rank(b);
      if (dr !== 0) return dr;
      return (b.updated_at || 0) - (a.updated_at || 0);
    });
  if (waiting.length === 0) return { waiting, next: null };
  if (!currentRunId) return { waiting, next: waiting[0] };
  const idx = waiting.findIndex((r) => r.id === currentRunId);
  if (idx < 0) return { waiting, next: waiting[0] };
  return { waiting, next: waiting[(idx + 1) % waiting.length] };
}

export function computeOverviewStateCounts(
  activeRuns: RunRecord[],
  workspacePanesByWs: Record<string, WorkspacePaneItem[]> | undefined,
  unreadRunIds: Record<string, boolean> | undefined,
): Record<MobileStateFilter, number> {
  const counts: Record<MobileStateFilter, number> = {
    all: 0,
    active: 0,
    waiting: 0,
    input: 0,
    working: 0,
    done: 0,
    failed: 0,
    limited: 0,
    woke: 0,
  };
  for (const r of activeRuns) {
    counts.all += 1;
    const unread = Boolean(unreadRunIds?.[r.id]);
    if (isMobileRunActive(r, unread)) counts.active += 1;
    if (isMobileRunWaiting(r, unread)) counts.waiting += 1;
    const st = classifyMobileRunState(r);
    if (st) {
      if (st === "woke") counts.input += 1;
      counts[st] += 1;
    }
  }
  if (workspacePanesByWs) {
    for (const list of Object.values(workspacePanesByWs)) {
      counts.all += list.length;
    }
  }
  return counts;
}

export function computeOverviewKindCounts(
  activeRuns: RunRecord[],
  workspacePanesByWs: Record<string, WorkspacePaneItem[]> | undefined,
): Record<MobileTileKind, number> {
  const counts: Record<MobileTileKind, number> = {
    chat: 0,
    side: 0,
    term: 0,
    files: 0,
    diff: 0,
    web: 0,
    lab: 0,
    scr: 0,
    dev: 0,
  };
  for (const r of activeRuns) {
    const k: MobileTileKind = r.thread_kind === "side" ? "side" : "chat";
    counts[k] += 1;
  }
  if (workspacePanesByWs) {
    for (const list of Object.values(workspacePanesByWs)) {
      for (const p of list) {
        counts[paneKindToBadge(p.kind)] += 1;
      }
    }
  }
  return counts;
}

export interface OverviewRowData {
  ws: string;
  wsRuns: RunRecord[];
  wsPanes: WorkspacePaneItem[];
  runningCnt: number;
  approvalCnt: number;
  warnCnt: number;
  failedCnt: number;
  finishedCount: number;
}

export function computeOverviewRows(opts: {
  workspaces: string[];
  runsByWs: Map<string, RunRecord[]>;
  workspacePanesByWs?: Record<string, WorkspacePaneItem[]>;
  unreadRunIds?: Record<string, boolean>;
  query: string;
  stateFilter: MobileStateFilter;
  kindFilter: "all" | MobileTileKind;
}): OverviewRowData[] {
  const q = opts.query.trim().toLowerCase();
  const hasFilter = Boolean(q || opts.stateFilter !== "all" || opts.kindFilter !== "all");
  const rows: OverviewRowData[] = [];
  for (const ws of opts.workspaces) {
    const wsMatch = q ? ws.toLowerCase().includes(q) : false;
    const rawRuns = opts.runsByWs.get(ws) ?? [];
    const rawPanes = opts.workspacePanesByWs?.[ws] ?? [];
    const wsRuns = hasFilter
      ? rawRuns.filter((r) => {
          const k: MobileTileKind = r.thread_kind === "side" ? "side" : "chat";
          const st = classifyMobileRunState(r);
          const unread = Boolean(opts.unreadRunIds?.[r.id]);
          if (opts.kindFilter !== "all" && opts.kindFilter !== k) return false;
          if (opts.stateFilter === "active") {
            if (!isMobileRunActive(r, unread)) return false;
          } else if (opts.stateFilter === "waiting") {
            if (!isMobileRunWaiting(r, unread)) return false;
          } else if (opts.stateFilter !== "all") {
            if (opts.stateFilter === "input") {
              if (st !== "input" && st !== "woke") return false;
            } else if (st !== opts.stateFilter) return false;
          }
          if (q && !wsMatch) {
            const hay = `${r.title || ""} ${r.prompt || ""} ${k} ${st} ${ws}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
      : rawRuns;
    const wsPanes = hasFilter
      ? rawPanes.filter((p) => {
          const k = paneKindToBadge(p.kind);
          if (opts.kindFilter !== "all" && opts.kindFilter !== k) return false;
          if (opts.stateFilter !== "all") return false;
          if (q && !wsMatch) {
            const hay = `${p.title} ${k} ${ws}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
      : rawPanes;
    if (hasFilter && wsRuns.length === 0 && wsPanes.length === 0) continue;
    let runningCnt = 0;
    let approvalCnt = 0;
    let warnCnt = 0;
    let failedCnt = 0;
    let finishedCount = 0;
    for (const r of wsRuns) {
      const tone = computeRunStatusTone(r);
      if (tone === "accent") runningCnt += 1;
      else if (tone === "warn") {
        warnCnt += 1;
        approvalCnt += 1;
      } else if (tone === "err") {
        failedCnt += 1;
        approvalCnt += 1;
      } else if (tone === "ok") finishedCount += 1;
    }
    rows.push({ ws, wsRuns, wsPanes, runningCnt, approvalCnt, warnCnt, failedCnt, finishedCount });
  }
  return rows;
}

/** Reconcile workspace panes against live host terminals: prune exited auto-discovered terminals while keeping non-terminal panes. */
export function reconcileHostTerminalPanes(
  prev: Record<string, WorkspacePaneItem[]>,
  aliveTerminals: ReadonlyArray<{ id: string; cwd?: string; shell?: string }>,
  workspaceDirs: Record<string, string>,
): { next: Record<string, WorkspacePaneItem[]>; changed: boolean; prunedPaneIds: string[] } {
  const aliveIds = new Set(aliveTerminals.map((t) => t.id));
  const keptTerminalIds = new Set<string>();
  const prunedPaneIds: string[] = [];
  let changed = false;
  const next: Record<string, WorkspacePaneItem[]> = {};

  for (const [ws, panes] of Object.entries(prev)) {
    const kept: WorkspacePaneItem[] = [];
    for (const p of panes) {
      if (p.kind === "term" && p.terminalId) {
        if (!aliveIds.has(p.terminalId)) {
          prunedPaneIds.push(p.id);
          changed = true;
          continue;
        }
        keptTerminalIds.add(p.terminalId);
      }
      kept.push(p);
    }
    if (kept.length > 0) {
      next[ws] = kept.length === panes.length ? panes : kept;
    } else if (panes.length > 0) {
      changed = true;
    }
  }

  for (const t of aliveTerminals) {
    if (keptTerminalIds.has(t.id)) continue;
    const ws =
      Object.entries(workspaceDirs).find(([, dir]) => dir && dir === t.cwd)?.[0] || "home";
    const cur = next[ws] ?? [];
    const shell = (t.shell || "shell").split("/").pop() || "shell";
    const folder = ws === "home" ? "Home" : ws;
    next[ws] = [
      ...cur,
      {
        id: `term-${t.id}`,
        kind: "term",
        workspace: ws,
        title: `${shell} · ${folder}`,
        terminalId: t.id,
      },
    ];
    keptTerminalIds.add(t.id);
    changed = true;
  }

  return { next: changed ? next : prev, changed, prunedPaneIds };
}
