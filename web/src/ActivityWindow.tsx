import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconChevronDown, IconTerminal } from "./icons";
import type { EventRecord } from "./types";

interface TimelineEntry {
  key: string;
  category: "thought" | "command" | "tool";
  text: string;
  ts: number;
}

function normalizeTimeline(events: EventRecord[]): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  for (const ev of events) {
    const isCommand =
      ev.kind === "command" ||
      (ev.kind === "tool" && ev.text.trim().startsWith("$ "));
    const category: TimelineEntry["category"] =
      ev.kind === "thought" ? "thought" : isCommand ? "command" : "tool";

    // Merge consecutive streamed native thought deltas smoothly while preserving distinct
    // full reasoning blocks (e.g. T3 Code reasoning items) as clean separate paragraphs.
    const prev = out[out.length - 1];
    if (category === "thought" && prev && prev.category === "thought") {
      const bothFullBlocks = prev.text.length > 40 && ev.text.length > 40;
      const needsBreak =
        bothFullBlocks ||
        (ev.ts - prev.ts > 220 &&
          prev.text.length > 24 &&
          /[.!?:\n]$/.test(prev.text.trim()));
      prev.text = needsBreak ? `${prev.text}\n\n${ev.text}` : `${prev.text}${ev.text}`;
      prev.ts = ev.ts;
      continue;
    }

    out.push({
      key: `${out.length}-${category}`,
      category,
      text: ev.text,
      ts: ev.ts,
    });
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

export interface ActivityWindowProps {
  events: EventRecord[];
  running?: boolean;
  startedAt?: number;
  finishedAt?: number;
  nowMs?: number;
  defaultOpen?: boolean;
  compact?: boolean;
}

export function ActivityWindow(props: ActivityWindowProps) {
  const [expanded, setExpanded] = createSignal(Boolean(props.defaultOpen));
  const [userToggled, setUserToggled] = createSignal(false);
  const [taller, setTaller] = createSignal(false);
  const [filter, setFilter] = createSignal<"all" | "thought" | "command">("all");
  const [copiedKey, setCopiedKey] = createSignal("");
  let scrollRef: HTMLDivElement | undefined;
  let livePeekRef: HTMLDivElement | undefined;

  // T3 Code behavior: auto-collapse into quiet "Worked for X.Xs" once finished
  // unless the user manually toggled it open.
  createEffect(
    () => props.running,
    (isRunning, prev) => {
      if (prev === true && !isRunning && !userToggled()) {
        setExpanded(false);
      }
    },
  );

  const items = createMemo(() => normalizeTimeline(props.events), {
    equals: (a, b) => {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (a[i].category !== b[i].category || a[i].text !== b[i].text) return false;
      }
      return true;
    },
  });
  const peekItems = createMemo(() => items().slice(-4));
  const thoughtCount = createMemo(() => items().filter((i) => i.category === "thought").length);
  const cmdCount = createMemo(() => items().filter((i) => i.category === "command").length);
  const toolCount = createMemo(() => items().filter((i) => i.category === "tool").length);

  const visibleItems = createMemo(() => {
    const f = filter();
    if (f === "all") return items();
    if (f === "thought") return items().filter((i) => i.category === "thought");
    return items().filter((i) => i.category === "command" || i.category === "tool");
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
      if (last?.category === "command") {
        const clean = last.text.replace(/^\$\s*/, "");
        return `Running ${clean.length > 44 ? `${clean.slice(0, 44)}…` : clean}`;
      }
      if (last?.category === "tool") {
        return last.text.length > 48 ? `${last.text.slice(0, 48)}…` : last.text;
      }
      return "Thinking…";
    }
    const dur = elapsed();
    const head = dur ? `Worked for ${dur}` : "Thought process";
    const meta: string[] = [];
    if (thoughtCount() > 0) {
      meta.push(`${thoughtCount()} ${thoughtCount() === 1 ? "thought" : "thoughts"}`);
    }
    const actionCount = cmdCount() + toolCount();
    if (cmdCount() > 0) {
      meta.push(`${cmdCount()} ${cmdCount() === 1 ? "command" : "commands"}`);
    }
    if (toolCount() > 0) {
      meta.push(`${toolCount()} ${toolCount() === 1 ? "tool" : "tools"}`);
    } else if (actionCount === 0 && thoughtCount() === 0) {
      meta.push(`${items().length} steps`);
    }
    return meta.length > 0 ? `${head} · ${meta.join(" · ")}` : head;
  });

  // Auto-scroll live peek or expanded window while streaming
  createEffect(
    () => [expanded(), visibleItems().length, props.events.length] as const,
    ([isOpen]) => {
      requestAnimationFrame(() => {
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

  const copyText = (key: string, text: string) => {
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
        {/* Whisper-quiet inline T3 Code disclosure line with wave shimmer while active */}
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
          <Show when={props.running && elapsed()}>
            <span class="t3-think-dur">{elapsed()}</span>
          </Show>
          <Show when={items().length > 0}>
            <span class={`t3-think-chev ${expanded() ? "open" : ""}`}>
              <IconChevronDown size={11} />
            </span>
          </Show>
        </button>

        {/* Live compact scrolling peek while actively thinking/running (when not manually expanded) */}
        <Show when={props.running && !expanded() && items().length > 0}>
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
                    <span class={isLatest() ? "shimmer-text-soft" : ""}>
                      {item().text.replace(/^\$\s*/, "")}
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
            <div class="t3-think-bar">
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
              </div>
              <div class="t3-think-actions">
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
              <For each={visibleItems()} keyed={(it) => it.key}>
                {(item) => (
                  <Show
                    when={item().category === "thought"}
                    fallback={
                      <Show
                        when={item().category === "command"}
                        fallback={
                          <div class="t3-step-row tool">
                            <span class="t3-step-dot" />
                            <span class="t3-step-text">{item().text}</span>
                          </div>
                        }
                      >
                        <div class="t3-step-row cmd">
                          <span class="t3-cmd-ico">
                            <IconTerminal size={11} />
                          </span>
                          <code class="t3-cmd-text">{item().text}</code>
                          <button
                            type="button"
                            class="t3-copy-btn"
                            title="Copy command"
                            onClick={() => copyText(item().key, item().text)}
                          >
                            {copiedKey() === item().key ? "✓" : "Copy"}
                          </button>
                        </div>
                      </Show>
                    }
                  >
                    <div class="t3-thought-prose">{item().text}</div>
                  </Show>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  );
}
