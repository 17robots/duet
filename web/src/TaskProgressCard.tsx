import { For, Show, createMemo, createSignal } from "solid-js";
import { IconChevronDown } from "./icons";

export interface TaskStepItem {
  text: string;
  status: "pending" | "in_progress" | "done" | "skipped" | "failed";
}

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

export function TaskProgressCard(props: { tasks: TaskStepItem[]; running?: boolean }) {
  const [userExpanded, setUserExpanded] = createSignal<boolean | null>(null);
  const doneCount = createMemo(
    () => props.tasks.filter((t) => t.status === "done" || t.status === "skipped").length,
  );
  const activeTask = createMemo(
    () => props.tasks.find((t) => t.status === "in_progress") ?? null,
  );
  const pct = createMemo(() =>
    props.tasks.length > 0 ? Math.round((doneCount() / props.tasks.length) * 100) : 0,
  );
  const allDone = createMemo(
    () => props.tasks.length > 0 && doneCount() === props.tasks.length,
  );
  const expanded = createMemo(() => {
    const u = userExpanded();
    if (u !== null) return u;
    return !allDone();
  });

  return (
    <Show when={props.tasks.length > 0 && !allDone()}>
      <div class="tasks-card">
        <button
          type="button"
          class="tasks-card-head"
          onClick={() => setUserExpanded(!expanded())}
        >
          <span class={`tasks-head-dot ${allDone() ? "ok" : activeTask() ? "live" : ""}`} />
          <span class="tasks-head-title">
            <Show
              when={!expanded() && activeTask()}
              fallback={allDone() ? "All tasks completed" : "Tasks"}
            >
              <span class={props.running !== false ? "shimmer-text" : ""}>
                {activeTask()!.text}
              </span>
            </Show>
          </span>
          <span class="tasks-count-pill">
            {doneCount()}/{props.tasks.length}
          </span>
          <span class="tasks-mini-track" aria-hidden="true">
            <span class="tasks-mini-fill" style={{ transform: `scaleX(${Math.max(0, Math.min(1, pct() / 100))})` }} />
          </span>
          <span class={`t3-think-chev ${expanded() ? "open" : ""}`}>
            <IconChevronDown size={11} />
          </span>
        </button>

        <Show when={expanded()}>
          <div class="tasks-list">
            <For each={props.tasks} keyed={false}>
              {(task) => (
                <div class={`task-row st-${task().status}`}>
                  <span class={`task-ico st-${task().status}`}>
                    {task().status === "done"
                      ? "✓"
                      : task().status === "failed"
                        ? "✕"
                        : task().status === "skipped"
                          ? "–"
                          : task().status === "in_progress"
                            ? "●"
                            : "○"}
                  </span>
                  <span
                    class={`task-text ${task().status === "in_progress" && props.running !== false ? "shimmer-text" : ""}`}
                  >
                    {task().text}
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}
