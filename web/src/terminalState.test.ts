import { describe, expect, test } from "bun:test";
import {
  addSplitToTab,
  addTabGroup,
  clampSplitRatio,
  closeSplitInTab,
  closeTabGroup,
  collectSurfaceTerminalIds,
  formatTabLabel,
  makeTabGroup,
  markTerminalExitedInState,
  pruneDeadTerminals,
  replaceTerminalInState,
  shortCwdTail,
  type TerminalSurfaceState,
} from "./terminalState";
import type { TerminalInfo } from "./types";

function makeTerm(id: string, shell = "/bin/zsh", cwd = "/home/user/17robots/duet"): TerminalInfo {
  return { id, shell, cwd, exited: false };
}

describe("terminalState", () => {
  test("clamps split ratios safely", () => {
    expect(clampSplitRatio(0.05)).toBe(0.2);
    expect(clampSplitRatio(0.95)).toBe(0.8);
    expect(clampSplitRatio(0.4567)).toBe(0.457);
  });

  test("formats calm tab labels and cwd tails", () => {
    const tab = makeTabGroup(makeTerm("t1", "/usr/bin/fish"));
    expect(formatTabLabel(tab, 0)).toBe("fish");
    const splitTab = { ...tab, splits: [...tab.splits, { info: makeTerm("t2"), exited: false }] };
    expect(formatTabLabel(splitTab, 0)).toBe("fish · 2");
    expect(shortCwdTail("/home/mdray/17robots/duet")).toBe("17robots/duet");
    expect(shortCwdTail("/")).toBe("/");
  });

  test("adds, splits, closes, marks exited, replaces, and prunes tabs cleanly", () => {
    const t1 = makeTerm("t1");
    const t2 = makeTerm("t2", "/bin/bash");
    const t3 = makeTerm("t3", "/bin/zsh");

    let state: TerminalSurfaceState = { tabs: [makeTabGroup(t1)], activeTabId: "tab-t1" };
    state = addTabGroup(state, t2);
    expect(state.tabs).toHaveLength(2);
    expect(state.activeTabId).toBe("tab-t2");

    state = addSplitToTab(state, "tab-t2", t3, "right");
    expect(state.tabs[1].splits).toHaveLength(2);
    expect(state.tabs[1].activeSplitId).toBe("t3");

    state = markTerminalExitedInState(state, "t3");
    expect(state.tabs[1].splits[1].exited).toBe(true);

    const closedSplit = closeSplitInTab(state, "tab-t2", "t3");
    expect(closedSplit.tabRemoved).toBe(false);
    expect(closedSplit.closedTermIds).toEqual(["t3"]);
    expect(closedSplit.next.tabs[1].activeSplitId).toBe("t2");

    const t4 = makeTerm("t4");
    const replaced = replaceTerminalInState(closedSplit.next, "t2", t4);
    expect(replaced.tabs[1].splits[0].info.id).toBe("t4");
    expect(replaced.tabs[1].activeSplitId).toBe("t4");

    const closedTab = closeTabGroup(replaced, "tab-t2");
    expect(closedTab.closedTermIds).toEqual(["t4"]);
    expect(closedTab.next.tabs).toHaveLength(1);
    expect(closedTab.next.activeTabId).toBe("tab-t1");

    const pruned = pruneDeadTerminals(replaced, new Set(["t4"]));
    expect(pruned.tabs).toHaveLength(1);
    expect(pruned.activeTabId).toBe("tab-t2");
  });

  test("closing last split empties surface state so column auto-closes on shell exit", () => {
    const t1 = makeTerm("term-exit-t1");
    const state: TerminalSurfaceState = { tabs: [makeTabGroup(t1)], activeTabId: "tab-term-exit-t1" };
    const closed = closeSplitInTab(state, "tab-term-exit-t1", "term-exit-t1");
    expect(closed.tabRemoved).toBe(true);
    expect(closed.closedTermIds).toEqual(["term-exit-t1"]);
    expect(closed.next.tabs).toHaveLength(0);
    expect(closed.next.activeTabId).toBe("");
    expect(collectSurfaceTerminalIds(closed.next)).toEqual([]);
  });

  test("collectSurfaceTerminalIds returns all primary, split, and restarted terminal IDs", () => {
    expect(collectSurfaceTerminalIds(undefined)).toEqual([]);
    const t1 = makeTerm("term-1");
    const t2 = makeTerm("term-2");
    const t3 = makeTerm("term-3");
    const t1Restarted = makeTerm("term-1-restarted");

    let state: TerminalSurfaceState = { tabs: [makeTabGroup(t1)], activeTabId: "tab-term-1" };
    state = addTabGroup(state, t2);
    state = addSplitToTab(state, "tab-term-2", t3, "right");
    state = replaceTerminalInState(state, "term-1", t1Restarted);

    expect(collectSurfaceTerminalIds(state)).toEqual(["term-1-restarted", "term-2", "term-3"]);
  });
});
