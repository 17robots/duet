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
  nowMs?: number;
}

export interface HomeMirrorResult {
  runs: RunRecord[];
  liveCount: number;
  allOpenCount: number;
}

/**
 * Compute cross-workspace mirror threads surfaced on the ⌂ Home strip.
 * - "live": running, waiting_input, waiting_approval, rate_limited, failed, or unread threads.
 * - "all": every open (non-settled, non-snoozed, non-parked, non-subagent) thread across all
 *   workspaces — including completed/done threads — so you can work across projects on one strip
 *   without hopping rows.
 *
 * Uses a stable tie-breaker (created_at, then id) so running threads never swap columns on
 * periodic updated_at ticks.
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
    } else if (input.scope === "all") {
      entries.push({ run: r, prio: 4 });
    }
  }

  entries.sort(
    (a, b) =>
      a.prio - b.prio ||
      (b.run.created_at || 0) - (a.run.created_at || 0) ||
      a.run.id.localeCompare(b.run.id),
  );

  return {
    runs: entries.map((e) => e.run),
    liveCount,
    allOpenCount,
  };
}
