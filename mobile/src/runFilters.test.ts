import { describe, expect, test } from "bun:test";
import {
  computeBucketCounts,
  computeNextWaitingRun,
  computeOverviewRows,
  computeOverviewStateCounts,
  computeRunStatusTone,
  filterDrawerRuns,
  isRunSettled,
} from "./runFilters";
import type { RunRecord } from "./types";

function mkRun(overrides: Partial<RunRecord>): RunRecord {
  return {
    id: overrides.id ?? "r1",
    workspace: overrides.workspace ?? "main",
    workflow_name: "quick",
    title: overrides.title ?? "Test Thread",
    prompt: overrides.prompt ?? "hello",
    status: overrides.status ?? "completed",
    cwd: ".",
    created_at: overrides.created_at ?? 1000,
    updated_at: overrides.updated_at ?? 2000,
    finished_at: overrides.finished_at ?? 0,
    error: overrides.error ?? "",
    ...overrides,
  };
}

describe("mobile runFilters", () => {
  test("isRunSettled honors both archived and settled_at > 0", () => {
    expect(isRunSettled(mkRun({ archived: true }))).toBe(true);
    expect(isRunSettled(mkRun({ archived: false, settled_at: 123456 }))).toBe(true);
    expect(isRunSettled(mkRun({ archived: false, settled_at: 0 }))).toBe(false);
  });

  test("computeRunStatusTone never miscolors waiting_input, rate_limited, or woke as green", () => {
    expect(computeRunStatusTone(mkRun({ status: "waiting_input" }))).toBe("warn");
    expect(computeRunStatusTone(mkRun({ status: "waiting_approval" }))).toBe("warn");
    expect(computeRunStatusTone(mkRun({ status: "rate_limited" }))).toBe("warn");
    expect(computeRunStatusTone(mkRun({ status: "completed", woke_from_snooze: true }))).toBe("warn");
    expect(computeRunStatusTone(mkRun({ status: "running" }))).toBe("accent");
    expect(computeRunStatusTone(mkRun({ status: "failed" }))).toBe("err");
    expect(computeRunStatusTone(mkRun({ status: "completed" }))).toBe("ok");
  });

  test("filterDrawerRuns & computeBucketCounts agree on settled_at and scope counts", () => {
    const runs = [
      mkRun({ id: "r-run", status: "running", updated_at: 5000 }),
      mkRun({ id: "r-wait", status: "waiting_input", updated_at: 4000 }),
      mkRun({ id: "r-unread", status: "completed", updated_at: 3000 }),
      mkRun({ id: "r-settled", archived: false, settled_at: 9999 }),
      mkRun({ id: "r-parked", status: "completed" }),
    ];
    const parked = { "r-parked": true };
    const unread = { "r-unread": true };
    const counts = computeBucketCounts(runs, parked, unread, 10000);
    expect(counts.working).toBe(3);
    expect(counts.settled).toBe(1);
    expect(counts.parked).toBe(1);
    expect(counts.activeScopeCount).toBe(3);
    expect(counts.waitingScopeCount).toBe(2);

    const activeList = filterDrawerRuns({
      runs,
      vaultRuns: [],
      threadBucket: "active",
      selectedWsFilter: null,
      drawerSubFilter: "all",
      drawerSort: "updated",
      parkedRunIds: parked,
      unreadRunIds: unread,
      searchQuery: "",
      ftsHits: {},
      now: 10000,
    });
    expect(activeList.map((r) => r.id)).toEqual(["r-run", "r-wait", "r-unread"]);

    const waitingList = filterDrawerRuns({
      runs,
      vaultRuns: [],
      threadBucket: "active",
      selectedWsFilter: null,
      drawerSubFilter: "waiting",
      drawerSort: "updated",
      parkedRunIds: parked,
      unreadRunIds: unread,
      searchQuery: "",
      ftsHits: {},
      now: 10000,
    });
    expect(waitingList.map((r) => r.id)).toEqual(["r-wait", "r-unread"]);
  });

  test("Overview state counts & rows respect unreadRunIds and waiting filter", () => {
    const rUnread = mkRun({ id: "r1", workspace: "duet", status: "completed" });
    const rRead = mkRun({ id: "r2", workspace: "duet", status: "completed" });
    const unread = { r1: true };
    const counts = computeOverviewStateCounts([rUnread, rRead], undefined, unread);
    expect(counts.active).toBe(1);
    expect(counts.waiting).toBe(1);

    const runsByWs = new Map<string, RunRecord[]>([["duet", [rUnread, rRead]]]);
    const rows = computeOverviewRows({
      workspaces: ["duet"],
      runsByWs,
      unreadRunIds: unread,
      query: "",
      stateFilter: "waiting",
      kindFilter: "all",
    });
    expect(rows.length).toBe(1);
    expect(rows[0].wsRuns.map((r) => r.id)).toEqual(["r1"]);
  });

  test("computeNextWaitingRun cycles through all waiting runs", () => {
    const r1 = mkRun({ id: "w1", status: "waiting_approval", updated_at: 3000 });
    const r2 = mkRun({ id: "w2", status: "failed", updated_at: 2000 });
    const first = computeNextWaitingRun([r1, r2], null, {}, {}, 5000);
    expect(first.next?.id).toBe("w1");
    const second = computeNextWaitingRun([r1, r2], "w1", {}, {}, 5000);
    expect(second.next?.id).toBe("w2");
    const wrap = computeNextWaitingRun([r1, r2], "w2", {}, {}, 5000);
    expect(wrap.next?.id).toBe("w1");
  });
});
