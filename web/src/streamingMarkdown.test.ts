import { describe, expect, test } from "bun:test";
import { proseRawNeedsDomPass, stabilizeStreamingMarkdown } from "./streamingMarkdown";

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
    expect(proseRawNeedsDomPass('<p><a href="https://example.com">link</a></p>')).toBe(true);
    expect(proseRawNeedsDomPass("<p>plain</p>", true, false)).toBe(true);
    expect(proseRawNeedsDomPass("<p>plain</p>", false, true)).toBe(true);
  });
});
