import { beforeEach, describe, expect, test } from "bun:test";
import {
  applyAllSpellFixes,
  applySpellFix,
  clearPersonalSpellDict,
  ignoreSpellWord,
  scanProseTypos,
} from "./spellcheck";

describe("spellcheck prose scanner", () => {
  beforeEach(() => {
    clearPersonalSpellDict();
  });

  test("detects common typos while preserving capitalization", () => {
    const text = "Teh recieve logic in this componet is definately broken ";
    const issues = scanProseTypos(text);
    expect(issues.map((i) => [i.word, i.suggestion])).toEqual([
      ["Teh", "The"],
      ["recieve", "receive"],
      ["componet", "component"],
      ["definately", "definitely"],
    ]);
    expect(applyAllSpellFixes(text, issues)).toBe(
      "The receive logic in this component is definitely broken ",
    );
  });

  test("ignores fenced code blocks, inline code, paths, URLs, mentions, and camelCase", () => {
    const text = [
      "Check `@web/src/recieve.ts` and https://example.com/teh/recieve",
      "Use myRecieveHelper or recieve_handler or @teh or /recieve",
      "```ts\nconst teh = recieve;\n```",
      "Normal prose with no typos.",
    ].join("\n");
    expect(scanProseTypos(text)).toEqual([]);
  });

  test("detects doubled adjacent words and fixes cleanly", () => {
    const text = "Fix the the sidebar scroll bug";
    const issues = scanProseTypos(text);
    expect(issues.length).toBe(1);
    expect(issues[0].kind).toBe("duplicate");
    expect(applySpellFix(text, issues[0])).toBe("Fix the sidebar scroll bug");
  });

  test("respects personal ignored dictionary", () => {
    const text = "Check recieve now";
    expect(scanProseTypos(text).length).toBe(1);
    ignoreSpellWord("recieve");
    expect(scanProseTypos(text)).toEqual([]);
  });
});
