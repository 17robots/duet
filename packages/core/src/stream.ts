import { isPromptPending } from "./prompts";
import type {
  EventRecord,
  RunDetailResponse,
  RunPromptRecord,
  RunRecord,
  StepRecord,
} from "./types";

export const LIVE_EVENTS_CAP = 600;
export const DETAILS_CACHE_MAX = 4;
export const MOBILE_EVENTS_CAP = 450;
export const MOBILE_EVENTS_TRIM_TO = 350;

export interface StreamPatchDetail {
  run: RunRecord;
  steps: StepRecord[];
  events: EventRecord[];
  prompts?: RunPromptRecord[];
}

export interface StreamPatchResult<T extends StreamPatchDetail> {
  next: T;
  missingStep: boolean;
  synthesizedPlaceholder: boolean;
}

export function shallowRecordEquals<T extends Record<string, unknown>>(
  a: T | undefined,
  b: T | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function createPlaceholderStep(
  runId: string,
  stepId: string,
  steps: StepRecord[],
  defaultProvider: string,
  output: string,
  ts: number,
  seq: number,
  prompt = "",
): StepRecord {
  return {
    run_id: runId,
    step_id: stepId,
    title: stepId.startsWith("steer_") ? "Reply" : "Respond",
    kind: "agent",
    provider: steps[0]?.provider || defaultProvider,
    model: steps[0]?.model || "",
    needs: [],
    prompt,
    system: "",
    command: "",
    status: "running",
    approval_required: false,
    approved: true,
    retry_max: 0,
    attempt: 1,
    output,
    error: "",
    started_at: ts,
    finished_at: 0,
    seq,
  };
}

/**
 * Pure single-pass event + chunk merger for events[] and steps[].
 * - Coalesces `chunk` events per `step_id` so each touched step is cloned at most once.
 * - Preserves exact `events[]` array identity on pure token chunks (zero downstream re-scans).
 * - Deduplicates non-chunk events in O(1) via Set.
 * - Immediately synthesizes a placeholder step when chunks arrive before step metadata.
 */
export function mergeStreamBatch(
  runId: string,
  events: EventRecord[],
  steps: StepRecord[],
  incoming: EventRecord[],
  opts: {
    fullHistoryLoaded?: boolean;
    defaultProvider?: string;
    nowMs?: number;
    eventsCap?: number;
    eventsTrimTo?: number;
  } = {},
): {
  nextEvents: EventRecord[];
  nextSteps: StepRecord[];
  synthesizedPlaceholder: boolean;
} | null {
  if (incoming.length === 0) return null;

  const defaultProvider = opts.defaultProvider || "claude";
  const nowFallback = opts.nowMs ?? Date.now();
  const eventsCap = opts.eventsCap ?? LIVE_EVENTS_CAP;
  const eventsTrimTo = opts.eventsTrimTo ?? eventsCap;

  const chunkDeltas = new Map<string, { text: string; ts: number }>();
  let fresh: EventRecord[] | null = null;
  let seenIds: Set<number> | null = null;

  for (const ev of incoming) {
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
    if (!seenIds) {
      seenIds = new Set<number>();
      for (const existing of events) {
        seenIds.add(existing.id);
      }
    }
    if (!seenIds.has(ev.id)) {
      seenIds.add(ev.id);
      if (!fresh) fresh = [];
      fresh.push(ev);
    }
  }

  if ((!fresh || fresh.length === 0) && chunkDeltas.size === 0) return null;

  let nextEvents = fresh && fresh.length > 0 ? events.concat(fresh) : events;
  if (fresh && fresh.length > 0 && !opts.fullHistoryLoaded && nextEvents.length > eventsCap) {
    nextEvents = nextEvents.slice(nextEvents.length - eventsTrimTo);
  }

  let nextSteps = steps;
  let synthesizedPlaceholder = false;
  if (chunkDeltas.size > 0) {
    const matched = new Set<string>();
    nextSteps = steps.map((s) => {
      const delta = chunkDeltas.get(s.step_id);
      if (!delta) return s;
      matched.add(s.step_id);
      return { ...s, output: s.output + delta.text };
    });
    if (matched.size < chunkDeltas.size) {
      const appended = nextSteps === steps ? steps.slice() : nextSteps;
      for (const [sid, delta] of chunkDeltas) {
        if (matched.has(sid)) continue;
        appended.push(
          createPlaceholderStep(
            runId,
            sid,
            appended,
            defaultProvider,
            delta.text,
            delta.ts || nowFallback,
            appended.length + 1,
          ),
        );
        synthesizedPlaceholder = true;
      }
      nextSteps = appended;
    }
  }

  return { nextEvents, nextSteps, synthesizedPlaceholder };
}

/**
 * Pure single-pass batch patcher for full RunDetail objects (run + steps + events).
 * - Coalesces `chunk` events per `step_id` so each touched step is cloned at most once per flush.
 * - Preserves `events` array identity on pure token chunks (no allocation, no Set built).
 * - Uses an O(1) Set for non-chunk event deduplication.
 * - Adopts optimistic `opt-*` steer steps before applying chunks in the same batch.
 * - Immediately synthesizes a placeholder step when a `chunk` arrives for an unknown `step_id`
 *   and sets `missingStep: true` so the caller can hydrate full step metadata from the host.
 */
export function applyBatchToDetail<T extends StreamPatchDetail>(
  cur: T,
  evs: EventRecord[],
  opts?: {
    defaultProvider?: string;
    nowMs?: number;
    eventsCap?: number;
    eventsTrimTo?: number;
  },
): StreamPatchResult<T> | null {
  if (evs.length === 0) return null;

  const defaultProvider = opts?.defaultProvider || "claude";
  const nowFallback = opts?.nowMs ?? Date.now();
  const eventsCap = opts?.eventsCap ?? MOBILE_EVENTS_CAP;
  const eventsTrimTo = opts?.eventsTrimTo ?? MOBILE_EVENTS_TRIM_TO;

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
      if (ev.kind === "step_started" && ev.step_id) {
        // Discard any pre-retry attempt chunks buffered earlier in the same batch
        // so Stage 2 does not re-append them after Stage 1b resets target.output.
        chunkDeltas.delete(ev.step_id);
      }
    }
  }

  let nextEvents = cur.events;
  let freshEventIds: Set<number> | null = null;
  if (freshEvents && freshEvents.length > 0) {
    freshEventIds = new Set<number>();
    for (const fe of freshEvents) freshEventIds.add(fe.id);
    nextEvents = cur.events.concat(freshEvents);
    if (nextEvents.length > eventsCap) {
      nextEvents = nextEvents.slice(-eventsTrimTo);
    }
  }

  let nextRun = cur.run;
  let nextSteps = cur.steps;
  let nextPrompts = cur.prompts;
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
      const step = createPlaceholderStep(
        ev.run_id || cur.run.id,
        ev.step_id,
        nextSteps,
        defaultProvider,
        "",
        ts,
        idx + 1,
        ev.text,
      );
      step.title = "Reply";
      nextSteps.push(step);
      if (!clonedStepIndices) clonedStepIndices = new Set<number>();
      clonedStepIndices.add(idx);
    }
    nextRun = { ...nextRun, status: "running", archived: false, updated_at: ts };
  }

  // Stage 1b: Reset retried/restarted steps BEFORE applying chunks in the same batch so attempt-1
  // output/error/finished_at are never concatenated onto attempt-2 streaming text.
  for (const ev of nonChunkEvs) {
    if (ev.kind !== "step_started" || !ev.step_id) continue;
    if (!freshEventIds?.has(ev.id)) continue;
    const ts = ev.ts || nowFallback;
    const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
    if (si >= 0) {
      const target = getMutableStep(si);
      target.status = "running";
      target.output = "";
      target.error = "";
      target.started_at = ts;
      target.finished_at = 0;
    } else {
      missingStep = true;
    }
    nextRun = {
      ...nextRun,
      status: "running",
      error: "",
      rate_limit_msg: "",
      archived: false,
      finished_at: 0,
      updated_at: ts,
    };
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
        nextSteps.push(
          createPlaceholderStep(
            cur.run.id,
            sid,
            nextSteps,
            defaultProvider,
            delta.text,
            delta.ts,
            idx + 1,
          ),
        );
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
      const isFresh = Boolean(freshEventIds?.has(ev.id));
      const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
      if (si >= 0) {
        const target = getMutableStep(si);
        target.status = "running";
        if (isFresh) {
          target.error = "";
          target.started_at = ts;
          target.finished_at = 0;
        } else if (!target.started_at) {
          target.started_at = ts;
        }
      } else {
        missingStep = true;
      }
      if (isFresh) {
        nextRun = {
          ...nextRun,
          status: "running",
          error: "",
          rate_limit_msg: "",
          archived: false,
          finished_at: 0,
          updated_at: ts,
        };
      } else if (nextRun.status !== "running") {
        nextRun = { ...nextRun, status: "running", error: "", rate_limit_msg: "", finished_at: 0, updated_at: ts };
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
      const rawTxt = (ev.text || "").trim();
      if (rawTxt.startsWith("{")) {
        try {
          const parsed = JSON.parse(rawTxt) as RunPromptRecord;
          if (parsed && typeof parsed.id === "string" && parsed.id) {
            const list = nextPrompts ?? [];
            const idx = list.findIndex((p) => p.id === parsed.id);
            if (idx >= 0) {
              const copy = list.slice();
              copy[idx] = parsed;
              nextPrompts = copy;
            } else {
              nextPrompts = list.concat(parsed);
            }
          }
        } catch {
          // Plain title fallback; detail refresh will populate prompts
        }
      }
    } else if (ev.kind === "prompt_answered" || ev.kind === "prompt_dismissed") {
      const resolvedStatus = ev.kind === "prompt_answered" ? "answered" : "dismissed";
      const targetId = (ev.text || "").trim();
      if (nextPrompts && nextPrompts.length > 0) {
        let changedPrompt = false;
        const updatedPrompts = nextPrompts.map((p) => {
          if (targetId && p.id === targetId) {
            if (p.status === resolvedStatus) return p;
            changedPrompt = true;
            return { ...p, status: resolvedStatus, answered_at: p.answered_at || ts };
          }
          return p;
        });
        if (changedPrompt) {
          nextPrompts = updatedPrompts;
        }
      }
      const stillPending = Boolean(nextPrompts && nextPrompts.some((p) => isPromptPending(p)));
      if (!stillPending && nextRun.status === "waiting_input") {
        nextRun = { ...nextRun, status: "running", updated_at: ts };
      }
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

  const changed =
    nextEvents !== cur.events ||
    nextRun !== cur.run ||
    nextSteps !== cur.steps ||
    nextPrompts !== cur.prompts;

  if (!changed && !missingStep) {
    return null;
  }

  return {
    next: !changed
      ? cur
      : {
          ...cur,
          run: nextRun,
          steps: nextSteps,
          events: nextEvents,
          ...(nextPrompts !== cur.prompts ? { prompts: nextPrompts } : {}),
        },
    missingStep,
    synthesizedPlaceholder,
  };
}

/** Evict oldest cached thread details beyond `maxEntries`, always retaining `keepIds`. */
export function pruneDetailsMap<T extends { run: { updated_at?: number } } = RunDetailResponse>(
  map: Record<string, T>,
  keepIds: Array<string | null | undefined>,
  maxEntries = DETAILS_CACHE_MAX,
): Record<string, T> {
  const keys = Object.keys(map);
  if (keys.length <= maxEntries) return map;
  const keep = new Set(keepIds.filter((k): k is string => Boolean(k)));
  const evictable = keys
    .filter((k) => !keep.has(k))
    .sort((a, b) => (map[a]?.run.updated_at ?? 0) - (map[b]?.run.updated_at ?? 0));
  const dropCount = keys.length - maxEntries;
  if (dropCount <= 0 || evictable.length === 0) return map;
  const toDrop = new Set(evictable.slice(0, dropCount));
  const pruned: Record<string, T> = {};
  for (const k of keys) {
    if (!toDrop.has(k)) pruned[k] = map[k];
  }
  return pruned;
}
