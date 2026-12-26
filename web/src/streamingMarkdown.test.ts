import { describe, expect, test } from "bun:test";
import { stabilizeStreamingMarkdown } from "./streamingMarkdown";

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
