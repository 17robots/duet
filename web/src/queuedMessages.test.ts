import { describe, expect, test } from "bun:test";
import type { ContextTag } from "./MentionMenu";
import {
  QUEUED_STORAGE_KEY,
  createQueuedMessage,
  expandQueuedMessagePrompt,
  parseQueuedByRunRaw,
  parseQueuedListRaw,
  parseThreadDraft,
  queuedMessagePreview,
  queuedStorageKeyFor,
  reorderQueuedList,
  sanitizePersistedTags,
  serializeThreadDraft,
} from "./queuedMessages";
import { DRAFTS_STORAGE_KEY, draftsStorageKeyFor } from "./stripState";

describe("queuedMessages", () => {
  test("migrates legacy plain string[] map into structured QueuedMessage items", () => {
    const legacy = JSON.stringify({
      "run-1": ["first follow up", "   ", "second follow up"],
      "run-empty": [],
    });
    const parsed = parseQueuedByRunRaw(legacy);
    expect(Object.keys(parsed)).toEqual(["run-1"]);
    expect(parsed["run-1"]).toHaveLength(2);
    expect(parsed["run-1"][0].text).toBe("first follow up");
    expect(parsed["run-1"][0].id).toBeTruthy();
    expect(parsed["run-1"][1].text).toBe("second follow up");
  });

  test("preserves structured fields, tags, and composer overrides while filtering huge pastes", () => {
    const okTag: ContextTag = { kind: "file", key: "file:src/a.ts", path: "src/a.ts", label: "a.ts" };
    const threadTag: ContextTag = {
      kind: "thread",
      key: "thread:run-prev",
      runId: "run-prev",
      title: "Sidebar investigation",
      workspace: "duet",
    };
    const hugePaste: ContextTag = {
      kind: "paste",
      key: "paste:big",
      label: "Pasted 500 lines",
      lines: 500,
      content: "x".repeat(30_000),
    };
    const raw = JSON.stringify({
      "run-2": [
        {
          id: "q-abc",
          text: "review this",
          tags: [okTag, threadTag, hugePaste],
          provider: "claude",
          model: "opus",
          effort: "high",
          mode: "architect",
        },
      ],
    });
    const parsed = parseQueuedByRunRaw(raw);
    expect(parsed["run-2"]).toHaveLength(1);
    const item = parsed["run-2"][0];
    expect(item.id).toBe("q-abc");
    expect(item.text).toBe("review this");
    expect(item.tags).toEqual([okTag, threadTag]);
    expect(queuedMessagePreview({ id: "q-t", text: "", tags: [threadTag] })).toBe("Sidebar investigation");
    expect(item.provider).toBe("claude");
    expect(item.model).toBe("opus");
    expect(item.effort).toBe("high");
    expect(item.mode).toBe("architect");
  });

  test("handles malformed or non-object JSON safely", () => {
    expect(parseQueuedByRunRaw(null)).toEqual({});
    expect(parseQueuedByRunRaw("")).toEqual({});
    expect(parseQueuedByRunRaw("{not-json")).toEqual({});
    expect(parseQueuedByRunRaw("[]")).toEqual({});
  });

  test("reorderQueuedList moves items atomically and guards bounds", () => {
    const src = ["a", "b", "c", "d"];
    expect(reorderQueuedList(src, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(reorderQueuedList(src, 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(reorderQueuedList(src, 1, 1)).toEqual(["a", "b", "c", "d"]);
    expect(reorderQueuedList(src, -1, 2)).toEqual(["a", "b", "c", "d"]);
    expect(reorderQueuedList(src, 0, 9)).toEqual(["a", "b", "c", "d"]);
  });

  test("machine-scoped storage keys separate local and remote hosts", () => {
    expect(queuedStorageKeyFor()).toBe(QUEUED_STORAGE_KEY);
    expect(queuedStorageKeyFor("local")).toBe(QUEUED_STORAGE_KEY);
    expect(queuedStorageKeyFor("host-123")).toBe(`${QUEUED_STORAGE_KEY}.host-123`);

    expect(draftsStorageKeyFor()).toBe(DRAFTS_STORAGE_KEY);
    expect(draftsStorageKeyFor("local")).toBe(DRAFTS_STORAGE_KEY);
    expect(draftsStorageKeyFor("host-123")).toBe(`${DRAFTS_STORAGE_KEY}.host-123`);
  });

  test("queuedMessagePreview falls back cleanly for tag-only queued items", () => {
    const fileTag: ContextTag = { kind: "file", key: "file:README.md", path: "README.md", label: "README.md" };
    const pasteTag: ContextTag = { kind: "paste", key: "paste:1", label: "Pasted 20 lines", lines: 20, content: "hi" };
    expect(queuedMessagePreview(createQueuedMessage({ text: "hello", tags: [fileTag] }))).toBe("hello");
    expect(queuedMessagePreview(createQueuedMessage({ text: "  ", tags: [fileTag] }))).toBe("README.md");
    expect(queuedMessagePreview(createQueuedMessage({ text: "", tags: [fileTag, pasteTag] }))).toBe("2 attachments");
  });

  test("serializeThreadDraft and parseThreadDraft preserve tags and remain backwards compatible with plain strings", () => {
    const fileTag: ContextTag = { kind: "file", key: "file:a.ts", path: "a.ts", label: "a.ts" };
    expect(parseThreadDraft("plain legacy draft")).toEqual({ text: "plain legacy draft", tags: [] });
    expect(parseThreadDraft(null)).toEqual({ text: "", tags: [] });

    const serializedNoTags = serializeThreadDraft("just text", []);
    expect(serializedNoTags).toBe("just text");
    expect(parseThreadDraft(serializedNoTags)).toEqual({ text: "just text", tags: [] });

    const serializedWithTags = serializeThreadDraft("look at file", [fileTag]);
    expect(parseThreadDraft(serializedWithTags)).toEqual({ text: "look at file", tags: [fileTag] });

    const serializedTagOnly = serializeThreadDraft("", [fileTag]);
    expect(parseThreadDraft(serializedTagOnly)).toEqual({ text: "", tags: [fileTag] });

    expect(serializeThreadDraft("   ", [])).toBe("");
  });

  test("sanitizePersistedTags drops oversized data-URL images but keeps hosted image URLs", () => {
    const hostedImg: ContextTag = {
      kind: "image",
      key: "img:1",
      name: "shot.png",
      path: "/tmp/shot.png",
      url: "/api/uploads/shot.png",
    };
    const inlineHuge: ContextTag = {
      kind: "image",
      key: "img:2",
      name: "huge.png",
      path: "/tmp/huge.png",
      url: `data:image/png;base64,${"A".repeat(30_000)}`,
    };
    expect(sanitizePersistedTags([hostedImg, inlineHuge])).toEqual([hostedImg]);
  });

  test("parseQueuedListRaw & expandQueuedMessagePrompt preserve mobile-synced attachments cross-device", async () => {
    const mobilePayload = JSON.stringify([
      {
        id: "q-mob-1",
        text: "Check this screenshot",
        attachments: [{ name: "shot.png", url: "/api/uploads/shot.png", path: "/tmp/shot.png" }],
        provider: "claude",
      },
      {
        id: "q-mob-2",
        text: "",
        attachments: [{ name: "only.png", url: "/api/uploads/only.png" }],
      },
    ]);
    const list = parseQueuedListRaw(mobilePayload, "run-x");
    expect(list).toHaveLength(2);
    expect(list[0].attachments).toEqual([
      { name: "shot.png", url: "/api/uploads/shot.png", path: "/tmp/shot.png" },
    ]);
    expect(queuedMessagePreview(list[1])).toBe("only.png");

    const expanded = await expandQueuedMessagePrompt(list[0], ".");
    expect(expanded).toBe('[Attached image "shot.png" saved at: /tmp/shot.png]\n\nCheck this screenshot');
  });
});
