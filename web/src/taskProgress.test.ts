import { describe, expect, test } from "bun:test";
import { selectActiveTasks } from "./taskProgress";

const SAMPLE_TASKS = JSON.stringify([
  { title: "Inspect logs", status: "done" },
  { title: "Apply patch", status: "in_progress" },
  { title: "Run tests", status: "pending" },
]);

const NEXT_TASKS = JSON.stringify([
  { title: "Fresh step", status: "in_progress" },
]);

describe("selectActiveTasks", () => {
  test("returns latest tasks while run is active", () => {
    const out = selectActiveTasks(
      [{ kind: "tasks", step_id: "s1", text: SAMPLE_TASKS }],
      "running",
      [{ step_id: "s1", status: "running" }],
    );
    expect(out).toHaveLength(3);
    expect(out[1]).toEqual({ text: "Apply patch", status: "in_progress" });
  });

  test("hides tasks immediately when run is stopped (cancelled), failed, or rejected", () => {
    const events = [{ kind: "tasks", step_id: "s1", text: SAMPLE_TASKS }];
    expect(selectActiveTasks(events, "cancelled")).toEqual([]);
    expect(selectActiveTasks(events, "failed")).toEqual([]);
    expect(selectActiveTasks(events, "rejected")).toEqual([]);
  });

  test("does not resurrect tasks from before a stop when a new turn starts", () => {
    const events = [
      { kind: "tasks", step_id: "s1", text: SAMPLE_TASKS },
      { kind: "step_cancelled", step_id: "s1", text: "Cancelled" },
      { kind: "run_cancelled", text: "Stopped by user" },
      { kind: "steer", step_id: "s2", text: "Try another approach" },
      { kind: "step_started", step_id: "s2" },
    ];
    expect(
      selectActiveTasks(events, "running", [
        { step_id: "s1", status: "cancelled" },
        { step_id: "s2", status: "running" },
      ]),
    ).toEqual([]);
  });

  test("shows fresh tasks published after a previous stop", () => {
    const events = [
      { kind: "tasks", step_id: "s1", text: SAMPLE_TASKS },
      { kind: "run_cancelled", text: "Stopped by user" },
      { kind: "step_started", step_id: "s2" },
      { kind: "tasks", step_id: "s2", text: NEXT_TASKS },
    ];
    expect(
      selectActiveTasks(events, "running", [
        { step_id: "s1", status: "cancelled" },
        { step_id: "s2", status: "running" },
      ]),
    ).toEqual([{ text: "Fresh step", status: "in_progress" }]);
  });

  test("hides tasks belonging to a cancelled/failed step even without a cancel event", () => {
    const events = [{ kind: "tasks", step_id: "s1", text: SAMPLE_TASKS }];
    expect(
      selectActiveTasks(events, "running", [
        { step_id: "s1", status: "cancelled" },
        { step_id: "s2", status: "running" },
      ]),
    ).toEqual([]);
  });

  test("treats an explicit empty tasks event as clearing previous tasks", () => {
    const events = [
      { kind: "tasks", step_id: "s1", text: SAMPLE_TASKS },
      { kind: "tasks", step_id: "s1", text: "[]" },
    ];
    expect(selectActiveTasks(events, "running")).toEqual([]);
  });

  test("preserves tasks when waiting for input or approval", () => {
    const events = [{ kind: "tasks", step_id: "s1", text: SAMPLE_TASKS }];
    expect(selectActiveTasks(events, "waiting_input")).toHaveLength(3);
    expect(selectActiveTasks(events, "waiting_approval")).toHaveLength(3);
  });
});
