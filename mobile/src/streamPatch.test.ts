import { describe, expect, test } from "bun:test";
import { applyBatchToDetail, MOBILE_EVENTS_CAP, MOBILE_EVENTS_TRIM_TO, pruneDetailsMap } from "@duet/core/stream";
import type { EventRecord, RunDetailResponse, RunRecord, StepRecord } from "./types";

function mkRun(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: overrides.id ?? "run-1",
    workspace: overrides.workspace ?? "duet",
    workflow_name: "quick",
    title: overrides.title ?? "Test Thread",
    prompt: overrides.prompt ?? "hello",
    status: overrides.status ?? "running",
    cwd: ".",
    created_at: overrides.created_at ?? 1000,
    updated_at: overrides.updated_at ?? 2000,
    finished_at: overrides.finished_at ?? 0,
    error: overrides.error ?? "",
    ...overrides,
  };
}

function mkStep(overrides: Partial<StepRecord> = {}): StepRecord {
  return {
    run_id: overrides.run_id ?? "run-1",
    step_id: overrides.step_id ?? "step-1",
    title: overrides.title ?? "Respond",
    kind: overrides.kind ?? "agent",
    provider: overrides.provider ?? "claude",
    model: overrides.model ?? "claude-opus",
    prompt: overrides.prompt ?? "hello",
    status: overrides.status ?? "running",
    approval_required: false,
    approved: true,
    output: overrides.output ?? "",
    error: overrides.error ?? "",
    started_at: overrides.started_at ?? 1000,
    finished_at: overrides.finished_at ?? 0,
    seq: overrides.seq ?? 1,
    ...overrides,
  };
}

function mkEvent(overrides: Partial<EventRecord>): EventRecord {
  return {
    id: overrides.id ?? 1,
    run_id: overrides.run_id ?? "run-1",
    step_id: overrides.step_id ?? "step-1",
    kind: overrides.kind ?? "info",
    text: overrides.text ?? "",
    ts: overrides.ts ?? 5000,
  };
}

function mkDetail(overrides: Partial<RunDetailResponse> = {}): RunDetailResponse {
  return {
    run: overrides.run ?? mkRun(),
    steps: overrides.steps ?? [mkStep()],
    events: overrides.events ?? [],
    ...overrides,
  };
}

describe("mobile streamPatch", () => {
  test("coalesces multiple chunks per step_id and preserves events identity on pure chunks", () => {
    const existingEvents = [mkEvent({ id: 10, kind: "thought", text: "planning" })];
    const step1 = mkStep({ step_id: "s1", output: "Hi " });
    const step2 = mkStep({ step_id: "s2", output: "Unchanged" });
    const detail = mkDetail({ steps: [step1, step2], events: existingEvents });

    const res = applyBatchToDetail(detail, [
      mkEvent({ id: 11, kind: "chunk", step_id: "s1", text: "there" }),
      mkEvent({ id: 12, kind: "chunk", step_id: "s1", text: ", " }),
      mkEvent({ id: 13, kind: "chunk", step_id: "s1", text: "world!" }),
    ]);

    expect(res).not.toBeNull();
    expect(res!.missingStep).toBe(false);
    expect(res!.synthesizedPlaceholder).toBe(false);
    // Pure token chunks MUST preserve exact events[] array reference
    expect(res!.next.events).toBe(existingEvents);
    // Touched step updated once with coalesced output; untouched step keeps identity
    expect(res!.next.steps[0].output).toBe("Hi there, world!");
    expect(res!.next.steps[1]).toBe(step2);
    expect(res!.next.run).toBe(detail.run);
  });

  test("synthesizes placeholder step immediately on chunk for unknown step_id and marks missingStep", () => {
    const existingEvents = [mkEvent({ id: 1, kind: "info", text: "started" })];
    const detail = mkDetail({
      steps: [mkStep({ step_id: "s1", provider: "codex", model: "gpt-5" })],
      events: existingEvents,
    });

    const res = applyBatchToDetail(
      detail,
      [
        mkEvent({ id: 2, kind: "chunk", step_id: "steer_42", text: "Hel", ts: 7000 }),
        mkEvent({ id: 3, kind: "chunk", step_id: "steer_42", text: "lo!", ts: 7100 }),
      ],
      { defaultProvider: "claude" },
    );

    expect(res).not.toBeNull();
    expect(res!.synthesizedPlaceholder).toBe(true);
    expect(res!.missingStep).toBe(true);
    expect(res!.next.events).toBe(existingEvents);
    expect(res!.next.steps).toHaveLength(2);
    const synth = res!.next.steps[1];
    expect(synth.step_id).toBe("steer_42");
    expect(synth.title).toBe("Reply");
    expect(synth.provider).toBe("codex");
    expect(synth.model).toBe("gpt-5");
    expect(synth.status).toBe("running");
    expect(synth.output).toBe("Hello!");
    expect(synth.started_at).toBe(7100);
  });

  test("steer + chunks in same batch adopts optimistic step without synthesizing duplicate placeholder", () => {
    const optStep = mkStep({ step_id: "opt-123", prompt: "Fix tests", output: "" });
    const detail = mkDetail({ steps: [optStep], events: [] });

    const res = applyBatchToDetail(detail, [
      mkEvent({ id: 20, kind: "steer", step_id: "steer_99", text: "Fix tests", ts: 8000 }),
      mkEvent({ id: 21, kind: "chunk", step_id: "steer_99", text: "Working ", ts: 8050 }),
      mkEvent({ id: 22, kind: "chunk", step_id: "steer_99", text: "on it.", ts: 8100 }),
    ]);

    expect(res).not.toBeNull();
    expect(res!.synthesizedPlaceholder).toBe(false);
    expect(res!.missingStep).toBe(false);
    expect(res!.next.steps).toHaveLength(1);
    expect(res!.next.steps[0].step_id).toBe("steer_99");
    expect(res!.next.steps[0].output).toBe("Working on it.");
    expect(res!.next.events).toHaveLength(1);
  });

  test("deduplicates non-chunk events in O(1) via Set and trims beyond MOBILE_EVENTS_CAP", () => {
    const initialEvents: EventRecord[] = [];
    for (let i = 1; i <= MOBILE_EVENTS_CAP; i += 1) {
      initialEvents.push(mkEvent({ id: i, kind: "info", text: `e${i}` }));
    }
    const detail = mkDetail({ events: initialEvents });

    // Duplicate event already present -> returns null (no changes)
    const dupRes = applyBatchToDetail(detail, [
      mkEvent({ id: 50, kind: "info", text: "e50" }),
      mkEvent({ id: 50, kind: "info", text: "e50" }),
    ]);
    expect(dupRes).toBeNull();

    // New events trigger trim down to MOBILE_EVENTS_TRIM_TO and deduplicate intra-batch duplicates
    const freshRes = applyBatchToDetail(detail, [
      mkEvent({ id: MOBILE_EVENTS_CAP + 1, kind: "tool", text: "read" }),
      mkEvent({ id: MOBILE_EVENTS_CAP + 1, kind: "tool", text: "read" }),
      mkEvent({ id: MOBILE_EVENTS_CAP + 2, kind: "command", text: "bun test" }),
    ]);
    expect(freshRes).not.toBeNull();
    expect(freshRes!.next.events).toHaveLength(MOBILE_EVENTS_TRIM_TO);
    expect(freshRes!.next.events[freshRes!.next.events.length - 1].id).toBe(MOBILE_EVENTS_CAP + 2);
  });

  test("detects missingStep on step_started/step_completed/step_failed for unknown step_id", () => {
    const detail = mkDetail({ steps: [mkStep({ step_id: "s1" })] });

    const r1 = applyBatchToDetail(detail, [
      mkEvent({ id: 100, kind: "step_started", step_id: "s_unknown", ts: 9000 }),
    ]);
    expect(r1).not.toBeNull();
    expect(r1!.missingStep).toBe(true);
    expect(r1!.synthesizedPlaceholder).toBe(false);

    const r2 = applyBatchToDetail(detail, [
      mkEvent({ id: 101, kind: "step_completed", step_id: "s_unknown", ts: 9100 }),
    ]);
    expect(r2).not.toBeNull();
    expect(r2!.missingStep).toBe(true);

    const r3 = applyBatchToDetail(detail, [
      mkEvent({ id: 102, kind: "step_failed", step_id: "s_unknown", text: "boom", ts: 9200 }),
    ]);
    expect(r3).not.toBeNull();
    expect(r3!.missingStep).toBe(true);
  });

  test("applies run lifecycle events including settled, restored, snoozed, woke, prompt_needed, and run_updated JSON", () => {
    const detail = mkDetail({ run: mkRun({ status: "running", title: "Old", pinned: false }) });

    const r1 = applyBatchToDetail(detail, [
      mkEvent({ id: 1, kind: "prompt_needed", ts: 6000 }),
      mkEvent({
        id: 2,
        kind: "run_updated",
        text: JSON.stringify({ set_title: true, title: "New Title", set_pinned: true, pinned: true }),
        ts: 6100,
      }),
    ]);
    expect(r1!.next.run.status).toBe("waiting_input");
    expect(r1!.next.run.title).toBe("New Title");
    expect(r1!.next.run.pinned).toBe(true);

    const r2 = applyBatchToDetail(r1!.next, [
      mkEvent({ id: 3, kind: "run_settled", ts: 6200 }),
    ]);
    expect(r2!.next.run.archived).toBe(true);
    expect(r2!.next.run.settled_at).toBe(6200);

    const r3 = applyBatchToDetail(r2!.next, [
      mkEvent({ id: 4, kind: "run_restored", ts: 6300 }),
    ]);
    expect(r3!.next.run.archived).toBe(false);
    expect(r3!.next.run.settled_at).toBe(0);
  });

  test("handles prompt_answered and prompt_dismissed directly without waiting for detail refetch", () => {
    const detail = mkDetail({
      run: mkRun({ status: "waiting_input" }),
      prompts: [
        {
          id: "prm_1",
          run_id: "r1",
          step_id: "s1",
          title: "Pick target",
          description: "",
          spec_json: "{}",
          status: "pending",
          response_json: "",
          is_secret: false,
          created_at: 5000,
          answered_at: 0,
        },
        {
          id: "prm_2",
          run_id: "r1",
          step_id: "s1",
          title: "Confirm deploy",
          description: "",
          spec_json: "{}",
          status: "pending",
          response_json: "",
          is_secret: false,
          created_at: 5001,
          answered_at: 0,
        },
      ],
    });

    // Answering the first of two pending prompts marks only prm_1 answered and keeps waiting_input
    const r1 = applyBatchToDetail(detail, [
      mkEvent({ id: 10, kind: "prompt_answered", text: "prm_1", ts: 6500 }),
    ]);
    expect(r1).not.toBeNull();
    expect(r1!.next.prompts?.[0].status).toBe("answered");
    expect(r1!.next.prompts?.[0].answered_at).toBe(6500);
    expect(r1!.next.prompts?.[1].status).toBe("pending");
    expect(r1!.next.run.status).toBe("waiting_input");

    // Dismissing the last pending prompt transitions status back to running immediately
    const r2 = applyBatchToDetail(r1!.next, [
      mkEvent({ id: 11, kind: "prompt_dismissed", text: "prm_2", ts: 6600 }),
    ]);
    expect(r2).not.toBeNull();
    expect(r2!.next.prompts?.[1].status).toBe("dismissed");
    expect(r2!.next.prompts?.[1].answered_at).toBe(6600);
    expect(r2!.next.run.status).toBe("running");
  });

  test("upserts RunPromptRecord JSON directly from prompt_needed without waiting for detail refetch", () => {
    const detail = mkDetail({ run: mkRun({ status: "running" }), prompts: [] });
    const promptPayload = {
      id: "prm_danger_1",
      run_id: "r1",
      step_id: "s1",
      title: "Dangerous run_command",
      description: "$ rm -rf /tmp/foo",
      spec_json: '{"questions":[{"id":"decision","type":"single","prompt":"Approve destructive command?","options":["Allow once","Deny"],"allowOther":false}]}',
      status: "pending",
      response_json: "",
      is_secret: false,
      created_at: 7000,
      answered_at: 0,
    };

    const res = applyBatchToDetail(detail, [
      mkEvent({ id: 20, kind: "prompt_needed", text: JSON.stringify(promptPayload), ts: 7000 }),
    ]);
    expect(res).not.toBeNull();
    expect(res!.next.run.status).toBe("waiting_input");
    expect(res!.next.prompts).toHaveLength(1);
    expect(res!.next.prompts?.[0].id).toBe("prm_danger_1");
    expect(res!.next.prompts?.[0].title).toBe("Dangerous run_command");
  });

  test("pruneDetailsMap evicts oldest non-kept entries without mutating input", () => {
    const map: Record<string, RunDetailResponse> = {
      a: mkDetail({ run: mkRun({ id: "a", updated_at: 100 }) }),
      b: mkDetail({ run: mkRun({ id: "b", updated_at: 200 }) }),
      c: mkDetail({ run: mkRun({ id: "c", updated_at: 300 }) }),
      d: mkDetail({ run: mkRun({ id: "d", updated_at: 400 }) }),
      e: mkDetail({ run: mkRun({ id: "e", updated_at: 500 }) }),
    };
    const pruned = pruneDetailsMap(map, ["a", "e"], 3);
    expect(Object.keys(pruned).sort()).toEqual(["a", "d", "e"]);
    // Original map was not mutated
    expect(Object.keys(map)).toHaveLength(5);
  });
});
