import { describe, expect, test } from "bun:test";
import {
  WORD_DIFF_MAX_BLOCK_PAIRS,
  WORD_DIFF_MAX_LINE_LENGTH,
  WORD_DIFF_MAX_LINES,
  buildSplitRows,
  buildUnifiedRows,
  computeWordDiff,
  extractSingleHunkPatch,
  getSplitRowWordSegs,
  getUnifiedRowWordSegs,
} from "./diffRows";

function makeMultiHunkDiff(hunkCount: number, pairsPerHunk: number): string[] {
  const lines: string[] = [
    "diff --git a/src/service.ts b/src/service.ts",
    "index 1111111..2222222 100644",
    "--- a/src/service.ts",
    "+++ b/src/service.ts",
  ];
  for (let h = 0; h < hunkCount; h++) {
    const base = h * 40 + 1;
    lines.push(`@@ -${base},${pairsPerHunk} +${base},${pairsPerHunk} @@ export function handleBatch_${h}() {`);
    for (let p = 0; p < pairsPerHunk; p++) {
      lines.push(`-  const oldVal_${h}_${p} = computeMetric(ctx.workspaceId, items[${p}], oldLimit);`);
    }
    for (let p = 0; p < pairsPerHunk; p++) {
      lines.push(`+  const newVal_${h}_${p} = computeMetricV2(ctx.workspaceSlug, items[${p}], newLimit);`);
    }
  }
  return lines;
}

describe("diffRows lazy word diff", () => {
  test("buildUnifiedRows and buildSplitRows do not eagerly compute LCS word diffs on open", () => {
    // 26 * 25 = 650 pairs (1,330 total lines <= 1,500)
    const raw = makeMultiHunkDiff(26, 25);
    const diff = raw.join("\n");

    const unified = buildUnifiedRows(raw);
    const unifiedWithPairs = unified.filter((r) => r.wordDiffPair);
    expect(unifiedWithPairs.length).toBe(650 * 2);
    expect(unifiedWithPairs.every((r) => r.wordDiffPair!.result === undefined)).toBe(true);

    const split = buildSplitRows(diff);
    const splitWithPairs = split.filter((r) => r.wordDiffPair);
    expect(splitWithPairs.length).toBe(650);
    expect(splitWithPairs.every((r) => r.wordDiffPair!.result === undefined)).toBe(true);

    // Resolve only the initial visible window (~100 rows); offscreen rows must stay uncomputed.
    const visibleUnified = unified.slice(0, 100);
    for (const row of visibleUnified) {
      if (row.wordDiffPair) {
        const segs = getUnifiedRowWordSegs(row);
        expect(segs && segs.length > 0).toBe(true);
      }
    }
    const offscreenUnifiedPairs = new Set(
      unified
        .slice(160)
        .map((r) => r.wordDiffPair)
        .filter((p): p is NonNullable<typeof p> => Boolean(p)),
    );
    expect(offscreenUnifiedPairs.size).toBeGreaterThan(500);
    for (const pair of offscreenUnifiedPairs) {
      expect(pair.result).toBeUndefined();
    }

    const visibleSplit = split.slice(0, 100);
    for (const row of visibleSplit) {
      if (row.wordDiffPair) {
        expect(getSplitRowWordSegs(row, "left")!.length).toBeGreaterThan(0);
        expect(getSplitRowWordSegs(row, "right")!.length).toBeGreaterThan(0);
      }
    }
    const offscreenSplit = split.slice(120).filter((r) => r.wordDiffPair);
    expect(offscreenSplit.length).toBeGreaterThan(500);
    expect(offscreenSplit.every((r) => r.wordDiffPair!.result === undefined)).toBe(true);
  });

  test("caches resolved word-diff segments across paired rows and repeated renders", () => {
    const raw = [
      "+++ b/src/app.ts",
      "@@ -1,2 +1,2 @@",
      "-const alpha = computeOld(1, 2);",
      "-const beta = keepOld();",
      "+const alpha = computeNew(1, 3);",
      "+const beta = keepNew();",
    ];
    const unified = buildUnifiedRows(raw);
    const delRow0 = unified[2];
    const addRow0 = unified[4];
    expect(delRow0.wordDiffPair).toBeDefined();
    expect(delRow0.wordDiffPair).toBe(addRow0.wordDiffPair);
    expect(delRow0.wordDiffPair!.result).toBeUndefined();

    // Resolving deletion side computes and caches both sides
    const oldSegsFirst = getUnifiedRowWordSegs(delRow0);
    const cachedResult = delRow0.wordDiffPair!.result;
    expect(cachedResult).toBeDefined();

    // Resolving addition side and re-rendering return the exact cached references
    const newSegsFirst = getUnifiedRowWordSegs(addRow0);
    expect(delRow0.wordDiffPair!.result).toBe(cachedResult);
    expect(getUnifiedRowWordSegs(delRow0)).toBe(oldSegsFirst);
    expect(getUnifiedRowWordSegs(addRow0)).toBe(newSegsFirst);

    // Resolving addition side first (e.g. scrolled mid-hunk) also works and caches for deletion side
    const delRow1 = unified[3];
    const addRow1 = unified[5];
    const newSegs1 = getUnifiedRowWordSegs(addRow1);
    const cachedResult1 = addRow1.wordDiffPair!.result;
    expect(cachedResult1).toBeDefined();
    expect(getUnifiedRowWordSegs(delRow1)).toBe(cachedResult1!.oldSegs);
    expect(getUnifiedRowWordSegs(addRow1)).toBe(newSegs1);

    // Split row caches across left, right, and re-renders
    const split = buildSplitRows(raw.join("\n"));
    const splitPair = split.find((r) => r.wordDiffPair)!;
    expect(splitPair.wordDiffPair!.result).toBeUndefined();
    const leftSegs = getSplitRowWordSegs(splitPair, "left");
    const splitResult = splitPair.wordDiffPair!.result;
    expect(splitResult).toBeDefined();
    expect(getSplitRowWordSegs(splitPair, "right")).toBe(splitResult!.newSegs);
    expect(getSplitRowWordSegs(splitPair, "left")).toBe(leftSegs);
  });

  test("lazy output has 100% parity with eager computeWordDiff across unified and split rows", () => {
    const raw = [
      "diff --git a/src/demo.ts b/src/demo.ts",
      "index aaa..bbb 100644",
      "--- a/src/demo.ts",
      "+++ b/src/demo.ts",
      "@@ -10,5 +10,4 @@ function demo() {",
      " const stable = true;",
      "-const a = foo(1, 2);",
      "-const b = bar(3);",
      "-const removedOnly = 99;",
      "+const a = foo(1, 20);",
      "+const b = baz(3, 4);",
      " return stable;",
      "@@ -40,1 +39,2 @@",
      "-sameBody",
      "+sameBody",
      "+addedExtra",
    ];
    const unified = buildUnifiedRows(raw);
    expect(getUnifiedRowWordSegs(unified[6])).toEqual(computeWordDiff("const a = foo(1, 2);", "const a = foo(1, 20);").oldSegs);
    expect(getUnifiedRowWordSegs(unified[9])).toEqual(computeWordDiff("const a = foo(1, 2);", "const a = foo(1, 20);").newSegs);
    expect(getUnifiedRowWordSegs(unified[7])).toEqual(computeWordDiff("const b = bar(3);", "const b = baz(3, 4);").oldSegs);
    expect(getUnifiedRowWordSegs(unified[10])).toEqual(computeWordDiff("const b = bar(3);", "const b = baz(3, 4);").newSegs);
    // Unpaired 3rd deletion and context/header lines have no word diff
    expect(getUnifiedRowWordSegs(unified[8])).toBeUndefined();
    expect(getUnifiedRowWordSegs(unified[5])).toBeUndefined();
    expect(getUnifiedRowWordSegs(unified[0])).toBeUndefined();
    // Identical body still produces single unchanged segment
    expect(getUnifiedRowWordSegs(unified[13])).toEqual([{ text: "sameBody", changed: false }]);
    expect(getUnifiedRowWordSegs(unified[14])).toEqual([{ text: "sameBody", changed: false }]);
    expect(getUnifiedRowWordSegs(unified[15])).toBeUndefined();

    // Split parity (including CRLF normalization)
    const split = buildSplitRows(raw.join("\r\n"));
    const pairRows = split.filter((r) => r.kind === "pair");
    // Index 0: context line
    expect(getSplitRowWordSegs(pairRows[0], "left")).toBeUndefined();
    // Index 1: first del/add pair
    expect(getSplitRowWordSegs(pairRows[1], "left")).toEqual(
      computeWordDiff("const a = foo(1, 2);", "const a = foo(1, 20);").oldSegs,
    );
    expect(getSplitRowWordSegs(pairRows[1], "right")).toEqual(
      computeWordDiff("const a = foo(1, 2);", "const a = foo(1, 20);").newSegs,
    );
    // Index 3: unpaired 3rd deletion
    expect(pairRows[3].left?.text).toBe("-const removedOnly = 99;");
    expect(pairRows[3].right).toBeUndefined();
    expect(getSplitRowWordSegs(pairRows[3], "left")).toBeUndefined();
  });

  test("preserves existing max-line, max-block-pair, and max-line-length limits", () => {
    // 1. Line length > 400 skips only that pair
    const longOld = `-${"a".repeat(WORD_DIFF_MAX_LINE_LENGTH + 5)}`;
    const longNew = `+${"b".repeat(WORD_DIFF_MAX_LINE_LENGTH + 5)}`;
    const longRaw = ["+++ b/a.ts", "@@ -1,2 +1,2 @@", longOld, "-short old", longNew, "+short new"];
    const longUnified = buildUnifiedRows(longRaw);
    expect(getUnifiedRowWordSegs(longUnified[2])).toBeUndefined();
    expect(getUnifiedRowWordSegs(longUnified[4])).toBeUndefined();
    expect(getUnifiedRowWordSegs(longUnified[3])).toBeDefined();
    expect(getUnifiedRowWordSegs(longUnified[5])).toBeDefined();

    const longSplit = buildSplitRows(longRaw.join("\n")).filter((r) => r.kind === "pair");
    expect(getSplitRowWordSegs(longSplit[0], "left")).toBeUndefined();
    expect(getSplitRowWordSegs(longSplit[1], "left")).toBeDefined();

    // 2. Contiguous block with > 120 pairs skips word diff for that block
    const bigBlockRaw = ["+++ b/a.ts", "@@ -1,121 +1,121 @@"];
    for (let i = 0; i < WORD_DIFF_MAX_BLOCK_PAIRS + 1; i++) bigBlockRaw.push(`-old_${i}`);
    for (let i = 0; i < WORD_DIFF_MAX_BLOCK_PAIRS + 1; i++) bigBlockRaw.push(`+new_${i}`);
    expect(buildUnifiedRows(bigBlockRaw).every((r) => r.wordDiffPair === undefined)).toBe(true);
    expect(buildSplitRows(bigBlockRaw.join("\n")).every((r) => r.wordDiffPair === undefined)).toBe(true);

    // 3. Diff with > 1500 total lines skips word diff globally
    const hugeRaw = makeMultiHunkDiff(31, 25); // 4 + 31 * 51 = 1585 > 1500
    expect(hugeRaw.length).toBeGreaterThan(WORD_DIFF_MAX_LINES);
    expect(buildUnifiedRows(hugeRaw).every((r) => r.wordDiffPair === undefined)).toBe(true);
    expect(buildSplitRows(hugeRaw.join("\n")).every((r) => r.wordDiffPair === undefined)).toBe(true);
  });
});

describe("extractSingleHunkPatch", () => {
  test("does not mistake deleted `-- ` or added `++ ` lines for file headers", () => {
    const raw = [
      "diff --git a/query.sql b/query.sql",
      "index 1111111..2222222 100644",
      "--- a/query.sql",
      "+++ b/query.sql",
      "@@ -1,3 +1,3 @@",
      " SELECT 1;",
      "--- old sql comment",
      "+++ added plus line",
      " SELECT 2;",
      "@@ -20,2 +20,2 @@",
      " SELECT 3;",
      "-SELECT 4;",
      "+SELECT 5;",
    ];

    const hunk1 = extractSingleHunkPatch(raw, 4);
    expect(hunk1).toBe(
      [
        "--- a/query.sql",
        "+++ b/query.sql",
        "@@ -1,3 +1,3 @@",
        " SELECT 1;",
        "--- old sql comment",
        "+++ added plus line",
        " SELECT 2;",
        "",
      ].join("\n"),
    );

    const hunk2 = extractSingleHunkPatch(raw, 9);
    expect(hunk2).toBe(
      [
        "--- a/query.sql",
        "+++ b/query.sql",
        "@@ -20,2 +20,2 @@",
        " SELECT 3;",
        "-SELECT 4;",
        "+SELECT 5;",
        "",
      ].join("\n"),
    );
  });

  test("handles trailing -- / ++ lines immediately before next hunk and no-newline markers", () => {
    const raw = [
      "--- a/notes.md",
      "+++ b/notes.md",
      "@@ -1,2 +1,2 @@",
      "--- old divider",
      "+++ new divider",
      " keep",
      "@@ -10,1 +10,1 @@",
      "-tail old",
      "\\ No newline at end of file",
      "+tail new",
      "\\ No newline at end of file",
      "--- a/other.md",
      "+++ b/other.md",
      "@@ -1 +1 @@",
      "-a",
      "+b",
    ];

    expect(extractSingleHunkPatch(raw, 6)).toBe(
      [
        "--- a/notes.md",
        "+++ b/notes.md",
        "@@ -10,1 +10,1 @@",
        "-tail old",
        "\\ No newline at end of file",
        "+tail new",
        "\\ No newline at end of file",
        "",
      ].join("\n"),
    );

    expect(extractSingleHunkPatch(raw, 13)).toBe(
      [
        "--- a/other.md",
        "+++ b/other.md",
        "@@ -1 +1 @@",
        "-a",
        "+b",
        "",
      ].join("\n"),
    );
  });
});
