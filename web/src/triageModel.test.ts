import { describe, expect, test } from "bun:test";
import {
  classifyRunState,
  filterItemsByScope,
  isItemActiveThread,
  isItemWaitingThread,
  isRunSettled,
  wsDigitForIndex,
  type TriageNavItemLike,
} from "./triageModel";

describe("triageModel", () => {
  test("classifyRunState maps statuses accurately", () => {
    expect(classifyRunState({ status: "waiting_approval" }, undefined, false)).toBe("input");
    expect(classifyRunState({ status: "waiting_input" }, undefined, false)).toBe("input");
    expect(classifyRunState({ status: "rate_limited" }, undefined, false)).toBe("limited");
    expect(classifyRunState({ status: "failed" }, undefined, false)).toBe("failed");
    expect(classifyRunState({ status: "completed" }, "running", false)).toBe("working");
    expect(classifyRunState({ status: "completed", woke_from_snooze: true }, undefined, false)).toBe("woke");
    expect(classifyRunState({ status: "completed" }, undefined, true)).toBe("done");
  });

  test("isItemActiveThread & isItemWaitingThread filter non-thread panes out", () => {
    const term: TriageNavItemLike = { kind: "term", state: "working", unread: false };
    const working: TriageNavItemLike = { kind: "chat", state: "working", unread: false };
    const input: TriageNavItemLike = { kind: "chat", state: "input", unread: false };
    const unreadDone: TriageNavItemLike = { kind: "side", state: "done", unread: true };
    const readDone: TriageNavItemLike = { kind: "chat", state: "done", unread: false };

    expect(isItemActiveThread(term)).toBe(false);
    expect(isItemActiveThread(working)).toBe(true);
    expect(isItemActiveThread(unreadDone)).toBe(true);
    expect(isItemActiveThread(readDone)).toBe(false);

    expect(isItemWaitingThread(working)).toBe(false);
    expect(isItemWaitingThread(input)).toBe(true);
    expect(isItemWaitingThread(unreadDone)).toBe(true);
    expect(isItemWaitingThread(readDone)).toBe(false);

    const all = [term, working, input, unreadDone, readDone];
    expect(filterItemsByScope(all, "all").length).toBe(5);
    expect(filterItemsByScope(all, "active").length).toBe(3);
    expect(filterItemsByScope(all, "waiting").length).toBe(2);
  });

  test("wsDigitForIndex respects Home-first 0..9 mapping", () => {
    expect(wsDigitForIndex(0, true)).toBe(0);
    expect(wsDigitForIndex(9, true)).toBe(9);
    expect(wsDigitForIndex(10, true)).toBeNull();
    expect(wsDigitForIndex(0, false)).toBe(1);
    expect(wsDigitForIndex(8, false)).toBe(9);
    expect(wsDigitForIndex(9, false)).toBeNull();
  });

  test("isRunSettled unifies archived and settled_at consistently", () => {
    expect(isRunSettled({ archived: false, settled_at: 0 })).toBe(false);
    expect(isRunSettled({ archived: false, settled_at: undefined })).toBe(false);
    expect(isRunSettled({ archived: true, settled_at: 0 })).toBe(true);
    expect(isRunSettled({ archived: false, settled_at: 1_700_000_000_000 })).toBe(true);
    expect(isRunSettled({ archived: true, settled_at: 1_700_000_000_000 })).toBe(true);
    // Restored run clears both archived and settled_at
    expect(isRunSettled({ archived: false, settled_at: 0 })).toBe(false);
  });
});
