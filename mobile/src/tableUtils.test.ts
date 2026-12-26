import { describe, expect, test } from "bun:test";
import {
  computeTableColumnWidths,
  createHorizontalSwipeLock,
  formatTableAsCsv,
  formatTableAsMarkdown,
  stripInlineMarkdown,
} from "./tableUtils";

describe("stripInlineMarkdown", () => {
  test("strips bold, italic, code, strikethrough, and markdown links to visible text", () => {
    expect(
      stripInlineMarkdown("**Status**: `ready` — see [docs](https://example.com) and ~~old~~ *note*"),
    ).toBe("Status: ready — see docs and old note");
  });
});

describe("computeTableColumnWidths", () => {
  test("keeps narrow columns compact and widens longer columns proportionally", () => {
    const widths = computeTableColumnWidths(
      ["ID", "Service Name", "Notes"],
      [
        ["1", "auth-worker", "Handles OAuth2 token refresh and session rotation"],
        ["2", "billing", "Stripe webhook processor"],
      ],
      { fontSize: 12.5, containerWidth: 320 },
    );
    expect(widths).toHaveLength(3);
    expect(widths[0]).toBeLessThan(widths[1]);
    expect(widths[1]).toBeLessThan(widths[2]);
    // Wide table exceeds container width so horizontal scrolling activates
    const total = widths.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(320);
  });

  test("stretches narrow tables cleanly to fill containerWidth", () => {
    const widths = computeTableColumnWidths(
      ["Key", "Val"],
      [
        ["a", "1"],
        ["b", "2"],
      ],
      { fontSize: 12.5, containerWidth: 340 },
    );
    expect(widths).toHaveLength(2);
    expect(widths[0] + widths[1]).toBe(340);
  });

  test("respects minColWidth and maxColWidth bounds", () => {
    const widths = computeTableColumnWidths(
      ["X", "VeryLongColumn"],
      [["1", "a".repeat(300)]],
      { minColWidth: 68, maxColWidth: 210, containerWidth: 0 },
    );
    expect(widths[0]).toBe(68);
    expect(widths[1]).toBe(210);
  });
});

describe("table export formatters", () => {
  test("formats GFM markdown with alignment markers and escaped pipes", () => {
    const md = formatTableAsMarkdown(
      ["Name", "Count", "Pct"],
      ["left", "right", "center"],
      [
        ["a | b", "42", "99%"],
        ["c", "7", "1%"],
      ],
    );
    expect(md).toBe(
      [
        "| Name | Count | Pct |",
        "| --- | ---: | :---: |",
        "| a \\| b | 42 | 99% |",
        "| c | 7 | 1% |",
      ].join("\n"),
    );
  });

  test("formats CSV with stripped markdown and RFC-4180 quoting", () => {
    const csv = formatTableAsCsv(
      ["**File**", "Note"],
      [
        ["`src/app.ts`", 'Contains "quotes", commas'],
        ["[README](file:///README.md)", "Clean"],
      ],
    );
    expect(csv).toBe(
      [
        "File,Note",
        'src/app.ts,"Contains ""quotes"", commas"',
        "README,Clean",
      ].join("\n"),
    );
  });
});

describe("createHorizontalSwipeLock", () => {
  test("stays locked across native ScrollView touch-cancel -> scroll-begin handoff", () => {
    let now = 1000;
    const lock = createHorizontalSwipeLock(() => now);
    expect(lock.isLocked()).toBe(false);

    lock.onTouchStart();
    expect(lock.isLocked()).toBe(true);

    // Native ScrollView fires onTouchCancel when claiming drag
    now += 50;
    lock.onTouchCancel();
    expect(lock.isLocked()).toBe(true);

    // Still locked 200ms later during handoff before onScrollBeginDrag
    now += 200;
    expect(lock.isLocked()).toBe(true);

    // Active drag stays locked for long slow reads (> 900ms)
    lock.onScrollBeginDrag();
    now += 3000;
    expect(lock.isLocked()).toBe(true);

    // After drag ends, brief cooldown keeps follow-up flicks inside scroll view
    lock.onScrollEndDrag();
    now += 200;
    expect(lock.isLocked()).toBe(true);

    // Once cooldown expires, parent swipe unlocks cleanly
    now += 300;
    expect(lock.isLocked()).toBe(false);
  });

  test("stays locked during momentum scroll until momentum ends + cooldown", () => {
    let now = 5000;
    const lock = createHorizontalSwipeLock(() => now);
    lock.onScrollBeginDrag();
    lock.onScrollEndDrag();
    lock.onMomentumScrollBegin();
    now += 1500;
    expect(lock.isLocked()).toBe(true);
    lock.onMomentumScrollEnd();
    now += 400;
    expect(lock.isLocked()).toBe(false);
  });
});
