import {
  cleanSnippet,
  computeRunStatusTone,
  isRunSettled,
  runDisplayTitle,
} from "./runFilters";
import {
  classifyMobileRunState,
  isMobileRunWaiting,
  isRunActiveOnStage,
  type RunRecord,
  type WorkspacePaneItem,
} from "./types";

export interface RunChildrenSummary {
  sides: RunRecord[];
  subs: RunRecord[];
  liveSubs: number;
  total: number;
}

export function isRunLiveStatus(status: string | undefined): boolean {
  return (
    status === "running" ||
    status === "pending" ||
    status === "waiting_approval" ||
    status === "waiting_input"
  );
}

/**
 * Index active side chats and subagents by parent_run_id in a single O(N) pass.
 * Excludes vault-archived threads and settled side chats, while keeping subagents
 * attached to their parent so users can inspect both live and finished subagent work.
 */
export function buildChildIndex(runs: RunRecord[]): Map<string, RunChildrenSummary> {
  const map = new Map<string, RunChildrenSummary>();
  for (const r of runs) {
    if (!r.parent_run_id) continue;
    if (r.vault_archived_at && r.vault_archived_at > 0) continue;
    if (r.thread_kind === "side") {
      if (isRunSettled(r)) continue;
      let entry = map.get(r.parent_run_id);
      if (!entry) {
        entry = { sides: [], subs: [], liveSubs: 0, total: 0 };
        map.set(r.parent_run_id, entry);
      }
      entry.sides.push(r);
      entry.total += 1;
    } else if (r.thread_kind === "subagent") {
      let entry = map.get(r.parent_run_id);
      if (!entry) {
        entry = { sides: [], subs: [], liveSubs: 0, total: 0 };
        map.set(r.parent_run_id, entry);
      }
      entry.subs.push(r);
      if (isRunLiveStatus(r.status)) {
        entry.liveSubs += 1;
      }
      entry.total += 1;
    }
  }
  for (const entry of map.values()) {
    entry.sides.sort((a, b) => (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0));
    entry.subs.sort((a, b) => {
      const aLive = isRunLiveStatus(a.status) ? 0 : 1;
      const bLive = isRunLiveStatus(b.status) ? 0 : 1;
      if (aLive !== bLive) return aLive - bLive;
      return (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0);
    });
  }
  return map;
}

export function formatSubBadgeLabel(opts: {
  subs: number;
  sides: number;
  liveSubs?: number;
  prs?: number;
}): string {
  const parts: string[] = [];
  if (opts.subs > 0) {
    parts.push(
      opts.liveSubs && opts.liveSubs > 0
        ? `${opts.liveSubs}/${opts.subs} sub`
        : `${opts.subs} sub`,
    );
  }
  if (opts.sides > 0) {
    parts.push(`${opts.sides} side`);
  }
  if (opts.prs && opts.prs > 0) {
    parts.push(`${opts.prs} PR`);
  }
  return parts.join(" · ");
}

/**
 * Show the parent back-navigation bar for BOTH side chats and subagents.
 */
export function isParentBarVisible(
  run: RunRecord | null | undefined,
  parentRun: RunRecord | null | undefined,
): boolean {
  if (!run || !parentRun) return false;
  return run.thread_kind === "side" || run.thread_kind === "subagent";
}

/**
 * Auto-expand nested child threads in the Navigation Drawer when any child is
 * live, currently selected, or when there is a compact set (1-3) of children.
 */
export function shouldAutoExpandChildren(opts: {
  childCount: number;
  liveSubs: number;
  isChildSelected: boolean;
}): boolean {
  if (opts.childCount <= 0) return false;
  return opts.liveSubs > 0 || opts.isChildSelected || opts.childCount <= 3;
}

export interface ActiveTabPosition {
  /** 1-based index of the active tab/pane in the current workspace, or 0 when on a blank draft. */
  current: number;
  total: number;
  badgeText: string;
}

export function computeActiveTabPosition(opts: {
  wsColumns: RunRecord[];
  activeWsPanes: WorkspacePaneItem[];
  openRunId: string | null;
  activePaneId: string | null;
}): ActiveTabPosition {
  const total = opts.wsColumns.length + opts.activeWsPanes.length;
  if (total === 0) {
    return { current: 0, total: 0, badgeText: "0" };
  }
  if (opts.activePaneId) {
    const pIdx = opts.activeWsPanes.findIndex((p) => p.id === opts.activePaneId);
    if (pIdx >= 0) {
      const current = opts.wsColumns.length + pIdx + 1;
      return { current, total, badgeText: `${current}/${total}` };
    }
  }
  if (opts.openRunId) {
    const rIdx = opts.wsColumns.findIndex((r) => r.id === opts.openRunId);
    if (rIdx >= 0) {
      const current = rIdx + 1;
      return { current, total, badgeText: `${current}/${total}` };
    }
  }
  return { current: 0, total, badgeText: `${total}` };
}

export interface WorkspaceTabSummary {
  ws: string;
  label: string;
  runs: RunRecord[];
  panes: WorkspacePaneItem[];
  totalTabs: number;
  hasWaiting: boolean;
  hasError: boolean;
  hasWorking: boolean;
}

export function buildWorkspaceTabSummaries(opts: {
  workspaces: string[];
  runs: RunRecord[];
  workspacePanesByWs: Record<string, WorkspacePaneItem[]>;
  unreadRunIds: Record<string, boolean>;
  now?: number;
}): WorkspaceTabSummary[] {
  const now = opts.now ?? Date.now();
  const byWs = new Map<string, RunRecord[]>();
  for (const r of opts.runs) {
    if (!isRunActiveOnStage(r, now)) continue;
    const ws = r.workspace || "home";
    const list = byWs.get(ws);
    if (list) list.push(r);
    else byWs.set(ws, [r]);
  }
  const ordered = new Set<string>(opts.workspaces);
  for (const ws of byWs.keys()) ordered.add(ws);
  for (const ws of Object.keys(opts.workspacePanesByWs)) {
    if ((opts.workspacePanesByWs[ws]?.length ?? 0) > 0) ordered.add(ws);
  }
  const summaries: WorkspaceTabSummary[] = [];
  for (const ws of ordered) {
    const wsRuns = byWs.get(ws) ?? [];
    const wsPanes = opts.workspacePanesByWs[ws] ?? [];
    let hasWaiting = false;
    let hasError = false;
    let hasWorking = false;
    for (const r of wsRuns) {
      const unread = Boolean(opts.unreadRunIds[r.id]);
      const st = classifyMobileRunState(r);
      const tone = computeRunStatusTone(r);
      if (isMobileRunWaiting(r, unread) || tone === "warn") hasWaiting = true;
      if (st === "failed" || tone === "err") hasError = true;
      if (st === "working" || tone === "accent") hasWorking = true;
    }
    summaries.push({
      ws,
      label: ws === "home" ? "Home" : `/${ws}`,
      runs: wsRuns,
      panes: wsPanes,
      totalTabs: wsRuns.length + wsPanes.length,
      hasWaiting,
      hasError,
      hasWorking,
    });
  }
  return summaries;
}

export function subagentDisplayName(run: RunRecord): string {
  const role = (run.role || "").trim();
  const title = (run.title || "").trim();
  if (role && title && title.toLowerCase() !== role.toLowerCase()) {
    return `${role}: ${title}`;
  }
  return role || title || cleanSnippet(run.prompt).slice(0, 36) || "Subagent";
}

export function compactThreadTitle(run: RunRecord, maxLen = 40): string {
  const raw = runDisplayTitle(run);
  return raw.length > maxLen ? `${raw.slice(0, maxLen - 1)}…` : raw;
}

export interface DockAutoHideSample {
  prevHidden: boolean;
  y: number;
  dy: number;
  distFromBottom: number;
  canScroll: boolean;
  userDragging: boolean;
  keyboardVisible: boolean;
  now: number;
  lastToggleAt: number;
}

/**
 * Pure transition for auto-collapsing the bottom dock while reading down and
 * snapping it back on slight scroll-up or when reaching the top/bottom of a list.
 */
export function computeNextDockAutoHidden(s: DockAutoHideSample): {
  hidden: boolean;
  toggled: boolean;
} {
  if (s.keyboardVisible) {
    return { hidden: s.prevHidden, toggled: false };
  }
  const nearEdge = !s.canScroll || s.y < 24 || s.distFromBottom < 64;
  if (nearEdge) {
    if (s.prevHidden && s.now - s.lastToggleAt > 180) {
      return { hidden: false, toggled: true };
    }
    return { hidden: s.prevHidden, toggled: false };
  }
  if (!s.userDragging || s.now - s.lastToggleAt <= 220) {
    return { hidden: s.prevHidden, toggled: false };
  }
  if (!s.prevHidden && s.dy > 22 && s.y > 76 && s.distFromBottom >= 84) {
    return { hidden: true, toggled: true };
  }
  if (s.prevHidden && s.dy < -14) {
    return { hidden: false, toggled: true };
  }
  return { hidden: s.prevHidden, toggled: false };
}

export type DockGestureResult =
  | { action: "open_switcher" }
  | { action: "glide_tab"; delta: -1 | 1 }
  | { action: "none" };

/**
 * Classify direct gestures performed on the bottom dock:
 * - Swipe up -> open Tab & Workspace Switcher
 * - Swipe left -> glide to next tab/pane (delta +1)
 * - Swipe right -> glide to previous tab/pane (delta -1)
 */
export function resolveDockGesture(opts: {
  dx: number;
  dy: number;
  vx?: number;
  vy?: number;
  canGlide: boolean;
}): DockGestureResult {
  const vx = opts.vx ?? 0;
  const vy = opts.vy ?? 0;
  const absX = Math.abs(opts.dx);
  const absY = Math.abs(opts.dy);

  if (absY > absX * 1.15 && (opts.dy <= -24 || (vy < -0.35 && opts.dy < -14))) {
    return { action: "open_switcher" };
  }
  if (opts.canGlide && absX > absY * 1.15) {
    if (opts.dx <= -30 || (vx < -0.32 && opts.dx < -16)) {
      return { action: "glide_tab", delta: 1 };
    }
    if (opts.dx >= 30 || (vx > 0.32 && opts.dx > 16)) {
      return { action: "glide_tab", delta: -1 };
    }
  }
  return { action: "none" };
}

export type DockSurface = "thread" | "blank" | "tool" | "board";

export interface DockSlotModes {
  /**
   * Slot 2 fallback when waitingCount === 0 (amber Next → always takes priority when > 0):
   * - "row": on Home Board -> 1-tap switches Home to Row/Strip view
   * - "board": on Home Hub -> 1-tap switches Home to Board view
   * - "home": anywhere else -> 1-tap jumps to Home, long-press flips Board ↔ Row
   */
  leftMidKind: "home" | "row" | "board";
  centerKind: "new";
  rightMidKind: "tools";
}

/**
 * Consistent 5-slot thumb dock across every surface:
 * [ Tabs ] · [ Home / Row / Board (or ! Next →) ] · [ + New ] · [ Tools ] · [ ⌕ Jump ]
 */
export function computeDockSlotModes(opts: {
  surface: DockSurface;
  activeWorkspace?: string;
}): DockSlotModes {
  if (opts.surface === "board") {
    return { leftMidKind: "row", centerKind: "new", rightMidKind: "tools" };
  }
  if (opts.surface === "blank" && (opts.activeWorkspace || "home") === "home") {
    return { leftMidKind: "board", centerKind: "new", rightMidKind: "tools" };
  }
  return { leftMidKind: "home", centerKind: "new", rightMidKind: "tools" };
}

export interface AdjacentTabLabels {
  prevLabel: string | null;
  nextLabel: string | null;
}

/**
 * Compute short neighbor labels for the floating swipe-peek pill while
 * dragging horizontally on the bottom dock.
 */
export function computeAdjacentTabLabels(opts: {
  wsColumns: RunRecord[];
  activeWsPanes: WorkspacePaneItem[];
  openRunId: string | null;
  activePaneId: string | null;
}): AdjacentTabLabels {
  const cols = opts.wsColumns;
  const panes = opts.activeWsPanes;
  const total = cols.length + panes.length;
  if (total < 2) {
    return { prevLabel: null, nextLabel: null };
  }
  const idx = opts.activePaneId
    ? (() => {
        const pi = panes.findIndex((p) => p.id === opts.activePaneId);
        return pi >= 0 ? cols.length + pi : -1;
      })()
    : opts.openRunId
      ? cols.findIndex((c) => c.id === opts.openRunId)
      : -1;

  const labelAt = (i: number): string | null => {
    if (i < 0 || i >= total) return null;
    if (i >= cols.length) {
      const pane = panes[i - cols.length];
      if (!pane) return null;
      return pane.title.length > 24 ? `${pane.title.slice(0, 23)}…` : pane.title;
    }
    const run = cols[i];
    if (!run) return null;
    return compactThreadTitle(run, 24);
  };

  const prevIdx = idx < 0 ? total - 1 : (idx - 1 + total) % total;
  const nextIdx = idx < 0 ? 0 : (idx + 1) % total;
  return {
    prevLabel: labelAt(prevIdx),
    nextLabel: labelAt(nextIdx),
  };
}

export interface HomeHubData {
  wsRuns: RunRecord[];
  fallbackRuns: RunRecord[];
  wsActiveCounts: Record<string, number>;
}

/**
 * Compute active threads for the Home / Blank workspace canvas so tapping Home
 * (or any workspace chip) immediately surfaces live threads, plus a compact
 * "Jump Back In" fallback when the selected workspace has 0 active threads.
 */
export function buildHomeHubData(opts: {
  runs: RunRecord[];
  selectedWorkspace: string;
  unreadRunIds?: Record<string, boolean>;
  now?: number;
}): HomeHubData {
  const now = opts.now ?? Date.now();
  const unread = opts.unreadRunIds ?? {};
  const targetWs = opts.selectedWorkspace || "home";

  const active = opts.runs.filter(
    (r) => isRunActiveOnStage(r) && !(r.snoozed_until && r.snoozed_until > now),
  );
  const activeIds = new Set(active.map((r) => r.id));
  const topLevel = active.filter(
    (r) => !(r.thread_kind === "side" && r.parent_run_id && activeIds.has(r.parent_run_id)),
  );

  const scoreRun = (r: RunRecord): number => {
    const tone = computeRunStatusTone(r);
    if (tone === "warn") return 4;
    if (tone === "err") return 3;
    if (tone === "accent") return 2;
    if (unread[r.id]) return 1;
    return 0;
  };
  const compareRuns = (a: RunRecord, b: RunRecord): number =>
    scoreRun(b) - scoreRun(a) ||
    Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
    (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0);

  const wsActiveCounts: Record<string, number> = {};
  const wsRuns: RunRecord[] = [];
  const otherRuns: RunRecord[] = [];
  for (const r of topLevel) {
    const ws = r.workspace || "home";
    wsActiveCounts[ws] = (wsActiveCounts[ws] ?? 0) + 1;
    if (ws === targetWs) wsRuns.push(r);
    else otherRuns.push(r);
  }
  wsRuns.sort(compareRuns);
  otherRuns.sort(compareRuns);

  return {
    wsRuns,
    fallbackRuns: wsRuns.length === 0 ? otherRuns.slice(0, 4) : [],
    wsActiveCounts,
  };
}

/**
 * When changing workspace filter on the Home Board, auto-jump to the first
 * non-empty column if the currently viewed column has 0 matches.
 */
export function pickSmartKanbanColumn<TCol extends string>(opts: {
  byColumn: Record<TCol, readonly unknown[]>;
  visibleColumns: readonly TCol[];
  activeCol: TCol;
}): TCol {
  if ((opts.byColumn[opts.activeCol]?.length ?? 0) > 0) {
    return opts.activeCol;
  }
  for (const col of opts.visibleColumns) {
    if ((opts.byColumn[col]?.length ?? 0) > 0) {
      return col;
    }
  }
  return opts.activeCol;
}

/**
 * List other visible columns that contain matching cards so empty columns can
 * offer 1-tap jump pills (e.g. "2 in Working →").
 */
export function listNonEmptyOtherColumns<TCol extends string>(opts: {
  byColumn: Record<TCol, readonly unknown[]>;
  visibleColumns: readonly TCol[];
  activeCol: TCol;
}): Array<{ colId: TCol; count: number }> {
  const out: Array<{ colId: TCol; count: number }> = [];
  for (const col of opts.visibleColumns) {
    if (col === opts.activeCol) continue;
    const count = opts.byColumn[col]?.length ?? 0;
    if (count > 0) out.push({ colId: col, count });
  }
  return out;
}

export type SwipeRowAction = "left" | "right" | "none";

/**
 * Classify horizontal swipe-to-action gestures on list rows (Switcher & Drawer).
 */
export function resolveSwipeRowGesture(opts: {
  dx: number;
  dy: number;
  vx?: number;
  allowLeft: boolean;
  allowRight: boolean;
}): SwipeRowAction {
  const vx = opts.vx ?? 0;
  const absX = Math.abs(opts.dx);
  const absY = Math.abs(opts.dy);
  if (absX <= absY * 1.15) return "none";
  if (opts.allowLeft && (opts.dx <= -64 || (vx < -0.45 && opts.dx <= -34))) {
    return "left";
  }
  if (opts.allowRight && (opts.dx >= 64 || (vx > 0.45 && opts.dx >= 34))) {
    return "right";
  }
  return "none";
}

export type TerminalDrawerDragAction = "expand" | "collapse" | "dismiss" | "none";

/**
 * Classify vertical drag/flick on the inline Bottom Terminal Drawer handle.
 */
export function resolveTerminalDrawerDrag(opts: {
  dy: number;
  vy?: number;
  expanded: boolean;
}): TerminalDrawerDragAction {
  const vy = opts.vy ?? 0;
  if (!opts.expanded) {
    if (opts.dy <= -36 || (vy < -0.45 && opts.dy <= -16)) return "expand";
    if (opts.dy >= 56 || (vy > 0.55 && opts.dy >= 24)) return "dismiss";
    return "none";
  }
  if (opts.dy >= 140 || (vy > 1.1 && opts.dy >= 60)) return "dismiss";
  if (opts.dy >= 40 || (vy > 0.42 && opts.dy >= 18)) return "collapse";
  return "none";
}

export type ComposerFlickAction = "expand" | "collapse" | "dismiss_keyboard" | "none";

/**
 * Classify vertical flicks on the bottom ThreadComposer (iMessage / Telegram feel).
 */
export function resolveComposerFlick(opts: {
  dx: number;
  dy: number;
  vy?: number;
  expanded: boolean;
  keyboardVisible: boolean;
}): ComposerFlickAction {
  const vy = opts.vy ?? 0;
  const absX = Math.abs(opts.dx);
  const absY = Math.abs(opts.dy);
  if (absY <= absX * 1.2) return "none";
  if (!opts.expanded && (opts.dy <= -28 || (vy < -0.4 && opts.dy <= -14))) {
    return "expand";
  }
  if (opts.dy >= 28 || (vy > 0.4 && opts.dy >= 14)) {
    if (opts.expanded) return "collapse";
    if (opts.keyboardVisible) return "dismiss_keyboard";
  }
  return "none";
}

export type NavHistoryTarget =
  | { kind: "run"; runId: string }
  | { kind: "pane"; paneId: string; workspace: string };

function sameNavTarget(a: NavHistoryTarget | null, b: NavHistoryTarget | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === "run" ? a.runId === (b as { kind: "run"; runId: string }).runId : a.paneId === (b as { kind: "pane"; paneId: string }).paneId;
}

/**
 * Append a visited thread or tool pane to a bounded MRU history stack for
 * double-tap Tabs Ping-Pong ("Alt-Tab" across threads, panes, and workspaces).
 */
export function recordNavHistory(
  history: readonly NavHistoryTarget[],
  current: NavHistoryTarget | null,
  maxLen = 16,
): NavHistoryTarget[] {
  if (!current) return [...history];
  const filtered = history.filter((item) => !sameNavTarget(item, current));
  return [current, ...filtered].slice(0, maxLen);
}

/**
 * Resolve the most recent valid previous target different from the current view.
 */
export function resolvePingPongTarget(opts: {
  history: readonly NavHistoryTarget[];
  current: NavHistoryTarget | null;
  runs: readonly RunRecord[];
  workspacePanesByWs: Record<string, readonly WorkspacePaneItem[]>;
}): NavHistoryTarget | null {
  for (const item of opts.history) {
    if (sameNavTarget(item, opts.current)) continue;
    if (item.kind === "run") {
      const r = opts.runs.find((x) => x.id === item.runId);
      if (r && !isRunSettled(r) && !(r.vault_archived_at && r.vault_archived_at > 0)) {
        return item;
      }
    } else {
      const panes = opts.workspacePanesByWs[item.workspace] ?? [];
      if (panes.some((p) => p.id === item.paneId)) {
        return item;
      }
    }
  }
  return null;
}
