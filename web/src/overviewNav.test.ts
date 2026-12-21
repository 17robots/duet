import { describe, expect, test } from "bun:test";
import {
  type OverviewTileBox,
  groupOverviewVisualRows,
  resolveOverviewEscapeAction,
  stepOverviewSelection,
} from "./overviewNav";

function box(key: string, ws: string, left: number, top: number, w = 220, h = 56): OverviewTileBox {
  return { key, ws, left, right: left + w, top, bottom: top + h };
}

describe("overviewNav 2D spatial navigation", () => {
  const layout: OverviewTileBox[] = [
    // Workspace A, visual row 0 (3 cards)
    box("a1", "ws-a", 0, 0),
    box("a2", "ws-a", 228, 0),
    box("a3", "ws-a", 456, 0),
    // Workspace A, wrapped visual row 1 (2 cards)
    box("a4", "ws-a", 0, 64),
    box("a5", "ws-a", 228, 64),
    // Workspace B, visual row 2 (1 card — shorter shelf)
    box("b1", "ws-b", 0, 148),
    // Workspace C, visual row 3 (3 cards)
    box("c1", "ws-c", 0, 232),
    box("c2", "ws-c", 228, 232),
    box("c3", "ws-c", 456, 232),
  ];

  test("groups wrapped cards and separate workspaces into distinct visual rows", () => {
    const rows = groupOverviewVisualRows(layout);
    expect(rows.map((r) => r.map((t) => t.key))).toEqual([
      ["a1", "a2", "a3"],
      ["a4", "a5"],
      ["b1"],
      ["c1", "c2", "c3"],
    ]);
  });

  test("ArrowDown moves vertically to the card below instead of moving right", () => {
    const r1 = stepOverviewSelection(layout, "a2", "down", null);
    expect(r1?.key).toBe("a5");

    // Moving down again crosses into workspace B (only 1 card)
    const r2 = stepOverviewSelection(layout, r1!.key, "down", r1!.preferredX);
    expect(r2?.key).toBe("b1");

    // Sticky column memory: moving down from shorter row B lands back in column 2 (c2)
    const r3 = stepOverviewSelection(layout, r2!.key, "down", r2!.preferredX);
    expect(r3?.key).toBe("c2");
  });

  test("ArrowUp moves vertically upward with sticky column memory and wraps cleanly", () => {
    const r1 = stepOverviewSelection(layout, "c3", "up", null);
    expect(r1?.key).toBe("b1");

    const r2 = stepOverviewSelection(layout, r1!.key, "up", r1!.preferredX);
    expect(r2?.key).toBe("a5"); // closest to col 3 on 2-card row

    const r3 = stepOverviewSelection(layout, r2!.key, "up", r2!.preferredX);
    expect(r3?.key).toBe("a3"); // sticky X brings us back to col 3!

    // Wrapping from top row goes to bottom row in same column
    const r4 = stepOverviewSelection(layout, r3!.key, "up", r3!.preferredX);
    expect(r4?.key).toBe("c3");
  });

  test("ArrowRight and ArrowLeft flow cleanly across reading order and reset preferredX", () => {
    const r1 = stepOverviewSelection(layout, "a2", "right", 500);
    expect(r1).toEqual({ key: "a3", preferredX: null });

    const r2 = stepOverviewSelection(layout, "a3", "right", null);
    expect(r2).toEqual({ key: "a4", preferredX: null });

    const r3 = stepOverviewSelection(layout, "a1", "left", 500);
    expect(r3).toEqual({ key: "c3", preferredX: null });
  });

  test("compact variable-width chips pick the tile directly overlapping target X", () => {
    const compact: OverviewTileBox[] = [
      box("w1", "ws-a", 0, 0, 100, 32),
      box("w2", "ws-a", 106, 0, 260, 32),
      box("w3", "ws-b", 0, 52, 80, 32),
      box("w4", "ws-b", 86, 52, 240, 32),
      box("w5", "ws-b", 332, 52, 120, 32),
    ];
    // w2 center is 236, which falls directly inside w4 [86..326]
    const down = stepOverviewSelection(compact, "w2", "down", null);
    expect(down?.key).toBe("w4");
  });

  test("ArrowUp/ArrowDown stay put when only a single visual row exists", () => {
    const singleRow = [box("x1", "ws-a", 0, 0), box("x2", "ws-a", 228, 0)];
    expect(stepOverviewSelection(singleRow, "x1", "down", null)?.key).toBe("x1");
    expect(stepOverviewSelection(singleRow, "x1", "up", null)?.key).toBe("x1");
  });

  test("rowStart (^), rowEnd ($), home (gg), end (G), and pageDown/pageUp work spatially", () => {
    expect(stepOverviewSelection(layout, "a2", "rowStart", null)?.key).toBe("a1");
    expect(stepOverviewSelection(layout, "a2", "rowEnd", null)?.key).toBe("a3");
    expect(stepOverviewSelection(layout, "c2", "home", null)?.key).toBe("a1");
    expect(stepOverviewSelection(layout, "a1", "end", null)?.key).toBe("c3");
    // pageDown clamps at last row keeping column alignment
    expect(stepOverviewSelection(layout, "a2", "pageDown", null)?.key).toBe("c2");
    expect(stepOverviewSelection(layout, "c3", "pageUp", null)?.key).toBe("a3");
  });

  test("Escape exits `/` search back to Normal mode without closing Overview (even when query is empty)", () => {
    // Locked jump row cancels first
    expect(
      resolveOverviewEscapeAction({ hasJumpRow: true, inSearch: true, hasActiveFilters: true }),
    ).toBe("clear_jump");

    // Pressing `/` then `Esc` with an empty query blurs search instead of closing Overview
    expect(
      resolveOverviewEscapeAction({ hasJumpRow: false, inSearch: true, hasActiveFilters: false }),
    ).toBe("blur_search");

    // Pressing `Esc` while typing a query blurs search (keeping filter for hjkl)
    expect(
      resolveOverviewEscapeAction({ hasJumpRow: false, inSearch: true, hasActiveFilters: true }),
    ).toBe("blur_search");

    // Next `Esc` in Normal mode clears active filters
    expect(
      resolveOverviewEscapeAction({ hasJumpRow: false, inSearch: false, hasActiveFilters: true }),
    ).toBe("clear_filters");

    // Final `Esc` in Normal mode with no filters closes Overview
    expect(
      resolveOverviewEscapeAction({ hasJumpRow: false, inSearch: false, hasActiveFilters: false }),
    ).toBe("close");
  });
});
