import { describe, expect, test } from "bun:test";
import {
  applyMoveHomeColumn,
  applyReorderHomeColumns,
  computeHomeMirrorRuns,
  orderHomeColumns,
} from "./homeFeed";
import type { RunRecord, StripColumn } from "./types";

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

function makeCol(id: string, runId = id): StripColumn {
  return { id, runIds: [runId], activePane: 0, width: "half" };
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
    makeRun("snoozed-1", { workspace: "beta", status: "completed", snoozed_until: now + 60_000 }),
    makeRun("woke-1", { workspace: "beta", status: "completed", snoozed_until: now - 1000, created_at: 1800 }),
  ];

  test("live scope surfaces only waiting, running, failed/limited, and unread threads in fixed creation order", () => {
    const res = computeHomeMirrorRuns({
      runs: fixture,
      scope: "live",
      unreadRunIds: new Set(["unread-done"]),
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

  test("all scope surfaces every open non-settled, non-snoozed thread in fixed creation order regardless of status", () => {
    const res = computeHomeMirrorRuns({
      runs: fixture,
      scope: "all",
      unreadRunIds: new Set(["unread-done"]),
      liveStatusById: {},
      nowMs: now,
    });

    expect(res.runs.map((r) => r.id)).toEqual([
      "waiting-1",
      "done-old",
      "running-1",
      "failed-1",
      "unread-done",
      "woke-1",
      "done-new",
    ]);
    expect(res.liveCount).toBe(4);
    expect(res.allOpenCount).toBe(7);
  });

  test("respects liveStatusById overrides over stale run.status", () => {
    const res = computeHomeMirrorRuns({
      runs: [
        makeRun("r1", { status: "completed", created_at: 1000 }),
        makeRun("r2", { status: "completed", created_at: 2000 }),
      ],
      scope: "live",
      unreadRunIds: new Set(),
      liveStatusById: { r2: "running" },
      nowMs: now,
    });

    expect(res.runs.map((r) => r.id)).toEqual(["r2"]);
    expect(res.liveCount).toBe(1);
    expect(res.allOpenCount).toBe(2);
  });

  test("never reorganizes columns on status/unread changes, scope toggles, or reloads", () => {
    const expectedAllOrder = [
      "waiting-1",
      "done-old",
      "running-1",
      "failed-1",
      "unread-done",
      "woke-1",
      "done-new",
    ];

    // Even when the newest completed thread becomes waiting_approval and an older waiting thread finishes,
    // every column stays in its exact fixed slot.
    const afterTransitions = computeHomeMirrorRuns({
      runs: fixture,
      scope: "all",
      unreadRunIds: new Set(["done-new"]),
      liveStatusById: {
        "waiting-1": "completed",
        "done-old": "running",
        "running-1": "completed",
        "done-new": "waiting_approval",
      },
      nowMs: now,
    });
    expect(afterTransitions.runs.map((r) => r.id)).toEqual(expectedAllOrder);

    // In live mode, the same relative order holds even after a thread leaves and re-enters live.
    const liveSubset = computeHomeMirrorRuns({
      runs: fixture,
      scope: "live",
      unreadRunIds: new Set(["done-new"]),
      liveStatusById: {
        "waiting-1": "completed",
        "done-old": "running",
        "running-1": "completed",
        "done-new": "waiting_approval",
      },
      nowMs: now,
    });
    expect(liveSubset.runs.map((r) => r.id)).toEqual(["done-old", "failed-1", "done-new"]);

    // A brand-new thread naturally appends at the right end without shifting existing columns.
    const withNew = computeHomeMirrorRuns({
      runs: [...fixture, makeRun("brand-new", { status: "waiting_input", created_at: 9999 })],
      scope: "all",
      unreadRunIds: new Set(),
      liveStatusById: {},
      nowMs: now,
    });
    expect(withNew.runs.map((r) => r.id)).toEqual([...expectedAllOrder, "brand-new"]);
  });

  test("keeps pinned focused run in its fixed slot in live mode even after unread clears or run completes", () => {
    const afterClick = computeHomeMirrorRuns({
      runs: fixture,
      scope: "live",
      unreadRunIds: new Set(),
      liveStatusById: {},
      pinnedRunIds: new Set(["unread-done"]),
      nowMs: now,
    });
    expect(afterClick.runs.map((r) => r.id)).toEqual([
      "waiting-1",
      "running-1",
      "failed-1",
      "unread-done",
    ]);
    expect(afterClick.liveCount).toBe(3);
  });
});

describe("Home strip custom column ordering", () => {
  const nativeCols = [makeCol("col-h1", "h1")];
  const liveCols = [makeCol("live-r1", "r1"), makeCol("live-r2", "r2"), makeCol("live-r3", "r3")];

  test("preserves default native-then-live order when no custom order is set", () => {
    const ordered = orderHomeColumns(nativeCols, liveCols, []);
    expect(ordered.map((c) => c.id)).toEqual(["col-h1", "live-r1", "live-r2", "live-r3"]);
  });

  test("applies saved custom order and appends newly created columns at the right", () => {
    const custom = ["live-r2", "col-h1", "live-r1"];
    const ordered = orderHomeColumns(nativeCols, liveCols, custom);
    expect(ordered.map((c) => c.id)).toEqual(["live-r2", "col-h1", "live-r1", "live-r3"]);
  });

  test("applyMoveHomeColumn moves left/right while preserving hidden Live-filtered slots", () => {
    // live-r0 was previously ordered between col-h1 and live-r1, currently hidden in Live scope
    const prevCustom = ["col-h1", "live-r0", "live-r1", "live-r2"];
    const visible = ["col-h1", "live-r1", "live-r2"];

    const movedLeft = applyMoveHomeColumn(visible, prevCustom, "live-r1", -1);
    expect(movedLeft).toEqual(["live-r1", "col-h1", "live-r0", "live-r2"]);

    const movedRight = applyMoveHomeColumn(visible, prevCustom, "col-h1", 1);
    expect(movedRight).toEqual(["live-r0", "live-r1", "col-h1", "live-r2"]);
  });

  test("applyReorderHomeColumns reorders drag targets cleanly in both directions", () => {
    const visible = ["col-h1", "live-r1", "live-r2", "live-r3"];

    // Drag rightward: col-h1 onto live-r2 places col-h1 after live-r2
    expect(applyReorderHomeColumns(visible, [], "col-h1", "live-r2")).toEqual([
      "live-r1",
      "live-r2",
      "col-h1",
      "live-r3",
    ]);

    // Drag leftward: live-r3 onto live-r1 places live-r3 before live-r1
    expect(applyReorderHomeColumns(visible, [], "live-r3", "live-r1")).toEqual([
      "col-h1",
      "live-r3",
      "live-r1",
      "live-r2",
    ]);
  });
});
