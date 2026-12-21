import { isRunSettled } from "./triageModel";
import type { RunRecord } from "./types";

export type HomeFeedScope = "live" | "all";

export const HOME_FEED_SCOPE_STORAGE_KEY = "duet.home.feedScope";

export interface HomeMirrorInput {
  runs: readonly RunRecord[];
  scope: HomeFeedScope;
  unreadRunIds: ReadonlySet<string>;
  parkedRunIds: ReadonlySet<string>;
  liveStatusById: Record<string, string>;
  /**
   * Ordered run IDs already shown on the Home strip. Any run present here keeps
   * its exact existing slot regardless of status/unread transitions so sending
   * a message or receiving updates never shuffles open columns or blurs focus.
   */
  previousOrder?: readonly string[];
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
 * - "all": every open (non-settled, non-snoozed, non-parked, non-subagent) thread across all
 *   workspaces — including completed/done threads — so you can work across projects on one strip
 *   without hopping rows.
 *
 * Preserves the exact column order of already-displayed runs (`previousOrder`) so status
 * transitions (e.g. sending a message: completed -> running) never shuffle open columns or
 * steal composer focus. Newly appearing runs are appended in priority/recency order.
 */
export function computeHomeMirrorRuns(input: HomeMirrorInput): HomeMirrorResult {
  const now = input.nowMs ?? Date.now();
  const entries: Array<{ run: RunRecord; prio: number }> = [];
  let liveCount = 0;
  let allOpenCount = 0;

  for (const r of input.runs) {
    if (isRunSettled(r)) continue;
    if (r.thread_kind === "subagent") continue;
    if (input.parkedRunIds.has(r.id)) continue;
    if (r.snoozed_until && r.snoozed_until > now) continue;

    allOpenCount += 1;
    const st = input.liveStatusById[r.id] ?? r.status;
    let prio = -1;
    if (st === "waiting_approval" || st === "waiting_input") {
      prio = 0;
    } else if (st === "running") {
      prio = 1;
    } else if (st === "rate_limited" || st === "failed") {
      prio = 2;
    } else if (input.unreadRunIds.has(r.id)) {
      prio = 3;
    }

    if (prio >= 0) {
      liveCount += 1;
      entries.push({ run: r, prio });
    } else if (input.scope === "all" || input.pinnedRunIds?.has(r.id)) {
      entries.push({ run: r, prio: 4 });
    }
  }

  const prevIdx = new Map<string, number>();
  if (input.previousOrder && input.previousOrder.length > 0) {
    for (let i = 0; i < input.previousOrder.length; i++) {
      const id = input.previousOrder[i];
      if (!prevIdx.has(id)) prevIdx.set(id, i);
    }
  }

  entries.sort((a, b) => {
    const ai = prevIdx.get(a.run.id);
    const bi = prevIdx.get(b.run.id);
    // Keep existing columns locked in their exact relative slots — never shuffle on status change!
    if (ai !== undefined && bi !== undefined) return ai - bi;
    if (ai !== undefined) return -1;
    if (bi !== undefined) return 1;
    return (
      a.prio - b.prio ||
      (b.run.created_at || 0) - (a.run.created_at || 0) ||
      a.run.id.localeCompare(b.run.id)
    );
  });

  return {
    runs: entries.map((e) => e.run),
    liveCount,
    allOpenCount,
  };
}
