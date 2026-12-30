import { describe, expect, test } from "bun:test";
import {
  buildVirtualOffsets,
  computeScrollTopForIndex,
  computeVirtualRange,
  estimateDiffFileCardHeight,
  estimateKanbanCardHeight,
} from "./virtualList";

describe("virtualList", () => {
  test("buildVirtualOffsets preserves exact totalHeight with and without gap", () => {
    const noGap = buildVirtualOffsets([100, 150, 50], 0);
    expect(noGap.totalHeight).toBe(300);
    expect(Array.from(noGap.offsets)).toEqual([0, 100, 250, 300]);

    const withGap = buildVirtualOffsets([100, 100, 100], 8);
    expect(withGap.totalHeight).toBe(316);
    expect(Array.from(withGap.offsets)).toEqual([0, 108, 216, 316]);
  });

  test("computeVirtualRange bypasses spacers at or below threshold", () => {
    const layout = buildVirtualOffsets(Array.from({ length: 12 }, () => 100), 8);
    const range = computeVirtualRange(layout, {
      scrollTop: 0,
      viewportH: 600,
      overscanItems: 3,
      threshold: 20,
    });
    expect(range.virtualized).toBe(false);
    expect(range.startIdx).toBe(0);
    expect(range.endIdx).toBe(12);
    expect(range.topPad).toBe(0);
    expect(range.bottomPad).toBe(0);
  });

  test("computeVirtualRange slices 1,000 Kanban cards to small visible window with exact height conservation", () => {
    const heights = Array.from({ length: 1000 }, (_, i) => (i % 3 === 0 ? 112 : 74));
    const gap = 8;
    const layout = buildVirtualOffsets(heights, gap);

    const topRange = computeVirtualRange(layout, {
      scrollTop: 0,
      viewportH: 800,
      overscanItems: 4,
      threshold: 20,
    });
    expect(topRange.virtualized).toBe(true);
    expect(topRange.startIdx).toBe(0);
    expect(topRange.topPad).toBe(0);
    expect(topRange.endIdx).toBeLessThan(20);
    expect(topRange.bottomPad).toBeGreaterThan(0);

    // Mid-scroll check: topPad + gap + renderedItemsHeight + gap + bottomPad === totalHeight
    const midScroll = Math.round(layout.totalHeight / 2);
    const midRange = computeVirtualRange(layout, {
      scrollTop: midScroll,
      viewportH: 800,
      overscanItems: 4,
      threshold: 20,
    });
    expect(midRange.startIdx).toBeGreaterThan(100);
    expect(midRange.endIdx - midRange.startIdx).toBeLessThan(25);

    let renderedH = 0;
    for (let i = midRange.startIdx; i < midRange.endIdx; i++) {
      renderedH += heights[i];
      if (i < midRange.endIdx - 1) renderedH += gap;
    }
    const reconstructed = midRange.topPad + gap + renderedH + gap + midRange.bottomPad;
    expect(reconstructed).toBe(layout.totalHeight);

    // End-of-list check
    const endRange = computeVirtualRange(layout, {
      scrollTop: layout.totalHeight,
      viewportH: 800,
      overscanItems: 4,
      threshold: 20,
    });
    expect(endRange.endIdx).toBe(1000);
    expect(endRange.bottomPad).toBe(0);
    expect(endRange.endIdx - endRange.startIdx).toBeLessThan(20);
  });

  test("computeVirtualRange with overscanPx windows 100 multi-file diff cards to a handful", () => {
    const heights = Array.from({ length: 100 }, () => 560);
    const layout = buildVirtualOffsets(heights, 0);
    const range = computeVirtualRange(layout, {
      scrollTop: 0,
      viewportH: 700,
      overscanPx: 360,
      overscanItems: 1,
      threshold: 4,
    });
    expect(range.virtualized).toBe(true);
    expect(range.startIdx).toBe(0);
    expect(range.endIdx).toBe(3);
    expect(range.bottomPad).toBe(97 * 560);
  });

  test("computeScrollTopForIndex handles nearest and start alignment cleanly", () => {
    const layout = buildVirtualOffsets([100, 100, 100, 100, 100], 8);
    // Item 1 spans [108, 208]; visible inside [0, 400]
    expect(computeScrollTopForIndex(layout, 1, 0, 400, "nearest", 8)).toBeNull();
    // Item 4 spans [432, 532]; below [0, 400] -> scrolls down to 532 - 400 + 8 = 140
    expect(computeScrollTopForIndex(layout, 4, 0, 400, "nearest", 8)).toBe(140);
    // Item 0 spans [0, 100]; above [250, 650] -> scrolls up to 0
    expect(computeScrollTopForIndex(layout, 0, 250, 400, "nearest", 8)).toBe(0);
    // Jump to start of item 3 (offset 324) with 6px padding -> 318
    expect(computeScrollTopForIndex(layout, 3, 0, 400, "start", 6)).toBe(318);
  });

  test("estimateKanbanCardHeight reflects compact mode, body, subitems, and actions", () => {
    const base = estimateKanbanCardHeight(
      {
        kind: "run",
        status: "completed",
        isSnoozed: false,
        liveActivity: "",
        snippet: "",
        subItems: [],
      },
      false,
      false,
    );
    const compact = estimateKanbanCardHeight(
      {
        kind: "run",
        status: "completed",
        isSnoozed: false,
        liveActivity: "",
        snippet: "",
        subItems: [],
      },
      true,
      false,
    );
    const rich = estimateKanbanCardHeight(
      {
        kind: "run",
        status: "waiting_approval",
        isSnoozed: false,
        liveActivity: "Running tests…",
        snippet: "",
        subItems: [{ id: "1" }, { id: "2" }] as never[],
      },
      false,
      false,
    );
    expect(compact).toBeLessThan(base);
    expect(rich).toBeGreaterThan(base + 80);
  });

  test("estimateDiffFileCardHeight caps large expanded files to inner scroll viewport", () => {
    const collapsed = estimateDiffFileCardHeight(
      { lineCount: 400 },
      { collapsed: true, showAutoCollapsedNotice: false, hasFileComment: false, viewportH: 800 },
    );
    const autoCollapsed = estimateDiffFileCardHeight(
      { lineCount: 800 },
      { collapsed: true, showAutoCollapsedNotice: true, hasFileComment: false, viewportH: 800 },
    );
    const hugeExpanded = estimateDiffFileCardHeight(
      { lineCount: 5000 },
      { collapsed: false, showAutoCollapsedNotice: false, hasFileComment: false, viewportH: 800 },
    );
    expect(collapsed).toBe(52);
    expect(autoCollapsed).toBe(94);
    expect(hugeExpanded).toBeLessThanOrEqual(52 + 560);
  });
});
