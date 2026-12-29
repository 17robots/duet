import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { IconChevronDown, IconTerminal } from "./icons";
import { formatTimePref } from "./i18n";
import { loadAppearance, type AppearancePrefs } from "./themes";
import type { EventRecord, RunPromptRecord } from "./types";
import {
  filterTimelineByVisibility,
  filterTimelineItems,
  formatFriendlyToolSummary,
  groupConsecutiveToolRuns,
  normalizeTimeline,
  summarizeActivityNatural,
  type ActivityCategoryFilter,
  type ActivityVisibilityMode,
  type TimelineEntry,
} from "./activityNormalize";

export type ToolVisibilityMode = ActivityVisibilityMode;

const TOOL_VISIBILITY_KEY = "duet.toolVisibility.v1";
const TOOL_VISIBILITY_EVENT = "duet:tool-visibility-change";

export function getSavedToolVisibility(): ToolVisibilityMode {
  try {
    const fromApp = loadAppearance().toolVisibility;
    if (fromApp === "hide_ok" || fromApp === "zen" || fromApp === "all") return fromApp;
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(TOOL_VISIBILITY_KEY) : null;
    if (raw === "hide_ok" || raw === "zen" || raw === "all") return raw;
  } catch {}
  return "all";
}

const [sharedToolVis, setSharedToolVis] = createSignal<ToolVisibilityMode>(getSavedToolVisibility());
let sharedVisListenersAttached = false;

function ensureSharedVisListeners(): void {
  if (sharedVisListenersAttached || typeof window === "undefined") return;
  sharedVisListenersAttached = true;
  window.addEventListener(TOOL_VISIBILITY_EVENT, (e: Event) => {
    const detail = (e as CustomEvent<ToolVisibilityMode>).detail;
    if (detail === "all" || detail === "hide_ok" || detail === "zen") {
      setSharedToolVis(detail);
    }
  });
  window.addEventListener("duet:appearance-change", (e: Event) => {
    const detail = (e as CustomEvent<AppearancePrefs>).detail;
    const mode = detail?.toolVisibility;
    if (mode === "all" || mode === "hide_ok" || mode === "zen") {
      setSharedToolVis(mode);
      try {
        localStorage.setItem(TOOL_VISIBILITY_KEY, mode);
      } catch {}
    }
  });
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === TOOL_VISIBILITY_KEY || e.key === "duet.appearance.v1") {
      setSharedToolVis(getSavedToolVisibility());
    }
  });
}

export function setSavedToolVisibility(mode: ToolVisibilityMode): void {
  setSharedToolVis(mode);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(TOOL_VISIBILITY_KEY, mode);
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(TOOL_VISIBILITY_EVENT, { detail: mode }));
    }
  } catch {}
}

function formatWorkedDuration(startMs: number, endMs: number, nowMs: number): string {
  if (!startMs) return "";
  const end = endMs > 0 ? endMs : nowMs;
  const sec = Math.max(0, (end - startMs) / 1000);
  if (sec < 10) return `${sec.toFixed(1)}s`;
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}m ${s}s`;
}

function formatClock(ts: number): string {
  if (!ts) return "";
  return formatTimePref(ts, { includeSeconds: true });
}

const VISIBILITY_OPTIONS: Array<{ id: ToolVisibilityMode; label: string; title: string }> = [
  { id: "all", label: "All tools", title: "Show all tool calls and commands" },
  { id: "hide_ok", label: "Hide OK", title: "Hide successful tool calls; show only errors & thinking" },
  { id: "zen", label: "Zen", title: "Zen mode — hide tool noise and live peek" },
];

export interface ActivityWindowProps {
  events: EventRecord[];
  approvals?: RunPromptRecord[];
  running?: boolean;
  startedAt?: number;
  finishedAt?: number;
  nowMs?: number;
  defaultOpen?: boolean;
  onExpandedChange?: (open: boolean) => void;
  compact?: boolean;
  toolVisibility?: ToolVisibilityMode;
  onToolVisibilityChange?: (mode: ToolVisibilityMode) => void;
}

export function ActivityWindow(props: ActivityWindowProps) {
  const [expanded, setExpanded] = createSignal(Boolean(props.defaultOpen));
  const [userToggled, setUserToggled] = createSignal(Boolean(props.defaultOpen));
  const [taller, setTaller] = createSignal(false);
  const [filter, setFilter] = createSignal<ActivityCategoryFilter>("all");
  const [expandedRowKeys, setExpandedRowKeys] = createSignal<Record<string, boolean>>({});
  const [expandedGroupKeys, setExpandedGroupKeys] = createSignal<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = createSignal("");
  let scrollRef: HTMLDivElement | undefined;
  let livePeekRef: HTMLDivElement | undefined;
  let scrollRafId = 0;

  ensureSharedVisListeners();

  onCleanup(() => {
    if (scrollRafId) {
      cancelAnimationFrame(scrollRafId);
      scrollRafId = 0;
    }
  });

  const toolVis = () => props.toolVisibility ?? sharedToolVis();

  const updateToolVis = (mode: ToolVisibilityMode) => {
    setSavedToolVisibility(mode);
    props.onToolVisibilityChange?.(mode);
  };

  // Auto-collapse into quiet "Worked for X.Xs" once finished unless the user manually toggled it open.
  createEffect(
    () => props.running,
    (isRunning, prev) => {
      if (prev === true && !isRunning && !userToggled()) {
        setExpanded(false);
      }
    },
  );

  const items = createMemo(() => normalizeTimeline(props.events, props.approvals), {
    equals: (a, b) => {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (
          a[i].category !== b[i].category ||
          a[i].text !== b[i].text ||
          a[i].approvalBadge !== b[i].approvalBadge
        ) {
          return false;
        }
      }
      return true;
    },
  });

  const counts = createMemo(() => {
    let thought = 0;
    let cmd = 0;
    let tool = 0;
    let approval = 0;
    let failed = 0;
    for (const item of items()) {
      if (item.category === "thought") thought += 1;
      else if (item.category === "command") cmd += 1;
      else if (item.category === "tool") tool += 1;
      else if (item.category === "approval") approval += 1;
      if (item.failed) failed += 1;
    }
    return { thought, cmd, tool, approval, failed };
  });
  const thoughtCount = () => counts().thought;
  const cmdCount = () => counts().cmd;
  const toolCount = () => counts().tool;
  const approvalCount = () => counts().approval;
  const failedCount = () => counts().failed;

  const visibilityFilteredItems = createMemo(() =>
    filterTimelineByVisibility(items(), toolVis()),
  );

  const peekItems = createMemo(() => visibilityFilteredItems().slice(-4));

  const visibleItems = createMemo(() =>
    filterTimelineItems(items(), toolVis(), filter()),
  );

  const displayItems = createMemo(() => groupConsecutiveToolRuns(visibleItems()));

  const toggleGroupExpanded = (key: string) => {
    setExpandedGroupKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const elapsed = createMemo(() => {
    const fin = props.finishedAt ?? 0;
    const now = fin > 0 ? 0 : (props.nowMs ?? Date.now());
    return formatWorkedDuration(props.startedAt ?? 0, fin, now);
  });

  const finishedClock = createMemo(() => {
    if (props.running) return "";
    const fin = props.finishedAt ?? 0;
    if (fin > 0) return formatTimePref(fin);
    const list = items();
    const lastTs = list.length > 0 ? list[list.length - 1].ts : 0;
    return lastTs > 0 ? formatTimePref(lastTs) : "";
  });

  const naturalSummary = createMemo(() => summarizeActivityNatural(items()));

  const lastCommandSummary = createMemo(() => {
    const list = items();
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].category === "command") {
        const clean = list[i].summary.replace(/^\$\s*/, "").trim();
        if (clean) return clean.length > 88 ? `${clean.slice(0, 88)}…` : clean;
      }
    }
    return "";
  });

  const activeHeadline = createMemo(() => {
    const list = items();
    const last = list[list.length - 1];
    const dur = elapsed();
    if (props.running) {
      if (toolVis() === "zen") return dur ? `Working for ${dur}…` : "Working…";
      if (last?.category === "command") {
        const clean = last.summary.replace(/^\$\s*/, "");
        return `Running ${clean.length > 44 ? `${clean.slice(0, 44)}…` : clean}`;
      }
      if (last?.category === "tool") {
        const clean = formatFriendlyToolSummary(last.summary);
        return clean.length > 52 ? `${clean.slice(0, 52)}…` : clean;
      }
      if (last?.category === "thought" && last.summary) {
        const snip = last.summary.length > 56 ? `${last.summary.slice(0, 56)}…` : last.summary;
        return `Thinking: ${snip}`;
      }
      return dur ? `Working for ${dur}…` : "Thinking…";
    }
    const head = dur ? `Worked for ${dur}` : "Thought process";
    if (toolVis() === "zen") {
      return failedCount() > 0 ? `${head} · ${failedCount()} failed` : head;
    }
    return head;
  });

  // Auto-scroll live peek or expanded window while streaming (deduplicated RAF)
  createEffect(
    () => [expanded(), visibleItems().length, props.events.length] as const,
    ([isOpen]) => {
      if (scrollRafId) return;
      scrollRafId = requestAnimationFrame(() => {
        scrollRafId = 0;
        const el = isOpen ? scrollRef : livePeekRef;
        if (!el) return;
        const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
        // In expanded drawer, respect user scrolling up even while running; live peek always tracks latest.
        if (!isOpen || dist < 100) {
          el.scrollTop = el.scrollHeight;
        }
      });
    },
  );

  const toggleOpen = () => {
    setUserToggled(true);
    setExpanded((v) => {
      const next = !v;
      props.onExpandedChange?.(next);
      return next;
    });
  };

  const toggleRowExpanded = (key: string) => {
    setExpandedRowKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const copyText = (key: string, text: string, e?: MouseEvent) => {
    e?.stopPropagation();
    const clean = text.replace(/^\$\s+/, "");
    void navigator.clipboard?.writeText(clean);
    setCopiedKey(key);
    window.setTimeout(() => {
      if (copiedKey() === key) setCopiedKey("");
    }, 1100);
  };

  return (
    <Show when={items().length > 0 || props.running}>
      <div class={`t3-think ${expanded() ? "open" : ""} ${props.running ? "live" : ""} ${props.compact ? "compact" : ""}`}>
        {/* Whisper-quiet inline disclosure row with sweeping word-flash while active + completion clock */}
        <div class="t3-think-head-row">
          <button
            type="button"
            class={`t3-think-trigger ${!props.running ? "is-settled" : ""}`}
            disabled={items().length === 0}
            onClick={() => {
              if (items().length > 0) toggleOpen();
            }}
          >
            <Show when={props.running}>
              <span class="wave-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </Show>
            <span class={`t3-think-label ${props.running ? "shimmer-text" : ""}`}>
              {activeHeadline()}
            </span>
            <Show when={failedCount() > 0}>
              <span
                style="font-size:10px;padding:0 5px;border-radius:999px;background:rgba(251,113,133,0.16);color:var(--err);font-weight:600;"
                title={`${failedCount()} failed tool/command call(s)`}
              >
                {failedCount()} err
              </span>
            </Show>
            <Show when={props.running && elapsed() && !activeHeadline().includes(elapsed())}>
              <span class="t3-think-dur">{elapsed()}</span>
            </Show>
            <Show when={items().length > 0}>
              <span class={`t3-think-chev ${expanded() ? "open" : ""}`}>
                <IconChevronDown size={11} />
              </span>
            </Show>
          </button>
          <Show when={finishedClock()}>
            <span class="t3-think-clock" title="Completed time">
              {finishedClock()}
            </span>
          </Show>
        </div>

        {/* Calm natural-language work summary for completed turns with actions */}
        <Show when={!props.running && !expanded() && toolVis() !== "zen" && naturalSummary()}>
          <div class="t3-work-summary-wrap">
            <button
              type="button"
              class="t3-work-summary"
              title="Click to inspect full work log"
              onClick={() => toggleOpen()}
            >
              <svg
                class="t3-work-glyph"
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
              </svg>
              <span class="t3-work-summary-text">{naturalSummary()}</span>
            </button>
            <Show when={lastCommandSummary()}>
              <button
                type="button"
                class="t3-work-cmd"
                title="Click to inspect command output"
                onClick={() => toggleOpen()}
              >
                <span class="t3-work-cmd-prompt" aria-hidden="true">&gt;_</span>
                <code class="t3-work-cmd-text">{lastCommandSummary()}</code>
              </button>
            </Show>
          </div>
        </Show>

        {/* Live compact scrolling peek while actively thinking/running (suppressed in Zen mode) */}
        <Show when={props.running && !expanded() && toolVis() !== "zen" && peekItems().length > 0}>
          <div
            ref={(el) => {
              livePeekRef = el;
            }}
            class="t3-live-peek"
            onClick={() => toggleOpen()}
          >
            <For each={peekItems()} keyed={false}>
              {(item, idx) => {
                const isLatest = () => idx === peekItems().length - 1;
                return (
                  <div class={`t3-peek-line kind-${item().category} ${isLatest() ? "latest" : ""}`}>
                    <Show when={item().category === "command"}>
                      <span class="t3-peek-glyph">$</span>
                    </Show>
                    <Show when={item().mcpServer}>
                      <span style="font-size:9.5px;padding:0 4px;border-radius:4px;background:rgba(165,180,252,0.14);color:var(--accent-indigo);margin-right:4px;">
                        MCP:{item().mcpServer}
                      </span>
                    </Show>
                    <span class={isLatest() ? "shimmer-text-soft" : ""}>
                      {item().category === "tool"
                        ? formatFriendlyToolSummary(item().summary)
                        : item().summary.replace(/^\$\s*/, "")}
                    </span>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>

        {/* Expanded quiet scrollable chronological trace */}
        <Show when={expanded()}>
          <div class="t3-think-drawer">
            <div class="t3-think-bar" style="flex-wrap:wrap;gap:6px;">
              <div class="t3-think-filters">
                <button
                  type="button"
                  class={`t3-fbtn ${filter() === "all" ? "active" : ""}`}
                  onClick={() => setFilter("all")}
                >
                  All
                </button>
                <Show when={thoughtCount() > 0}>
                  <button
                    type="button"
                    class={`t3-fbtn ${filter() === "thought" ? "active" : ""}`}
                    onClick={() => setFilter("thought")}
                  >
                    Thinking ({thoughtCount()})
                  </button>
                </Show>
                <Show when={cmdCount() + toolCount() > 0}>
                  <button
                    type="button"
                    class={`t3-fbtn ${filter() === "command" ? "active" : ""}`}
                    onClick={() => setFilter("command")}
                  >
                    Commands &amp; tools ({cmdCount() + toolCount()})
                  </button>
                </Show>
                <Show when={approvalCount() > 0}>
                  <button
                    type="button"
                    class={`t3-fbtn ${filter() === "approval" ? "active" : ""}`}
                    onClick={() => setFilter("approval")}
                  >
                    Approvals ({approvalCount()})
                  </button>
                </Show>
              </div>
              <div class="t3-think-actions" style="display:inline-flex;align-items:center;gap:4px;">
                <div
                  style="display:inline-flex;align-items:center;gap:2px;background:var(--surface);border:1px solid var(--border);border-radius:6px;padding:1px;"
                  title="Tool calls visibility in chat (persisted)"
                >
                  <For each={VISIBILITY_OPTIONS}>
                    {(opt) => (
                      <button
                        type="button"
                        class={`t3-fbtn ${toolVis() === opt.id ? "active" : ""}`}
                        title={opt.title}
                        onClick={() => updateToolVis(opt.id)}
                        style="font-size:10.5px;padding:1px 6px;"
                      >
                        {opt.label}
                      </button>
                    )}
                  </For>
                </div>
                <button
                  type="button"
                  class="t3-fbtn"
                  title={taller() ? "Compact height" : "Expand scrollable window"}
                  onClick={() => setTaller((v) => !v)}
                >
                  {taller() ? "↕ Compact" : "↕ Taller"}
                </button>
              </div>
            </div>

            <div
              ref={(el) => {
                scrollRef = el;
              }}
              class={`t3-think-scroll ${taller() ? "tall" : ""}`}
            >
              <Show
                when={visibleItems().length > 0}
                fallback={
                  <div style="padding:10px 8px;font-size:11.5px;color:var(--text-muted);display:flex;align-items:center;gap:8px;">
                    <span>
                      {toolVis() === "all"
                        ? "No matching steps."
                        : `Filtered by "${toolVis() === "hide_ok" ? "Hide OK" : "Zen"}" mode.`}
                    </span>
                    <Show when={toolVis() !== "all"}>
                      <button type="button" class="t3-fbtn" onClick={() => updateToolVis("all")}>
                        Show all
                      </button>
                    </Show>
                  </div>
                }
              >
                <For each={displayItems()} keyed={(it) => it.key}>
                  {(dItem) => {
                    const renderEntry = (entry: () => TimelineEntry) => {
                      const isRowOpen = () => Boolean(expandedRowKeys()[entry().key]);
                      return (
                        <Show
                          when={entry().category === "thought"}
                          fallback={
                            <div style="display:flex;flex-direction:column;">
                              <div
                                class={`t3-step-row ${entry().category === "command" ? "cmd" : "tool"}`}
                                role="button"
                                tabindex={0}
                                aria-expanded={isRowOpen() ? "true" : "false"}
                                style="cursor:pointer;"
                                title="Click to inspect full output & details"
                                onClick={() => toggleRowExpanded(entry().key)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    toggleRowExpanded(entry().key);
                                  }
                                }}
                              >
                                <Show
                                  when={entry().category === "command"}
                                  fallback={
                                    <span
                                      class="t3-step-dot"
                                      style={
                                        entry().category === "approval"
                                          ? `background:${
                                              entry().approvalTone === "err"
                                                ? "var(--err)"
                                                : entry().approvalTone === "muted"
                                                  ? "var(--text-dim)"
                                                  : "var(--ok)"
                                            };`
                                          : entry().failed
                                            ? "background:var(--err);"
                                            : undefined
                                      }
                                    />
                                  }
                                >
                                  <span class="t3-cmd-ico">
                                    <IconTerminal size={11} />
                                  </span>
                                </Show>

                                <Show when={entry().mcpServer}>
                                  <span
                                    style="font-size:10px;padding:0 5px;border-radius:4px;background:rgba(165,180,252,0.16);color:var(--accent-indigo);border:1px solid rgba(165,180,252,0.28);font-weight:600;flex-shrink:0;"
                                    title={`MCP server: ${entry().mcpServer}`}
                                  >
                                    MCP · {entry().mcpServer}
                                  </span>
                                </Show>

                                <Show when={entry().category === "approval" && entry().approvalTitle}>
                                  <span
                                    style="font-size:10.5px;font-weight:600;color:var(--text-soft);flex-shrink:0;"
                                  >
                                    {entry().approvalTitle}
                                  </span>
                                </Show>

                                <Show
                                  when={entry().category === "command" || entry().category === "approval"}
                                  fallback={
                                    <span class="t3-step-text" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                      {entry().category === "tool"
                                        ? formatFriendlyToolSummary(entry().summary)
                                        : entry().summary}
                                    </span>
                                  }
                                >
                                  <code class="t3-cmd-text" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                    {entry().summary}
                                  </code>
                                </Show>

                                <Show when={entry().category === "approval" && entry().approvalBadge}>
                                  <span
                                    style={`font-size:10px;padding:0 6px;border-radius:999px;font-weight:600;flex-shrink:0;background:${
                                      entry().approvalTone === "err"
                                        ? "rgba(251,113,133,0.16)"
                                        : entry().approvalTone === "muted"
                                          ? "rgba(148,163,184,0.16)"
                                          : "rgba(52,211,153,0.14)"
                                    };color:${
                                      entry().approvalTone === "err"
                                        ? "var(--err)"
                                        : entry().approvalTone === "muted"
                                          ? "var(--text-muted)"
                                          : "var(--ok)"
                                    };`}
                                  >
                                    {entry().approvalBadge}
                                  </span>
                                </Show>

                                <Show when={entry().exitCode !== null}>
                                  <span
                                    style={`font-size:10px;padding:0 5px;border-radius:4px;font-weight:600;flex-shrink:0;background:${
                                      entry().exitCode === 0 ? "rgba(52,211,153,0.14)" : "rgba(251,113,133,0.16)"
                                    };color:${entry().exitCode === 0 ? "var(--ok)" : "var(--err)"};`}
                                  >
                                    exit {entry().exitCode}
                                  </span>
                                </Show>

                                <Show when={entry().failed && entry().exitCode === null}>
                                  <span
                                    style="font-size:10px;padding:0 5px;border-radius:4px;font-weight:600;flex-shrink:0;background:rgba(251,113,133,0.16);color:var(--err);"
                                  >
                                    Failed
                                  </span>
                                </Show>

                                <button
                                  type="button"
                                  class="t3-copy-btn"
                                  title="Copy full text"
                                  onClick={(e) => copyText(entry().key, entry().text, e)}
                                >
                                  {copiedKey() === entry().key ? "✓" : "Copy"}
                                </button>

                                <span
                                  style={`display:inline-flex;color:var(--text-dim);transform:${
                                    isRowOpen() ? "rotate(180deg)" : "rotate(0deg)"
                                  };`}
                                >
                                  <IconChevronDown size={10} />
                                </span>
                              </div>

                              <Show when={isRowOpen()}>
                                <div
                                  style="margin:2px 0 6px 18px;padding:8px 10px;border-radius:7px;background:var(--canvas);border:1px solid var(--border);font-size:11.5px;display:flex;flex-direction:column;gap:5px;"
                                >
                                  <div style="display:flex;align-items:center;gap:8px;font-size:10.5px;color:var(--text-muted);">
                                    <span style="text-transform:uppercase;letter-spacing:0.04em;font-weight:600;">
                                      {entry().category}
                                    </span>
                                    <Show when={entry().mcpServer}>
                                      <span>Server: {entry().mcpServer}</span>
                                    </Show>
                                    <Show when={entry().ts > 0}>
                                      <span>{formatClock(entry().ts)}</span>
                                    </Show>
                                    <span class="spacer" />
                                    <Show when={entry().failed}>
                                      <span style="color:var(--err);font-weight:600;">
                                        {entry().exitCode !== null ? `Exited with code ${entry().exitCode}` : "Failed"}
                                      </span>
                                    </Show>
                                  </div>
                                  <pre
                                    style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-family:var(--mono);font-size:11.5px;line-height:1.5;color:var(--text-soft);max-height:260px;overflow-y:auto;"
                                  >
                                    {entry().text}
                                  </pre>
                                </div>
                              </Show>
                            </div>
                          }
                        >
                          <div class="t3-thought-prose">{entry().text}</div>
                        </Show>
                      );
                    };

                    return (
                      <Show
                        when={dItem().kind === "group" && dItem().entries}
                        fallback={dItem().entry ? renderEntry(() => dItem().entry!) : null}
                      >
                        {(() => {
                          const grpOpen = () => Boolean(expandedGroupKeys()[dItem().key]);
                          const preview = () => {
                            const list = dItem().entries ?? [];
                            return list.length > 0 ? list[list.length - 1].summary : "";
                          };
                          return (
                            <div class="t3-tool-group">
                              <div
                                class="t3-step-row tool t3-tool-group-head"
                                role="button"
                                tabindex={0}
                                aria-expanded={grpOpen() ? "true" : "false"}
                                style="cursor:pointer;"
                                onClick={() => toggleGroupExpanded(dItem().key)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    toggleGroupExpanded(dItem().key);
                                  }
                                }}
                              >
                                <span class="t3-step-dot" />
                                <span class="t3-tool-group-badge">{dItem().groupLabel}</span>
                                <span class="t3-step-text" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:0.75;">
                                  {preview()}
                                </span>
                                <span
                                  style={`display:inline-flex;color:var(--text-dim);transform:${
                                    grpOpen() ? "rotate(180deg)" : "rotate(0deg)"
                                  };`}
                                >
                                  <IconChevronDown size={10} />
                                </span>
                              </div>
                              <Show when={grpOpen()}>
                                <div class="t3-tool-group-body">
                                  <For each={dItem().entries ?? []} keyed={(e) => e.key}>
                                    {(child) => renderEntry(child)}
                                  </For>
                                </div>
                              </Show>
                            </div>
                          );
                        })()}
                      </Show>
                    );
                  }}
                </For>
              </Show>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  );
}
