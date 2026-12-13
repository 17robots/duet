import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { ActivityWindow } from "./ActivityWindow";
import { IconBranch, IconChevronDown, IconSparkles } from "./icons";
import { RichText } from "./markdown";
import {
  type BuiltinSlashCommand,
  type ContextTag,
  MentionComposer,
  buildTaggedPrompt,
} from "./MentionMenu";
import { EffortModePicker, ModelPicker } from "./ModelPicker";
import { SubagentCard } from "./SubagentCard";
import type {
  ColumnWidthPreset,
  EventRecord,
  ProviderStatus,
  RunDetailResponse,
  WorkflowFileInfo,
} from "./types";

export const MODEL_PRESETS: Record<string, string[]> = {
  claude: ["", "sonnet", "opus", "haiku"],
  codex: ["", "gpt-5.4", "o3"],
  gemini: ["", "gemini-2.5-pro", "gemini-2.5-flash"],
};

const WIDTH_LABELS: Record<ColumnWidthPreset, string> = {
  narrow: "⅓",
  half: "½",
  wide: "⅔",
  full: "1",
};

export function statusMeta(status: string): { label: string; cls: string; icon: string } {
  if (status === "running") return { label: "Running", cls: "running", icon: "" };
  if (status === "waiting_approval") return { label: "Approval", cls: "warn", icon: "" };
  if (status === "rate_limited") return { label: "Rate Limited", cls: "warn", icon: "⏳" };
  if (status === "completed") return { label: "Done", cls: "ok", icon: "✓" };
  if (status === "failed") return { label: "Failed", cls: "err", icon: "✕" };
  if (status === "rejected") return { label: "Rejected", cls: "err", icon: "✕" };
  if (status === "cancelled") return { label: "Stopped", cls: "muted", icon: "■" };
  if (status === "files") return { label: "Files", cls: "muted", icon: "" };
  if (status === "diff") return { label: "Git / PR", cls: "ok", icon: "" };
  if (status === "preview") return { label: "Preview", cls: "ok", icon: "" };
  if (status === "shell") return { label: "Shell", cls: "ok", icon: "" };
  return { label: "Draft", cls: "muted", icon: "" };
}

function statusDotClass(status: string): string {
  if (status === "running") return "t-dot running";
  if (status === "completed") return "t-dot ok";
  if (status === "waiting_approval" || status === "rate_limited") return "t-dot warn";
  if (status === "failed" || status === "rejected" || status === "cancelled") return "t-dot err";
  return "t-dot";
}

function formatDuration(startMs: number, endMs: number, nowMs: number): string {
  if (!startMs) return "";
  const end = endMs > 0 ? endMs : nowMs;
  const sec = Math.max(0, (end - startMs) / 1000);
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}m ${s}s`;
}

function formatCountdown(targetMs: number, nowMs: number): string {
  if (!targetMs) return "";
  const rem = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  if (rem <= 0) return "resuming…";
  if (rem < 60) return `${rem}s`;
  const m = Math.floor(rem / 60);
  const s = rem % 60;
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function formatUsageLabel(inTok: number, outTok: number, costMicros: number): string {
  const total = inTok + outTok;
  if (total <= 0) return "";
  const tokStr = total >= 1000 ? `${(total / 1000).toFixed(1)}k tok` : `${total} tok`;
  if (costMicros > 0) {
    const usd = costMicros / 1_000_000;
    return `${tokStr} · $${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}`;
  }
  return tokStr;
}

function TurnDiffDisclosure(props: { diff: string; opId?: string; onRewind: (opId?: string) => void }) {
  const [open, setOpen] = createSignal(false);
  const stats = createMemo(() => {
    let adds = 0;
    let dels = 0;
    for (const line of props.diff.split("\n")) {
      if (line.startsWith("+") && !line.startsWith("+++")) adds += 1;
      else if (line.startsWith("-") && !line.startsWith("---")) dels += 1;
    }
    return { adds, dels };
  });
  return (
    <Show when={props.diff.trim().length > 0}>
      <div class="turn-diff-wrap">
        <div class="turn-diff-bar">
          <button
            type="button"
            class="activity-toggle"
            onClick={() => setOpen((v) => !v)}
          >
            <span class={`caret ${open() ? "open" : ""}`}>▸</span>
            <span>Turn diff</span>
            <span class="diff-plus">+{stats().adds}</span>
            <span class="diff-minus">-{stats().dels}</span>
          </button>
          <button
            type="button"
            class="mini-btn"
            title={
              props.opId
                ? `Restore jj operation ${props.opId}`
                : "Discard working-tree edits back to HEAD"
            }
            onClick={() => props.onRewind(props.opId)}
          >
            {props.opId ? `↺ jj op ${props.opId.slice(0, 6)}` : "↺ Rewind"}
          </button>
        </div>
        <Show when={open()}>
          <div class="turn-diff-box">
            <For each={props.diff.split("\n").slice(0, 120)}>
              {(line) => (
                <div
                  class={`diff-line ${
                    line.startsWith("+++") || line.startsWith("---")
                      ? "dl-file"
                      : line.startsWith("@@")
                        ? "dl-hunk"
                        : line.startsWith("+")
                          ? "dl-add"
                          : line.startsWith("-")
                            ? "dl-del"
                            : "dl-ctx"
                  }`}
                >
                  {line || " "}
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

export interface SideChatSummaryItem {
  id: string;
  title: string;
  status: string;
  minimized: boolean;
}

export interface ThreadPaneProps {
  detail: RunDetailResponse;
  providers: ProviderStatus[];
  workflows: WorkflowFileInfo[];
  focused: boolean;
  zenFocused: boolean;
  overviewMode: boolean;
  columnWidth: ColumnWidthPreset;
  isStacked: boolean;
  canConsumeRight: boolean;
  nowMs: number;
  defaultProvider: string;
  sideOf?: { parentRunId: string; parentTitle: string } | null;
  sideChats?: SideChatSummaryItem[];
  onFocus: () => void;
  onToggleZenFocus: () => void;
  onCycleWidth: () => void;
  onConsumeRight: () => void;
  onExpel: () => void;
  onSpawnRight: () => void;
  onSpawnSideChat: (prefill?: string, turnContext?: string) => void;
  onMinimizeSideChat?: () => void;
  onRestoreSideChat?: (sideId: string) => void;
  onMinimizeSpecificSideChat?: (sideId: string) => void;
  onJumpToParent?: (parentRunId: string) => void;
  onFoldIntoParent?: (parentRunId: string, summary: string) => void;
  onOpenSubagentColumn: (subRunId: string) => void;
  onCancelSubagent: (subRunId: string) => void;
  onDelegateSubagent: (payload: {
    role: string;
    prompt: string;
    provider: string;
    model: string;
    useWorktree: boolean;
  }) => void;
  onRewind: (opId?: string) => void;
  onResumeRun: (provider?: string, model?: string) => void;
  onBuiltinCommand: (cmd: BuiltinSlashCommand, arg: string) => void;
  onClosePane: () => void;
  onCancel: () => void;
  onApprove: (stepId: string, note: string) => void;
  onReject: (stepId: string, note: string) => void;
  onRetry: (stepId: string, note: string) => void;
  onSteer: (note: string, provider: string, model: string, effort?: string, mode?: string) => void;
}

export function ThreadPane(props: ThreadPaneProps) {
  const [composerText, setComposerText] = createSignal("");
  const [composerTags, setComposerTags] = createSignal<ContextTag[]>([]);
  const [tagPulse, setTagPulse] = createSignal<{ mode: "all" | "slash"; seq: number }>({
    mode: "all",
    seq: 0,
  });
  const [composerProvider, setComposerProvider] = createSignal(
    props.detail.steps[0]?.provider || props.defaultProvider,
  );
  const [composerModel, setComposerModel] = createSignal(props.detail.steps[0]?.model || "");
  const [composerEffort, setComposerEffort] = createSignal(props.detail.run.effort || "");
  const [composerMode, setComposerMode] = createSignal(props.detail.run.interaction_mode || "default");
  const [approvalNotes, setApprovalNotes] = createSignal<Record<string, string>>({});
  const [focusedStepId, setFocusedStepId] = createSignal<string>("");
  const [stickBottom, setStickBottom] = createSignal(true);
  const [sideMenuOpen, setSideMenuOpen] = createSignal(false);
  const [delegateOpen, setDelegateOpen] = createSignal(false);
  const [delRole, setDelRole] = createSignal("Reviewer");
  const [delPrompt, setDelPrompt] = createSignal("");
  const [delProvider, setDelProvider] = createSignal(props.defaultProvider);
  const [delModel, setDelModel] = createSignal("");
  const [delWorktree, setDelWorktree] = createSignal(false);
  let streamRef: HTMLDivElement | undefined;

  const run = () => props.detail.run;
  const steps = () => props.detail.steps;
  const events = () => props.detail.events;
  const subagents = createMemo(() =>
    (props.detail.children ?? []).filter((c) => c.run.thread_kind === "subagent"),
  );

  const modelChoices = createMemo(() => MODEL_PRESETS[composerProvider()] ?? [""]);

  // Smooth smart auto-scroll while streaming unless the user scrolled up to read earlier messages.
  const streamSignature = createMemo(() => {
    let total = 0;
    for (const s of steps()) total += s.output.length + s.status.length;
    return total + events().length;
  });

  createEffect(
    () => streamSignature(),
    () => {
      if (!stickBottom() || !streamRef || props.overviewMode) return;
      requestAnimationFrame(() => {
        if (streamRef) streamRef.scrollTop = streamRef.scrollHeight;
      });
    },
  );

  const handleStreamScroll = () => {
    if (!streamRef) return;
    const dist = streamRef.scrollHeight - streamRef.scrollTop - streamRef.clientHeight;
    setStickBottom(dist < 64);
  };

  const jumpToBottom = () => {
    setStickBottom(true);
    if (streamRef) {
      streamRef.scrollTo({ top: streamRef.scrollHeight, behavior: "smooth" });
    }
  };

  const isWorkflow = createMemo(() => steps().length > 1 || run().workflow_name !== "quick");
  const stMeta = createMemo(() => statusMeta(run().status));

  const eventsByStep = createMemo(() => {
    const map = new Map<string, EventRecord[]>();
    for (const ev of events()) {
      if (ev.kind === "chunk" || !ev.step_id) continue;
      if (ev.kind === "step_started" || ev.kind === "step_completed") continue;
      const list = map.get(ev.step_id) ?? [];
      list.push(ev);
      map.set(ev.step_id, list);
    }
    return map;
  });

  const primaryTag = createMemo(() => {
    if (run().workflow_name !== "quick") return run().workflow_name;
    const first = steps()[0];
    const id = first?.provider || props.defaultProvider;
    return props.providers.find((p) => p.id === id)?.label ?? id;
  });

  const [copiedTurnId, setCopiedTurnId] = createSignal("");
  const [switchProv, setSwitchProv] = createSignal("");

  const usageLabel = createMemo(() =>
    formatUsageLabel(
      run().input_tokens ?? 0,
      run().output_tokens ?? 0,
      run().cost_micros ?? 0,
    ),
  );

  const otherAvailableProviders = createMemo(() => {
    const cur = steps()[0]?.provider || "";
    return props.providers.filter((p) => p.available && p.id !== cur);
  });

  const handleSend = () => {
    const note = composerText().trim();
    const tags = composerTags();
    if (!note && tags.length === 0) return;
    setStickBottom(true);
    setComposerText("");
    setComposerTags([]);
    const cwd = run().cwd || ".";
    void buildTaggedPrompt(note, tags, cwd).then((finalText) => {
      props.onSteer(finalText, composerProvider(), composerModel(), composerEffort(), composerMode());
    });
  };

  const latestOutputText = () => {
    const list = steps();
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].output.trim()) return list[i].output.trim();
    }
    return "";
  };

  return (
    <article
      class={`thread-pane ${props.sideOf ? "side-pane" : ""} ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""} status-border-${run().status}`}
      onMouseDown={() => props.onFocus()}
    >
      {/* Clean single-line T3 header with explicit status badge + Side Chat & Focus controls */}
      <header class="tp-header">
        <div class="tp-header-left">
          <Show when={props.sideOf}>
            {(s) => (
              <button
                type="button"
                class="side-badge-pill"
                title={`Branched from "${s().parentTitle}" — click to jump to parent`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onJumpToParent?.(s().parentRunId);
                }}
              >
                <IconBranch size={11} />
                <span>Side</span>
              </button>
            )}
          </Show>
          <span class={`status-pill st-${stMeta().cls}`}>
            <Show when={run().status === "running"}>
              <span class="mini-spinner" />
            </Show>
            <Show when={run().status === "waiting_approval"}>
              <span class="t-dot warn" />
            </Show>
            <Show when={stMeta().icon}>
              <span class="status-icon">{stMeta().icon}</span>
            </Show>
            <span>{stMeta().label}</span>
            <Show when={run().status === "running" && run().created_at > 0}>
              <span class="status-dur">
                {formatDuration(run().created_at, run().finished_at, props.nowMs)}
              </span>
            </Show>
          </span>

          <span class="tp-title" title={run().prompt || run().workflow_name}>
            {run().role ? `${run().role}: ` : ""}
            {run().prompt || run().workflow_name}
          </span>
          <span class="tp-tag">{primaryTag()}</span>
          <Show when={run().worktree_branch}>
            <span class="tp-tag wt-tag" title={run().worktree_path}>
              ⎇ {run().worktree_branch}
            </span>
          </Show>
          <Show when={(props.sideChats?.length ?? 0) > 0}>
            <div class="menu-anchor">
              <button
                type="button"
                class={`side-count-btn ${sideMenuOpen() ? "open" : ""}`}
                title="View, restore, or minimize side chats branched from this thread"
                onClick={(e) => {
                  e.stopPropagation();
                  setSideMenuOpen((v) => !v);
                }}
              >
                <IconBranch size={11} />
                <span>{props.sideChats!.length}</span>
                <IconChevronDown size={10} />
              </button>
              <Show when={sideMenuOpen()}>
                <div
                  class="glass-menu side-list-popover"
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <div class="ws-menu-head">
                    <span class="menu-section-label">Side Chats</span>
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => {
                        setSideMenuOpen(false);
                        props.onSpawnSideChat();
                      }}
                    >
                      + New
                    </button>
                  </div>
                  <div class="menu-list">
                    <For each={props.sideChats!} keyed={(s) => s.id}>
                      {(sc) => (
                        <div class="menu-row side-item-row">
                          <button
                            type="button"
                            class="ws-row-hit"
                            onClick={() => {
                              setSideMenuOpen(false);
                              props.onRestoreSideChat?.(sc().id);
                            }}
                          >
                            <span class={statusDotClass(sc().status)} />
                            <span class="menu-row-stack">
                              <span class="menu-row-label">{sc().title}</span>
                              <span class="menu-row-path">
                                {sc().minimized ? "Minimized · click to open" : "Open beside thread"}
                              </span>
                            </span>
                          </button>
                          <Show when={!sc().minimized}>
                            <button
                              type="button"
                              class="ws-ord-btn"
                              title="Minimize side chat"
                              onClick={() => props.onMinimizeSpecificSideChat?.(sc().id)}
                            >
                              —
                            </button>
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>
        </div>

        <Show when={!props.overviewMode}>
          <div class="tp-actions">
            <Show when={props.sideOf && latestOutputText()}>
              <button
                type="button"
                class="icon-btn fold-btn"
                title="Send this side chat's answer back into the parent thread"
                onClick={(e) => {
                  e.stopPropagation();
                  if (props.sideOf) {
                    props.onFoldIntoParent?.(props.sideOf.parentRunId, latestOutputText());
                  }
                }}
              >
                ↵ Fold
              </button>
            </Show>
            <Show when={props.sideOf && props.onMinimizeSideChat}>
              <button
                type="button"
                class="icon-btn"
                title="Minimize side chat to dock"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onMinimizeSideChat?.();
                }}
              >
                —
              </button>
            </Show>
            <Show when={run().status === "running" || run().status === "waiting_approval"}>
              <button
                type="button"
                class="icon-btn danger"
                title="Stop run"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCancel();
                }}
              >
                Stop
              </button>
            </Show>
            <button
              type="button"
              class="icon-btn"
              title="Open a Side Chat from this thread (Alt+S or /side)"
              onClick={(e) => {
                e.stopPropagation();
                props.onSpawnSideChat();
              }}
            >
              <IconBranch size={13} />
            </button>
            <button
              type="button"
              class={`icon-btn ${props.zenFocused ? "active" : ""}`}
              title={props.zenFocused ? "Return to Niri strip (Alt+F)" : "Focus on this thread (Alt+F)"}
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleZenFocus();
              }}
            >
              {props.zenFocused ? "⤡" : "⤢"}
            </button>
            <Show when={!props.zenFocused}>
              <button
                type="button"
                class="icon-btn"
                title="Cycle column width (Alt+R)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCycleWidth();
                }}
              >
                {WIDTH_LABELS[props.columnWidth]}
              </button>
              <Show when={props.isStacked}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Expel pane (Alt+E)"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onExpel();
                  }}
                >
                  ↗
                </button>
              </Show>
              <Show when={!props.isStacked && props.canConsumeRight}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Stack right column (Alt+C)"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onConsumeRight();
                  }}
                >
                  ⇳
                </button>
              </Show>
              <button
                type="button"
                class="icon-btn"
                title="New thread right (Alt+N)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onSpawnRight();
                }}
              >
                +
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Close column (Alt+W)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onClosePane();
                }}
              >
                ×
              </button>
            </Show>
          </div>
        </Show>
      </header>

      {/* Whisper-quiet step strip (only shown on multi-step workflows) */}
      <Show when={isWorkflow()}>
        <div class="tp-dag-ribbon">
          <div class={props.zenFocused ? "zen-inner-row" : "ribbon-inner-row"}>
            <For each={steps()} keyed={(s) => s.step_id}>
              {(step) => (
                <button
                  type="button"
                  class={`dag-pill st-${step().status} ${focusedStepId() === step().step_id ? "active" : ""}`}
                  onClick={() =>
                    setFocusedStepId((prev) => (prev === step().step_id ? "" : step().step_id))
                  }
                >
                  <span class={statusDotClass(step().status)} />
                  <span>{step().title}</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>

      {/* Calm Conversational Stream */}
      <div ref={streamRef} class="tp-stream" onScroll={handleStreamScroll}>
        <div class={props.zenFocused ? "zen-inner-col" : "stream-inner-col"}>
          <Show when={run().prompt}>
            <div class="msg-user">
              <div class="msg-user-bubble">{run().prompt}</div>
            </div>
          </Show>

          <For
            each={steps().filter((s) => !focusedStepId() || s.step_id === focusedStepId())}
            keyed={(s) => s.step_id}
          >
            {(step) => {
              const isSteer = () => step().step_id.startsWith("steer_");
              const showStepHead = () => isWorkflow() || isSteer();
              const stepEvs = () => eventsByStep().get(step().step_id) ?? [];
              const noteValue = () => approvalNotes()[step().step_id] ?? "";
              const setNote = (val: string) =>
                setApprovalNotes((prev) => ({ ...prev, [step().step_id]: val }));

              return (
                <div class={`turn-block st-${step().status}`}>
                  <Show when={isSteer()}>
                    <div class="msg-user">
                      <div class="msg-user-bubble">{step().prompt}</div>
                    </div>
                  </Show>

                  <Show when={showStepHead()}>
                    <div class="turn-head">
                      <span class={statusDotClass(step().status)} />
                      <span class="turn-title">{step().title}</span>
                      <span class="turn-tag">
                        {step().kind === "agent"
                          ? step().provider || props.defaultProvider
                          : step().kind}
                      </span>
                      <span class="spacer" />
                      <Show when={step().started_at > 0}>
                        <span class="turn-time">
                          {formatDuration(step().started_at, step().finished_at, props.nowMs)}
                        </span>
                      </Show>
                      <Show
                        when={
                          step().status === "failed" ||
                          step().status === "rejected" ||
                          step().status === "cancelled"
                        }
                      >
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() => props.onRetry(step().step_id, "")}
                        >
                          Retry
                        </button>
                      </Show>
                    </div>
                  </Show>

                  <ActivityWindow
                    events={stepEvs()}
                    running={step().status === "running"}
                    startedAt={step().started_at}
                    finishedAt={step().finished_at}
                    nowMs={props.nowMs}
                  />

                  <Show when={step().status === "waiting_approval"}>
                    <div class="gate-card">
                      <div class="gate-copy">
                        <strong>Approval needed</strong>
                        <p>{step().prompt || "Review upstream output before continuing."}</p>
                      </div>
                      <div class="gate-controls">
                        <input
                          class="gate-input"
                          type="text"
                          placeholder="Optional guidance…"
                          value={noteValue()}
                          onInput={(e) => setNote(e.currentTarget.value)}
                        />
                        <button
                          type="button"
                          class="gate-btn approve"
                          onClick={() => {
                            props.onApprove(step().step_id, noteValue().trim());
                            setNote("");
                          }}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          class="gate-btn reject"
                          onClick={() => {
                            props.onReject(step().step_id, noteValue().trim());
                            setNote("");
                          }}
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  </Show>

                  <Show when={step().error && step().status !== "rate_limited"}>
                    <div class="turn-error">{step().error}</div>
                  </Show>

                  <Show when={step().output}>
                    <div class="turn-output-wrap">
                      <div class={showStepHead() ? "turn-body" : "turn-body-plain"}>
                        <RichText text={step().output} mono={step().kind === "shell"} />
                      </div>
                      <Show when={!props.overviewMode && step().status !== "running"}>
                        <div class="turn-hover-actions">
                          <button
                            type="button"
                            class="turn-act-btn"
                            title="Copy response markdown"
                            onClick={() => {
                              void navigator.clipboard?.writeText(step().output);
                              setCopiedTurnId(step().step_id);
                              window.setTimeout(() => {
                                if (copiedTurnId() === step().step_id) setCopiedTurnId("");
                              }, 1200);
                            }}
                          >
                            {copiedTurnId() === step().step_id ? "Copied ✓" : "Copy"}
                          </button>
                          <button
                            type="button"
                            class="turn-act-btn"
                            title="Branch a Side Chat from this turn"
                            onClick={() => props.onSpawnSideChat("", step().output.slice(0, 3200))}
                          >
                            <IconBranch size={11} />
                            <span>Side from here</span>
                          </button>
                        </div>
                      </Show>
                    </div>
                  </Show>

                  <Show when={step().diff_snapshot}>
                    <TurnDiffDisclosure
                      diff={step().diff_snapshot!}
                      opId={step().op_id}
                      onRewind={(opId) => props.onRewind(opId)}
                    />
                  </Show>
                </div>
              );
            }}
          </For>

          {/* Rate-Limit / Usage Exhaustion Auto-Resume Banner */}
          <Show when={run().status === "rate_limited"}>
            <div class="rate-limit-card">
              <div class="rl-head">
                <span class="status-pill st-warn">Usage Limit Reached</span>
                <Show when={(run().resume_at ?? 0) > 0}>
                  <span class="rl-countdown">
                    Auto-resumes in{" "}
                    <strong>{formatCountdown(run().resume_at!, props.nowMs)}</strong>
                  </span>
                </Show>
              </div>
              <div class="rl-msg">
                {run().rate_limit_msg || "Provider usage window exhausted — duet will automatically resume once reset."}
              </div>
              <div class="rl-actions">
                <button
                  type="button"
                  class="primary-btn"
                  onClick={() => props.onResumeRun()}
                >
                  Resume Now
                </button>
                <Show when={otherAvailableProviders().length > 0}>
                  <div class="rl-switch-wrap">
                    <select
                      class="rl-select"
                      value={switchProv() || otherAvailableProviders()[0]?.id || ""}
                      onChange={(e) => setSwitchProv(e.currentTarget.value)}
                    >
                      <For each={otherAvailableProviders()}>
                        {(p) => <option value={p.id}>Continue on {p.label}</option>}
                      </For>
                    </select>
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => {
                        const target = switchProv() || otherAvailableProviders()[0]?.id || "";
                        if (target) props.onResumeRun(target, "");
                      }}
                    >
                      Switch &amp; Resume
                    </button>
                  </div>
                </Show>
              </div>
            </div>
          </Show>

          {/* Inline Collapsible / Expandable Subagent Cards */}
          <Show when={subagents().length > 0}>
            <div class="subagents-section">
              <div class="subagents-label">
                <IconSparkles size={11} />
                <span>
                  Subagents ({subagents().length})
                </span>
              </div>
              <For each={subagents()} keyed={(s) => s.run.id}>
                {(sub) => (
                  <SubagentCard
                    subagent={sub()}
                    nowMs={props.nowMs}
                    onOpenColumn={(id) => props.onOpenSubagentColumn(id)}
                    onCancel={(id) => props.onCancelSubagent(id)}
                  />
                )}
              </For>
            </div>
          </Show>
        </div>
      </div>

      {/* Inline Quick Delegate Bar (opened via /delegate) */}
      <Show when={delegateOpen() && !props.overviewMode}>
        <form
          class="delegate-bar"
          onSubmit={(e) => {
            e.preventDefault();
            if (!delPrompt().trim()) return;
            props.onDelegateSubagent({
              role: delRole().trim() || "Subagent",
              prompt: delPrompt().trim(),
              provider: delProvider(),
              model: delModel(),
              useWorktree: delWorktree(),
            });
            setDelPrompt("");
            setDelegateOpen(false);
          }}
        >
          <div class="delegate-bar-top">
            <span class="side-badge-pill">
              <IconSparkles size={11} />
              <span>Delegate Subagent</span>
            </span>
            <input
              class="delegate-role-input"
              type="text"
              placeholder="Role (e.g. Reviewer)"
              value={delRole()}
              onInput={(e) => setDelRole(e.currentTarget.value)}
            />
            <ModelPicker
              providers={props.providers}
              provider={delProvider()}
              model={delModel()}
              onChange={(prov, mod) => {
                setDelProvider(prov);
                setDelModel(mod);
              }}
            />
            <button
              type="button"
              class={`composer-pill quiet mono ${delWorktree() ? "tinted" : ""}`}
              title="Run subagent in an isolated git worktree"
              onClick={() => setDelWorktree((v) => !v)}
            >
              ⎇ wt
            </button>
            <span class="spacer" />
            <button type="button" class="icon-btn" onClick={() => setDelegateOpen(false)}>
              ×
            </button>
          </div>
          <div class="delegate-bar-row">
            <input
              class="delegate-prompt-input"
              type="text"
              placeholder="Task for the subagent to run in parallel…"
              value={delPrompt()}
              onInput={(e) => setDelPrompt(e.currentTarget.value)}
            />
            <button type="submit" class="primary-btn" disabled={!delPrompt().trim()}>
              Spawn
            </button>
          </div>
        </form>
      </Show>

      {/* Jump-to-bottom pill when user scrolled up */}
      <Show when={!stickBottom() && !props.overviewMode}>
        <button type="button" class="jump-bottom-btn" onClick={jumpToBottom} title="Jump to latest">
          ↓ Latest
        </button>
      </Show>

      {/* Minimal T3 Floating Composer */}
      <Show when={!props.overviewMode}>
        <div class={props.zenFocused ? "zen-composer-wrap" : "strip-composer-wrap"}>
          <form
            class="tp-composer"
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
          >
            <MentionComposer
              dir={run().cwd || "."}
              rows={1}
              placeholder="Message or steer… / for commands & skills, @ for files"
              value={composerText()}
              tags={composerTags()}
              forceOpenSignal={tagPulse()}
              onValueChange={(val) => setComposerText(val)}
              onTagsChange={(nextTags) => setComposerTags(nextTags)}
              onBuiltinCommand={(cmd, arg) => {
                if (cmd === "delegate") {
                  setDelPrompt(arg);
                  setDelegateOpen(true);
                  return;
                }
                props.onBuiltinCommand(cmd, arg);
              }}
              onSubmit={handleSend}
            />
            <div class="tp-composer-foot">
              <ModelPicker
                providers={props.providers}
                provider={composerProvider()}
                model={composerModel()}
                onChange={(prov, mod) => {
                  setComposerProvider(prov);
                  setComposerModel(mod);
                }}
              />
              <EffortModePicker
                mode={composerMode()}
                effort={composerEffort()}
                onChange={(m, ef) => {
                  setComposerMode(m);
                  setComposerEffort(ef);
                }}
              />
              <button
                type="button"
                class="composer-pill quiet mono"
                title="Tag a file (@)"
                onClick={() => setTagPulse((p) => ({ mode: "all", seq: p.seq + 1 }))}
              >
                @
              </button>
              <button
                type="button"
                class="composer-pill quiet mono"
                title="Commands & skills (/)"
                onClick={() => setTagPulse((p) => ({ mode: "slash", seq: p.seq + 1 }))}
              >
                /
              </button>
              <div class="spacer" />
              <Show when={usageLabel()}>
                <span class="usage-pill" title="Estimated session token usage & cost">
                  {usageLabel()}
                </span>
              </Show>
              <button
                type="submit"
                class="send-btn"
                disabled={!composerText().trim() && composerTags().length === 0}
                title="Send (Enter)"
              >
                ↑
              </button>
            </div>
          </form>
        </div>
      </Show>
    </article>
  );
}
