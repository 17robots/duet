import { describe, expect, test } from "bun:test";
import {
  type DraftState,
  HOME_WS,
  type WsModelPref,
  resolveDraftDefaultsForWorkspace,
  resolveRetargetedDraftPatch,
} from "./stripState";

const GLOBALS = {
  provider: "antigravity",
  effort: "medium",
  mode: "default",
};

const SAVED_PREFS: Record<string, WsModelPref> = {
  [HOME_WS]: {
    provider: "claude",
    model: "claude-opus-4-6",
    effort: "high",
    mode: "plan",
    defaultWorktree: false,
  },
  duet: {
    provider: "codex",
    model: "gpt-5.4",
    effort: "low",
    mode: "auto",
    defaultWorktree: true,
  },
  other: {
    provider: "claude",
    model: "sonnet",
    effort: "high",
    mode: "plan",
    defaultWorktree: false,
  },
};

function makeDraft(overrides: Partial<DraftState> = {}): DraftState {
  return {
    workflow: "quick",
    provider: "antigravity",
    model: "",
    effort: "medium",
    mode: "default",
    useWorktree: false,
    prompt: "",
    tags: [],
    cwd: "",
    launching: false,
    workspace: HOME_WS,
    ...overrides,
  };
}

describe("resolveDraftDefaultsForWorkspace", () => {
  test("Home ignores saved prefs and always uses global defaults", () => {
    expect(resolveDraftDefaultsForWorkspace(HOME_WS, GLOBALS, SAVED_PREFS)).toEqual({
      provider: "antigravity",
      model: "",
      effort: "medium",
      mode: "default",
      defaultWorktree: false,
    });
  });

  test("Specific workspace uses its saved last-used options", () => {
    expect(resolveDraftDefaultsForWorkspace("duet", GLOBALS, SAVED_PREFS)).toEqual({
      provider: "codex",
      model: "gpt-5.4",
      effort: "low",
      mode: "auto",
      defaultWorktree: true,
    });
  });

  test("Specific workspace falls back to global defaults when nothing was saved yet", () => {
    expect(resolveDraftDefaultsForWorkspace("fresh-ws", GLOBALS, SAVED_PREFS)).toEqual({
      provider: "antigravity",
      model: "",
      effort: "medium",
      mode: "default",
      defaultWorktree: false,
    });
  });
});

describe("resolveRetargetedDraftPatch", () => {
  test("switching from Home to a specific workspace applies that workspace's last-used options", () => {
    const patch = resolveRetargetedDraftPatch(
      makeDraft(),
      HOME_WS,
      "duet",
      "/repo/duet",
      GLOBALS,
      SAVED_PREFS,
    );
    expect(patch).toEqual({
      workspace: "duet",
      cwd: "/repo/duet",
      provider: "codex",
      model: "gpt-5.4",
      effort: "low",
      mode: "auto",
      useWorktree: true,
    });
  });

  test("switching from Home to a workspace with no saved prefs uses global defaults (worktree on if compareMode)", () => {
    const patch = resolveRetargetedDraftPatch(
      makeDraft({ compareMode: true }),
      HOME_WS,
      "fresh-ws",
      "/repo/fresh",
      GLOBALS,
      SAVED_PREFS,
    );
    expect(patch).toEqual({
      workspace: "fresh-ws",
      cwd: "/repo/fresh",
      provider: "antigravity",
      model: "",
      effort: "medium",
      mode: "default",
      useWorktree: true,
    });
  });

  test("switching between two specific workspaces loads the target workspace's last-used options", () => {
    const patch = resolveRetargetedDraftPatch(
      makeDraft({
        workspace: "duet",
        cwd: "/repo/duet",
        provider: "codex",
        model: "gpt-5.4",
        effort: "low",
        mode: "auto",
        useWorktree: true,
      }),
      "duet",
      "other",
      "/repo/other",
      GLOBALS,
      SAVED_PREFS,
    );
    expect(patch).toEqual({
      workspace: "other",
      cwd: "/repo/other",
      provider: "claude",
      model: "sonnet",
      effort: "high",
      mode: "plan",
      useWorktree: false,
    });
  });

  test("switching from a specific workspace back to Home resets to global defaults", () => {
    const patch = resolveRetargetedDraftPatch(
      makeDraft({
        workspace: "duet",
        cwd: "/repo/duet",
        provider: "codex",
        model: "gpt-5.4",
        effort: "low",
        mode: "auto",
        useWorktree: true,
      }),
      "duet",
      HOME_WS,
      "",
      GLOBALS,
      SAVED_PREFS,
    );
    expect(patch).toEqual({
      workspace: HOME_WS,
      cwd: "",
      provider: "antigravity",
      model: "",
      effort: "medium",
      mode: "default",
      useWorktree: false,
    });
  });

  test("changing only the directory within the same workspace preserves current draft options", () => {
    const cur = makeDraft({
      workspace: "duet",
      cwd: "/repo/duet",
      provider: "codex",
      model: "gpt-5.4",
      effort: "high",
      mode: "auto",
      useWorktree: true,
    });
    const patch = resolveRetargetedDraftPatch(
      cur,
      "duet",
      "duet",
      "/repo/duet/packages/core",
      GLOBALS,
      SAVED_PREFS,
    );
    expect(patch).toEqual({
      workspace: "duet",
      cwd: "/repo/duet/packages/core",
      useWorktree: true,
    });
  });
});
