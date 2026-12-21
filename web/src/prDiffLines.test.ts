import { describe, expect, test } from "bun:test";
import { parseUnifiedDiffFiles, parseUnifiedDiffLineNumbers } from "./diffParse";

describe("parseUnifiedDiffLineNumbers", () => {
  test("computes exact old/new line numbers and LEFT/RIGHT sides across hunks", () => {
    const diff = [
      "diff --git a/src/app.ts b/src/app.ts",
      "index 1111111..2222222 100644",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -10,4 +10,5 @@ function demo() {",
      " const keep = 1;",
      "-const oldVal = 2;",
      "+const newVal = 3;",
      "+const extra = 4;",
      " return keep;",
      "@@ -30 +31 @@",
      "-oldTail()",
      "\\ No newline at end of file",
      "+newTail()",
    ].join("\n");

    const lines = parseUnifiedDiffLineNumbers(diff);
    expect(lines).toHaveLength(14);

    // Headers & hunk headers are not commentable
    expect(lines[0].kind).toBe("file");
    expect(lines[0].commentLine).toBeNull();
    expect(lines[4].kind).toBe("hunk");
    expect(lines[4].commentLine).toBeNull();

    // Context line at 10 -> RIGHT:10
    expect(lines[5]).toEqual({
      raw: " const keep = 1;",
      kind: "ctx",
      oldLine: 10,
      newLine: 10,
      commentLine: 10,
      commentSide: "RIGHT",
    });

    // Deleted line at old 11 -> LEFT:11
    expect(lines[6]).toEqual({
      raw: "-const oldVal = 2;",
      kind: "del",
      oldLine: 11,
      newLine: null,
      commentLine: 11,
      commentSide: "LEFT",
    });

    // Added lines at new 11, 12 -> RIGHT:11, RIGHT:12
    expect(lines[7]).toEqual({
      raw: "+const newVal = 3;",
      kind: "add",
      oldLine: null,
      newLine: 11,
      commentLine: 11,
      commentSide: "RIGHT",
    });
    expect(lines[8]).toEqual({
      raw: "+const extra = 4;",
      kind: "add",
      oldLine: null,
      newLine: 12,
      commentLine: 12,
      commentSide: "RIGHT",
    });

    // Context line after edits: old 12, new 13 -> RIGHT:13
    expect(lines[9]).toEqual({
      raw: " return keep;",
      kind: "ctx",
      oldLine: 12,
      newLine: 13,
      commentLine: 13,
      commentSide: "RIGHT",
    });

    // Second hunk (single-line shorthand @@ -30 +31 @@)
    expect(lines[10].kind).toBe("hunk");
    expect(lines[11]).toEqual({
      raw: "-oldTail()",
      kind: "del",
      oldLine: 30,
      newLine: null,
      commentLine: 30,
      commentSide: "LEFT",
    });
    // "\ No newline at end of file" is skipped from numbering
    expect(lines[12].commentLine).toBeNull();
    expect(lines[13]).toEqual({
      raw: "+newTail()",
      kind: "add",
      oldLine: null,
      newLine: 31,
      commentLine: 31,
      commentSide: "RIGHT",
    });
  });

  test("returns empty array for empty diff", () => {
    expect(parseUnifiedDiffLineNumbers("")).toEqual([]);
  });
});

describe("parseUnifiedDiffFiles", () => {
  test("splits multi-file git diffs and counts additions/deletions accurately", () => {
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,2 +1,2 @@",
      "-foo",
      "+bar",
      "+baz",
      "diff --git a/b.ts b/b.ts",
      "--- a/b.ts",
      "+++ b/b.ts",
      "@@ -1 +0,0 @@",
      "-gone",
    ].join("\n");

    const files = parseUnifiedDiffFiles(diff);
    expect(files).toHaveLength(2);
    expect(files[0].path).toBe("a.ts");
    expect(files[0].adds).toBe(2);
    expect(files[0].dels).toBe(1);
    expect(files[1].path).toBe("b.ts");
    expect(files[1].adds).toBe(0);
    expect(files[1].dels).toBe(1);
  });
});
