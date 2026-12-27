import { describe, expect, test } from "bun:test";
import {
  buildChildIndex,
  buildHomeHubData,
  buildWorkspaceTabSummaries,
  compactThreadTitle,
  computeActiveTabPosition,
  computeAdjacentTabLabels,
  computeDockSlotModes,
  computeNextDockAutoHidden,
  formatSubBadgeLabel,
  isParentBarVisible,
  listNonEmptyOtherColumns,
  pickSmartKanbanColumn,
  recordNavHistory,
  resolveComposerFlick,
  resolveDockGesture,
  resolvePingPongTarget,
  resolveSwipeRowGesture,
  resolveTerminalDrawerDrag,
  shouldAutoExpandChildren,
  subagentDisplayName,
} from "./mobileNavHelpers";
import type { RunRecord, WorkspacePaneItem } from "./types";

function mkRun(overrides: Partial<RunRecord>): RunRecord {
  return {
    id: overrides.id ?? "r1",
    workspace: overrides.workspace ?? "home",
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

describe("mobileNavHelpers", () => {
  test("buildChildIndex groups active side chats and live+finished subagents by parent", () => {
    const runs: RunRecord[] = [
      mkRun({ id: "parent" }),
      mkRun({ id: "side-active", parent_run_id: "parent", thread_kind: "side", updated_at: 3000 }),
      mkRun({
        id: "side-settled",
        parent_run_id: "parent",
        thread_kind: "side",
        archived: true,
      }),
      mkRun({
        id: "sub-done",
        parent_run_id: "parent",
        thread_kind: "subagent",
        status: "completed",
        updated_at: 5000,
      }),
      mkRun({
        id: "sub-live",
        parent_run_id: "parent",
        thread_kind: "subagent",
        status: "running",
        updated_at: 2000,
      }),
      mkRun({
        id: "sub-vaulted",
        parent_run_id: "parent",
        thread_kind: "subagent",
        vault_archived_at: 9999,
      }),
    ];

    const idx = buildChildIndex(runs);
    const entry = idx.get("parent");
    expect(entry).toBeDefined();
    expect(entry!.sides.map((r) => r.id)).toEqual(["side-active"]);
    // Live subagent sorts before finished subagent even with older updated_at
    expect(entry!.subs.map((r) => r.id)).toEqual(["sub-live", "sub-done"]);
    expect(entry!.liveSubs).toBe(1);
    expect(entry!.total).toBe(3);
  });

  test("formatSubBadgeLabel formats subagents, side chats, live count, and PRs concisely", () => {
    expect(formatSubBadgeLabel({ subs: 0, sides: 0 })).toBe("");
    expect(formatSubBadgeLabel({ subs: 2, sides: 0 })).toBe("2 sub");
    expect(formatSubBadgeLabel({ subs: 3, sides: 1, liveSubs: 1 })).toBe("1/3 sub · 1 side");
    expect(formatSubBadgeLabel({ subs: 0, sides: 2, prs: 1 })).toBe("2 side · 1 PR");
  });

  test("isParentBarVisible enables parent back-navigation for both side chats and subagents", () => {
    const parent = mkRun({ id: "p1" });
    expect(
      isParentBarVisible(mkRun({ id: "s1", thread_kind: "side", parent_run_id: "p1" }), parent),
    ).toBe(true);
    expect(
      isParentBarVisible(mkRun({ id: "a1", thread_kind: "subagent", parent_run_id: "p1" }), parent),
    ).toBe(true);
    expect(isParentBarVisible(mkRun({ id: "m1" }), parent)).toBe(false);
    expect(
      isParentBarVisible(mkRun({ id: "a1", thread_kind: "subagent", parent_run_id: "p1" }), null),
    ).toBe(false);
  });

  test("shouldAutoExpandChildren expands compact trees (<= 3) as well as live or selected children", () => {
    expect(shouldAutoExpandChildren({ childCount: 0, liveSubs: 0, isChildSelected: false })).toBe(false);
    expect(shouldAutoExpandChildren({ childCount: 2, liveSubs: 0, isChildSelected: false })).toBe(true);
    expect(shouldAutoExpandChildren({ childCount: 3, liveSubs: 0, isChildSelected: false })).toBe(true);
    expect(shouldAutoExpandChildren({ childCount: 5, liveSubs: 0, isChildSelected: false })).toBe(false);
    expect(shouldAutoExpandChildren({ childCount: 5, liveSubs: 1, isChildSelected: false })).toBe(true);
    expect(shouldAutoExpandChildren({ childCount: 5, liveSubs: 0, isChildSelected: true })).toBe(true);
  });

  test("computeActiveTabPosition computes 1-based position across threads and tool panes", () => {
    const cols = [mkRun({ id: "r1" }), mkRun({ id: "r2" })];
    const panes: WorkspacePaneItem[] = [
      { id: "p1", kind: "term", workspace: "home", title: "shell" },
    ];
    expect(
      computeActiveTabPosition({ wsColumns: cols, activeWsPanes: panes, openRunId: "r2", activePaneId: null }),
    ).toEqual({ current: 2, total: 3, badgeText: "2/3" });
    expect(
      computeActiveTabPosition({ wsColumns: cols, activeWsPanes: panes, openRunId: "r2", activePaneId: "p1" }),
    ).toEqual({ current: 3, total: 3, badgeText: "3/3" });
    expect(
      computeActiveTabPosition({ wsColumns: cols, activeWsPanes: panes, openRunId: null, activePaneId: null }),
    ).toEqual({ current: 0, total: 3, badgeText: "3" });
    expect(
      computeActiveTabPosition({ wsColumns: [], activeWsPanes: [], openRunId: null, activePaneId: null }),
    ).toEqual({ current: 0, total: 0, badgeText: "0" });
  });

  test("buildWorkspaceTabSummaries aggregates runs, panes, and waiting/working indicators", () => {
    const runs: RunRecord[] = [
      mkRun({ id: "h1", workspace: "home", status: "running" }),
      mkRun({ id: "a1", workspace: "api", status: "waiting_approval" }),
      mkRun({ id: "a2", workspace: "api", status: "failed" }),
      mkRun({ id: "a3", workspace: "api", archived: true }),
    ];
    const panes: Record<string, WorkspacePaneItem[]> = {
      api: [{ id: "p1", kind: "diff", workspace: "api", title: "Diff · api" }],
    };
    const summaries = buildWorkspaceTabSummaries({
      workspaces: ["home", "api"],
      runs,
      workspacePanesByWs: panes,
      unreadRunIds: {},
      now: 10_000,
    });
    expect(summaries.map((s) => s.ws)).toEqual(["home", "api"]);
    expect(summaries[0].label).toBe("Home");
    expect(summaries[0].totalTabs).toBe(1);
    expect(summaries[0].hasWorking).toBe(true);
    expect(summaries[0].hasWaiting).toBe(false);
    expect(summaries[0].hasError).toBe(false);
    expect(summaries[1].label).toBe("/api");
    expect(summaries[1].totalTabs).toBe(3);
    expect(summaries[1].hasWaiting).toBe(true);
    expect(summaries[1].hasError).toBe(true);
  });

  test("subagentDisplayName and compactThreadTitle produce clean labels", () => {
    expect(subagentDisplayName(mkRun({ role: "Reviewer", title: "Diff audit" }))).toBe(
      "Reviewer: Diff audit",
    );
    expect(subagentDisplayName(mkRun({ role: "Reviewer", title: "reviewer" }))).toBe("Reviewer");
    expect(compactThreadTitle(mkRun({ title: "A".repeat(50) }), 10)).toBe("AAAAAAAAA…");
  });

  test("computeNextDockAutoHidden collapses on reading scroll-down and snaps back on scroll-up or edges", () => {
    // Scroll down in middle of a long thread -> collapses dock
    expect(
      computeNextDockAutoHidden({
        prevHidden: false,
        y: 220,
        dy: 30,
        distFromBottom: 400,
        canScroll: true,
        userDragging: true,
        keyboardVisible: false,
        now: 1000,
        lastToggleAt: 0,
      }),
    ).toEqual({ hidden: true, toggled: true });

    // Slight scroll up -> springs back
    expect(
      computeNextDockAutoHidden({
        prevHidden: true,
        y: 200,
        dy: -18,
        distFromBottom: 420,
        canScroll: true,
        userDragging: true,
        keyboardVisible: false,
        now: 1500,
        lastToggleAt: 1000,
      }),
    ).toEqual({ hidden: false, toggled: true });

    // Reaching bottom of thread -> reveals dock automatically even if not dragging
    expect(
      computeNextDockAutoHidden({
        prevHidden: true,
        y: 600,
        dy: 5,
        distFromBottom: 20,
        canScroll: true,
        userDragging: false,
        keyboardVisible: false,
        now: 1500,
        lastToggleAt: 1000,
      }),
    ).toEqual({ hidden: false, toggled: true });

    // Frozen while keyboard is open
    expect(
      computeNextDockAutoHidden({
        prevHidden: false,
        y: 250,
        dy: 40,
        distFromBottom: 400,
        canScroll: true,
        userDragging: true,
        keyboardVisible: true,
        now: 2000,
        lastToggleAt: 0,
      }),
    ).toEqual({ hidden: false, toggled: false });
  });

  test("resolveDockGesture distinguishes swipe-up switcher vs horizontal tab glide", () => {
    expect(resolveDockGesture({ dx: 2, dy: -32, canGlide: true })).toEqual({
      action: "open_switcher",
    });
    expect(resolveDockGesture({ dx: -36, dy: 4, canGlide: true })).toEqual({
      action: "glide_tab",
      delta: 1,
    });
    expect(resolveDockGesture({ dx: 36, dy: -3, canGlide: true })).toEqual({
      action: "glide_tab",
      delta: -1,
    });
    // Horizontal glide disabled when fewer than 2 tabs (or on board)
    expect(resolveDockGesture({ dx: -40, dy: 0, canGlide: false })).toEqual({
      action: "none",
    });
    // Tiny jitter is ignored
    expect(resolveDockGesture({ dx: 6, dy: -5, canGlide: true })).toEqual({
      action: "none",
    });
  });

  test("computeDockSlotModes returns consistent Home / Row / Board + Tools slots across surfaces", () => {
    expect(computeDockSlotModes({ surface: "thread", activeWorkspace: "duet" })).toEqual({
      leftMidKind: "home",
      centerKind: "new",
      rightMidKind: "tools",
    });
    expect(computeDockSlotModes({ surface: "thread", activeWorkspace: "home" })).toEqual({
      leftMidKind: "home",
      centerKind: "new",
      rightMidKind: "tools",
    });
    expect(computeDockSlotModes({ surface: "blank", activeWorkspace: "home" })).toEqual({
      leftMidKind: "board",
      centerKind: "new",
      rightMidKind: "tools",
    });
    expect(computeDockSlotModes({ surface: "blank", activeWorkspace: "duet" })).toEqual({
      leftMidKind: "home",
      centerKind: "new",
      rightMidKind: "tools",
    });
    expect(computeDockSlotModes({ surface: "tool", activeWorkspace: "duet" })).toEqual({
      leftMidKind: "home",
      centerKind: "new",
      rightMidKind: "tools",
    });
    expect(computeDockSlotModes({ surface: "board", activeWorkspace: "home" })).toEqual({
      leftMidKind: "row",
      centerKind: "new",
      rightMidKind: "tools",
    });
  });

  test("computeAdjacentTabLabels returns wrapped neighbor labels across threads and tool panes", () => {
    const cols = [mkRun({ id: "r1", title: "Fix auth" }), mkRun({ id: "r2", title: "Mobile nav" })];
    const panes: WorkspacePaneItem[] = [
      { id: "p1", kind: "diff", workspace: "duet", title: "Diff · duet" },
    ];
    expect(
      computeAdjacentTabLabels({ wsColumns: cols, activeWsPanes: panes, openRunId: "r1", activePaneId: null }),
    ).toEqual({ prevLabel: "Diff · duet", nextLabel: "Mobile nav" });
    expect(
      computeAdjacentTabLabels({ wsColumns: cols, activeWsPanes: panes, openRunId: "r1", activePaneId: "p1" }),
    ).toEqual({ prevLabel: "Mobile nav", nextLabel: "Fix auth" });
    expect(
      computeAdjacentTabLabels({ wsColumns: [cols[0]], activeWsPanes: [], openRunId: "r1", activePaneId: null }),
    ).toEqual({ prevLabel: null, nextLabel: null });
  });

  test("buildHomeHubData surfaces active Home threads, counts per workspace, and Jump Back In fallback", () => {
    const runs = [
      mkRun({ id: "h1", workspace: "home", status: "completed", updated_at: 100 }),
      mkRun({ id: "h2", workspace: "home", status: "waiting_input", updated_at: 50 }),
      mkRun({ id: "h-side", workspace: "home", thread_kind: "side", parent_run_id: "h1", status: "completed", updated_at: 200 }),
      mkRun({ id: "h-snoozed", workspace: "home", status: "completed", updated_at: 300, snoozed_until: 5000 }),
      mkRun({ id: "d1", workspace: "duet", status: "running", updated_at: 250 }),
      mkRun({ id: "d2", workspace: "duet", status: "completed", updated_at: 120 }),
    ];

    const homeHub = buildHomeHubData({
      runs,
      selectedWorkspace: "home",
      now: 1000,
    });
    // Waiting thread sorts first, side chat under h1 is not duplicated, snoozed is excluded
    expect(homeHub.wsRuns.map((r) => r.id)).toEqual(["h2", "h1"]);
    expect(homeHub.fallbackRuns).toEqual([]);
    expect(homeHub.wsActiveCounts).toEqual({ home: 2, duet: 2 });

    // Empty workspace falls back to Jump Back In from other workspaces
    const emptyHub = buildHomeHubData({
      runs,
      selectedWorkspace: "api",
      now: 1000,
    });
    expect(emptyHub.wsRuns).toEqual([]);
    expect(emptyHub.fallbackRuns.map((r) => r.id)).toEqual(["h2", "d1", "d2", "h1"]);
  });

  test("pickSmartKanbanColumn and listNonEmptyOtherColumns jump away from empty columns", () => {
    const visible = ["needs_you", "working", "queued", "ready"] as const;
    const byColumn = {
      needs_you: [],
      working: [{ id: "1" }, { id: "2" }],
      queued: [],
      ready: [{ id: "3" }],
    };
    expect(pickSmartKanbanColumn({ byColumn, visibleColumns: visible, activeCol: "needs_you" })).toBe(
      "working",
    );
    expect(pickSmartKanbanColumn({ byColumn, visibleColumns: visible, activeCol: "ready" })).toBe(
      "ready",
    );
    expect(
      listNonEmptyOtherColumns({ byColumn, visibleColumns: visible, activeCol: "needs_you" }),
    ).toEqual([
      { colId: "working", count: 2 },
      { colId: "ready", count: 1 },
    ]);
  });

  test("resolveSwipeRowGesture distinguishes left settle/close vs right approve/snooze vs vertical scroll", () => {
    expect(resolveSwipeRowGesture({ dx: -72, dy: 4, allowLeft: true, allowRight: true })).toBe("left");
    expect(resolveSwipeRowGesture({ dx: 70, dy: -6, allowLeft: true, allowRight: true })).toBe("right");
    expect(resolveSwipeRowGesture({ dx: -40, dy: 2, vx: -0.6, allowLeft: true, allowRight: true })).toBe("left");
    // Disabled direction or vertical scroll is ignored
    expect(resolveSwipeRowGesture({ dx: 80, dy: 0, allowLeft: true, allowRight: false })).toBe("none");
    expect(resolveSwipeRowGesture({ dx: -50, dy: 60, allowLeft: true, allowRight: true })).toBe("none");
  });

  test("resolveTerminalDrawerDrag expands, collapses, and dismisses based on state", () => {
    expect(resolveTerminalDrawerDrag({ dy: -44, expanded: false })).toBe("expand");
    expect(resolveTerminalDrawerDrag({ dy: 64, expanded: false })).toBe("dismiss");
    expect(resolveTerminalDrawerDrag({ dy: 12, expanded: false })).toBe("none");
    expect(resolveTerminalDrawerDrag({ dy: 48, expanded: true })).toBe("collapse");
    expect(resolveTerminalDrawerDrag({ dy: 150, expanded: true })).toBe("dismiss");
    expect(resolveTerminalDrawerDrag({ dy: 70, vy: 1.3, expanded: true })).toBe("dismiss");
  });

  test("resolveComposerFlick expands, collapses, and dismisses keyboard cleanly", () => {
    expect(
      resolveComposerFlick({ dx: 2, dy: -34, expanded: false, keyboardVisible: true }),
    ).toBe("expand");
    expect(
      resolveComposerFlick({ dx: 0, dy: 34, expanded: true, keyboardVisible: true }),
    ).toBe("collapse");
    expect(
      resolveComposerFlick({ dx: 0, dy: 34, expanded: false, keyboardVisible: true }),
    ).toBe("dismiss_keyboard");
    expect(
      resolveComposerFlick({ dx: 0, dy: 34, expanded: false, keyboardVisible: false }),
    ).toBe("none");
    expect(
      resolveComposerFlick({ dx: 40, dy: -20, expanded: false, keyboardVisible: true }),
    ).toBe("none");
  });

  test("recordNavHistory and resolvePingPongTarget bounce across threads, panes, and workspaces", () => {
    const r1 = mkRun({ id: "r1", workspace: "home" });
    const r2 = mkRun({ id: "r2", workspace: "duet" });
    const settled = mkRun({ id: "r3", workspace: "duet", archived: true });
    const panes: Record<string, WorkspacePaneItem[]> = {
      duet: [{ id: "p1", kind: "diff", workspace: "duet", title: "Diff · duet" }],
    };

    let hist = recordNavHistory([], { kind: "run", runId: "r1" });
    hist = recordNavHistory(hist, { kind: "run", runId: "r3" });
    hist = recordNavHistory(hist, { kind: "pane", paneId: "p1", workspace: "duet" });
    hist = recordNavHistory(hist, { kind: "run", runId: "r2" });

    // From r2, ping-pong jumps to diff pane p1
    expect(
      resolvePingPongTarget({
        history: hist,
        current: { kind: "run", runId: "r2" },
        runs: [r1, r2, settled],
        workspacePanesByWs: panes,
      }),
    ).toEqual({ kind: "pane", paneId: "p1", workspace: "duet" });

    // If pane p1 is closed and r3 is settled, ping-pong skips both and lands on r1
    expect(
      resolvePingPongTarget({
        history: hist,
        current: { kind: "run", runId: "r2" },
        runs: [r1, r2, settled],
        workspacePanesByWs: { duet: [] },
      }),
    ).toEqual({ kind: "run", runId: "r1" });
  });
});
