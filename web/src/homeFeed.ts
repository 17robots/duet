import { isRunSettled } from "./triageModel";
import type { RunRecord, StripColumn } from "./types";

export type HomeFeedScope = "live" | "all";

export const HOME_FEED_SCOPE_STORAGE_KEY = "duet.home.feedScope";

export interface HomeMirrorInput {
  runs: readonly RunRecord[];
  scope: HomeFeedScope;
  unreadRunIds: ReadonlySet<string>;
  liveStatusById: Record<string, string>;
  /**
   * Run IDs pinned in view for the current Home focus (e.g. the currently focused
   * Home column) so clicking an unread thread or watching your focused thread
   * finish in `live` mode doesn't yank it off the strip mid-interaction.
   */
  pinnedRunIds?: ReadonlySet<string>;
  nowMs?: number;
}

export interface HomeMirrorResult {
  runs: RunRecord[];
  liveCount: number;
  allOpenCount: number;
}

/**
 * Compute cross-workspace mirror threads surfaced on the ⌂ Home strip.
 * - "live": running, waiting_input, waiting_approval, rate_limited, failed, or unread threads
 *   (plus any currently focused pinned thread so it never disappears mid-interaction).
 * - "all": every open (non-settled, non-snoozed, non-subagent) thread across all
 *   workspaces — including completed/done threads — so you can work across projects on one strip
 *   without hopping rows.
 *
 * Always uses a fixed creation order (`created_at` ascending, tie-broken by `id`) matching
 * project workspace strips — never reorganizes columns by status, priority, or unread state.
 */
export function computeHomeMirrorRuns(input: HomeMirrorInput): HomeMirrorResult {
  const now = input.nowMs ?? Date.now();
  const entries: RunRecord[] = [];
  let liveCount = 0;
  let allOpenCount = 0;

  for (const r of input.runs) {
    if (isRunSettled(r)) continue;
    if (r.thread_kind === "subagent") continue;
    if (r.snoozed_until && r.snoozed_until > now) continue;

    allOpenCount += 1;
    const st = input.liveStatusById[r.id] ?? r.status;
    const isLive =
      st === "waiting_approval" ||
      st === "waiting_input" ||
      st === "running" ||
      st === "rate_limited" ||
      st === "failed" ||
      input.unreadRunIds.has(r.id);

    if (isLive) {
      liveCount += 1;
      entries.push(r);
    } else if (input.scope === "all" || input.pinnedRunIds?.has(r.id)) {
      entries.push(r);
    }
  }

  entries.sort(
    (a, b) => (a.created_at || 0) - (b.created_at || 0) || a.id.localeCompare(b.id),
  );

  return {
    runs: entries,
    liveCount,
    allOpenCount,
  };
}

/**
 * Combine native Home columns and cross-workspace mirror columns in a fixed order.
 * If the user has manually reordered columns on Home (`customOrder`), columns in
 * `customOrder` keep their exact relative positions while any new columns append at the end.
 */
export function orderHomeColumns(
  nativeCols: readonly StripColumn[],
  liveCols: readonly StripColumn[],
  customOrder?: readonly string[],
): StripColumn[] {
  const combined = [...nativeCols, ...liveCols];
  if (!customOrder || customOrder.length === 0 || combined.length <= 1) {
    return combined;
  }
  const rank = new Map<string, number>();
  for (let i = 0; i < customOrder.length; i++) {
    const id = customOrder[i];
    if (id && !rank.has(id)) rank.set(id, i);
  }
  const indexed = combined.map((col, idx) => ({ col, idx }));
  indexed.sort((a, b) => {
    const ra = rank.get(a.col.id);
    const rb = rank.get(b.col.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.idx - b.idx;
  });
  return indexed.map((item) => item.col);
}

function mergeHomeOrder(
  currentColIds: readonly string[],
  prevCustomOrder: readonly string[],
): string[] {
  const seen = new Set<string>();
  const unified: string[] = [];
  for (const id of prevCustomOrder) {
    if (id && !seen.has(id)) {
      seen.add(id);
      unified.push(id);
    }
  }
  for (const id of currentColIds) {
    if (id && !seen.has(id)) {
      seen.add(id);
      unified.push(id);
    }
  }
  return unified;
}

/**
 * Move a column one slot left or right on the Home strip while preserving
 * saved positions of columns temporarily hidden by the Live filter.
 */
export function applyMoveHomeColumn(
  currentColIds: readonly string[],
  prevCustomOrder: readonly string[],
  colId: string,
  delta: -1 | 1,
): string[] {
  const visIdx = currentColIds.indexOf(colId);
  const targetVisIdx = visIdx + delta;
  if (visIdx < 0 || targetVisIdx < 0 || targetVisIdx >= currentColIds.length) {
    return [...prevCustomOrder];
  }
  const neighborId = currentColIds[targetVisIdx];
  const unified = mergeHomeOrder(currentColIds, prevCustomOrder);
  const fromIdx = unified.indexOf(colId);
  if (fromIdx < 0) return unified;
  unified.splice(fromIdx, 1);
  const neighborIdx = unified.indexOf(neighborId);
  if (neighborIdx < 0) {
    unified.push(colId);
    return unified;
  }
  const insertAt = delta < 0 ? neighborIdx : neighborIdx + 1;
  unified.splice(insertAt, 0, colId);
  return unified;
}

/**
 * Reorder a column on the Home strip by drag-and-drop onto another column,
 * matching `applyReorderColumnByDrop` semantics while preserving hidden slots.
 */
export function applyReorderHomeColumns(
  currentColIds: readonly string[],
  prevCustomOrder: readonly string[],
  fromColId: string,
  toColId: string,
): string[] {
  if (!fromColId || !toColId || fromColId === toColId) return [...prevCustomOrder];
  const fromVisIdx = currentColIds.indexOf(fromColId);
  const toVisIdx = currentColIds.indexOf(toColId);
  if (fromVisIdx < 0 || toVisIdx < 0 || fromVisIdx === toVisIdx) {
    return [...prevCustomOrder];
  }
  const unified = mergeHomeOrder(currentColIds, prevCustomOrder);
  const fromIdx = unified.indexOf(fromColId);
  if (fromIdx < 0) return unified;
  unified.splice(fromIdx, 1);
  const toIdx = unified.indexOf(toColId);
  if (toIdx < 0) {
    unified.push(fromColId);
    return unified;
  }
  const insertAt = fromVisIdx < toVisIdx ? toIdx + 1 : toIdx;
  unified.splice(insertAt, 0, fromColId);
  return unified;
}
