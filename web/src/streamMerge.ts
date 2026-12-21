import type { EventRecord, RunDetailResponse } from "./types";

export const LIVE_EVENTS_CAP = 600;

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

export function mergeIntoEventsAndSteps(
  runId: string,
  events: EventRecord[],
  steps: RunDetailResponse["steps"],
  incoming: EventRecord[],
  opts: {
    fullHistoryLoaded: boolean;
    defaultProvider: string;
    nowMs?: number;
  },
): {
  nextEvents: EventRecord[];
  nextSteps: RunDetailResponse["steps"];
  synthesizedPlaceholder: boolean;
} | null {
  const lastExistingId = events.length > 0 ? events[events.length - 1].id : -1;
  const fresh: EventRecord[] = [];
  const chunkDeltas = new Map<string, string>();
  let latestChunkTs = 0;
  for (const ev of incoming) {
    if (ev.kind === "chunk") {
      if (ev.step_id) {
        chunkDeltas.set(ev.step_id, (chunkDeltas.get(ev.step_id) ?? "") + ev.text);
        if (ev.ts > latestChunkTs) latestChunkTs = ev.ts;
      }
      continue;
    }
    if (ev.id <= lastExistingId && events.some((e) => e.id === ev.id)) continue;
    fresh.push(ev);
  }
  if (fresh.length === 0 && chunkDeltas.size === 0) return null;

  // Preserve exact events[] array reference on pure token chunks so memoized
  // downstream consumers never re-scan on streamed tokens.
  let nextEvents = fresh.length > 0 ? events.concat(fresh) : events;
  if (fresh.length > 0 && !opts.fullHistoryLoaded && nextEvents.length > LIVE_EVENTS_CAP) {
    nextEvents = nextEvents.slice(nextEvents.length - LIVE_EVENTS_CAP);
  }

  let nextSteps = steps;
  let synthesizedPlaceholder = false;
  if (chunkDeltas.size > 0) {
    const matched = new Set<string>();
    nextSteps = steps.map((s) => {
      const delta = chunkDeltas.get(s.step_id);
      if (!delta) return s;
      matched.add(s.step_id);
      return { ...s, output: s.output + delta };
    });
    if (matched.size < chunkDeltas.size) {
      const appended = nextSteps === steps ? steps.slice() : nextSteps;
      const ts = latestChunkTs || opts.nowMs || Date.now();
      for (const [sid, delta] of chunkDeltas) {
        if (matched.has(sid)) continue;
        appended.push({
          run_id: runId,
          step_id: sid,
          title: sid.startsWith("steer_") ? "Reply" : "Respond",
          kind: "agent",
          provider: steps[0]?.provider || opts.defaultProvider,
          model: steps[0]?.model || "",
          needs: [],
          prompt: "",
          system: "",
          command: "",
          status: "running",
          approval_required: false,
          approved: true,
          retry_max: 0,
          attempt: 1,
          output: delta,
          error: "",
          started_at: ts,
          finished_at: 0,
          seq: appended.length + 1,
        });
        synthesizedPlaceholder = true;
      }
      nextSteps = appended;
    }
  }
  return { nextEvents, nextSteps, synthesizedPlaceholder };
}
