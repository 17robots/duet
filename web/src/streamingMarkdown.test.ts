import { describe, expect, test } from "bun:test";
import {
  proseRawNeedsDomPass,
  splitSegmentsIncremental,
  stabilizeStreamingMarkdown,
  type IncrementalSplitState,
} from "./streamingMarkdown";

describe("stabilizeStreamingMarkdown", () => {
  test("closes unclosed bold and strikethrough spans on trailing line", () => {
    expect(stabilizeStreamingMarkdown("Hello **wor")).toBe("Hello **wor**");
    expect(stabilizeStreamingMarkdown("Already **bold** and ~~old")).toBe("Already **bold** and ~~old~~");
  });

  test("hides bare trailing ** or backtick until content arrives", () => {
    expect(stabilizeStreamingMarkdown("Check **")).toBe("Check ");
    expect(stabilizeStreamingMarkdown("Run `")).toBe("Run ");
  });

  test("closes unclosed inline code without mutating bold markers inside code", () => {
    expect(stabilizeStreamingMarkdown("Use `foo **bar")).toBe("Use `foo **bar`");
  });

  test("masks half-typed markdown link URLs and suppresses half-typed images", () => {
    expect(
      stabilizeStreamingMarkdown("See [markdown.tsx](file:///home/mdray/17robots/duet/web/src/mar"),
    ).toBe("See [markdown.tsx](#)");
    expect(stabilizeStreamingMarkdown("Look ![shot](/api/uploads/abc")).toBe("Look ");
  });

  test("leaves completed lines and closed syntax unchanged", () => {
    const md = "First **line**\nSecond `code` and [ok](https://example.com)";
    expect(stabilizeStreamingMarkdown(md)).toBe(md);
  });
});

describe("proseRawNeedsDomPass", () => {
  test("triggers DOM pass for plain-text GitHub alert callouts", () => {
    expect(proseRawNeedsDomPass("<blockquote>\n<p>[!NOTE]<br>Hello world</p>\n</blockquote>")).toBe(
      true,
    );
    expect(
      proseRawNeedsDomPass("<blockquote>\n<p>[!WARNING]\nWatch out for races</p>\n</blockquote>"),
    ).toBe(true);
    expect(
      proseRawNeedsDomPass("<BLOCKQUOTE><p>[!CAUTION] Be careful</p></BLOCKQUOTE>"),
    ).toBe(true);
  });

  test("keeps fast-path for ordinary plain paragraphs and regular blockquotes", () => {
    expect(proseRawNeedsDomPass("<p>Just plain prose with <strong>bold</strong>.</p>")).toBe(false);
    expect(proseRawNeedsDomPass("<blockquote><p>A normal quote without alert marker.</p></blockquote>")).toBe(
      false,
    );
    expect(proseRawNeedsDomPass("<p>Literal [!NOTE] outside a blockquote</p>")).toBe(false);
  });

  test("still triggers DOM pass for links, code, tables, and tokens", () => {
    expect(proseRawNeedsDomPass("<p>Check <code>foo</code></p>")).toBe(true);
    expect(proseRawNeedsDomPass("<p>Check <code>foo</code></p>", false, false, true)).toBe(false);
    expect(proseRawNeedsDomPass("<p>Check <code>App.tsx:42</code></p>", false, false, true)).toBe(true);
    expect(proseRawNeedsDomPass("<p>Check <code>App.tsx:42</code></p>", false, false, false)).toBe(false);
    expect(proseRawNeedsDomPass('<p><a href="https://example.com">link</a></p>')).toBe(true);
    expect(proseRawNeedsDomPass("<p>plain</p>", true, false)).toBe(true);
    expect(proseRawNeedsDomPass("<p>plain</p>", false, true)).toBe(true);
  });
});

describe("splitSegmentsIncremental", () => {
  test("matches full splitSegments character-by-character across paragraphs, lists, fences, and math", () => {
    const sample = [
      "Intro paragraph with **bold** and `inline`.",
      "",
      "Second paragraph.",
      "",
      "- Loose item one",
      "",
      "- Loose item two",
      "  indented continuation",
      "",
      "```ts",
      "const x = 1;",
      "console.log(x);",
      "```",
      "",
      "After code fence.",
      "",
      "$$",
      "a^2 + b^2 = c^2",
      "",
      "E = mc^2",
      "$$",
      "",
      "Final trailing paragraph!",
    ].join("\n");

    let state: IncrementalSplitState | null = null;
    for (let len = 1; len <= sample.length; len++) {
      const prefix = sample.slice(0, len);
      state = splitSegmentsIncremental(prefix, state);
      const fresh = splitSegmentsIncremental(prefix, null);
      expect(state.segments).toEqual(fresh.segments);
    }
    expect(state!.frozenCount).toBeGreaterThanOrEqual(4);
  });

  test("preserves exact object references for frozen prefix segments across streaming appends", () => {
    const chunk1 = "First paragraph.\n\nSecond paragraph line 1\nSecond paragraph line 2";
    const s1 = splitSegmentsIncremental(chunk1, null);
    expect(s1.segments.length).toBe(2);
    expect(s1.frozenCount).toBe(1);

    const chunk2 = `${chunk1} more streamed tokens`;
    const s2 = splitSegmentsIncremental(chunk2, s1);
    expect(s2.segments.length).toBe(2);
    // Settled first paragraph retains identical object identity
    expect(s2.segments[0]).toBe(s1.segments[0]);
    expect(s2.segments[1].text).toContain("more streamed tokens");
  });

  test("handles CRLF endings without breaking split boundaries", () => {
    const sample = "Para 1\r\n\r\n```js\r\nlet a = 1;\r\n```\r\n\r\nPara 2";
    let state: IncrementalSplitState | null = null;
    for (let len = 1; len <= sample.length; len++) {
      const prefix = sample.slice(0, len);
      state = splitSegmentsIncremental(prefix, state);
      const fresh = splitSegmentsIncremental(prefix, null);
      expect(state.segments).toEqual(fresh.segments);
    }
  });

  test("splits oversized (>4KB) tight ordered lists at top-level boundaries preserving start numbers", () => {
    // Explicit 1..N numbering
    const explicitItems = Array.from(
      { length: 80 },
      (_, i) => `${i + 1}. Explicit item ${i + 1} with enough descriptive prose to cross the 4KB split threshold cleanly (${"a".repeat(90)}).`,
    );
    const explicitDoc = explicitItems.join("\n");
    let state: IncrementalSplitState | null = null;
    for (let len = 1; len <= explicitDoc.length; len += 37) {
      const prefix = explicitDoc.slice(0, len);
      state = splitSegmentsIncremental(prefix, state);
      const fresh = splitSegmentsIncremental(prefix, null);
      expect(state.segments).toEqual(fresh.segments);
    }
    state = splitSegmentsIncremental(explicitDoc, state);
    expect(state.segments.length).toBeGreaterThanOrEqual(3);
    expect(state.frozenCount).toBeGreaterThanOrEqual(2);
    // Second segment starts with exact next item number
    const firstLines = state.segments[0].text.split("\n").length;
    expect(state.segments[1].text.startsWith(`${firstLines + 1}. Explicit item ${firstLines + 1}`)).toBe(true);
    // Every segment remains bounded near 4KB
    for (const seg of state.segments) {
      expect(seg.text.length).toBeLessThan(5200);
    }
  });

  test("preserves ordered list start numbers via explicit N. prefix even when source repeats 1.", () => {
    const implicitItems = Array.from(
      { length: 70 },
      (_, i) => `1. Implicit item ${i + 1}: ${"b".repeat(110)}`,
    );
    const implicitDoc = implicitItems.join("\n");
    let state: IncrementalSplitState | null = null;
    for (let len = 1; len <= implicitDoc.length; len += 53) {
      const prefix = implicitDoc.slice(0, len);
      state = splitSegmentsIncremental(prefix, state);
      const fresh = splitSegmentsIncremental(prefix, null);
      expect(state.segments).toEqual(fresh.segments);
    }
    state = splitSegmentsIncremental(implicitDoc, state);
    expect(state.segments.length).toBeGreaterThanOrEqual(2);
    const firstCount = state.segments[0].text.split("\n").length;
    expect(state.segments[1].text.startsWith(`${firstCount + 1}. Implicit item ${firstCount + 1}:`)).toBe(true);
  });

  test("splits oversized unordered loose lists without splitting indented continuations", () => {
    const items = Array.from(
      { length: 65 },
      (_, i) => `- Bullet ${i + 1}: ${"c".repeat(80)}\n  indented continuation line ${i + 1}\n`,
    );
    const doc = items.join("\n");
    const state = splitSegmentsIncremental(doc, null);
    expect(state.segments.length).toBeGreaterThanOrEqual(2);
    // Never starts a segment on an indented continuation line
    for (const seg of state.segments) {
      expect(seg.text.startsWith("- Bullet ")).toBe(true);
    }
  });
});
