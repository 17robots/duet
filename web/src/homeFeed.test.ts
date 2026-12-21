import { describe, expect, test } from "bun:test";
import { computeHomeMirrorRuns } from "./homeFeed";
import type { RunRecord } from "./types";

function makeRun(id: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id,
    workspace: "alpha",
    workflow_name: "quick",
    prompt: `Prompt ${id}`,
    status: "completed",
    cwd: ".",
    created_at: 1000,
    updated_at: 1000,
    finished_at: 0,
    error: "",
    ...overrides,
  };
}

describe("computeHomeMirrorRuns", () => {
  const now = 50_000;
  const fixture: RunRecord[] = [
    makeRun("done-old", { workspace: "alpha", status: "completed", created_at: 1000 }),
    makeRun("done-new", { workspace: "beta", status: "completed", created_at: 2000 }),
    makeRun("unread-done", { workspace: "alpha", status: "completed", created_at: 1500 }),
    makeRun("failed-1", { workspace: "beta", status: "failed", created_at: 1200 }),
    makeRun("running-1", { workspace: "gamma", status: "running", created_at: 1100 }),
    makeRun("waiting-1", { workspace: "alpha", status: "waiting_input", created_at: 900 }),
    makeRun("settled-1", { workspace: "alpha", status: "completed", settled_at: 40_000 }),
    makeRun("archived-1", { workspace: "alpha", status: "running", archived: true }),
    makeRun("sub-1", { workspace: "alpha", status: "running", thread_kind: "subagent" }),
    makeRun("parked-1", { workspace: "beta", status: "completed", created_at: 3000 }),
    makeRun("snoozed-1", { workspace: "beta", status: "completed", snoozed_until: now + 60_000 }),
    makeRun("woke-1", { workspace: "beta", status: "completed", snoozed_until: now - 1000, created_at: 1800 }),
  ];

  test("live scope surfaces only waiting, running, failed/limited, and unread threads in priority order", () => {
    const res = computeHomeMirrorRuns({
      runs: fixture,
      scope: "live",
      unreadRunIds: new Set(["unread-done"]),
      parkedRunIds: new Set(["parked-1"]),
      liveStatusById: {},
      nowMs: now,
    });

    expect(res.runs.map((r) => r.id)).toEqual([
      "waiting-1",
      "running-1",
      "failed-1",
      "unread-done",
    ]);
    expect(res.liveCount).toBe(4);
    expect(res.allOpenCount).toBe(7);
  });

  test("all scope surfaces every open non-settled, non-snoozed, non-parked thread across workspaces", () => {
    const res = computeHomeMirrorRuns({
      runs: fixture,
      scope: "all",
      unreadRunIds: new Set(["unread-done"]),
      parkedRunIds: new Set(["parked-1"]),
      liveStatusById: {},
      nowMs: now,
    });

    expect(res.runs.map((r) => r.id)).toEqual([
      "waiting-1",
      "running-1",
      "failed-1",
      "unread-done",
      "done-new",
      "woke-1",
      "done-old",
    ]);
    expect(res.liveCount).toBe(4);
    expect(res.allOpenCount).toBe(7);
  });

  test("respects liveStatusById overrides over stale run.status", () => {
    const res = computeHomeMirrorRuns({
      runs: [makeRun("r1", { status: "completed" }), makeRun("r2", { status: "completed" })],
      scope: "live",
      unreadRunIds: new Set(),
      parkedRunIds: new Set(),
      liveStatusById: { r2: "running" },
      nowMs: now,
    });

    expect(res.runs.map((r) => r.id)).toEqual(["r2"]);
    expect(res.liveCount).toBe(1);
    expect(res.allOpenCount).toBe(2);
  });
});
