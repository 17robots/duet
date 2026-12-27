import { describe, expect, test } from "bun:test";
import {
  buildDrawerWorkspaceShelves,
  computeBucketCounts,
  computeDrawerScopeCounts,
  computeNextWaitingRun,
  computeOverviewRows,
  computeOverviewStateCounts,
  computeRunStatusTone,
  filterBucketRuns,
  filterDrawerRuns,
  formatAgo,
  isRunSettled,
  reconcileHostTerminalPanes,
} from "./runFilters";
import type { RunRecord, WorkspacePaneItem } from "./types";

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

  test("computeDrawerScopeCounts respects selectedWsFilter and active threadBucket", () => {
    const now = 10_000;
    const runs = [
      mkRun({ id: "a-run", workspace: "duet", status: "running" }),
      mkRun({ id: "a-wait", workspace: "duet", status: "waiting_input" }),
      mkRun({ id: "b-wait", workspace: "home", status: "waiting_approval" }),
      mkRun({ id: "b-done", workspace: "home", status: "completed" }),
      mkRun({ id: "p-fail", workspace: "duet", status: "failed" }),
      mkRun({ id: "s-woke", workspace: "duet", status: "completed", woke_from_snooze: true, settled_at: 9000, archived: false }),
      mkRun({ id: "sn-1", workspace: "duet", status: "waiting_input", snoozed_until: now + 60_000 }),
      mkRun({ id: "sub-1", workspace: "duet", status: "running", thread_kind: "subagent" }),
    ];
    const parked = { "p-fail": true };
    const unread = { "b-done": true };

    // Active bucket, all workspaces: a-run (active), a-wait (active+waiting), b-wait (active+waiting), b-done unread (active+waiting)
    expect(
      computeDrawerScopeCounts({
        runs,
        threadBucket: "active",
        selectedWsFilter: null,
        parkedRunIds: parked,
        unreadRunIds: unread,
        now,
      }),
    ).toEqual({ activeScopeCount: 4, waitingScopeCount: 3 });

    // Active bucket, filtered to "duet": a-run + a-wait
    expect(
      computeDrawerScopeCounts({
        runs,
        threadBucket: "active",
        selectedWsFilter: "duet",
        parkedRunIds: parked,
        unreadRunIds: unread,
        now,
      }),
    ).toEqual({ activeScopeCount: 2, waitingScopeCount: 1 });

    // Active bucket, filtered to "home": b-wait + b-done (unread)
    expect(
      computeDrawerScopeCounts({
        runs,
        threadBucket: "active",
        selectedWsFilter: "home",
        parkedRunIds: parked,
        unreadRunIds: unread,
        now,
      }),
    ).toEqual({ activeScopeCount: 2, waitingScopeCount: 2 });

    // Parked bucket, filtered to "duet": p-fail
    expect(
      computeDrawerScopeCounts({
        runs,
        threadBucket: "parked",
        selectedWsFilter: "duet",
        parkedRunIds: parked,
        unreadRunIds: unread,
        now,
      }),
    ).toEqual({ activeScopeCount: 1, waitingScopeCount: 1 });

    // Settled bucket (archived: false, settled_at > 0)
    expect(
      computeDrawerScopeCounts({
        runs,
        threadBucket: "settled",
        selectedWsFilter: "duet",
        parkedRunIds: parked,
        unreadRunIds: unread,
        now,
      }),
    ).toEqual({ activeScopeCount: 1, waitingScopeCount: 1 });

    // Snoozed bucket
    expect(
      computeDrawerScopeCounts({
        runs,
        threadBucket: "snoozed",
        selectedWsFilter: "duet",
        parkedRunIds: parked,
        unreadRunIds: unread,
        now,
      }),
    ).toEqual({ activeScopeCount: 1, waitingScopeCount: 1 });

    // Vault bucket always 0
    expect(
      computeDrawerScopeCounts({
        runs,
        threadBucket: "vault",
        selectedWsFilter: null,
        parkedRunIds: parked,
        unreadRunIds: unread,
        now,
      }),
    ).toEqual({ activeScopeCount: 0, waitingScopeCount: 0 });
  });

  test("computeOverviewRows separates warnCnt, failedCnt, and runningCnt via computeRunStatusTone", () => {
    const rWarn = mkRun({ id: "r1", workspace: "duet", status: "waiting_input" });
    const rLimit = mkRun({ id: "r2", workspace: "duet", status: "rate_limited" });
    const rFail = mkRun({ id: "r3", workspace: "duet", status: "failed" });
    const rRun = mkRun({ id: "r4", workspace: "duet", status: "running" });
    const rDone = mkRun({ id: "r5", workspace: "duet", status: "completed" });
    const runsByWs = new Map<string, RunRecord[]>([["duet", [rWarn, rLimit, rFail, rRun, rDone]]]);
    const rows = computeOverviewRows({
      workspaces: ["duet"],
      runsByWs,
      query: "",
      stateFilter: "all",
      kindFilter: "all",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].warnCnt).toBe(2);
    expect(rows[0].failedCnt).toBe(1);
    expect(rows[0].approvalCnt).toBe(3);
    expect(rows[0].runningCnt).toBe(1);
    expect(rows[0].finishedCount).toBe(1);
  });

  test("reconcileHostTerminalPanes prunes exited auto-discovered terminals while keeping non-terminal tool panes", () => {
    const prev: Record<string, WorkspacePaneItem[]> = {
      duet: [
        { id: "term-t1", kind: "term", workspace: "duet", title: "zsh · duet", terminalId: "t1" },
        { id: "term-t2", kind: "term", workspace: "duet", title: "bash · duet", terminalId: "t2" },
        { id: "files-1", kind: "files", workspace: "duet", title: "Files · duet" },
        { id: "term-local", kind: "term", workspace: "duet", title: "shell · duet" },
      ],
      home: [
        { id: "term-t3", kind: "term", workspace: "home", title: "zsh · Home", terminalId: "t3" },
      ],
    };
    const res = reconcileHostTerminalPanes(
      prev,
      [
        { id: "t2", cwd: "/repo/duet", shell: "/bin/bash" },
        { id: "t4", cwd: "/repo/duet", shell: "/bin/fish" },
      ],
      { duet: "/repo/duet" },
    );
    expect(res.changed).toBe(true);
    expect(res.prunedPaneIds.sort()).toEqual(["term-t1", "term-t3"]);
    expect(res.next.home).toBeUndefined();
    expect(res.next.duet.map((p) => p.id)).toEqual(["term-t2", "files-1", "term-local", "term-t4"]);

    // Pruning all exited terminals when alive list is empty still removes auto-discovered terminals
    const resEmpty = reconcileHostTerminalPanes(res.next, [], { duet: "/repo/duet" });
    expect(resEmpty.changed).toBe(true);
    expect(resEmpty.prunedPaneIds.sort()).toEqual(["term-t2", "term-t4"]);
    expect(resEmpty.next.duet.map((p) => p.id)).toEqual(["files-1", "term-local"]);
  });

  test("reconcileHostTerminalPanes does not resurrect recently closed terminals while delete is in flight", () => {
    const prev: Record<string, WorkspacePaneItem[]> = {
      duet: [
        { id: "files-1", kind: "files", workspace: "duet", title: "Files · duet" },
        { id: "term-t2", kind: "term", workspace: "duet", title: "bash · duet", terminalId: "t2" },
      ],
    };
    const res = reconcileHostTerminalPanes(
      prev,
      [
        { id: "t1", cwd: "/repo/duet", shell: "/usr/bin/bash" },
        { id: "t2", cwd: "/repo/duet", shell: "/usr/bin/bash" },
        { id: "t3", cwd: "/repo/duet", shell: "/bin/zsh" },
      ],
      { duet: "/repo/duet" },
      new Set(["t1", "t2"]),
    );
    expect(res.changed).toBe(true);
    expect(res.prunedPaneIds).toEqual(["term-t2"]);
    expect(res.next.duet.map((p) => p.id)).toEqual(["files-1", "term-t3"]);
  });

  test("formatAgo handles zero/negative and human durations", () => {
    const now = 10_000_000;
    expect(formatAgo(0, now)).toBe("");
    expect(formatAgo(-5, now)).toBe("");
    expect(formatAgo(now - 5_000, now)).toBe("now");
    expect(formatAgo(now - 5 * 60_000, now)).toBe("5m");
    expect(formatAgo(now - 2 * 3_600_000, now)).toBe("2h");
  });

  test("buildDrawerWorkspaceShelves matches desktop workspace grouping, scope filtering, and shelf badges", () => {
    const now = 50_000;
    const runs: RunRecord[] = [
      mkRun({ id: "h-done", workspace: "home", status: "completed", updated_at: 40_000 }),
      mkRun({ id: "d-run", workspace: "duet", status: "running", updated_at: 45_000 }),
      mkRun({ id: "d-wait", workspace: "duet", status: "waiting_input", updated_at: 44_000 }),
      mkRun({ id: "d-side", workspace: "duet", status: "running", thread_kind: "side", parent_run_id: "d-run", updated_at: 46_000 }),
      mkRun({ id: "d-sub", workspace: "duet", status: "running", thread_kind: "subagent", parent_run_id: "d-run", updated_at: 46_000 }),
      mkRun({ id: "d-settled", workspace: "duet", status: "completed", settled_at: 42_000 }),
      mkRun({ id: "d-snoozed", workspace: "duet", status: "completed", snoozed_until: now + 60_000 }),
      mkRun({ id: "d-parked", workspace: "duet", status: "completed", updated_at: 41_000 }),
    ];
    const panes: Record<string, WorkspacePaneItem[]> = {
      duet: [{ id: "diff-1", kind: "diff", workspace: "duet", title: "Git Diff" }],
    };
    const parked = { "d-parked": true };

    const allModel = buildDrawerWorkspaceShelves({
      workspaces: ["home", "duet", "empty-ws"],
      runs,
      workspacePanesByWs: panes,
      parkedRunIds: parked,
      unreadRunIds: {},
      scope: "all",
      now,
    });
    expect(allModel.shelves.map((s) => s.ws)).toEqual(["home", "duet", "empty-ws"]);
    expect(allModel.activeThreadCount).toBe(2);
    expect(allModel.waitingThreadCount).toBe(1);
    expect(allModel.runningThreadCount).toBe(1);
    const homeShelf = allModel.shelves[0];
    expect(homeShelf.hasDone).toBe(true);
    expect(homeShelf.hasUrgent).toBe(false);
    const duetShelf = allModel.shelves[1];
    expect(duetShelf.runs.map((r) => r.id)).toEqual(["d-run", "d-wait"]);
    expect(duetShelf.panes.map((p) => p.id)).toEqual(["diff-1"]);
    expect(duetShelf.hasUrgent).toBe(true);
    expect(duetShelf.hasWorking).toBe(true);

    // Waiting scope hides empty workspaces and excludes tool panes
    const waitingModel = buildDrawerWorkspaceShelves({
      workspaces: ["home", "duet", "empty-ws"],
      runs,
      workspacePanesByWs: panes,
      parkedRunIds: parked,
      unreadRunIds: {},
      scope: "waiting",
      now,
    });
    expect(waitingModel.shelves.map((s) => s.ws)).toEqual(["duet"]);
    expect(waitingModel.shelves[0].runs.map((r) => r.id)).toEqual(["d-wait"]);
    expect(waitingModel.shelves[0].panes).toEqual([]);
  });

  test("filterBucketRuns sorts settled, snoozed, and parked runs like desktop footer buckets", () => {
    const now = 50_000;
    const runs: RunRecord[] = [
      mkRun({ id: "s1", settled_at: 10_000, updated_at: 10_000 }),
      mkRun({ id: "s2", settled_at: 30_000, updated_at: 20_000 }),
      mkRun({ id: "z1", snoozed_until: now + 120_000 }),
      mkRun({ id: "z2", snoozed_until: now + 30_000 }),
      mkRun({ id: "p1", updated_at: 15_000 }),
      mkRun({ id: "p2", updated_at: 25_000 }),
    ];
    const parked = { p1: true, p2: true };
    expect(filterBucketRuns({ runs, bucket: "settled", parkedRunIds: parked, now }).map((r) => r.id)).toEqual(["s2", "s1"]);
    expect(filterBucketRuns({ runs, bucket: "snoozed", parkedRunIds: parked, now }).map((r) => r.id)).toEqual(["z2", "z1"]);
    expect(filterBucketRuns({ runs, bucket: "parked", parkedRunIds: parked, now }).map((r) => r.id)).toEqual(["p2", "p1"]);
  });
});
