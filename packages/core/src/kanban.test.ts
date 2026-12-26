import { describe, expect, test } from "bun:test";
import {
  buildKanbanBoard,
  classifyRunKanbanColumn,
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
});
