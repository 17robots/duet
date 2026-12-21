import { describe, expect, test } from "bun:test";
import {
  normalizeMobileActivityTimeline,
  parseTurnDiffFiles,
  validateHtmlPreviewUrl,
  validateWorkspaceFilePath,
} from "./threadUtils";
import type { EventRecord } from "./types";

describe("mobile threadUtils", () => {
  test("normalizeMobileActivityTimeline merges streamed thought deltas & groups Read runs", () => {
    const evs: EventRecord[] = [
      { id: 1, run_id: "r1", step_id: "s1", kind: "thought", text: "Checking ", ts: 10 },
      { id: 2, run_id: "r1", step_id: "s1", kind: "thought", text: "files now.", ts: 20 },
      { id: 3, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file a.ts", ts: 30 },
      { id: 4, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file b.ts", ts: 40 },
      { id: 5, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file c.ts", ts: 50 },
      { id: 6, run_id: "r1", step_id: "s1", kind: "command", text: "$ git status\nexit code 2", ts: 60 },
    ];
    const items = normalizeMobileActivityTimeline(evs);
    expect(items.length).toBe(3);
    expect(items[0].category).toBe("thought");
    expect(items[0].text).toBe("Checking files now.");
    expect(items[1].groupLabel).toBe("Read ×3");
    expect(items[2].failed).toBe(true);
    expect(items[2].exitCode).toBe(2);
  });

  test("parseTurnDiffFiles extracts per-file stats", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,2 +1,3 @@",
      " line1",
      "+added1",
      "+added2",
      "-removed1",
      "diff --git a/README.md b/README.md",
      "--- a/README.md",
      "+++ b/README.md",
      "+hello",
    ].join("\n");
    const files = parseTurnDiffFiles(diff);
    expect(files.length).toBe(2);
    expect(files[0].path).toBe("src/a.ts");
    expect(files[0].added).toBe(2);
    expect(files[0].removed).toBe(1);
    expect(files[1].path).toBe("README.md");
    expect(files[1].added).toBe(1);
  });

  test("validateWorkspaceFilePath blocks traversal and outside-root absolute paths", () => {
    expect(validateWorkspaceFilePath("src/app.ts", "/home/u/repo")).toBe("src/app.ts");
    expect(validateWorkspaceFilePath("/home/u/repo/src/app.ts", "/home/u/repo")).toBe("src/app.ts");
    expect(validateWorkspaceFilePath("../etc/passwd", "/home/u/repo")).toBeNull();
    expect(validateWorkspaceFilePath("/home/u/repo2/secret", "/home/u/repo")).toBeNull();
  });

  test("validateHtmlPreviewUrl allows http(s) and same-host relative paths only", () => {
    expect(validateHtmlPreviewUrl("https://example.com/view")).toBe(true);
    expect(validateHtmlPreviewUrl("/api/uploads/preview.html")).toBe(true);
    expect(validateHtmlPreviewUrl("//evil.com/x")).toBe(false);
    expect(validateHtmlPreviewUrl("javascript:alert(1)")).toBe(false);
  });
});
