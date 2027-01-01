import { describe, expect, test } from "bun:test";
import { LIVE_EVENTS_CAP, mergeStreamBatch as mergeIntoEventsAndSteps, shallowRecordEquals } from "@duet/core/stream";
import type { EventRecord, StepRecord } from "./types";

function mkStep(id: string, output = ""): StepRecord {
  return {
    run_id: "r1",
    step_id: id,
    title: "Respond",
    kind: "agent",
    provider: "claude",
    model: "sonnet",
    needs: [],
    prompt: "hi",
    system: "",
    command: "",
    status: "running",
    approval_required: false,
    approved: true,
    retry_max: 0,
    attempt: 1,
    output,
    error: "",
    started_at: 100,
    finished_at: 0,
    seq: 1,
  };
}

describe("streamMerge", () => {
  test("preserves exact events[] array reference on pure token chunks", () => {
    const existingEvents: EventRecord[] = [
      { id: 1, run_id: "r1", step_id: "s1", kind: "thought", text: "thinking", ts: 100 },
    ];
    const steps = [mkStep("s1", "Hel")];
    const incoming: EventRecord[] = [
      { id: 2, run_id: "r1", step_id: "s1", kind: "chunk", text: "lo ", ts: 101 },
      { id: 3, run_id: "r1", step_id: "s1", kind: "chunk", text: "world", ts: 102 },
    ];
    const res = mergeIntoEventsAndSteps("r1", existingEvents, steps, incoming, {
      fullHistoryLoaded: false,
      defaultProvider: "claude",
    });
    expect(res).not.toBeNull();
    expect(res!.nextEvents).toBe(existingEvents);
    expect(res!.nextSteps[0].output).toBe("Hello world");
    expect(res!.synthesizedPlaceholder).toBe(false);
  });

  test("synthesizes placeholder step when chunks beat detail fetch", () => {
    const incoming: EventRecord[] = [
      { id: 10, run_id: "r1", step_id: "steer_2", kind: "chunk", text: "first token", ts: 200 },
    ];
    const res = mergeIntoEventsAndSteps("r1", [], [], incoming, {
      fullHistoryLoaded: false,
      defaultProvider: "codex",
    });
    expect(res).not.toBeNull();
    expect(res!.synthesizedPlaceholder).toBe(true);
    expect(res!.nextSteps.length).toBe(1);
    expect(res!.nextSteps[0].step_id).toBe("steer_2");
    expect(res!.nextSteps[0].title).toBe("Reply");
    expect(res!.nextSteps[0].provider).toBe("codex");
    expect(res!.nextSteps[0].output).toBe("first token");
  });

  test("deduplicates event IDs and caps live events when history is not fully loaded", () => {
    const base: EventRecord[] = Array.from({ length: LIVE_EVENTS_CAP }, (_, i) => ({
      id: i + 1,
      run_id: "r1",
      step_id: "s1",
      kind: "tool",
      text: `ev ${i + 1}`,
      ts: i + 1,
    }));
    const incoming: EventRecord[] = [
      { id: 5, run_id: "r1", step_id: "s1", kind: "tool", text: "dup", ts: 5 },
      { id: LIVE_EVENTS_CAP + 1, run_id: "r1", step_id: "s1", kind: "tool", text: "newest", ts: 9999 },
    ];
    const res = mergeIntoEventsAndSteps("r1", base, [], incoming, {
      fullHistoryLoaded: false,
      defaultProvider: "claude",
    });
    expect(res!.nextEvents.length).toBe(LIVE_EVENTS_CAP);
    expect(res!.nextEvents[res!.nextEvents.length - 1].text).toBe("newest");
    expect(res!.nextEvents[0].id).toBe(2);
  });

  test("shallowRecordEquals compares flat string maps accurately", () => {
    expect(shallowRecordEquals({ a: "1", b: "2" }, { a: "1", b: "2" })).toBe(true);
    expect(shallowRecordEquals({ a: "1" }, { a: "2" })).toBe(false);
    expect(shallowRecordEquals({ a: "1" }, { a: "1", b: "2" })).toBe(false);
  });
});
