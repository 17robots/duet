import { beforeEach, describe, expect, test } from "bun:test";
import {
  clearDiffHighlightCache,
  diffHighlightWorkerVersion,
  lookupOrQueueDiffHighlight,
  seedDiffHighlightCacheForTest,
} from "./diffHighlightPool";

describe("diffHighlightPool", () => {
  beforeEach(() => {
    clearDiffHighlightCache();
  });

  test("returns cached highlighted HTML and increments reactive version", () => {
    const v0 = diffHighlightWorkerVersion();
    expect(lookupOrQueueDiffHighlight("const x = 1;", "typescript")).toBeNull();
    seedDiffHighlightCacheForTest(
      "const x = 1;",
      "typescript",
      '<span class="hljs-keyword">const</span> x = 1;',
    );
    expect(diffHighlightWorkerVersion()).toBe(v0 + 1);
    expect(lookupOrQueueDiffHighlight("const x = 1;", "typescript")).toContain("hljs-keyword");
  });

  test("skips empty or oversized lines cleanly", () => {
    expect(lookupOrQueueDiffHighlight("", "typescript")).toBeNull();
    expect(lookupOrQueueDiffHighlight("a".repeat(2500), "typescript")).toBeNull();
  });
});
