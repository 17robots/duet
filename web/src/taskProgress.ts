export interface TaskStepItem {
  text: string;
  status: "pending" | "in_progress" | "done" | "skipped" | "failed";
}

export interface TaskEventLike {
  kind: string;
  text?: string;
  step_id?: string;
}

export interface TaskStepStatusLike {
  step_id: string;
  status: string;
}

const STOPPED_STATUSES = new Set(["cancelled", "failed", "rejected"]);

function normalizeStatus(raw: unknown): TaskStepItem["status"] {
  const s = String(raw ?? "").toLowerCase().trim();
  if (s === "done" || s === "completed" || s === "complete" || s === "finished") return "done";
  if (s === "in_progress" || s === "running" || s === "active" || s === "working") return "in_progress";
  if (s === "skipped" || s === "cancelled" || s === "canceled") return "skipped";
  if (s === "failed" || s === "error") return "failed";
  return "pending";
}

export function parseTaskStepsJson(rawJson: string): TaskStepItem[] {
  if (!rawJson || rawJson.length < 2) return [];
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).steps)
        ? ((parsed as Record<string, unknown>).steps as unknown[])
        : parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).todos)
          ? ((parsed as Record<string, unknown>).todos as unknown[])
          : [];
    const out: TaskStepItem[] = [];
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const text = String(o.text ?? o.title ?? o.content ?? o.activeForm ?? "").trim();
      if (!text) continue;
      out.push({ text, status: normalizeStatus(o.status) });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Selects the current live task checklist for a thread.
 * Clears tasks immediately when a process/run is stopped (`cancelled`), `failed`, or `rejected`,
 * and prevents pre-stop tasks from reappearing if the thread is later resumed with a new turn.
 */
export function selectActiveTasks(
  events: readonly TaskEventLike[],
  runStatus?: string,
  steps?: readonly TaskStepStatusLike[],
): TaskStepItem[] {
  if (runStatus && STOPPED_STATUSES.has(runStatus)) return [];

  let stoppedStepIds: Set<string> | null = null;
  if (steps && steps.length > 0) {
    for (const s of steps) {
      if (STOPPED_STATUSES.has(s.status)) {
        if (!stoppedStepIds) stoppedStepIds = new Set<string>();
        stoppedStepIds.add(s.step_id);
      }
    }
  }

  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (
      ev.kind === "run_cancelled" ||
      ev.kind === "step_cancelled" ||
      ev.kind === "run_failed" ||
      ev.kind === "step_failed"
    ) {
      return [];
    }
    if (ev.kind === "tasks") {
      if (ev.step_id && stoppedStepIds?.has(ev.step_id)) {
        return [];
      }
      return ev.text ? parseTaskStepsJson(ev.text) : [];
    }
  }
  return [];
}
