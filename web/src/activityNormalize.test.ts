import { describe, expect, test } from "bun:test";
import {
  filterTimelineByVisibility,
  filterTimelineItems,
  formatClockTime,
  groupConsecutiveToolRuns,
  normalizeTimeline,
  summarizeActivityNatural,
} from "./activityNormalize";
import type { EventRecord, RunPromptRecord } from "./types";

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

  test("filterTimelineItems preserves approvals under hide_ok and zen visibility modes", () => {
    const evs: EventRecord[] = [
      { id: 1, run_id: "r1", step_id: "s1", kind: "thought", text: "Planning edit", ts: 10 },
      { id: 2, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file foo.ts", ts: 20 },
      { id: 3, run_id: "r1", step_id: "s1", kind: "command", text: "$ bun test\nexit code 1", ts: 30 },
    ];
    const approvals: RunPromptRecord[] = [
      {
        id: "p1",
        run_id: "r1",
        step_id: "s1",
        title: "Run shell command",
        description: "rm -rf build",
        spec_json: "{}",
        status: "answered",
        response_json: JSON.stringify({ answers: { decision: "Allow once" } }),
        is_secret: false,
        created_at: 25,
        answered_at: 26,
      },
    ];
    const items = normalizeTimeline(evs, approvals);
    expect(items.length).toBe(4);

    // Visibility filtering hides passing tools & resolved OK approvals in "all" category
    expect(filterTimelineByVisibility(items, "all").length).toBe(4);
    expect(filterTimelineByVisibility(items, "hide_ok").map((x) => x.category)).toEqual([
      "thought",
      "command",
    ]);
    expect(filterTimelineByVisibility(items, "zen").map((x) => x.category)).toEqual([
      "thought",
      "command",
    ]);

    // Explicitly selecting "approval" filter pill ALWAYS returns approval items even under hide_ok / zen
    expect(filterTimelineItems(items, "all", "approval").length).toBe(1);
    expect(filterTimelineItems(items, "hide_ok", "approval").length).toBe(1);
    expect(filterTimelineItems(items, "zen", "approval").length).toBe(1);
    expect(filterTimelineItems(items, "hide_ok", "approval")[0].category).toBe("approval");

    // Other category filters still respect visibility mode
    expect(filterTimelineItems(items, "hide_ok", "command").map((x) => x.failed)).toEqual([true]);
    expect(filterTimelineItems(items, "all", "command").length).toBe(2);
    expect(filterTimelineItems(items, "zen", "thought").length).toBe(1);
  });

  test("re-exports summarizeActivityNatural and formatClockTime", () => {
    const evs: EventRecord[] = [
      { id: 1, run_id: "r1", step_id: "s1", kind: "tool", text: "gh pr view 21", ts: 1 },
      { id: 2, run_id: "r1", step_id: "s1", kind: "command", text: "$ bun test", ts: 2 },
      { id: 3, run_id: "r1", step_id: "s1", kind: "tool", text: "custom_action foo", ts: 3 },
    ];
    const items = normalizeTimeline(evs);
    expect(summarizeActivityNatural(items)).toBe(
      "Read 1 pull request, ran 1 command, and performed 1 other action",
    );
    expect(formatClockTime(0)).toBe("");
    expect(formatClockTime(new Date(2026, 0, 1, 0, 26).getTime())).toBe("12:26 AM");
  });
});
