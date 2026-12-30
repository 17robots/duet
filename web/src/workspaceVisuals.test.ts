import { describe, expect, test } from "bun:test";
import {
  createSidebarShiftGuard,
  workspaceColorFor,
  workspaceMonogramText,
} from "./workspaceVisualsLogic";

describe("workspaceVisuals", () => {
  test("computes crisp monograms from workspace names", () => {
    expect(workspaceMonogramText("duet")).toBe("DU");
    expect(workspaceMonogramText("obsidian-vaults")).toBe("OV");
    expect(workspaceMonogramText("aoc_dyn")).toBe("AD");
    expect(workspaceMonogramText("myApp")).toBe("MA");
    expect(workspaceMonogramText("x")).toBe("X");
  });

  test("assigns deterministic colors per workspace name", () => {
    expect(workspaceColorFor("duet")).toEqual(workspaceColorFor("DUET"));
    expect(workspaceColorFor("duet").fg.startsWith("#")).toBe(true);
  });

  test("sidebar shift-guard suppresses clicks on unexpectedly shifted rows", () => {
    const guard = createSidebarShiftGuard({ ownInputWindowMs: 400, blockWindowMs: 500 });
    guard.recordPositions(new Map([["a", 100], ["b", 132]]), 1000);
    // Background insert pushes row b down by 32px without user input
    guard.recordPositions(new Map([["x", 100], ["a", 132], ["b", 164]]), 2000);
    expect(guard.shouldIgnoreClick("b", 2150)).toBe(true);
    expect(guard.shouldIgnoreClick("b", 2600)).toBe(false);
    // User-initiated input allows immediate click even after shift
    guard.noteUserInput(3000);
    guard.recordPositions(new Map([["a", 100], ["b", 132]]), 3100);
    expect(guard.shouldIgnoreClick("b", 3150)).toBe(false);
  });
});
