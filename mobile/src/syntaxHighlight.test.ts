import { describe, expect, test } from "bun:test";
import { isShellLang, normalizeSyntaxLang, tokenizeCode } from "./syntaxHighlight";

describe("mobile syntaxHighlight", () => {
  test("normalizes language aliases and identifies shell blocks", () => {
    expect(normalizeSyntaxLang("TypeScript")).toBe("ts");
    expect(normalizeSyntaxLang("tsx")).toBe("ts");
    expect(normalizeSyntaxLang("python")).toBe("py");
    expect(normalizeSyntaxLang("bash")).toBe("sh");
    expect(normalizeSyntaxLang("patch")).toBe("diff");
    expect(isShellLang("bash")).toBe(true);
    expect(isShellLang("zsh")).toBe(true);
    expect(isShellLang("ts")).toBe(false);
  });

  test("tokenizes TypeScript keywords, types, functions, strings, numbers, and comments", () => {
    const code = [
      "// greeting helper",
      'export function greet(name: UserName): number {',
      '  const msg = "hi";',
      "  return 42;",
      "}",
    ].join("\n");
    const lines = tokenizeCode(code, "ts");
    expect(lines.length).toBe(5);
    expect(lines[0]).toEqual([{ kind: "comment", text: "// greeting helper" }]);
    expect(lines[1].some((t) => t.kind === "keyword" && t.text === "export")).toBe(true);
    expect(lines[1].some((t) => t.kind === "func" && t.text === "greet")).toBe(true);
    expect(lines[1].some((t) => t.kind === "type" && t.text === "UserName")).toBe(true);
    expect(lines[2].some((t) => t.kind === "string" && t.text === '"hi"')).toBe(true);
    expect(lines[3].some((t) => t.kind === "number" && t.text === "42")).toBe(true);
    // Reconstructing every line preserves exact source text
    expect(lines.map((l) => l.map((t) => t.text).join("")).join("\n")).toBe(code);
  });

  test("tokenizes JSON keys vs string values and primitives", () => {
    const json = '{"ok": true, "count": 3, "name": "duet"}';
    const [tokens] = tokenizeCode(json, "json");
    expect(tokens.some((t) => t.kind === "type" && t.text === '"ok"')).toBe(true);
    expect(tokens.some((t) => t.kind === "keyword" && t.text === "true")).toBe(true);
    expect(tokens.some((t) => t.kind === "number" && t.text === "3")).toBe(true);
    expect(tokens.some((t) => t.kind === "string" && t.text === '"duet"')).toBe(true);
  });

  test("tokenizes diff lines into meta, hunk, add, del, and context", () => {
    const diff = [
      "diff --git a/x.ts b/x.ts",
      "@@ -1,2 +1,2 @@",
      "-const a = 1;",
      "+const a = 2;",
      " export default a;",
    ].join("\n");
    const lines = tokenizeCode(diff, "diff");
    expect(lines.map((l) => l[0].kind)).toEqual(["comment", "hunk", "del", "add", "plain"]);
  });

  test("tokenizes shell comments and variables and skips oversized payloads gracefully", () => {
    const sh = "# deploy\necho $HOME ${USER}";
    const lines = tokenizeCode(sh, "bash");
    expect(lines[0]).toEqual([{ kind: "comment", text: "# deploy" }]);
    expect(lines[1].some((t) => t.kind === "type" && t.text === "$HOME")).toBe(true);
    expect(lines[1].some((t) => t.kind === "type" && t.text === "${USER}")).toBe(true);

    const huge = "const x = 1;\n".repeat(2000);
    const hugeLines = tokenizeCode(huge, "ts");
    expect(hugeLines[0]).toEqual([{ kind: "plain", text: "const x = 1;" }]);
  });
});
