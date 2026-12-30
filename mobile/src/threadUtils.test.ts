import { describe, expect, test } from "bun:test";
import {
  annotateDiffLines,
  computeNextShowJumpBottom,
  computeNextStripAutoHidden,
  extractDraftCodeBlocks,
  formatInlinePillText,
  formatVoiceDuration,
  isMobileToolApprovalPrompt,
  isOffsetInsideFence,
  normalizeMobileActivityTimeline,
  parseBookmarksMap,
  parseThreadRefHref,
  parseTurnDiffFiles,
  parseUserTextAndImages,
  resolveStepUserPrompt,
  splitSearchHighlights,
  summarizeMobileApproval,
  summarizePendingApprovalDetail,
  toggleRunStepBookmark,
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

  test("parseUserTextAndImages extracts file, thread, attachment, paste, and skill chips", () => {
    const raw = [
      'Check these',
      '<file path="mobile/src/App.tsx">code</file>',
      '<referenced_thread id="run_99" title="Auth Refactor" workspace="api" />',
      '[Attached file "notes.pdf" (42 KB) saved at: /home/u/.duet/uploads/notes.pdf]',
      "<pasted_snippet>\nline 1\nline 2\n</pasted_snippet>",
      '<skill name="code-review">body</skill>',
    ].join("\n\n");
    const parsed = parseUserTextAndImages(raw);
    expect(parsed.text).toBe("Check these");
    expect(parsed.chips).toEqual([
      { kind: "attachment", name: "notes.pdf", size: "42 KB", path: "/home/u/.duet/uploads/notes.pdf", url: "/api/uploads/notes.pdf" },
      { kind: "file", path: "mobile/src/App.tsx", label: "App.tsx" },
      { kind: "thread", runId: "run_99", title: "Auth Refactor", workspace: "api" },
      { kind: "paste", label: "Pasted · 2 lines", lines: 2, content: "line 1\nline 2" },
      { kind: "skill", name: "code-review", label: "/code-review" },
    ]);
  });

  test("annotateDiffLines computes old/new line numbers across hunks", () => {
    const patch = [
      "diff --git a/a.ts b/a.ts",
      "@@ -10,3 +10,3 @@",
      " keep",
      "-oldLine",
      "+newLine",
    ].join("\n");
    const out = annotateDiffLines(patch);
    expect(out.map((l) => [l.kind, l.oldNum, l.newNum])).toEqual([
      ["meta", null, null],
      ["hunk", null, null],
      ["ctx", 10, 10],
      ["del", 11, null],
      ["add", null, 11],
    ]);
  });

  test("parseThreadRefHref recognizes Duet, T3, conversation, and query deep-links", () => {
    expect(parseThreadRefHref("duet://thread/run_123")).toBe("run_123");
    expect(parseThreadRefHref("t3://thread/abc-456")).toBe("abc-456");
    expect(parseThreadRefHref("conversation://conv-789")).toBe("conv-789");
    expect(parseThreadRefHref("http://127.0.0.1:4321/?run=run_42&turn=s1")).toBe("run_42");
    expect(parseThreadRefHref("https://example.com/docs")).toBeNull();
  });

  test("splitSearchHighlights splits case-insensitive matches accurately", () => {
    expect(splitSearchHighlights("Hello Duet mobile duet", "duet")).toEqual([
      { text: "Hello ", match: false },
      { text: "Duet", match: true },
      { text: " mobile ", match: false },
      { text: "duet", match: true },
    ]);
    expect(splitSearchHighlights("unchanged", "")).toEqual([{ text: "unchanged", match: false }]);
  });

  test("parseBookmarksMap and toggleRunStepBookmark persist per-run bookmarks cleanly", () => {
    let map = parseBookmarksMap(null);
    map = toggleRunStepBookmark(map, "run_1", "s1");
    map = toggleRunStepBookmark(map, "run_1", "s2");
    map = toggleRunStepBookmark(map, "run_2", "s9");
    expect(map).toEqual({ run_1: ["s1", "s2"], run_2: ["s9"] });

    const roundtrip = parseBookmarksMap(JSON.stringify(map));
    expect(roundtrip).toEqual({ run_1: ["s1", "s2"], run_2: ["s9"] });

    map = toggleRunStepBookmark(roundtrip, "run_1", "s1");
    expect(map.run_1).toEqual(["s2"]);
    map = toggleRunStepBookmark(map, "run_1", "s2");
    expect(map.run_1).toBeUndefined();
  });

  test("computeNextShowJumpBottom applies hysteresis so near-threshold scroll never flickers", () => {
    // Non-scrollable content always stays hidden
    expect(computeNextShowJumpBottom(false, 200, 600, 550)).toBe(false);
    expect(computeNextShowJumpBottom(true, 200, 600, 550)).toBe(false);

    // Hidden stays hidden until scrolling past 180px from bottom
    expect(computeNextShowJumpBottom(false, 150, 2000, 700)).toBe(false);
    expect(computeNextShowJumpBottom(false, 180, 2000, 700)).toBe(false);
    expect(computeNextShowJumpBottom(false, 181, 2000, 700)).toBe(true);

    // Once shown, stays shown across the 90..180px hysteresis band
    expect(computeNextShowJumpBottom(true, 150, 2000, 700)).toBe(true);
    expect(computeNextShowJumpBottom(true, 100, 2000, 700)).toBe(true);
    expect(computeNextShowJumpBottom(true, 90, 2000, 700)).toBe(false);
  });

  test("computeNextStripAutoHidden does not pop open at bottom or while keyboard is visible", () => {
    // Deliberate downward drag mid-list hides strip
    expect(
      computeNextStripAutoHidden({
        prevHidden: false,
        y: 220,
        dy: 32,
        canScroll: true,
        userDragging: true,
        keyboardVisible: false,
        now: 1000,
        lastToggleAt: 0,
      }),
    ).toEqual({ hidden: true, toggled: true });

    // Reaching the bottom (even with small/zero dy) stays hidden so prompt card isn't pushed down
    expect(
      computeNextStripAutoHidden({
        prevHidden: true,
        y: 1200,
        dy: 4,
        canScroll: true,
        userDragging: false,
        keyboardVisible: false,
        now: 2000,
        lastToggleAt: 1000,
      }),
    ).toEqual({ hidden: true, toggled: false });

    // Frozen while software keyboard is open
    expect(
      computeNextStripAutoHidden({
        prevHidden: true,
        y: 400,
        dy: -45,
        canScroll: true,
        userDragging: true,
        keyboardVisible: true,
        now: 2000,
        lastToggleAt: 1000,
      }),
    ).toEqual({ hidden: true, toggled: false });

    // Deliberate upward drag or returning to top reveals strip
    expect(
      computeNextStripAutoHidden({
        prevHidden: true,
        y: 400,
        dy: -35,
        canScroll: true,
        userDragging: true,
        keyboardVisible: false,
        now: 2000,
        lastToggleAt: 1000,
      }),
    ).toEqual({ hidden: false, toggled: true });
    expect(
      computeNextStripAutoHidden({
        prevHidden: true,
        y: 10,
        dy: -2,
        canScroll: true,
        userDragging: false,
        keyboardVisible: false,
        now: 2000,
        lastToggleAt: 1000,
      }),
    ).toEqual({ hidden: false, toggled: true });
  });

  test("formatVoiceDuration formats seconds as MM:SS", () => {
    expect(formatVoiceDuration(0)).toBe("00:00");
    expect(formatVoiceDuration(7)).toBe("00:07");
    expect(formatVoiceDuration(65)).toBe("01:05");
    expect(formatVoiceDuration(180)).toBe("03:00");
  });

  test("summarizePendingApprovalDetail extracts tool/command preview from approvals or events", () => {
    expect(
      summarizePendingApprovalDetail(
        { title: "Step 1" },
        [],
        [{ status: "pending", title: "⚠ Approve Bash", description: "$ rm -rf dist\nextra line" }],
      ),
    ).toBe("Approve Bash: $ rm -rf dist");

    expect(
      summarizePendingApprovalDetail(
        { title: "Step 2" },
        [
          { kind: "thought", text: "Thinking..." },
          { kind: "command", text: "$ git push --force origin main\nwarning" },
        ],
        [],
      ),
    ).toBe("$ git push --force origin main");

    expect(summarizePendingApprovalDetail({ title: "Run migrations" }, [], [])).toBe(
      "Run migrations",
    );
    expect(summarizePendingApprovalDetail({}, [], [])).toBe(
      "Pending tool or command confirmation",
    );
  });
});
