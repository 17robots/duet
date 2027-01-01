import { describe, expect, test } from "bun:test";
import { normalizeWorkspaceSlug } from "@duet/core/triage";
import { HOME_WS } from "./stripState";
import {
  applyConsumeOrExpelWindow,
  applyConsumeRightColumn,
  applyExpelPane,
  applyMoveColumn,
  applyMovePaneInColumn,
  applyMoveWorkspaceOrder,
  applyMoveWorkspaceTo,
  applyReorderColumnByDrop,
  applyToggleColumnTabbed,
  type ColumnsByWs,
} from "./stripLayoutOps";

describe("stripLayoutOps", () => {
  test("applyMoveWorkspaceOrder keeps Home pinned at index 0", () => {
    const ws = [HOME_WS, "alpha", "beta", "gamma"];
    expect(applyMoveWorkspaceOrder(ws, HOME_WS, 1)).toEqual(ws);
    expect(applyMoveWorkspaceOrder(ws, "alpha", -1)).toEqual(ws);
    expect(applyMoveWorkspaceOrder(ws, "alpha", 1)).toEqual([HOME_WS, "beta", "alpha", "gamma"]);
    expect(applyMoveWorkspaceOrder(ws, "gamma", -1)).toEqual([HOME_WS, "alpha", "gamma", "beta"]);
    expect(applyMoveWorkspaceOrder(ws, "gamma", 1)).toEqual(ws);
  });

  test("applyMoveWorkspaceTo reorders non-Home workspaces before/after target", () => {
    const ws = [HOME_WS, "alpha", "beta", "gamma"];
    expect(applyMoveWorkspaceTo(ws, HOME_WS, "beta", "after")).toEqual(ws);
    expect(applyMoveWorkspaceTo(ws, "gamma", "alpha", "before")).toEqual([HOME_WS, "gamma", "alpha", "beta"]);
    expect(applyMoveWorkspaceTo(ws, "alpha", "gamma", "after")).toEqual([HOME_WS, "beta", "gamma", "alpha"]);
    expect(applyMoveWorkspaceTo(ws, "gamma", HOME_WS, "before")).toEqual([HOME_WS, "gamma", "alpha", "beta"]);
  });

  test("applyMoveColumn & applyReorderColumnByDrop reorder columns cleanly", () => {
    const init: ColumnsByWs = {
      main: [
        { id: "c1", runIds: ["r1"], activePane: 0, width: "half" },
        { id: "c2", runIds: ["r2"], activePane: 0, width: "half" },
        { id: "c3", runIds: ["r3"], activePane: 0, width: "half" },
      ],
    };
    const moved = applyMoveColumn(init, "main", "c1", 1);
    expect(moved.main.map((c) => c.id)).toEqual(["c2", "c1", "c3"]);
    const reordered = applyReorderColumnByDrop(moved, "main", "c3", "c2");
    expect(reordered.main.map((c) => c.id)).toEqual(["c3", "c2", "c1"]);
  });

  test("applyConsumeOrExpelWindow stacks single column and expels from multi-pane column", () => {
    let seq = 1;
    const mk = () => `new-${seq++}`;
    const init: ColumnsByWs = {
      main: [
        { id: "c1", runIds: ["r1"], activePane: 0, width: "half" },
        { id: "c2", runIds: ["r2"], activePane: 0, width: "wide" },
      ],
    };
    const consumed = applyConsumeOrExpelWindow(init, "main", "c2", -1, mk);
    expect(consumed.next.main.length).toBe(1);
    expect(consumed.next.main[0].runIds).toEqual(["r1", "r2"]);
    expect(consumed.focusColId).toBe("c1");
    expect(consumed.focusPaneIdx).toBe(1);

    const movedPane = applyMovePaneInColumn(consumed.next, "main", "c1", -1);
    expect(movedPane.main[0].runIds).toEqual(["r2", "r1"]);
    expect(movedPane.main[0].activePane).toBe(0);

    const tabbed = applyToggleColumnTabbed(movedPane, "main", "c1");
    expect(tabbed.main[0].tabbed).toBe(true);

    const expelled = applyConsumeOrExpelWindow(tabbed, "main", "c1", 1, mk);
    expect(expelled.next.main.length).toBe(2);
    expect(expelled.next.main[0].runIds).toEqual(["r1"]);
    expect(expelled.next.main[1].runIds).toEqual(["r2"]);
    expect(expelled.focusColId).toBe("new-1");
  });

  test("applyConsumeRightColumn & applyExpelPane maintain invariants", () => {
    const init: ColumnsByWs = {
      main: [
        { id: "c1", runIds: ["r1"], activePane: 0, width: "half" },
        { id: "c2", runIds: ["r2", "r3"], activePane: 0, width: "half" },
      ],
    };
    const step1 = applyConsumeRightColumn(init, "main", "c1");
    expect(step1.main[0].runIds).toEqual(["r1", "r2"]);
    expect(step1.main[1].runIds).toEqual(["r3"]);

    const step2 = applyExpelPane(step1, "main", "c1", "r2", "c-exp", "half");
    expect(step2.main.map((c) => c.id)).toEqual(["c1", "c-exp", "c2"]);
    expect(step2.main[1].runIds).toEqual(["r2"]);
  });

  test("normalizeWorkspaceSlug strips invalid characters and caps length", () => {
    expect(normalizeWorkspaceSlug("  My Cool App!! ")).toBe("my-cool-app");
    expect(normalizeWorkspaceSlug("duet_v2.1")).toBe("duet_v2.1");
    expect(normalizeWorkspaceSlug("---")).toBe("");
  });
});
