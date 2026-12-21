import type { EventRecord, RunDetailResponse, RunRecord, StepRecord } from "./types";

export const DETAILS_CACHE_MAX = 4;
export const MOBILE_EVENTS_CAP = 450;
export const MOBILE_EVENTS_TRIM_TO = 350;

export interface StreamPatchDetail {
  run: RunRecord;
  steps: StepRecord[];
  events: EventRecord[];
}

export interface StreamPatchResult<T extends StreamPatchDetail> {
  next: T;
  missingStep: boolean;
  synthesizedPlaceholder: boolean;
}

/**
 * Pure single-pass batch patcher for mobile live SSE deltas.
 * - Coalesces `chunk` events per `step_id` so each touched step is cloned at most once per flush.
 * - Preserves `events` array identity on pure token chunks (no allocation, no Set built).
 * - Uses an O(1) Set for non-chunk event deduplication instead of O(E) `.some(...)`.
 * - Immediately synthesizes a placeholder step when a `chunk` arrives for an unknown `step_id`
 *   (matching desktop `web/src/streamMerge.ts`), and sets `missingStep: true` so the caller can
 *   hydrate full step metadata from the host.
 */
export function applyBatchToDetail<T extends StreamPatchDetail>(
  cur: T,
  evs: EventRecord[],
  opts?: { defaultProvider?: string; nowMs?: number },
): StreamPatchResult<T> | null {
  if (evs.length === 0) return null;

  const defaultProvider = opts?.defaultProvider || "claude";
  const nowFallback = opts?.nowMs ?? Date.now();

  const chunkDeltas = new Map<string, { text: string; ts: number }>();
  const nonChunkEvs: EventRecord[] = [];
  let freshEvents: EventRecord[] | null = null;
  let seenEventIds: Set<number> | null = null;

  for (const ev of evs) {
    if (ev.kind === "chunk") {
      if (ev.step_id) {
        const ts = ev.ts || nowFallback;
        const prev = chunkDeltas.get(ev.step_id);
        if (prev) {
          prev.text += ev.text;
          if (ts > prev.ts) prev.ts = ts;
        } else {
          chunkDeltas.set(ev.step_id, { text: ev.text, ts });
        }
      }
      continue;
    }

    nonChunkEvs.push(ev);
    if (!seenEventIds) {
      seenEventIds = new Set<number>();
      for (const existing of cur.events) {
        seenEventIds.add(existing.id);
      }
    }
    if (!seenEventIds.has(ev.id)) {
      seenEventIds.add(ev.id);
      if (!freshEvents) freshEvents = [];
      freshEvents.push(ev);
    }
  }

  let nextEvents = cur.events;
  if (freshEvents && freshEvents.length > 0) {
    nextEvents = cur.events.concat(freshEvents);
    if (nextEvents.length > MOBILE_EVENTS_CAP) {
      nextEvents = nextEvents.slice(-MOBILE_EVENTS_TRIM_TO);
    }
  }

  let nextRun = cur.run;
  let nextSteps = cur.steps;
  let stepsCopied = false;
  let clonedStepIndices: Set<number> | null = null;
  let missingStep = false;
  let synthesizedPlaceholder = false;

  const ensureStepsCopied = () => {
    if (!stepsCopied) {
      nextSteps = cur.steps.slice();
      stepsCopied = true;
    }
  };

  const getMutableStep = (idx: number): StepRecord => {
    ensureStepsCopied();
    if (!clonedStepIndices) clonedStepIndices = new Set<number>();
    if (!clonedStepIndices.has(idx)) {
      nextSteps[idx] = { ...nextSteps[idx] };
      clonedStepIndices.add(idx);
    }
    return nextSteps[idx];
  };

  // Stage 1: Apply `steer` events first so newly created/adopted steps receive chunks in this batch.
  for (const ev of nonChunkEvs) {
    if (ev.kind !== "steer" || !ev.step_id) continue;
    const ts = ev.ts || nowFallback;
    const optIdx = nextSteps.findIndex((s) => s.step_id.startsWith("opt-") && s.prompt === ev.text);
    if (optIdx >= 0) {
      const target = getMutableStep(optIdx);
      target.step_id = ev.step_id;
      target.started_at = ts;
      target.status = "running";
    } else if (!nextSteps.some((s) => s.step_id === ev.step_id)) {
      ensureStepsCopied();
      const idx = nextSteps.length;
      nextSteps.push({
        run_id: ev.run_id || cur.run.id,
        step_id: ev.step_id,
        title: "Reply",
        kind: "agent",
        provider: nextSteps[0]?.provider || defaultProvider,
        model: nextSteps[0]?.model || "",
        prompt: ev.text,
        status: "running",
        approval_required: false,
        approved: true,
        output: "",
        error: "",
        started_at: ts,
        finished_at: 0,
        seq: idx + 1,
      });
      if (!clonedStepIndices) clonedStepIndices = new Set<number>();
      clonedStepIndices.add(idx);
    }
    nextRun = { ...nextRun, status: "running", archived: false, updated_at: ts };
  }

  // Stage 2: Apply coalesced chunk deltas (O(1) clone per touched step; synthesize placeholder if unknown).
  if (chunkDeltas.size > 0) {
    for (const [sid, delta] of chunkDeltas) {
      const si = nextSteps.findIndex((s) => s.step_id === sid);
      if (si >= 0) {
        const target = getMutableStep(si);
        target.output += delta.text;
      } else {
        ensureStepsCopied();
        const idx = nextSteps.length;
        nextSteps.push({
          run_id: cur.run.id,
          step_id: sid,
          title: sid.startsWith("steer_") ? "Reply" : "Respond",
          kind: "agent",
          provider: nextSteps[0]?.provider || defaultProvider,
          model: nextSteps[0]?.model || "",
          prompt: "",
          status: "running",
          approval_required: false,
          approved: true,
          output: delta.text,
          error: "",
          started_at: delta.ts,
          finished_at: 0,
          seq: idx + 1,
        });
        if (!clonedStepIndices) clonedStepIndices = new Set<number>();
        clonedStepIndices.add(idx);
        synthesizedPlaceholder = true;
        missingStep = true;
      }
    }
  }

  // Stage 3: Apply remaining step & run lifecycle transitions in order.
  for (const ev of nonChunkEvs) {
    if (ev.kind === "steer") continue;
    const ts = ev.ts || nowFallback;

    if (ev.kind === "step_started" && ev.step_id) {
      const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
      if (si >= 0) {
        const target = getMutableStep(si);
        target.status = "running";
        if (!target.started_at) target.started_at = ts;
      } else {
        missingStep = true;
      }
      if (nextRun.status !== "running") {
        nextRun = { ...nextRun, status: "running", updated_at: ts };
      }
    } else if (ev.kind === "step_completed" && ev.step_id) {
      const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
      if (si >= 0) {
        const target = getMutableStep(si);
        target.status = "completed";
        target.finished_at = ts;
      } else {
        missingStep = true;
      }
    } else if (ev.kind === "step_failed" && ev.step_id) {
      const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
      if (si >= 0) {
        const target = getMutableStep(si);
        target.status = "failed";
        if (ev.text) target.error = ev.text;
        target.finished_at = ts;
      } else {
        missingStep = true;
      }
    } else if (ev.kind === "step_cancelled" && ev.step_id) {
      const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
      if (si >= 0) {
        const target = getMutableStep(si);
        target.status = "cancelled";
        target.finished_at = ts;
      }
    } else if (ev.kind === "run_started" || ev.kind === "rate_limit_resumed") {
      nextRun = { ...nextRun, status: "running", updated_at: ts };
    } else if (ev.kind === "run_completed") {
      nextRun = { ...nextRun, status: "completed", updated_at: ts, finished_at: ts };
    } else if (ev.kind === "run_failed") {
      nextRun = { ...nextRun, status: "failed", updated_at: ts, finished_at: ts };
    } else if (ev.kind === "run_cancelled") {
      nextRun = { ...nextRun, status: "cancelled", updated_at: ts, finished_at: ts };
    } else if (ev.kind === "rate_limited") {
      nextRun = { ...nextRun, status: "rate_limited", updated_at: ts };
    } else if (ev.kind === "approval_needed") {
      nextRun = { ...nextRun, status: "waiting_approval", updated_at: ts };
    } else if (ev.kind === "prompt_needed") {
      nextRun = { ...nextRun, status: "waiting_input", updated_at: ts };
    } else if (ev.kind === "run_settled") {
      nextRun = { ...nextRun, archived: true, settled_at: ts, updated_at: ts };
    } else if (ev.kind === "run_restored") {
      nextRun = {
        ...nextRun,
        archived: false,
        settled_at: 0,
        vault_archived_at: 0,
        snoozed_until: 0,
        updated_at: ts,
      };
    } else if (ev.kind === "run_snoozed") {
      const until = Number(ev.text) || ts + 3_600_000;
      nextRun = { ...nextRun, snoozed_until: until, updated_at: ts };
    } else if (ev.kind === "run_woke") {
      nextRun = { ...nextRun, snoozed_until: 0, woke_from_snooze: true, updated_at: ts };
    } else if (ev.kind === "run_vault_archived") {
      nextRun = { ...nextRun, archived: true, vault_archived_at: ts, updated_at: ts };
    } else if (ev.kind === "run_vault_unarchived") {
      nextRun = {
        ...nextRun,
        archived: false,
        settled_at: 0,
        vault_archived_at: 0,
        updated_at: ts,
      };
    } else if (ev.kind === "workspace_moved" && ev.text) {
      nextRun = { ...nextRun, workspace: ev.text, updated_at: ts };
    } else if (ev.kind === "run_updated" && ev.text) {
      let nextTitle = nextRun.title;
      let nextPinned = nextRun.pinned;
      if (ev.text.trim().startsWith("{")) {
        try {
          const p = JSON.parse(ev.text) as {
            title?: string;
            set_title?: boolean;
            pinned?: boolean;
            set_pinned?: boolean;
          };
          if (p.set_title && typeof p.title === "string") nextTitle = p.title;
          if (p.set_pinned && typeof p.pinned === "boolean") nextPinned = p.pinned;
        } catch {
          nextTitle = ev.text;
        }
      } else {
        nextTitle = ev.text;
      }
      nextRun = { ...nextRun, title: nextTitle, pinned: nextPinned, updated_at: ts };
    }
  }

  if (nextEvents === cur.events && nextRun === cur.run && nextSteps === cur.steps && !missingStep) {
    return null;
  }

  return {
    next:
      nextEvents === cur.events && nextRun === cur.run && nextSteps === cur.steps
        ? cur
        : { ...cur, run: nextRun, steps: nextSteps, events: nextEvents },
    missingStep,
    synthesizedPlaceholder,
  };
}

/** Evict oldest cached thread details beyond `maxEntries`, always retaining `keepIds`. */
export function pruneDetailsMap(
  map: Record<string, RunDetailResponse>,
  keepIds: Array<string | null | undefined>,
  maxEntries = DETAILS_CACHE_MAX,
): Record<string, RunDetailResponse> {
  const keys = Object.keys(map);
  if (keys.length <= maxEntries) return map;
  const keep = new Set(keepIds.filter((k): k is string => Boolean(k)));
  const evictable = keys
    .filter((k) => !keep.has(k))
    .sort((a, b) => (map[a]?.run.updated_at ?? 0) - (map[b]?.run.updated_at ?? 0));
  const dropCount = keys.length - maxEntries;
  if (dropCount <= 0 || evictable.length === 0) return map;
  const toDrop = new Set(evictable.slice(0, dropCount));
  const pruned: Record<string, RunDetailResponse> = {};
  for (const k of keys) {
    if (!toDrop.has(k)) pruned[k] = map[k];
  }
  return pruned;
}
