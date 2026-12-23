import { Show, createEffect, createMemo, createSignal } from "solid-js";
import { ActivityWindow } from "./ActivityWindow";
import { api } from "./api";
import { IconBranch, IconChevronDown, ProviderIcon } from "./icons";
import { RichText } from "./markdown";
import type { RunDetailResponse, SubagentSummary } from "./types";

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
  onSteer?: (runId: string, note: string) => void;
  onPromote?: (runId: string, targetWorkspace?: string) => void;
}

export function SubagentCard(props: SubagentCardProps) {
  // Default to compact T3-style link row; clicking opens the subagent in the next chat column,
  // while the inline peek button lets you expand output/controls in-place if desired.
  const [expanded, setExpanded] = createSignal(props.defaultExpanded ?? false);
  const [steerOpen, setSteerOpen] = createSignal(false);
  const [steerText, setSteerText] = createSignal("");
  const [peekDetail, setPeekDetail] = createSignal<RunDetailResponse | null>(null);
  const [peekLoading, setPeekLoading] = createSignal(false);

  // Completed subagent summaries are shipped compact from the server; lazily fetch full
  // output + events only when the user actually expands inline peek.
  createEffect(
    () => ({ exp: expanded(), id: props.subagent.run.id, st: props.subagent.run.status }),
    ({ exp, id, st }) => {
      const curPeek = peekDetail();
      if (curPeek && (curPeek.run.id !== id || st === "running")) {
        setPeekDetail(null);
      }
      if (!exp || !id || st === "running") {
        setPeekLoading(false);
        return;
      }
      if (peekDetail()?.run.id === id) return;
      let cancelled = false;
      setPeekLoading(true);
      void api
        .runDetail(id)
        .then((d) => {
          if (
            !cancelled &&
            d.run.id === id &&
            props.subagent.run.id === id &&
            props.subagent.run.status !== "running"
          ) {
            setPeekDetail(d);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setPeekLoading(false);
        });
      return () => {
        cancelled = true;
      };
    },
  );

  const activePeek = () => {
    const p = peekDetail();
    return p && p.run.id === props.subagent.run.id && props.subagent.run.status !== "running"
      ? p
      : null;
  };
  const run = () => activePeek()?.run ?? props.subagent.run;
  const steps = () => activePeek()?.steps ?? props.subagent.steps;
  const events = () => activePeek()?.events ?? props.subagent.events;
  const isExternalT3 = () => (run().external_ref || "").startsWith("t3code:");
  const isExternalAgy = () => (run().external_ref || "").startsWith("antigravity:");
  const isExternalSub = () => isExternalT3() || isExternalAgy();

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

  const latestLiveAction = createMemo(() => {
    const evs = activityEvents();
    if (evs.length === 0) return null;
    const last = evs[evs.length - 1];
    const prefix =
      last.kind === "command"
        ? "$"
        : last.kind === "tool"
          ? "·"
          : last.kind === "thought"
            ? "·"
            : "•";
    const text = (last.text || "").replace(/\s+/g, " ").trim().slice(0, 110);
    return text ? { prefix, text, kind: last.kind } : null;
  });

  const outputText = createMemo(() => {
    const fromSteps = steps()
      .map((s) => s.output)
      .filter(Boolean)
      .join("\n\n");
    if (fromSteps) return fromSteps;
    // Fallback to live streamed chunks before step output catches up
    const chunks = events()
      .filter((e) => e.kind === "chunk" && e.text)
      .map((e) => e.text)
      .join("");
    return chunks;
  });

  const summaryLine = createMemo(() => {
    if (run().status === "running") {
      const act = latestLiveAction();
      if (act) return `${act.prefix} ${act.text}`;
    }
    const out = firstPreviewLine(outputText());
    if (out) return out;
    const act = latestLiveAction();
    if (act) return `${act.prefix} ${act.text}`;
    return run().prompt.slice(0, 110);
  });

  const statusCls = () => {
    const s = run().status;
    if (s === "running") return "running";
    if (s === "waiting_input" || s === "waiting_approval") return "warn";
    if (s === "completed") return "ok";
    if (s === "failed" || s === "rejected") return "err";
    return "muted";
  };

  const statusLabel = () => {
    const s = run().status;
    if (s === "running") return "Live";
    if (s === "waiting_input") return "Input";
    if (s === "waiting_approval") return "Approval";
    if (s === "completed") return "Done";
    if (s === "failed") return "Failed";
    if (s === "cancelled") return "Stopped";
    return s;
  };

  const promoteWs = () => {
    const w = (run().workspace || "").trim();
    return w && w !== "home" ? w : "main";
  };

  const submitSteer = (e: SubmitEvent) => {
    e.preventDefault();
    const note = steerText().trim();
    if (!note || !props.onSteer) return;
    props.onSteer(run().id, note);
    setSteerText("");
    setSteerOpen(false);
  };

  const displayLabel = createMemo(() => {
    const role = (run().role || "").trim();
    const title = (run().title || "").trim();
    if (role && title && title.toLowerCase() !== role.toLowerCase()) {
      return `${role} — ${title}`;
    }
    return role || title || "Subagent";
  });

  return (
    <div
      class={`subagent-card subagent-link-card st-${statusCls()} ${expanded() ? "expanded" : ""}`}
      data-subagent-id={run().id}
    >
      <div class="subagent-link-bar">
        <button
          type="button"
          class="subagent-head subagent-link-row"
          title={`Open ${displayLabel()} in the next chat column`}
          onClick={() => props.onOpenColumn(run().id)}
        >
          <Show
            when={run().status === "running"}
            fallback={<span class={`t-dot ${statusCls()}`} />}
          >
            <span class="mini-spinner" />
          </Show>
          <span class="subagent-role subagent-link-title">{displayLabel()}</span>
          <Show when={!expanded() && summaryLine()}>
            <span class="subagent-inline-preview">{summaryLine()}</span>
          </Show>
          <Show when={run().worktree_branch}>
            <span class="tp-tag wt-tag">
              <IconBranch size={10} />
              <span>{run().worktree_branch}</span>
            </span>
          </Show>
          <span class={`subagent-state st-${statusCls()}`}>
            {run().created_at > 0
              ? formatDur(run().created_at, run().finished_at, run().finished_at > 0 ? 0 : props.nowMs)
              : statusLabel()}
          </span>
          <span class="subagent-open-arrow" aria-hidden="true">↗</span>
        </button>

        <button
          type="button"
          class={`subagent-peek-btn ${expanded() ? "open" : ""}`}
          title={expanded() ? "Hide inline preview" : "Peek inline without leaving this chat"}
          aria-label={expanded() ? "Hide inline preview" : "Peek inline"}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
        >
          <span class={`subagent-chev ${expanded() ? "open" : ""}`}>
            <IconChevronDown size={11} />
          </span>
        </button>
      </div>

      <Show when={expanded()}>
        <div class="subagent-body">
          <div class="subagent-brief">
            <span class="subagent-brief-label" style="display:inline-flex;align-items:center;gap:5px;">
              <ProviderIcon
                provider={steps()[0]?.provider}
                model={steps()[0]?.model}
                preferModel={Boolean(steps()[0]?.model)}
                size={11}
              />
              <span>{modelBadge()}</span>
              <Show when={run().workspace && run().workspace !== "home"}>
                <span>· /{run().workspace}</span>
              </Show>
            </span>
            <span class="subagent-brief-text" title={run().prompt}>{run().prompt}</span>
          </div>

          <Show when={run().status === "running" && latestLiveAction()}>
            {(act) => (
              <div class={`subagent-live-line kind-${act().kind}`}>
                <span class="subagent-live-dot" />
                <span class="subagent-live-prefix">{act().prefix}</span>
                <span class="subagent-live-text">{act().text}</span>
              </div>
            )}
          </Show>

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
                <Show
                  when={run().status === "running" || peekLoading()}
                  fallback={<span>{run().error || "No output yet."}</span>}
                >
                  <span class="wave-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span class="shimmer-text">
                    {peekLoading()
                      ? "Loading subagent output…"
                      : latestLiveAction()
                        ? "Streaming subagent activity…"
                        : "Subagent thinking…"}
                  </span>
                </Show>
              </div>
            }
          >
            <div class="subagent-output">
              <RichText text={outputText()} allowHtmlRender />
            </div>
          </Show>

          <Show when={steerOpen() && props.onSteer}>
            <form class="subagent-steer-row" onSubmit={submitSteer}>
              <input
                type="text"
                class="subagent-steer-input"
                placeholder={
                  run().status === "running"
                    ? "Redirect or add guidance to this running subagent…"
                    : "Send a follow-up to this subagent…"
                }
                value={steerText()}
                onInput={(e) => setSteerText(e.currentTarget.value)}
                onClick={(e) => e.stopPropagation()}
              />
              <button type="submit" class="mini-btn primary" disabled={!steerText().trim()}>
                Send
              </button>
              <button
                type="button"
                class="mini-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setSteerOpen(false);
                }}
              >
                Cancel
              </button>
            </form>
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
            <Show when={props.onSteer && !isExternalSub()}>
              <button
                type="button"
                class="mini-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setSteerOpen((v) => !v);
                }}
              >
                {run().status === "running" ? "Steer" : "Follow up"}
              </button>
            </Show>
            <Show when={props.onPromote && !isExternalSub()}>
              <button
                type="button"
                class="mini-btn"
                title={`Move to /${promoteWs()} project row`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onPromote?.(run().id, promoteWs());
                }}
              >
                ↗ /{promoteWs()}
              </button>
            </Show>
            <Show when={run().status === "running" && !isExternalSub()}>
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
            <Show when={isExternalT3()}>
              <span class="tp-tag">Synced from T3 Code</span>
            </Show>
            <Show when={isExternalAgy()}>
              <span class="tp-tag">Antigravity subagent</span>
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
