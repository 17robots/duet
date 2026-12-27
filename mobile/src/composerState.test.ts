import { describe, expect, test } from "bun:test";
import {
  canAutoDispatchQueuedFollowUp,
  DEFAULT_FOLLOW_UP_MODE,
  editQueuedItem,
  extractContextTokens,
  FILE_MENTION_MAX_BYTES,
  formatResolvedFileContext,
  makeQueuedItem,
  parsePersistedComposerState,
  parseQueuedByRunJson,
  parseQueuedListJson,
  removeContextToken,
  reorderQueuedItem,
  resolveComposerContextDir,
  serializePersistedComposerState,
  swapComposerRunState,
} from "./composerState";
import type { ParsedAttachment } from "./threadUtils";

describe("mobile composerState", () => {
  test("swapComposerRunState isolates drafts and attachments per run without leaking across threads", () => {
    const draftsByRun: Record<string, string> = {};
    const attachmentsByRun: Record<string, ParsedAttachment[]> = {};
    const attA: ParsedAttachment[] = [
      { name: "bug.png", url: "/api/uploads/bug.png", path: "/tmp/bug.png" },
    ];

    // Switch from Thread A (with draft + image) to Thread B (empty)
    const toB = swapComposerRunState("run-a", "run-b", "Inspect this", attA, draftsByRun, attachmentsByRun);
    expect(toB.reply).toBe("");
    expect(toB.attachments).toEqual([]);
    expect(draftsByRun["run-a"]).toBe("Inspect this");
    expect(attachmentsByRun["run-a"]).toEqual(attA);

    // Mutating original array must not affect saved state
    attA.push({ name: "extra.png", url: "/api/uploads/extra.png" });
    expect(attachmentsByRun["run-a"]).toHaveLength(1);

    // Type in Thread B and switch back to Thread A -> Thread A gets its draft & image back
    const toA = swapComposerRunState("run-b", "run-a", "Draft B", [], draftsByRun, attachmentsByRun);
    expect(toA.reply).toBe("Inspect this");
    expect(toA.attachments).toEqual([
      { name: "bug.png", url: "/api/uploads/bug.png", path: "/tmp/bug.png" },
    ]);
    expect(draftsByRun["run-b"]).toBe("Draft B");
    expect(attachmentsByRun["run-b"]).toBeUndefined();
  });

  test("persisted composer state roundtrips drafts, attachments, queues & migrates legacy string queues", () => {
    const legacyJson = JSON.stringify({
      version: 1,
      draftsByRun: { "run-1": "hello", "run-empty": "" },
      attachmentsByRun: {
        "run-1": [{ name: "shot.png", url: "/api/uploads/shot.png", path: "/u/shot.png" }],
      },
      queuedMsgsByRun: {
        "run-1": [
          "legacy string follow-up",
          { id: "q-2", text: "structured follow-up", provider: "codex", effort: "high", mode: "plan" },
        ],
      },
      followUpMode: "steer",
    });

    const parsed = parsePersistedComposerState(legacyJson);
    expect(parsed.followUpMode).toBe("steer");
    expect(parsed.draftsByRun).toEqual({ "run-1": "hello" });
    expect(parsed.attachmentsByRun["run-1"]).toHaveLength(1);
    expect(parsed.queuedMsgsByRun["run-1"]).toHaveLength(2);
    expect(parsed.queuedMsgsByRun["run-1"][0].text).toBe("legacy string follow-up");
    expect(parsed.queuedMsgsByRun["run-1"][0].id).toBeTruthy();
    expect(parsed.queuedMsgsByRun["run-1"][1]).toEqual({
      id: "q-2",
      text: "structured follow-up",
      provider: "codex",
      effort: "high",
      mode: "plan",
    });

    const serialized = serializePersistedComposerState(parsed);
    const reparsed = parsePersistedComposerState(serialized);
    expect(reparsed).toEqual(parsed);

    // Corrupted / empty storage falls back safely with default "queue" mode
    const fallback = parsePersistedComposerState("{not-valid-json");
    expect(fallback.followUpMode).toBe(DEFAULT_FOLLOW_UP_MODE);
    expect(fallback.followUpMode).toBe("queue");
    expect(fallback.draftsByRun).toEqual({});
  });

  test("reorderQueuedItem and editQueuedItem reorder cleanly and stash non-empty current draft", () => {
    const q = [
      makeQueuedItem("First", { id: "q1" }),
      makeQueuedItem("Second", { id: "q2" }),
      makeQueuedItem("Third", { id: "q3" }),
    ];

    // Move up / down & bounds safety
    expect(reorderQueuedItem(q, 0, -1).map((x) => x.id)).toEqual(["q1", "q2", "q3"]);
    expect(reorderQueuedItem(q, 2, 1).map((x) => x.id)).toEqual(["q1", "q2", "q3"]);
    expect(reorderQueuedItem(q, 1, -1).map((x) => x.id)).toEqual(["q2", "q1", "q3"]);
    expect(reorderQueuedItem(q, 0, 1).map((x) => x.id)).toEqual(["q2", "q1", "q3"]);

    // Edit when composer is empty removes item without stashing
    const editEmpty = editQueuedItem(q, 1, "   ", []);
    expect(editEmpty).not.toBeNull();
    expect(editEmpty!.editedText).toBe("Second");
    expect(editEmpty!.stashed).toBe(false);
    expect(editEmpty!.nextQueue.map((x) => x.id)).toEqual(["q1", "q3"]);

    // Edit when composer has non-empty draft stashes it in place
    const editStash = editQueuedItem(q, 1, "In progress draft", [], { provider: "claude" });
    expect(editStash).not.toBeNull();
    expect(editStash!.editedText).toBe("Second");
    expect(editStash!.stashed).toBe(true);
    expect(editStash!.nextQueue).toHaveLength(3);
    expect(editStash!.nextQueue[1].text).toBe("In progress draft");
    expect(editStash!.nextQueue[1].provider).toBe("claude");
  });

  test("extractContextTokens parses @file/@diff/@terminal/@pr, skips fences/emails/traversal, and removeContextToken strips cleanly", () => {
    const text = [
      "Please check @src/App.tsx, @mobile/src/api.ts. and @diff",
      "Also inspect @terminal and @pr and user@example.com and @../etc/passwd",
      "```ts",
      "// @src/InsideCodeFence.ts @diff",
      "```",
      "And again @src/App.tsx",
    ].join("\n");

    const tokens = extractContextTokens(text);
    expect(tokens).toEqual([
      { kind: "file", token: "@src/App.tsx", label: "App.tsx", path: "src/App.tsx" },
      { kind: "file", token: "@mobile/src/api.ts", label: "api.ts", path: "mobile/src/api.ts" },
      { kind: "diff", token: "@diff", label: "@diff" },
      { kind: "terminal", token: "@terminal", label: "@terminal" },
      { kind: "pr", token: "@pr", label: "@pr" },
    ]);

    const removed = removeContextToken("Check @src/App.tsx and @diff now", "@src/App.tsx");
    expect(removed).toBe("Check and @diff now");

    // Removing a token does not touch fenced code blocks
    const withFence = "Fix @diff\n```ts\nconst x = '@diff';\n```";
    expect(removeContextToken(withFence, "@diff")).toBe("Fix\n```ts\nconst x = '@diff';\n```");
  });

  test("formatResolvedFileContext enforces 12KB cap", () => {
    const small = formatResolvedFileContext("src/a.ts", "const x = 1;");
    expect(small).toBe('<file path="src/a.ts">\nconst x = 1;\n</file>');

    const bigContent = "a".repeat(FILE_MENTION_MAX_BYTES + 500);
    const capped = formatResolvedFileContext("src/big.ts", bigContent);
    expect(capped).toContain("... [truncated to 12KB]");
    expect(capped.length).toBeLessThan(FILE_MENTION_MAX_BYTES + 120);
  });

  test("parseQueuedByRunJson & parseQueuedListJson interoperate with desktop-queued tags and attachments", () => {
    const desktopMap = JSON.stringify({
      "run-sync": [
        {
          id: "q-desk-1",
          text: "Review this image",
          tags: [
            { kind: "image", key: "img:1", name: "ui.png", path: "/tmp/ui.png", url: "/api/uploads/ui.png" },
            { kind: "paste", key: "paste:1", label: "Pasted", lines: 2, content: "line1\nline2" },
          ],
          provider: "claude",
        },
      ],
    });
    const parsedMap = parseQueuedByRunJson(desktopMap);
    expect(parsedMap["run-sync"]).toHaveLength(1);
    const item = parsedMap["run-sync"][0];
    expect(item.id).toBe("q-desk-1");
    expect(item.attachments).toEqual([{ name: "ui.png", url: "/api/uploads/ui.png", path: "/tmp/ui.png" }]);
    expect(item.tags).toHaveLength(2);

    const parsedList = parseQueuedListJson(
      JSON.stringify([{ id: "q-2", text: "Second synced item" }]),
      "run-sync",
    );
    expect(parsedList.map((x) => x.id)).toEqual(["q-2"]);
  });

  test("canAutoDispatchQueuedFollowUp only dispatches on idle completed runs", () => {
    expect(canAutoDispatchQueuedFollowUp("completed", false)).toBe(true);
    expect(canAutoDispatchQueuedFollowUp("completed", true)).toBe(false);
    expect(canAutoDispatchQueuedFollowUp("cancelled", false)).toBe(false);
    expect(canAutoDispatchQueuedFollowUp("failed", false)).toBe(false);
    expect(canAutoDispatchQueuedFollowUp("rate_limited", false)).toBe(false);
    expect(canAutoDispatchQueuedFollowUp("running", true)).toBe(false);
    expect(canAutoDispatchQueuedFollowUp("waiting_approval", true)).toBe(false);
    expect(canAutoDispatchQueuedFollowUp("waiting_input", true)).toBe(false);
    expect(canAutoDispatchQueuedFollowUp("", false)).toBe(false);
  });

  test("resolveComposerContextDir prefers worktree, then run cwd, then draftDir, then dot", () => {
    expect(resolveComposerContextDir("/wt/repo", "/repo", "/draft")).toBe("/wt/repo");
    expect(resolveComposerContextDir("", "/repo", "/draft")).toBe("/repo");
    expect(resolveComposerContextDir("", "", "/draft/app")).toBe("/draft/app");
    expect(resolveComposerContextDir("  ", "", "  /draft/app  ")).toBe("/draft/app");
    expect(resolveComposerContextDir("", "", "")).toBe(".");
    expect(resolveComposerContextDir(undefined, undefined, undefined)).toBe(".");
  });
});
