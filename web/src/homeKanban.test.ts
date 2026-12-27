import { describe, expect, test } from "bun:test";
import {
  buildKanbanBoard,
  classifyRunKanbanColumn,
  extractKanbanSearchTokens,
  formatWakeCountdown,
  getKanbanSearchSuggestions,
  moveBoardSelection,
  parseKanbanCommand,
  parseKanbanSearch,
  stepPeekRail,
  workspaceAccentIndex,
  type KanbanColumnId,
} from "./homeKanban";
import type { DraftState } from "./stripState";
import type { RunRecord } from "./types";

function makeRun(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: overrides.id ?? "run-1",
    workspace: overrides.workspace ?? "duet",
    workflow_name: "quick",
    status: "completed",
    prompt: "Fix bug",
    title: "Fix bug",
    cwd: ".",
    created_at: 1000,
    updated_at: 2000,
    finished_at: 0,
    error: "",
    archived: false,
    ...overrides,
  } as RunRecord;
}

function makeDraft(overrides: Partial<DraftState> = {}): DraftState {
  return {
    workflow: "quick",
    provider: "claude",
    model: "claude-sonnet",
    effort: "",
    mode: "default",
    useWorktree: false,
    prompt: "Refactor parser",
    tags: [],
    cwd: "",
    launching: false,
    workspace: "duet",
    queued: true,
    createdAt: 3000,
    ...overrides,
  };
}

describe("classifyRunKanbanColumn", () => {
  test("maps run lifecycle states into kanban columns", () => {
    const now = 10_000;
    expect(classifyRunKanbanColumn(makeRun({ status: "running" }), undefined, false, now)).toBe("working");
    expect(classifyRunKanbanColumn(makeRun({ status: "waiting_approval" }), undefined, false, now)).toBe("needs_you");
    expect(classifyRunKanbanColumn(makeRun({ status: "waiting_input" }), undefined, false, now)).toBe("needs_you");
    expect(classifyRunKanbanColumn(makeRun({ status: "failed" }), undefined, false, now)).toBe("needs_you");
    expect(classifyRunKanbanColumn(makeRun({ status: "rate_limited" }), undefined, false, now)).toBe("needs_you");
    expect(classifyRunKanbanColumn(makeRun({ status: "completed" }), undefined, true, now)).toBe("needs_you");
    expect(classifyRunKanbanColumn(makeRun({ status: "completed" }), undefined, false, now)).toBe("ready");
    expect(classifyRunKanbanColumn(makeRun({ status: "completed", archived: true }), undefined, false, now)).toBe("done");
    expect(classifyRunKanbanColumn(makeRun({ status: "completed", snoozed_until: now + 60_000 }), undefined, false, now)).toBe("queued");
  });

  test("prefers liveStatus over stale run.status", () => {
    expect(
      classifyRunKanbanColumn(makeRun({ status: "completed" }), "running", false, 10_000),
    ).toBe("working");
  });
});

describe("buildKanbanBoard", () => {
  test("groups drafts, snoozed runs, active runs, done runs, and nests subagents/side chats/companions", () => {
    const now = 50_000;
    const runs = [
      makeRun({ id: "run-unread", status: "completed", updated_at: 5000, workspace: "duet" }),
      makeRun({ id: "run-approve", status: "waiting_approval", updated_at: 4000, workspace: "dyn" }),
      makeRun({ id: "run-work", status: "running", updated_at: 6000, workspace: "duet" }),
      makeRun({ id: "run-ready", status: "completed", updated_at: 3000, workspace: "home" }),
      makeRun({ id: "run-snoozed", status: "completed", snoozed_until: now + 120_000, workspace: "dyn" }),
      makeRun({ id: "run-done", status: "completed", archived: true, updated_at: 7000, workspace: "duet" }),
      makeRun({
        id: "run-sub",
        status: "running",
        thread_kind: "subagent",
        parent_run_id: "run-work",
        role: "Auditor",
        title: "Check auth",
        workspace: "duet",
      }),
      makeRun({
        id: "run-side",
        status: "completed",
        thread_kind: "side",
        parent_run_id: "run-work",
        title: "JWT edge case",
        workspace: "duet",
      }),
    ];
    const drafts: Record<string, DraftState> = {
      "draft-1": makeDraft({ prompt: "Queue me for later", workspace: "duet", queued: true }),
      "draft-empty-strip": makeDraft({ prompt: "", queued: false, workspace: "duet" }),
    };

    const snap = buildKanbanBoard({
      runs,
      drafts,
      columnsByWs: {},
      unreadRunIds: new Set(["run-unread"]),
      liveStatusById: {},
      attachedCompanionsByParent: {
        "run-work": [{ kind: "term", id: "term-1", label: "zsh · /duet" }],
      },
      nowMs: now,
    });

    expect(snap.byColumn.queued.map((c) => c.id)).toEqual(["draft-1", "run-snoozed"]);
    expect(snap.byColumn.working.map((c) => c.id)).toEqual(["run-work"]);
    expect(snap.byColumn.working[0].subItems.map((s) => `${s.kind}:${s.id}`)).toEqual([
      "subagent:run-sub",
      "side:run-side",
      "term:term-1",
    ]);
    expect(snap.byColumn.needs_you.map((c) => c.id)).toEqual(["run-approve", "run-unread"]);
    expect(snap.byColumn.ready.map((c) => c.id)).toEqual(["run-ready"]);
    expect(snap.byColumn.done.map((c) => c.id)).toEqual(["run-done"]);
  });

  test("attaches PR companions to Home thread cards and steps peek rail onto them", () => {
    const snap = buildKanbanBoard({
      runs: [makeRun({ id: "home-pr", workspace: "home", status: "completed", updated_at: 4000 })],
      drafts: {},
      columnsByWs: {},
      unreadRunIds: new Set(),
      liveStatusById: {},
      attachedCompanionsByParent: {
        "home-pr": [{ kind: "pr", id: "pr-1", label: "PR #99" }],
      },
      nowMs: 10_000,
    });

    const card = snap.byColumn.ready[0];
    expect(card.id).toBe("home-pr");
    expect(card.subItems).toHaveLength(1);
    expect(card.subItems[0].kind).toBe("pr");
    expect(card.subItems[0].label).toBe("PR #99");

    const stepRight = stepPeekRail(card.subItems, "parent", null, "right");
    expect(stepRight?.focusSlot).toBe("companion");
    expect(stepRight?.companion?.kind).toBe("pr");
    expect(stepRight?.companion?.id).toBe("pr-1");
  });

  test("anchors an unread card in needs_you while peeked so reading it does not yank it away", () => {
    const snap = buildKanbanBoard({
      runs: [makeRun({ id: "run-1", status: "completed" })],
      drafts: {},
      columnsByWs: {},
      unreadRunIds: new Set(),
      liveStatusById: {},
      pinnedPeekCard: { id: "run-1", column: "needs_you" },
    });

    expect(snap.byColumn.needs_you.map((c) => c.id)).toEqual(["run-1"]);
    expect(snap.byColumn.needs_you[0].naturalColumn).toBe("ready");
    expect(snap.byColumn.ready).toEqual([]);
  });

  test("lets a peeked card still auto-move when it transitions to working", () => {
    const snap = buildKanbanBoard({
      runs: [makeRun({ id: "run-1", status: "running" })],
      drafts: {},
      columnsByWs: {},
      unreadRunIds: new Set(),
      liveStatusById: { "run-1": "running" },
      pinnedPeekCard: { id: "run-1", column: "needs_you" },
    });

    expect(snap.byColumn.working.map((c) => c.id)).toEqual(["run-1"]);
    expect(snap.byColumn.needs_you).toEqual([]);
  });

  test("supports Discord-style in:/is:/by: search tokens alongside free text", () => {
    const snap = buildKanbanBoard({
      runs: [
        makeRun({ id: "run-a", workspace: "duet", title: "Kanban view", status: "running" }),
        makeRun({ id: "run-b", workspace: "dyn", title: "LLVM backend", status: "waiting_approval" }),
      ],
      drafts: {
        "draft-c": makeDraft({ workspace: "duet", prompt: "Kanban polish", provider: "codex" }),
      },
      columnsByWs: {},
      unreadRunIds: new Set(),
      liveStatusById: {},
      searchQuery: "in:duet is:draft kanban",
    });

    expect(snap.visibleCount).toBe(1);
    expect(snap.byColumn.queued.map((c) => c.id)).toEqual(["draft-c"]);
  });
});

describe("structured search & colon commands", () => {
  test("extracts committed tokens and generates contextual suggestions", () => {
    const ex = extractKanbanSearchTokens("in:duet is:waiting auth");
    expect(ex.tokens.map((t) => t.raw)).toEqual(["in:duet", "is:waiting"]);
    expect(ex.remainingText).toBe("auth");

    const parsed = parseKanbanSearch(ex.remainingText, ex.tokens);
    expect(parsed.workspaces).toEqual(["duet"]);
    expect(parsed.states).toEqual(["waiting"]);
    expect(parsed.text).toBe("auth");

    const wsSugs = getKanbanSearchSuggestions("in:du", ["home", "duet", "dyn"]);
    expect(wsSugs.map((s) => s.label)).toEqual(["in:duet"]);

    const stSugs = getKanbanSearchSuggestions("is:wait", ["home", "duet"]);
    expect(stSugs[0]?.label).toBe("is:waiting");
  });

  test("parses colon commands cleanly", () => {
    const cands = [
      { ws: "home", label: "Home", rowNumber: 0, digit: 0, itemCount: 1 },
      { ws: "duet", label: "duet", rowNumber: 1, digit: 1, itemCount: 2 },
      { ws: "dyn", label: "dyn", rowNumber: 2, digit: 2, itemCount: 1 },
    ];
    expect(parseKanbanCommand("q", cands).kind).toBe("strip");
    expect(parseKanbanCommand("strip", cands).kind).toBe("strip");
    expect(parseKanbanCommand("lanes", cands).kind).toBe("toggle_lanes");
    expect(parseKanbanCommand("done", cands).kind).toBe("toggle_done");
    expect(parseKanbanCommand("all", cands).kind).toBe("clear_filters");

    const newCmd = parseKanbanCommand("n duet", cands);
    expect(newCmd.kind).toBe("new_draft");
    if (newCmd.kind === "new_draft") {
      expect(newCmd.matches[0]?.ws).toBe("duet");
    }

    const gotoCmd = parseKanbanCommand("2", cands);
    expect(gotoCmd.kind).toBe("goto_ws");
    if (gotoCmd.kind === "goto_ws") {
      expect(gotoCmd.matches[0]?.ws).toBe("dyn");
    }
  });
});

describe("peek rail stepping & board selection", () => {
  test("steps left and right across parent and sub-items", () => {
    const subs = [
      { kind: "side" as const, id: "s1", parentId: "p1", label: "Side", status: "done", tone: "ok" as const, isLive: false, unread: false, closable: false },
      { kind: "term" as const, id: "t1", parentId: "p1", label: "zsh", status: "term", tone: "accent" as const, isLive: true, unread: false, closable: true },
    ];
    const r1 = stepPeekRail(subs, "parent", null, "right");
    expect(r1?.focusSlot).toBe("companion");
    expect(r1?.companion?.id).toBe("s1");

    const r2 = stepPeekRail(subs, "companion", "s1", "right");
    expect(r2?.focusSlot).toBe("companion");
    expect(r2?.companion?.id).toBe("t1");

    const l1 = stepPeekRail(subs, "companion", "t1", "left");
    expect(l1?.focusSlot).toBe("companion");
    expect(l1?.companion?.id).toBe("s1");

    const l2 = stepPeekRail(subs, "companion", "s1", "left");
    expect(l2?.focusSlot).toBe("parent");
    expect(l2?.companion?.id).toBe("s1");
  });

  test("moves smoothly across columns and rows", () => {
    const snap = buildKanbanBoard({
      runs: [
        makeRun({ id: "w1", status: "running", updated_at: 200 }),
        makeRun({ id: "w2", status: "running", updated_at: 100 }),
        makeRun({ id: "r1", status: "completed", updated_at: 100 }),
      ],
      drafts: {},
      columnsByWs: {},
      unreadRunIds: new Set(),
      liveStatusById: {},
    });
    const cols: KanbanColumnId[] = ["queued", "working", "needs_you", "ready", "done"];
    expect(moveBoardSelection(snap.byColumn, cols, null, "down")).toBe("w1");
    expect(moveBoardSelection(snap.byColumn, cols, "w1", "down")).toBe("w2");
    expect(moveBoardSelection(snap.byColumn, cols, "w2", "right")).toBe("r1");
    expect(moveBoardSelection(snap.byColumn, cols, "r1", "left")).toBe("w1");
  });

  test("treats each category column as its own independent vertical list and remembers per-column cursor", () => {
    const snap = buildKanbanBoard({
      runs: [
        makeRun({ id: "w1", status: "running", updated_at: 300 }),
        makeRun({ id: "w2", status: "running", updated_at: 200 }),
        makeRun({ id: "w3", status: "running", updated_at: 100 }),
        makeRun({ id: "r1", status: "completed", updated_at: 300 }),
        makeRun({ id: "r2", status: "completed", updated_at: 200 }),
        makeRun({ id: "r3", status: "completed", updated_at: 100 }),
        makeRun({ id: "d1", status: "completed", archived: true, updated_at: 200 }),
        makeRun({ id: "d2", status: "completed", archived: true, updated_at: 100 }),
      ],
      drafts: {},
      columnsByWs: {},
      unreadRunIds: new Set(),
      liveStatusById: {},
      showDone: true,
    });
    const cols: KanbanColumnId[] = ["queued", "working", "needs_you", "ready", "done"];
    const remembered: Partial<Record<KanbanColumnId, string>> = {};

    // Move down inside Working to w3 (index 2)
    let cur = moveBoardSelection(snap.byColumn, cols, null, "down", { rememberedByColumn: remembered });
    expect(cur).toBe("w1");
    cur = moveBoardSelection(snap.byColumn, cols, cur, "down", { rememberedByColumn: remembered });
    cur = moveBoardSelection(snap.byColumn, cols, cur, "down", { rememberedByColumn: remembered });
    expect(cur).toBe("w3");
    remembered.working = cur!;

    // Shifting right into unvisited Ready lands on Ready's top card (r1), not index 2 (r3)
    cur = moveBoardSelection(snap.byColumn, cols, cur, "right", { rememberedByColumn: remembered });
    expect(cur).toBe("r1");

    // Move down inside Ready to r2 and remember it
    cur = moveBoardSelection(snap.byColumn, cols, cur, "down", { rememberedByColumn: remembered });
    expect(cur).toBe("r2");
    remembered.ready = cur!;

    // Shift left back to Working -> restores Working's remembered card (w3)
    cur = moveBoardSelection(snap.byColumn, cols, cur, "left", { rememberedByColumn: remembered });
    expect(cur).toBe("w3");

    // Pressing left at leftmost non-empty column stays on w3 (doesn't jump to top)
    cur = moveBoardSelection(snap.byColumn, cols, cur, "left", { rememberedByColumn: remembered });
    expect(cur).toBe("w3");

    // Shift right back to Ready -> restores Ready's remembered card (r2)
    cur = moveBoardSelection(snap.byColumn, cols, cur, "right", { rememberedByColumn: remembered });
    expect(cur).toBe("r2");

    // Shift right to Done -> lands at Done's top card (d1)
    cur = moveBoardSelection(snap.byColumn, cols, cur, "right", { rememberedByColumn: remembered });
    expect(cur).toBe("d1");
  });

  test("follows visual swimlane order for j/k and stays on the same workspace row for h/l in Lanes mode", () => {
    const snap = buildKanbanBoard({
      runs: [
        // Timestamps intentionally interleaved across workspaces
        makeRun({ id: "w-beta", workspace: "beta", status: "running", updated_at: 500 }),
        makeRun({ id: "w-alpha-1", workspace: "alpha", status: "running", updated_at: 400 }),
        makeRun({ id: "w-alpha-2", workspace: "alpha", status: "running", updated_at: 200 }),
        makeRun({ id: "r-alpha", workspace: "alpha", status: "completed", updated_at: 100 }),
        makeRun({ id: "r-beta", workspace: "beta", status: "completed", updated_at: 300 }),
      ],
      drafts: {},
      columnsByWs: {},
      unreadRunIds: new Set(),
      liveStatusById: {},
      showDone: false,
    });
    const cols: KanbanColumnId[] = ["queued", "working", "needs_you", "ready"];
    const lanes = ["alpha", "beta"];

    // Visual order in Working column is alpha lane first (w-alpha-1, w-alpha-2), then beta lane (w-beta)
    let cur = moveBoardSelection(snap.byColumn, cols, null, "down", { swimlaneWorkspaces: lanes });
    expect(cur).toBe("w-alpha-1");
    cur = moveBoardSelection(snap.byColumn, cols, cur, "down", { swimlaneWorkspaces: lanes });
    expect(cur).toBe("w-alpha-2");
    cur = moveBoardSelection(snap.byColumn, cols, cur, "down", { swimlaneWorkspaces: lanes });
    expect(cur).toBe("w-beta");

    // Shifting right from beta lane lands on beta lane in Ready (r-beta)
    cur = moveBoardSelection(snap.byColumn, cols, cur, "right", { swimlaneWorkspaces: lanes });
    expect(cur).toBe("r-beta");

    // Moving up in Ready moves to alpha lane (r-alpha)
    cur = moveBoardSelection(snap.byColumn, cols, cur, "up", { swimlaneWorkspaces: lanes });
    expect(cur).toBe("r-alpha");

    // Shifting left from alpha lane lands in alpha lane in Working (w-alpha-1)
    cur = moveBoardSelection(snap.byColumn, cols, cur, "left", { swimlaneWorkspaces: lanes });
    expect(cur).toBe("w-alpha-1");
  });
});

describe("helpers", () => {
  test("formats wake countdowns and deterministic workspace accent indices", () => {
    expect(formatWakeCountdown(10_000 + 30_000, 10_000)).toBe("<1m");
    expect(formatWakeCountdown(10_000 + 45 * 60_000, 10_000)).toBe("45m");
    expect(formatWakeCountdown(10_000 + 90 * 60_000, 10_000)).toBe("1h 30m");
    expect(workspaceAccentIndex("home")).toBe(0);
    expect(workspaceAccentIndex("duet")).toBe(workspaceAccentIndex("duet"));
    expect(workspaceAccentIndex("duet")).toBeGreaterThanOrEqual(1);
    expect(workspaceAccentIndex("duet")).toBeLessThanOrEqual(6);
  });
});
