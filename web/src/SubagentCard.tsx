import { Show, createMemo, createSignal } from "solid-js";
import { ActivityWindow } from "./ActivityWindow";
import { IconChevronDown, ProviderIcon } from "./icons";
import { RichText } from "./markdown";
import type { SubagentSummary } from "./types";

function formatDur(startMs: number, endMs: number, nowMs: number): string {
  if (!startMs) return "";
  const end = endMs > 0 ? endMs : nowMs;
  const sec = Math.max(0, (end - startMs) / 1000);
  if (sec < 60) return `${sec.toFixed(1)}s`;
  return `${Math.floor(sec / 60)}m ${Math.floor(sec % 60)}s`;
}

function firstPreviewLine(text: string): string {
  for (const raw of text.split("\n")) {
    const clean = raw.replace(/^[#>*\-\s`]+/, "").trim();
    if (clean.length > 0) return clean.slice(0, 120);
  }
  return "";
}

export interface SubagentCardProps {
  subagent: SubagentSummary;
  nowMs: number;
  defaultExpanded?: boolean;
  onOpenColumn: (runId: string) => void;
  onCancel: (runId: string) => void;
}

export function SubagentCard(props: SubagentCardProps) {
  const [expanded, setExpanded] = createSignal(props.defaultExpanded ?? false);

  const run = () => props.subagent.run;
  const steps = () => props.subagent.steps;
  const events = () => props.subagent.events;

  const modelBadge = createMemo(() => {
    const first = steps()[0];
    const prov = first?.provider || "agent";
    const mod = first?.model || "";
    return mod ? `${prov} · ${mod}` : prov;
  });

  const activityEvents = createMemo(() =>
    events().filter(
      (e) =>
        e.kind === "command" ||
        e.kind === "tool" ||
        e.kind === "thought" ||
        e.kind === "info",
    ),
  );

  const outputText = createMemo(() =>
    steps()
      .map((s) => s.output)
      .filter(Boolean)
      .join("\n\n"),
  );

  const summaryLine = createMemo(() => {
    const out = firstPreviewLine(outputText());
    if (out) return out;
    const evs = activityEvents();
    if (evs.length > 0) return evs[evs.length - 1].text;
    return run().prompt.slice(0, 110);
  });

  const statusCls = () => {
    const s = run().status;
    if (s === "running") return "running";
    if (s === "completed") return "ok";
    if (s === "failed" || s === "rejected") return "err";
    return "muted";
  };

  const statusLabel = () => {
    const s = run().status;
    if (s === "running") return "Running";
    if (s === "completed") return "Done";
    if (s === "failed") return "Failed";
    if (s === "cancelled") return "Stopped";
    return s;
  };

  return (
    <div
      class={`subagent-card st-${statusCls()} ${expanded() ? "expanded" : ""}`}
      data-subagent-id={run().id}
    >
      <button
        type="button"
        class="subagent-head"
        onClick={() => setExpanded((v) => !v)}
      >
        <div class="subagent-head-top">
          <span class="subagent-ico">
            <Show
              when={run().status === "running"}
              fallback={
                <ProviderIcon
                  provider={steps()[0]?.provider}
                  model={steps()[0]?.model}
                  preferModel={Boolean(steps()[0]?.model)}
                  size={13}
                />
              }
            >
              <span class="mini-spinner" />
            </Show>
          </span>
          <span class="subagent-role">{run().role || "Subagent"}</span>
          <span class="tp-tag">{modelBadge()}</span>
          <Show when={run().worktree_branch}>
            <span class="tp-tag wt-tag">⎇ {run().worktree_branch}</span>
          </Show>
          <span class="spacer" />
          <span class={`subagent-state st-${statusCls()}`}>
            {statusLabel()}
            <Show when={run().created_at > 0}>
              {" · "}
              {formatDur(run().created_at, run().finished_at, props.nowMs)}
            </Show>
          </span>
          <span class={`subagent-chev ${expanded() ? "open" : ""}`}>
            <IconChevronDown size={12} />
          </span>
        </div>

        <Show when={!expanded()}>
          <div class="subagent-preview">{summaryLine()}</div>
        </Show>
      </button>

      <Show when={expanded()}>
        <div class="subagent-body">
          <div class="subagent-brief">
            <span class="subagent-brief-label">Task</span>
            <span>{run().prompt}</span>
          </div>

          <Show when={activityEvents().length > 0}>
            <ActivityWindow
              events={activityEvents()}
              running={run().status === "running"}
              startedAt={run().created_at}
              finishedAt={run().finished_at}
              nowMs={props.nowMs}
              compact
            />
          </Show>

          <Show
            when={outputText()}
            fallback={
              <div class="turn-streaming" style="padding: 4px 0;">
                <Show when={run().status === "running"} fallback={<span>{run().error || "No output yet."}</span>}>
                  <span class="wave-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span class="shimmer-text">Subagent thinking…</span>
                </Show>
              </div>
            }
          >
            <div class="subagent-output">
              <RichText text={outputText()} />
            </div>
          </Show>

          <div class="subagent-foot">
            <button
              type="button"
              class="mini-btn"
              onClick={(e) => {
                e.stopPropagation();
                props.onOpenColumn(run().id);
              }}
            >
              Open in column ↗
            </button>
            <Show when={run().status === "running"}>
              <button
                type="button"
                class="mini-btn danger-text"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCancel(run().id);
                }}
              >
                Stop
              </button>
            </Show>
            <span class="spacer" />
            <button
              type="button"
              class="mini-btn"
              onClick={(e) => {
                e.stopPropagation();
                setExpanded(false);
              }}
            >
              Collapse
            </button>
          </div>
        </div>
      </Show>
    </div>
  );
}
