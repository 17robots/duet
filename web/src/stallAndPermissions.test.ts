import { describe, expect, test } from "bun:test";
import {
  formatStallDuration,
  getProviderPermissionCapability,
  parseStallWarningState,
} from "./stallAndPermissions";
import type { EventRecord } from "./types";

describe("Stall Watchdog Banner & Permission Capability Badges", () => {
  test("parseStallWarningState detects active stall_warning and clears immediately on next activity", () => {
    const baseEv: EventRecord = {
      id: 1,
      run_id: "r1",
      step_id: "s1",
      kind: "step_started",
      text: "",
      ts: 1000,
    };
    const warnEv: EventRecord = {
      id: 2,
      run_id: "r1",
      step_id: "s1",
      kind: "stall_warning",
      text: JSON.stringify({ silent_secs: 60, step_id: "s1" }),
      ts: 61_000,
    };

    const stalled = parseStallWarningState("running", [baseEv, warnEv], 76_000);
    expect(stalled).not.toBeNull();
    expect(stalled?.silentSecs).toBe(75);
    expect(stalled?.stepId).toBe("s1");

    // Non-running statuses never show stall warning
    expect(parseStallWarningState("completed", [baseEv, warnEv], 76_000)).toBeNull();
    expect(parseStallWarningState("waiting_approval", [baseEv, warnEv], 76_000)).toBeNull();

    // Any subsequent agent output clears the stall warning immediately
    const resumedEv: EventRecord = {
      id: 3,
      run_id: "r1",
      step_id: "s1",
      kind: "chunk",
      text: "Here is the fix",
      ts: 77_000,
    };
    expect(parseStallWarningState("running", [baseEv, warnEv, resumedEv], 78_000)).toBeNull();
  });

  test("formatStallDuration renders calm human durations", () => {
    expect(formatStallDuration(45)).toBe("45s");
    expect(formatStallDuration(60)).toBe("1m");
    expect(formatStallDuration(90)).toBe("1m 30s");
    expect(formatStallDuration(125)).toBe("2m");
    expect(formatStallDuration(3660)).toBe("1h 1m");
  });

  test("getProviderPermissionCapability distinguishes Live Hook, Sandbox Policy, and CLI Flags Only", () => {
    const claude = getProviderPermissionCapability("claude-cli", "claude");
    expect(claude.badge).toBe("Live Hook Approvals");
    expect(claude.tone).toBe("live");

    const agy = getProviderPermissionCapability("antigravity-cli", "antigravity");
    expect(agy.badge).toBe("Live Hook Approvals");
    expect(agy.tone).toBe("live");

    const codex = getProviderPermissionCapability("codex-cli", "codex");
    expect(codex.badge).toBe("Sandbox Policy");
    expect(codex.tone).toBe("sandbox");

    const gemini = getProviderPermissionCapability("gemini-cli", "gemini");
    expect(gemini.badge).toBe("CLI Flags Only");
    expect(gemini.tone).toBe("flags");

    const ollama = getProviderPermissionCapability("openai-http", "ollama");
    expect(ollama.badge).toBe("CLI Flags Only");
    expect(ollama.tone).toBe("flags");
  });
});
