import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { IconChevronDown, IconTerminal } from "./icons";
import type { EventRecord, RunPromptRecord } from "./types";

export type ToolVisibilityMode = "all" | "hide_ok" | "zen";

const TOOL_VISIBILITY_KEY = "duet.toolVisibility.v1";
const TOOL_VISIBILITY_EVENT = "duet:tool-visibility-change";

export function getSavedToolVisibility(): ToolVisibilityMode {
  try {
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
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === TOOL_VISIBILITY_KEY) setSharedToolVis(getSavedToolVisibility());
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

interface TimelineEntry {
  key: string;
  category: "thought" | "command" | "tool" | "approval";
  text: string;
  summary: string;
  ts: number;
  failed: boolean;
  exitCode: number | null;
  mcpServer: string;
  approvalTitle?: string;
  approvalBadge?: string;
  approvalTone?: "ok" | "err" | "muted";
}

function summarizeApprovalPrompt(p: RunPromptRecord): {
  badge: string;
  tone: "ok" | "err" | "muted";
} {
  if (p.status === "dismissed") {
    return { badge: "Skipped", tone: "muted" };
  }
  let choice = "";
  try {
    const parsed = JSON.parse(p.response_json || "{}") as { answers?: Record<string, unknown> };
    const dec = parsed?.answers?.decision;
    if (typeof dec === "string") choice = dec.trim();
  } catch {}
  if (!choice) return { badge: "Resolved", tone: "ok" };
  const low = choice.toLowerCase();
  if (low.includes("deny") || low.includes("reject") || low.includes("block")) {
    return { badge: choice, tone: "err" };
  }
  return { badge: choice, tone: "ok" };
}

function latestSummaryLine(text: string): string {
  let end = text.length;
  while (end > 0) {
    const nl = text.lastIndexOf("\n", end - 1);
    const line = text.slice(nl + 1, end).trim();
    if (line) {
      return line.length > 140 ? `${line.slice(0, 140)}…` : line;
    }
    if (nl < 0) break;
    end = nl;
  }
  return "";
}

function firstSummaryLine(text: string): string {
  const nl = text.indexOf("\n");
  const first = (nl >= 0 ? text.slice(0, nl) : text).trim();
  return first.length > 140 ? `${first.slice(0, 140)}…` : first;
}

function lastNonWhitespaceChar(text: string): string {
  for (let i = text.length - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch !== " " && ch !== "\t" && ch !== "\r" && ch !== "\n") {
      return ch;
    }
  }
  return "";
}

function parseEntryMeta(category: TimelineEntry["category"], text: string, computeSummary = true): {
  summary: string;
  failed: boolean;
  exitCode: number | null;
  mcpServer: string;
} {
  const summary = !computeSummary
    ? ""
    : category === "thought"
      ? latestSummaryLine(text)
      : firstSummaryLine(text);

  let exitCode: number | null = null;
  const exitMatch = text.match(/\bexit(?:ed)?(?:\s+(?:code|status|with))?\s*[:=]?\s*(-?\d+)\b/i);
  if (exitMatch) {
    const parsed = Number(exitMatch[1]);
    if (Number.isFinite(parsed)) exitCode = parsed;
  }

  let failed = exitCode !== null && exitCode !== 0;
  if (!failed && category !== "thought") {
    if (/(?:^|\s)(?:✕|✗|FAILED|ERROR:|ERR!|panic:|command failed|permission denied)/i.test(text)) {
      failed = true;
    }
  }

  let mcpServer = "";
  const mcpMatch = text.match(/\bmcp__([a-zA-Z0-9_-]+)(?:__([a-zA-Z0-9_.-]+))?/);
  if (mcpMatch) {
    mcpServer = mcpMatch[1];
  } else if (/(?:^|[\s([`])duet:[a-zA-Z0-9_-]+/.test(text)) {
    mcpServer = "duet";
  }

  return { summary, failed, exitCode, mcpServer };
}

function normalizeTimeline(events: EventRecord[], approvals?: RunPromptRecord[]): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  let activeThoughtParts: string[] | null = null;
  let activeThoughtLen = 0;
  let activeThoughtTailChar = "";

  const flushThought = () => {
    if (!activeThoughtParts) return;
    const prev = out[out.length - 1];
    if (prev && prev.category === "thought") {
      prev.text = activeThoughtParts.length === 1 ? activeThoughtParts[0] : activeThoughtParts.join("");
      prev.summary = latestSummaryLine(prev.text);
    }
    activeThoughtParts = null;
    activeThoughtLen = 0;
    activeThoughtTailChar = "";
  };

  for (const ev of events) {
    const isCommand =
      ev.kind === "command" ||
      (ev.kind === "tool" && ev.text.trim().startsWith("$ "));
    const category: TimelineEntry["category"] =
      ev.kind === "thought" ? "thought" : isCommand ? "command" : "tool";

    // Merge consecutive streamed native thought deltas smoothly while preserving distinct
    // full reasoning blocks (e.g. T3 Code reasoning items) as clean separate paragraphs.
    const prev = out[out.length - 1];
    if (category === "thought" && prev && prev.category === "thought" && activeThoughtParts) {
      const bothFullBlocks = activeThoughtLen > 40 && ev.text.length > 40;
      const needsBreak =
        bothFullBlocks ||
        (ev.ts - prev.ts > 220 &&
          activeThoughtLen > 24 &&
          (activeThoughtTailChar === "." ||
            activeThoughtTailChar === "!" ||
            activeThoughtTailChar === "?" ||
            activeThoughtTailChar === ":"));
      if (needsBreak) {
        activeThoughtParts.push("\n\n", ev.text);
        activeThoughtLen += 2 + ev.text.length;
      } else {
        activeThoughtParts.push(ev.text);
        activeThoughtLen += ev.text.length;
      }
      const nextTail = lastNonWhitespaceChar(ev.text);
      if (nextTail) activeThoughtTailChar = nextTail;
      prev.ts = ev.ts;
      continue;
    }

    flushThought();

    if (category === "thought") {
      activeThoughtParts = [ev.text];
      activeThoughtLen = ev.text.length;
      activeThoughtTailChar = lastNonWhitespaceChar(ev.text);
      out.push({
        key: `${out.length}-thought`,
        category: "thought",
        text: ev.text,
        summary: "",
        ts: ev.ts,
        failed: false,
        exitCode: null,
        mcpServer: "",
      });
      continue;
    }

    const meta = parseEntryMeta(category, ev.text);
    out.push({
      key: `${out.length}-${category}`,
      category,
      text: ev.text,
      summary: meta.summary,
      ts: ev.ts,
      failed: meta.failed,
      exitCode: meta.exitCode,
      mcpServer: meta.mcpServer,
    });
  }

  flushThought();

  if (approvals && approvals.length > 0) {
    for (const p of approvals) {
      const { badge, tone } = summarizeApprovalPrompt(p);
      const rawDesc = (p.description || "").trim();
      const firstLine = (rawDesc.split("\n")[0] || p.title || "Tool approval").trim();
      const summary = firstLine.length > 140 ? `${firstLine.slice(0, 140)}…` : firstLine;
      out.push({
        key: `prm-${p.id}`,
        category: "approval",
        text: rawDesc || p.title || "Tool approval",
        summary,
        ts: p.created_at || p.answered_at || 0,
        failed: tone === "err",
        exitCode: null,
        mcpServer: "",
        approvalTitle: (p.title || "Tool approval").trim(),
        approvalBadge: badge,
        approvalTone: tone,
      });
    }
    // Keep chronological order when timestamps are present
    const hasTs = out.some((e) => e.ts > 0);
    if (hasTs) {
      out.sort((a, b) => {
        if (a.ts === b.ts) return 0;
        if (a.ts === 0) return 1;
        if (b.ts === 0) return -1;
        return a.ts - b.ts;
      });
    }
  }

  return out;
}

function formatWorkedDuration(startMs: number, endMs: number, nowMs: number): string {
  if (!startMs) return "";
  const end = endMs > 0 ? endMs : nowMs;
  const sec = Math.max(0, (end - startMs) / 1000);
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}m ${s}s`;
}

function formatClock(ts: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return "";
  }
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
  compact?: boolean;
  toolVisibility?: ToolVisibilityMode;
  onToolVisibilityChange?: (mode: ToolVisibilityMode) => void;
}

export function ActivityWindow(props: ActivityWindowProps) {
  const [expanded, setExpanded] = createSignal(Boolean(props.defaultOpen));
  const [userToggled, setUserToggled] = createSignal(false);
  const [taller, setTaller] = createSignal(false);
  const [filter, setFilter] = createSignal<"all" | "thought" | "command" | "approval">("all");
  const [expandedRowKeys, setExpandedRowKeys] = createSignal<Record<string, boolean>>({});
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

  const visibilityFilteredItems = createMemo(() => {
    const mode = toolVis();
    if (mode === "all") return items();
    if (mode === "hide_ok") {
      return items().filter((i) => i.category === "thought" || i.failed);
    }
    // zen mode: keep thoughts and failed items only
    return items().filter((i) => i.category === "thought" || i.failed);
  });

  const peekItems = createMemo(() => visibilityFilteredItems().slice(-4));

  const visibleItems = createMemo(() => {
    const base = visibilityFilteredItems();
    const f = filter();
    if (f === "all") return base;
    if (f === "thought") return base.filter((i) => i.category === "thought");
    if (f === "approval") return base.filter((i) => i.category === "approval");
    return base.filter((i) => i.category === "command" || i.category === "tool");
  });

  const elapsed = createMemo(() => {
    const fin = props.finishedAt ?? 0;
    const now = fin > 0 ? 0 : (props.nowMs ?? Date.now());
    return formatWorkedDuration(props.startedAt ?? 0, fin, now);
  });

  const activeHeadline = createMemo(() => {
    const list = items();
    const last = list[list.length - 1];
    if (props.running) {
      if (toolVis() === "zen") return "Working…";
      if (last?.category === "command") {
        const clean = last.summary.replace(/^\$\s*/, "");
        return `Running ${clean.length > 44 ? `${clean.slice(0, 44)}…` : clean}`;
      }
      if (last?.category === "tool") {
        return last.summary.length > 52 ? `${last.summary.slice(0, 52)}…` : last.summary;
      }
      if (last?.category === "thought" && last.summary) {
        const snip = last.summary.length > 56 ? `${last.summary.slice(0, 56)}…` : last.summary;
        return `Thinking: ${snip}`;
      }
      return "Thinking…";
    }
    const dur = elapsed();
    const head = dur ? `Worked for ${dur}` : "Thought process";
    if (toolVis() === "zen") {
      return failedCount() > 0 ? `${head} · ${failedCount()} failed` : head;
    }
    const actions: string[] = [];
    if (cmdCount() > 0) {
      actions.push(`ran ${cmdCount()} ${cmdCount() === 1 ? "command" : "commands"}`);
    }
    if (toolCount() > 0) {
      actions.push(`${toolCount()} ${toolCount() === 1 ? "tool" : "tools"}`);
    }
    if (approvalCount() > 0) {
      actions.push(`${approvalCount()} ${approvalCount() === 1 ? "approval" : "approvals"}`);
    }
    if (actions.length > 0) {
      return `${head} · ${actions.join(", ")}`;
    }
    if (thoughtCount() > 0) {
      return `${head} · ${thoughtCount()} ${thoughtCount() === 1 ? "thought" : "thoughts"}`;
    }
    return items().length > 0 ? `${head} · ${items().length} steps` : head;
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
        if (dist < 100 || props.running) {
          el.scrollTop = el.scrollHeight;
        }
      });
    },
  );

  const toggleOpen = () => {
    setUserToggled(true);
    setExpanded((v) => !v);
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

  const cycleVisibility = () => {
    const cur = toolVis();
    const next: ToolVisibilityMode = cur === "all" ? "hide_ok" : cur === "hide_ok" ? "zen" : "all";
    updateToolVis(next);
  };

  return (
    <Show when={items().length > 0 || props.running}>
      <div class={`t3-think ${expanded() ? "open" : ""} ${props.running ? "live" : ""} ${props.compact ? "compact" : ""}`}>
        {/* Whisper-quiet inline disclosure line with wave shimmer while active */}
        <button
          type="button"
          class="t3-think-trigger"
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
          <Show when={props.running && elapsed()}>
            <span class="t3-think-dur">{elapsed()}</span>
          </Show>
          <Show when={items().length > 0}>
            <span class={`t3-think-chev ${expanded() ? "open" : ""}`}>
              <IconChevronDown size={11} />
            </span>
          </Show>
        </button>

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
                      {item().summary.replace(/^\$\s*/, "")}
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
                      <button type="button" class="t3-fbtn" onClick={cycleVisibility}>
                        Show all
                      </button>
                    </Show>
                  </div>
                }
              >
                <For each={visibleItems()} keyed={(it) => it.key}>
                  {(item) => {
                    const isRowOpen = () => Boolean(expandedRowKeys()[item().key]);
                    return (
                      <Show
                        when={item().category === "thought"}
                        fallback={
                          <div style="display:flex;flex-direction:column;">
                            <div
                              class={`t3-step-row ${item().category === "command" ? "cmd" : "tool"}`}
                              role="button"
                              tabindex={0}
                              aria-expanded={isRowOpen() ? "true" : "false"}
                              style="cursor:pointer;"
                              title="Click to inspect full output & details"
                              onClick={() => toggleRowExpanded(item().key)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  toggleRowExpanded(item().key);
                                }
                              }}
                            >
                              <Show
                                when={item().category === "command"}
                                fallback={
                                  <span
                                    class="t3-step-dot"
                                    style={
                                      item().category === "approval"
                                        ? `background:${
                                            item().approvalTone === "err"
                                              ? "var(--err)"
                                              : item().approvalTone === "muted"
                                                ? "var(--text-dim)"
                                                : "var(--ok)"
                                          };`
                                        : item().failed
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

                              <Show when={item().mcpServer}>
                                <span
                                  style="font-size:10px;padding:0 5px;border-radius:4px;background:rgba(165,180,252,0.16);color:var(--accent-indigo);border:1px solid rgba(165,180,252,0.28);font-weight:600;flex-shrink:0;"
                                  title={`MCP server: ${item().mcpServer}`}
                                >
                                  MCP · {item().mcpServer}
                                </span>
                              </Show>

                              <Show when={item().category === "approval" && item().approvalTitle}>
                                <span
                                  style="font-size:10.5px;font-weight:600;color:var(--text-soft);flex-shrink:0;"
                                >
                                  {item().approvalTitle}
                                </span>
                              </Show>

                              <Show
                                when={item().category === "command" || item().category === "approval"}
                                fallback={
                                  <span class="t3-step-text" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                    {item().summary}
                                  </span>
                                }
                              >
                                <code class="t3-cmd-text" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                  {item().summary}
                                </code>
                              </Show>

                              <Show when={item().category === "approval" && item().approvalBadge}>
                                <span
                                  style={`font-size:10px;padding:0 6px;border-radius:999px;font-weight:600;flex-shrink:0;background:${
                                    item().approvalTone === "err"
                                      ? "rgba(251,113,133,0.16)"
                                      : item().approvalTone === "muted"
                                        ? "rgba(148,163,184,0.16)"
                                        : "rgba(52,211,153,0.14)"
                                  };color:${
                                    item().approvalTone === "err"
                                      ? "var(--err)"
                                      : item().approvalTone === "muted"
                                        ? "var(--text-muted)"
                                        : "var(--ok)"
                                  };`}
                                >
                                  {item().approvalBadge}
                                </span>
                              </Show>

                              <Show when={item().exitCode !== null}>
                                <span
                                  style={`font-size:10px;padding:0 5px;border-radius:4px;font-weight:600;flex-shrink:0;background:${
                                    item().exitCode === 0 ? "rgba(52,211,153,0.14)" : "rgba(251,113,133,0.16)"
                                  };color:${item().exitCode === 0 ? "var(--ok)" : "var(--err)"};`}
                                >
                                  exit {item().exitCode}
                                </span>
                              </Show>

                              <Show when={item().failed && item().exitCode === null}>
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
                                onClick={(e) => copyText(item().key, item().text, e)}
                              >
                                {copiedKey() === item().key ? "✓" : "Copy"}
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
                                    {item().category}
                                  </span>
                                  <Show when={item().mcpServer}>
                                    <span>Server: {item().mcpServer}</span>
                                  </Show>
                                  <Show when={item().ts > 0}>
                                    <span>{formatClock(item().ts)}</span>
                                  </Show>
                                  <span class="spacer" />
                                  <Show when={item().failed}>
                                    <span style="color:var(--err);font-weight:600;">
                                      {item().exitCode !== null ? `Exited with code ${item().exitCode}` : "Failed"}
                                    </span>
                                  </Show>
                                </div>
                                <pre
                                  style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-family:var(--mono);font-size:11.5px;line-height:1.5;color:var(--text-soft);max-height:260px;overflow-y:auto;"
                                >
                                  {item().text}
                                </pre>
                              </div>
                            </Show>
                          </div>
                        }
                      >
                        <div class="t3-thought-prose">{item().text}</div>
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
