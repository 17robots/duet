import { describe, expect, test } from "bun:test";
import {
  DEFAULT_TERMINAL_DRAWER_HEIGHT,
  MIN_TERMINAL_DRAWER_HEIGHT,
  addSplitToTab,
  addTabGroup,
  clampDrawerHeight,
  clampSplitRatio,
  closeSplitInTab,
  closeTabGroup,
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
  test("clamps drawer height and split ratios safely", () => {
    expect(clampDrawerHeight(40, 800)).toBe(MIN_TERMINAL_DRAWER_HEIGHT);
    expect(clampDrawerHeight(900, 800)).toBe(Math.floor(800 * 0.72));
    expect(clampDrawerHeight(Number.NaN, 800)).toBe(DEFAULT_TERMINAL_DRAWER_HEIGHT);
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
});
