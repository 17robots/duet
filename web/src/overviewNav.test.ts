import { describe, expect, test } from "bun:test";
import {
  type OverviewTileBox,
  type OverviewWorkspaceCandidate,
  applyOverviewSearchSuggestion,
  emptyWsTileKey,
  extractCommittedSearchTokens,
  getOverviewSearchSuggestions,
  groupOverviewVisualRows,
  jumpOverviewToVisualRow,
  parseOverviewCommand,
  parseOverviewSearchQuery,
  removeOverviewSearchToken,
  resolveOverviewEscapeAction,
  shouldKeepEmptyOverviewRow,
  stepOverviewSelection,
  toggleOverviewActivePill,
  toggleOverviewActiveToken,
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

  test("empty workspaces stay keyboard-navigable and match `/` text search", () => {
    const withEmptyRow: OverviewTileBox[] = [
      box("a1", "ws-a", 0, 0),
      box("a2", "ws-a", 228, 0),
      box(emptyWsTileKey("ws-empty"), "ws-empty", 0, 84, 110, 32),
      box("c1", "ws-c", 0, 168),
      box("c2", "ws-c", 228, 168),
    ];

    // Moving down from a2 lands on the empty workspace row instead of skipping it
    const down1 = stepOverviewSelection(withEmptyRow, "a2", "down", null);
    expect(down1?.key).toBe(emptyWsTileKey("ws-empty"));

    // Continuing down restores sticky column memory to c2
    const down2 = stepOverviewSelection(withEmptyRow, down1!.key, "down", down1!.preferredX);
    expect(down2?.key).toBe("c2");

    // Empty row visibility under search/chip filters
    expect(shouldKeepEmptyOverviewRow("deck", "", "all", "all")).toBe(true);
    expect(shouldKeepEmptyOverviewRow("deck", "dec", "all", "all")).toBe(true);
    expect(shouldKeepEmptyOverviewRow("deck", "duet", "all", "all")).toBe(false);
    expect(shouldKeepEmptyOverviewRow("deck", "dec", "working", "all")).toBe(false);
    expect(shouldKeepEmptyOverviewRow("deck", "", "all", "term")).toBe(false);
  });

  test("Vim count prefixes (5j, 3k, 2l, 2h) and <n>G jump accurately and clamp cleanly", () => {
    const manyRows: OverviewTileBox[] = [
      box("r1-a", "ws1", 0, 0),
      box("r1-b", "ws1", 228, 0),
      box("r2-a", "ws2", 0, 84),
      box("r2-b", "ws2", 228, 84),
      box("r3-a", "ws3", 0, 168),
      box("r4-a", "ws4", 0, 252),
      box("r4-b", "ws4", 228, 252),
      box("r5-a", "ws5", 0, 336),
      box("r6-a", "ws6", 0, 420),
      box("r6-b", "ws6", 228, 420),
    ];

    // 5j from row 1 col 2 lands on row 6 col 2 (preserving X)
    const down5 = stepOverviewSelection(manyRows, "r1-b", "down", null, 5);
    expect(down5?.key).toBe("r6-b");

    // 99j clamps at the bottom row instead of wrapping modulo N
    const downClamp = stepOverviewSelection(manyRows, "r2-a", "down", null, 99);
    expect(downClamp?.key).toBe("r6-a");

    // 3k from row 6 col 2 lands on row 3 (only col 1), preserving preferredX
    const up3 = stepOverviewSelection(manyRows, "r6-b", "up", null, 3);
    expect(up3?.key).toBe("r3-a");

    // 2l steps 2 tiles in reading order and clamps on overshoot
    const right2 = stepOverviewSelection(manyRows, "r1-a", "right", null, 2);
    expect(right2?.key).toBe("r2-a");
    const rightClamp = stepOverviewSelection(manyRows, "r5-a", "right", null, 50);
    expect(rightClamp?.key).toBe("r6-b");

    // 4G jumps directly to 4th visual row
    const row4 = jumpOverviewToVisualRow(manyRows, 4, null);
    expect(row4?.key).toBe("r4-a");
    expect(jumpOverviewToVisualRow(manyRows, 99, null)?.key).toBe("r6-a");
  });

  test("staged Escape handles command prompt and pending count before jump/search/close", () => {
    expect(
      resolveOverviewEscapeAction({
        inCommand: true,
        hasCount: true,
        hasJumpRow: true,
        inSearch: true,
        hasActiveFilters: true,
      }),
    ).toBe("clear_command");

    expect(
      resolveOverviewEscapeAction({
        inCommand: false,
        hasCount: true,
        hasJumpRow: false,
        inSearch: false,
        hasActiveFilters: false,
      }),
    ).toBe("clear_count");
  });

  test("colon command parser fuzzy-matches workspaces, row numbers, :new, :q, and :m", () => {
    const candidates: OverviewWorkspaceCandidate[] = [
      { ws: "home", label: "Home", rowNumber: 1, digit: 0, itemCount: 2 },
      { ws: "deck", label: "deck", rowNumber: 6, digit: 5, itemCount: 0 },
      { ws: "duet", label: "duet", rowNumber: 11, digit: null, itemCount: 4 },
      { ws: "obsidian-vaults", label: "obsidian-vaults", rowNumber: 12, digit: null, itemCount: 0 },
      { ws: "trackr", label: "trackr", rowNumber: 13, digit: null, itemCount: 1 },
    ];

    const ob = parseOverviewCommand("ob", candidates);
    expect(ob.kind).toBe("goto_ws");
    if (ob.kind === "goto_ws") {
      expect(ob.matches[0]?.ws).toBe("obsidian-vaults");
    }

    const row12 = parseOverviewCommand("12", candidates);
    expect(row12.kind).toBe("goto_ws");
    if (row12.kind === "goto_ws") {
      expect(row12.matches[0]?.ws).toBe("obsidian-vaults");
    }

    const newDeck = parseOverviewCommand("n dec", candidates);
    expect(newDeck.kind).toBe("new_chat");
    if (newDeck.kind === "new_chat") {
      expect(newDeck.matches[0]?.ws).toBe("deck");
    }

    expect(parseOverviewCommand("q", candidates).kind).toBe("close");
    expect(parseOverviewCommand("m", candidates).kind).toBe("toggle_density");
  });

  test("Discord-style search parses is:/type:/in: tokens, generates contextual suggestions, and toggles is:active", () => {
    const parsed = parseOverviewSearchQuery("is:active type:terminal in:duet auth fix");
    expect(parsed.states).toEqual(["active"]);
    expect(parsed.kinds).toEqual(["term"]);
    expect(parsed.workspaces).toEqual(["duet"]);
    expect(parsed.text).toBe("auth fix");
    expect(parsed.hasStructuredFilter).toBe(true);

    // Incomplete `type:` prefix does not become free text
    const partial = parseOverviewSearchQuery("is:active type:");
    expect(partial.states).toEqual(["active"]);
    expect(partial.text).toBe("");

    const ctx = {
      stateCounts: { all: 5, active: 2, input: 1, working: 1, done: 3, failed: 0, limited: 0, woke: 0 },
      kindCounts: { chat: 3, term: 2, files: 0, diff: 0, side: 0, web: 0, screen: 0, img: 0 },
      workspaces: [
        { ws: "home", label: "Home", rowNumber: 1, digit: 0, itemCount: 1 },
        { ws: "duet", label: "duet", rowNumber: 2, digit: 1, itemCount: 4 },
        { ws: "deck", label: "deck", rowNumber: 3, digit: 2, itemCount: 0 },
      ],
    };

    // Empty query shows only the quiet 3-key inline hint strip (`is:`, `type:`, `in:`)
    const rootSug = getOverviewSearchSuggestions("", ctx);
    expect(rootSug.mode).toBe("hint");
    expect(rootSug.activeColonPrefix).toBe(false);
    expect(rootSug.items.map((x) => x.label)).toEqual(["is:", "type:", "in:"]);

    // Plain non-prefix text hides suggestions completely
    expect(getOverviewSearchSuggestions("auth", ctx).items).toEqual([]);

    // `type:` opens value mode with only pane kinds that have items > 0
    const typeSug = getOverviewSearchSuggestions("type:", ctx);
    expect(typeSug.mode).toBe("values");
    expect(typeSug.activeColonPrefix).toBe(true);
    expect(typeSug.items.map((x) => x.label)).toEqual(["type:chat", "type:term"]);

    // `in:de` suggests matching workspace
    const inSug = getOverviewSearchSuggestions("in:de", ctx);
    expect(inSug.mode).toBe("values");
    expect(inSug.activeColonPrefix).toBe(true);
    expect(inSug.items[0]?.label).toBe("in:deck");

    // Applying suggestions replaces only the trailing fragment
    expect(applyOverviewSearchSuggestion("is:active t", "type:")).toBe("is:active type:");
    expect(applyOverviewSearchSuggestion("is:active type:te", "type:term ")).toBe("is:active type:term ");

    // Extracting committed tokens moves whitespace-terminated filters into pills without double-vision
    const midTyping = extractCommittedSearchTokens("is:active");
    expect(midTyping.tokens).toEqual([]);
    expect(midTyping.remainingText).toBe("is:active");

    const committed = extractCommittedSearchTokens("is:active type:term ");
    expect(committed.tokens.map((t) => t.raw)).toEqual(["is:active", "type:term"]);
    expect(committed.remainingText).toBe("");

    const mixed = extractCommittedSearchTokens("is:active auth", committed.tokens);
    expect(mixed.tokens.map((t) => t.raw)).toEqual(["is:active", "type:term"]);
    expect(mixed.remainingText).toBe("auth");

    // Removing & toggling tokens/pills cleanly
    expect(removeOverviewSearchToken("is:active type:term auth", "type:term")).toBe("is:active auth");
    expect(toggleOverviewActiveToken("auth")).toEqual({ nextQuery: "is:active auth", isActive: true });
    expect(toggleOverviewActiveToken("is:active auth")).toEqual({ nextQuery: "auth", isActive: false });
    const toggledOn = toggleOverviewActivePill([]);
    expect(toggledOn.isActive).toBe(true);
    expect(toggledOn.nextTokens.map((t) => t.raw)).toEqual(["is:active"]);
    const toggledOff = toggleOverviewActivePill(toggledOn.nextTokens);
    expect(toggledOff.isActive).toBe(false);
    expect(toggledOff.nextTokens).toEqual([]);
  });
});
