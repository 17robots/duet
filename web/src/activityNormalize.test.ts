import { describe, expect, test } from "bun:test";
import { groupConsecutiveToolRuns, normalizeTimeline } from "./activityNormalize";
import type { EventRecord } from "./types";

describe("activityNormalize", () => {
  test("merges consecutive streamed thought deltas into one entry", () => {
    const evs: EventRecord[] = [
      { id: 1, run_id: "r1", step_id: "s1", kind: "thought", text: "Let me ", ts: 100 },
      { id: 2, run_id: "r1", step_id: "s1", kind: "thought", text: "inspect ", ts: 120 },
      { id: 3, run_id: "r1", step_id: "s1", kind: "thought", text: "the file.", ts: 140 },
    ];
    const items = normalizeTimeline(evs);
    expect(items.length).toBe(1);
    expect(items[0].category).toBe("thought");
    expect(items[0].text).toBe("Let me inspect the file.");
  });

  test("groups >=3 consecutive passing Read tool calls without collapsing failures", () => {
    const evs: EventRecord[] = [
      { id: 1, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file a.ts", ts: 1 },
      { id: 2, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file b.ts", ts: 2 },
      { id: 3, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file c.ts", ts: 3 },
      { id: 4, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file missing.ts ERROR: not found", ts: 4 },
      { id: 5, run_id: "r1", step_id: "s1", kind: "tool", text: "edit_file a.ts", ts: 5 },
    ];
    const norm = normalizeTimeline(evs);
    expect(norm[3].failed).toBe(true);
    const display = groupConsecutiveToolRuns(norm);
    expect(display.length).toBe(3);
    expect(display[0].kind).toBe("group");
    expect(display[0].groupLabel).toBe("Read ×3");
    expect(display[0].entries?.length).toBe(3);
    expect(display[1].kind).toBe("entry");
    expect(display[1].entry?.failed).toBe(true);
    expect(display[2].kind).toBe("entry");
  });

  test("extracts MCP server badge and command exit codes", () => {
    const evs: EventRecord[] = [
      { id: 1, run_id: "r1", step_id: "s1", kind: "tool", text: "mcp__github__list_prs", ts: 1 },
      { id: 2, run_id: "r1", step_id: "s1", kind: "command", text: "$ bun test\nexit code 1", ts: 2 },
    ];
    const norm = normalizeTimeline(evs);
    expect(norm[0].mcpServer).toBe("github");
    expect(norm[1].category).toBe("command");
    expect(norm[1].exitCode).toBe(1);
    expect(norm[1].failed).toBe(true);
  });
});
