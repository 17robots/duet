import { describe, expect, test } from "bun:test";
import {
  buildKanbanBoard,
  classifyRunKanbanColumn,
  getKanbanSearchSuggestions,
  pickDefaultKanbanColumn,
  type KanbanColumnId,
} from "./kanban";
import type { RunRecord } from "./types";

function mkRun(overrides: Partial<RunRecord> & { id: string }): RunRecord {
  return {
    id: overrides.id,
    workspace: "home",
    workflow_name: "quick",
    status: "completed",
    prompt: "Fix bug",
    title: "Fix bug",
    created_at: 1000,
    updated_at: 2000,
    ...overrides,
  };
}

describe("@duet/core kanban", () => {
  test("classifies runs across all 5 kanban columns including snoozed & unread", () => {
    const now = 10_000;
    expect(classifyRunKanbanColumn(mkRun({ id: "r1", status: "running" }), undefined, false, now)).toBe("working");
    expect(classifyRunKanbanColumn(mkRun({ id: "r2", status: "waiting_approval" }), undefined, false, now)).toBe("needs_you");
    expect(classifyRunKanbanColumn(mkRun({ id: "r3", status: "completed" }), undefined, true, now)).toBe("needs_you");
    expect(classifyRunKanbanColumn(mkRun({ id: "r4", status: "completed" }), undefined, false, now)).toBe("ready");
    expect(classifyRunKanbanColumn(mkRun({ id: "r5", snoozed_until: now + 60_000 }), undefined, false, now)).toBe("queued");
    expect(classifyRunKanbanColumn(mkRun({ id: "r6", archived: true }), undefined, false, now)).toBe("done");
  });

  test("accepts Record<string, boolean> unreadRunIds (mobile style) and nests subagents & side chats", () => {
    const parent = mkRun({ id: "p1", workspace: "duet", title: "Ship mobile kanban", status: "running" });
    const sub = mkRun({
      id: "s1",
      workspace: "duet",
      title: "Worker check",
      status: "running",
      thread_kind: "subagent",
      parent_run_id: "p1",
      role: "Reviewer",
    });
    const side = mkRun({
      id: "side1",
      workspace: "duet",
      title: "Quick question",
      status: "completed",
      thread_kind: "side",
      parent_run_id: "p1",
    });
    const unreadRun = mkRun({ id: "u1", workspace: "home", title: "Unread done", status: "completed" });

    const snap = buildKanbanBoard({
      runs: [parent, sub, side, unreadRun],
      unreadRunIds: { u1: true },
      showDone: false,
      nowMs: 5000,
    });

    expect(snap.byColumn.working.map((c) => c.id)).toEqual(["p1"]);
    expect(snap.byColumn.working[0].subItems.map((s) => `${s.kind}:${s.id}`)).toEqual([
      "subagent:s1",
      "side:side1",
    ]);
    expect(snap.byColumn.needs_you.map((c) => c.id)).toEqual(["u1"]);
  });

  test("pickDefaultKanbanColumn prioritizes needs_you > working > queued > ready", () => {
    const snap = buildKanbanBoard({
      runs: [
        mkRun({ id: "r1", status: "running" }),
        mkRun({ id: "r2", status: "completed" }),
      ],
      unreadRunIds: {},
    });
    const cols: KanbanColumnId[] = ["needs_you", "working", "queued", "ready"];
    expect(pickDefaultKanbanColumn(snap, cols)).toBe("working");

    const snapNeeds = buildKanbanBoard({
      runs: [
        mkRun({ id: "r1", status: "running" }),
        mkRun({ id: "r2", status: "waiting_approval" }),
      ],
      unreadRunIds: {},
    });
    expect(pickDefaultKanbanColumn(snapNeeds, cols)).toBe("needs_you");
  });

  test("getKanbanSearchSuggestions filters already-committed quick-suggestion tokens", () => {
    const base = getKanbanSearchSuggestions("", ["duet"], [], ["claude"]);
    expect(base.map((s) => s.id)).toContain("is:waiting");
    expect(base.map((s) => s.id)).toContain("is:working");
    expect(base.map((s) => s.id)).toContain("is:draft");

    const filtered = getKanbanSearchSuggestions(
      "",
      ["duet"],
      [
        { key: "is", value: "waiting", raw: "is:waiting" },
        { key: "is", value: "draft", raw: "is:draft" },
      ],
      ["claude"],
    );
    const ids = filtered.map((s) => s.id);
    expect(ids).not.toContain("is:waiting");
    expect(ids).not.toContain("is:draft");
    expect(ids).toContain("is:working");
  });

  test("nests attached PR companions on Home threads alongside diff/files companions", () => {
    const homeRun = mkRun({ id: "home-1", workspace: "home", title: "Review PR #42", status: "completed" });
    const doneSub = mkRun({
      id: "sub-done",
      workspace: "home",
      title: "Done helper",
      status: "completed",
      thread_kind: "subagent",
      parent_run_id: "home-1",
    });
    const snap = buildKanbanBoard({
      runs: [homeRun, doneSub],
      unreadRunIds: {},
      attachedCompanionsByParent: {
        "home-1": [
          { kind: "pr", id: "pr-42", label: "PR #42" },
          { kind: "diff", id: "diff-1", label: "diff · home" },
        ],
      },
      nowMs: 5000,
    });

    expect(snap.byColumn.ready.map((c) => c.id)).toEqual(["home-1"]);
    expect(snap.byColumn.ready[0].subItems.map((s) => `${s.kind}:${s.id}:${s.label}`)).toEqual([
      "diff:diff-1:diff · home",
      "pr:pr-42:PR #42",
      "subagent:sub-done:Done helper",
    ]);
    expect(snap.byColumn.ready[0].subItems[1].closable).toBe(true);
  });
});
