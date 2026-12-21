import { describe, expect, test } from "bun:test";
import {
  extractDraftCodeBlocks,
  formatInlinePillText,
  isMobileToolApprovalPrompt,
  isOffsetInsideFence,
  normalizeMobileActivityTimeline,
  parseTurnDiffFiles,
  parseUserTextAndImages,
  resolveStepUserPrompt,
  summarizeMobileApproval,
  validateHtmlPreviewUrl,
  validateWorkspaceFilePath,
} from "./threadUtils";
import type { EventRecord, RunPromptRecord } from "./types";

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

  test("extractDraftCodeBlocks extracts closed, unclosed, and multiple fenced blocks", () => {
    expect(extractDraftCodeBlocks("plain text without fences")).toEqual([]);
    expect(extractDraftCodeBlocks("```ts")).toEqual([]);

    const single = extractDraftCodeBlocks("Look at this:\n```ts\nconst x = 1;\n```\ndone");
    expect(single).toEqual([{ lang: "ts", code: "const x = 1;", closed: true }]);

    const unclosed = extractDraftCodeBlocks("Fix:\n```python\ndef f():\n  return 42");
    expect(unclosed).toEqual([{ lang: "python", code: "def f():\n  return 42", closed: false }]);

    const emptyOpenWithNewline = extractDraftCodeBlocks("```js\n");
    expect(emptyOpenWithNewline).toEqual([{ lang: "js", code: "", closed: false }]);

    const multi = extractDraftCodeBlocks("```bash\nls -la\n```\nand\n```go\nfmt.Println(1)\n");
    expect(multi.length).toBe(2);
    expect(multi[0]).toEqual({ lang: "bash", code: "ls -la", closed: true });
    expect(multi[1]).toEqual({ lang: "go", code: "fmt.Println(1)\n", closed: false });
  });

  test("isOffsetInsideFence accurately tracks fenced code spans", () => {
    const sample = "intro\n```ts\nconst a = 1;\n```\noutro\n```\ninside2";
    const beforeFence = sample.indexOf("intro") + 2;
    const insideFirst = sample.indexOf("const a");
    const afterFirst = sample.indexOf("outro") + 2;
    const insideSecond = sample.indexOf("inside2") + 3;

    expect(isOffsetInsideFence(sample, beforeFence)).toBe(false);
    expect(isOffsetInsideFence(sample, insideFirst)).toBe(true);
    expect(isOffsetInsideFence(sample, afterFirst)).toBe(false);
    expect(isOffsetInsideFence(sample, insideSecond)).toBe(true);
  });

  test("parseUserTextAndImages extracts image attachments and strips system wrappers", () => {
    const raw = [
      "<duet_context>injected workspace metadata</duet_context>",
      '<SYSTEM_MESSAGE>hidden prompt</SYSTEM_MESSAGE>',
      '[Attached image "screen.png" saved at: /home/u/.duet/uploads/img_42.png]',
      "![Attached image: diagram.webp](/api/uploads/diagram.webp)",
      "<USER_REQUEST>Please check this screenshot</USER_REQUEST>",
    ].join("\n\n");

    const parsed = parseUserTextAndImages(raw);
    expect(parsed.text).toBe("Please check this screenshot");
    expect(parsed.images).toEqual([
      { name: "diagram.webp", url: "/api/uploads/diagram.webp" },
      {
        name: "screen.png",
        url: "/api/uploads/img_42.png",
        path: "/home/u/.duet/uploads/img_42.png",
      },
    ]);

    const truncated = parseUserTextAndImages("<duet_context>truncated without closing tag");
    expect(truncated.text).toBe("");
    expect(truncated.images).toEqual([]);

    const withContextBlocks = [
      "Check @src/app.ts and @diff",
      '<file path="src/app.ts">\nconst a = 1;\n</file>',
      '<git_diff branch="main">\n+const a = 1;\n</git_diff>',
      "<terminal_tail>\n$ bun test\n</terminal_tail>",
      "<open_prs>\n#12 [OPEN] Fix\n</open_prs>",
    ].join("\n\n");
    expect(parseUserTextAndImages(withContextBlocks).text).toBe("Check @src/app.ts and @diff");
  });

  test("resolveStepUserPrompt resolves {{input}} on turn 1 and never leaks run.prompt onto later turns", () => {
    const sidePrompt = '<side_chat parent="Parent">\nParent prompt: Old parent\n</side_chat>\n\nStatus update?';
    expect(
      parseUserTextAndImages(
        resolveStepUserPrompt({ step_id: "main", prompt: "{{input}}" }, sidePrompt, true, "quick"),
      ).text,
    ).toBe("Status update?");
    // Truncated tail window or SSE placeholder steer step must never fall back to run.prompt
    expect(
      resolveStepUserPrompt({ step_id: "steer_60", prompt: "" }, "Original turn 1 prompt", false, "quick"),
    ).toBe("");
    expect(
      resolveStepUserPrompt({ step_id: "steer_60", prompt: "Actual follow-up" }, "Original turn 1 prompt", false, "quick"),
    ).toBe("Actual follow-up");
    // Multi-step workflow templates should not render as user bubbles on step 2+
    expect(
      resolveStepUserPrompt(
        { step_id: "implement", prompt: "Implement:\n{{input}}\n{{steps.plan.output}}" },
        "Build feature",
        false,
        "plan_and_build",
      ),
    ).toBe("");
  });

  test("isMobileToolApprovalPrompt and summarizeMobileApproval classify approval prompts", () => {
    const basePrompt: RunPromptRecord = {
      id: "p1",
      run_id: "r1",
      step_id: "s1",
      title: "Approve bash command",
      description: "rm -rf build",
      spec_json: JSON.stringify({
        questions: [{ id: "decision", options: ["Allow once", "Allow for thread", "Deny"] }],
      }),
      response_json: "",
      status: "resolved",
      is_secret: false,
      created_at: 100,
      answered_at: 120,
    };

    expect(isMobileToolApprovalPrompt(basePrompt)).toBe(true);
    expect(
      isMobileToolApprovalPrompt({
        ...basePrompt,
        title: "Clarifying question",
        spec_json: JSON.stringify({ questions: [{ id: "framework", options: ["React", "Vue"] }] }),
      }),
    ).toBe(false);

    expect(summarizeMobileApproval({ ...basePrompt, status: "dismissed" })).toEqual({
      badge: "Skipped",
      tone: "muted",
    });
    expect(
      summarizeMobileApproval({
        ...basePrompt,
        response_json: JSON.stringify({ answers: { decision: "Allow once" } }),
      }),
    ).toEqual({ badge: "Allow once", tone: "ok" });
    expect(
      summarizeMobileApproval({
        ...basePrompt,
        response_json: JSON.stringify({ answers: { decision: "Deny" } }),
      }),
    ).toEqual({ badge: "Deny", tone: "err" });
    expect(summarizeMobileApproval({ ...basePrompt, response_json: "not-json" })).toEqual({
      badge: "Resolved",
      tone: "ok",
    });
  });

  test("formatInlinePillText wraps with NBSP and converts internal spaces to prevent orphan pill boxes", () => {
    expect(formatInlinePillText("ThreadScreen.tsx")).toBe("\u00A0ThreadScreen.tsx\u00A0");
    expect(formatInlinePillText("my file name.ts")).toBe("\u00A0my\u00A0file\u00A0name.ts\u00A0");
    expect(formatInlinePillText("mobile/src/MarkdownView.tsx:510").includes(" ")).toBe(false);
  });
});
