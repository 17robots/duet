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

  test("preserves exact column order across status/unread changes when previousOrder is provided (no shuffling)", () => {
    const initial = computeHomeMirrorRuns({
      runs: fixture,
      scope: "all",
      unreadRunIds: new Set(["unread-done"]),
      parkedRunIds: new Set(["parked-1"]),
      liveStatusById: {},
      nowMs: now,
    });
    const order = initial.runs.map((r) => r.id);
    expect(order).toEqual([
      "waiting-1",
      "running-1",
      "failed-1",
      "unread-done",
      "done-new",
      "woke-1",
      "done-old",
    ]);

    // User sends a message in `done-old` (completed -> running), clears unread on `unread-done`,
    // and `running-1` finishes (running -> completed) — EVERY column must keep its exact slot!
    const afterSend = computeHomeMirrorRuns({
      runs: fixture,
      scope: "all",
      unreadRunIds: new Set(),
      parkedRunIds: new Set(["parked-1"]),
      liveStatusById: {
        "done-old": "running",
        "running-1": "completed",
      },
      previousOrder: order,
      nowMs: now,
    });
    expect(afterSend.runs.map((r) => r.id)).toEqual(order);

    // A brand-new thread appends at the end without shifting existing columns
    const withNew = computeHomeMirrorRuns({
      runs: [...fixture, makeRun("brand-new", { status: "running", created_at: 9999 })],
      scope: "all",
      unreadRunIds: new Set(),
      parkedRunIds: new Set(["parked-1"]),
      liveStatusById: { "done-old": "running", "running-1": "completed" },
      previousOrder: order,
      nowMs: now,
    });
    expect(withNew.runs.map((r) => r.id)).toEqual([...order, "brand-new"]);
  });

  test("keeps pinned focused run in place in live mode even after unread clears or run completes", () => {
    const initial = computeHomeMirrorRuns({
      runs: fixture,
      scope: "live",
      unreadRunIds: new Set(["unread-done"]),
      parkedRunIds: new Set(["parked-1"]),
      liveStatusById: {},
      nowMs: now,
    });
    const order = initial.runs.map((r) => r.id);
    expect(order).toEqual(["waiting-1", "running-1", "failed-1", "unread-done"]);

    // User clicks `unread-done` -> markRunRead clears unread, while `unread-done` is pinned as focused
    const afterClick = computeHomeMirrorRuns({
      runs: fixture,
      scope: "live",
      unreadRunIds: new Set(),
      parkedRunIds: new Set(["parked-1"]),
      liveStatusById: {},
      previousOrder: order,
      pinnedRunIds: new Set(["unread-done"]),
      nowMs: now,
    });
    expect(afterClick.runs.map((r) => r.id)).toEqual(["waiting-1", "running-1", "failed-1", "unread-done"]);
    expect(afterClick.liveCount).toBe(3);
  });
});
