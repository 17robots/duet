import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconChevronDown, IconSparkles, IconTerminal } from "./icons";
import type { EventRecord } from "./types";

interface NormalizedActivity {
  key: string;
  category: "thought" | "command" | "tool";
  rawKind: string;
  text: string;
  ts: number;
}

function normalizeActivities(events: EventRecord[]): NormalizedActivity[] {
  const out: NormalizedActivity[] = [];
  for (const ev of events) {
    const isCommand =
      ev.kind === "command" ||
      (ev.kind === "tool" && ev.text.trim().startsWith("$ "));
    const category: NormalizedActivity["category"] =
      ev.kind === "thought" ? "thought" : isCommand ? "command" : "tool";

    // Coalesce consecutive streamed thought deltas cleanly into readable paragraphs.
    const prev = out[out.length - 1];
    if (category === "thought" && prev && prev.category === "thought") {
      // If both look like full sentences/paragraphs separated by >120ms, add a newline;
      // otherwise concatenate streaming token deltas smoothly.
      const needsBreak =
        ev.ts - prev.ts > 220 &&
        prev.text.length > 24 &&
        /[.!?:\n]$/.test(prev.text.trim());
      prev.text = needsBreak ? `${prev.text}\n\n${ev.text}` : `${prev.text}${prev.text.endsWith(" ") || ev.text.startsWith(" ") || ev.text.startsWith("\n") ? "" : ""}${ev.text}`;
      prev.ts = ev.ts;
      continue;
    }

    out.push({
      key: `${ev.id}-${category}`,
      category,
      rawKind: ev.kind,
      text: ev.text,
      ts: ev.ts,
    });
  }
  return out;
}

function formatRelTime(ts: number, baseMs: number): string {
  if (!ts || !baseMs || ts < baseMs) return "";
  const sec = (ts - baseMs) / 1000;
  return `+${sec.toFixed(1)}s`;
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
  const [open, setOpen] = createSignal(Boolean(props.defaultOpen));
  const [taller, setTaller] = createSignal(false);
  const [filter, setFilter] = createSignal<"all" | "thought" | "command" | "tool">("all");
  const [copiedKey, setCopiedKey] = createSignal("");
  let scrollRef: HTMLDivElement | undefined;

  const items = createMemo(() => normalizeActivities(props.events));
  const thoughtCount = createMemo(() => items().filter((i) => i.category === "thought").length);
  const cmdCount = createMemo(() => items().filter((i) => i.category === "command").length);
  const toolCount = createMemo(() => items().filter((i) => i.category === "tool").length);

  const visibleItems = createMemo(() => {
    const f = filter();
    if (f === "all") return items();
    return items().filter((i) => i.category === f);
  });

  const baseTs = createMemo(() => props.startedAt || props.events[0]?.ts || 0);

  const elapsedLabel = createMemo(() => {
    if (!props.startedAt) return "";
    const end = props.finishedAt && props.finishedAt > 0 ? props.finishedAt : props.nowMs ?? Date.now();
    const sec = Math.max(0, (end - props.startedAt) / 1000);
    if (sec < 60) return `${sec.toFixed(1)}s`;
    return `${Math.floor(sec / 60)}m ${Math.floor(sec % 60)}s`;
  });

  const summaryText = createMemo(() => {
    const parts: string[] = [];
    if (thoughtCount() > 0) {
      parts.push(`${thoughtCount()} ${thoughtCount() === 1 ? "thought" : "thoughts"}`);
    }
    if (cmdCount() > 0) {
      parts.push(`${cmdCount()} ${cmdCount() === 1 ? "command" : "commands"}`);
    }
    if (toolCount() > 0) {
      parts.push(`${toolCount()} ${toolCount() === 1 ? "tool" : "tools"}`);
    }
    if (parts.length === 0) return `${items().length} events`;
    return parts.join(" · ");
  });

  const latestSnippet = createMemo(() => {
    const list = items();
    if (list.length === 0) return "";
    const last = list[list.length - 1];
    const line = last.text.replace(/\s+/g, " ").trim();
    return line.length > 78 ? `${line.slice(0, 78)}…` : line;
  });

  // Auto-scroll activity window while open and streaming
  createEffect(
    () => [open(), visibleItems().length, props.events.length] as const,
    ([isOpen]) => {
      if (!isOpen || !scrollRef) return;
      requestAnimationFrame(() => {
        if (!scrollRef) return;
        const dist = scrollRef.scrollHeight - scrollRef.scrollTop - scrollRef.clientHeight;
        if (dist < 120 || props.running) {
          scrollRef.scrollTop = scrollRef.scrollHeight;
        }
      });
    },
  );

  const copyText = (key: string, text: string) => {
    const clean = text.replace(/^\$\s+/, "");
    void navigator.clipboard?.writeText(clean);
    setCopiedKey(key);
    window.setTimeout(() => {
      if (copiedKey() === key) setCopiedKey("");
    }, 1200);
  };

  const copyAll = () => {
    const dump = visibleItems()
      .map((i) => `[${i.category}] ${i.text}`)
      .join("\n");
    void navigator.clipboard?.writeText(dump);
    setCopiedKey("__all");
    window.setTimeout(() => {
      if (copiedKey() === "__all") setCopiedKey("");
    }, 1200);
  };

  return (
    <Show when={items().length > 0}>
      <div class={`act-win ${open() ? "open" : ""} ${props.running ? "live" : ""} ${props.compact ? "compact" : ""}`}>
        <button
          type="button"
          class="act-win-head"
          onClick={() => setOpen((v) => !v)}
        >
          <span class={`act-win-ico ${props.running ? "live" : ""}`}>
            <Show when={props.running} fallback={<IconSparkles size={12} />}>
              <span class="mini-spinner" />
            </Show>
          </span>
          <span class={`act-win-title ${props.running ? "shimmer-text" : ""}`}>
            {props.running ? "Thinking & Running" : "Thought & Activity"}
          </span>
          <span class="act-win-meta">{summaryText()}</span>
          <Show when={elapsedLabel()}>
            <span class="act-win-dur">{elapsedLabel()}</span>
          </Show>
          <span class="spacer" />
          <span class={`act-win-chev ${open() ? "open" : ""}`}>
            <IconChevronDown size={12} />
          </span>
        </button>

        <Show when={!open() && latestSnippet()}>
          <div class="act-win-preview" onClick={() => setOpen(true)}>
            {latestSnippet()}
          </div>
        </Show>

        <Show when={open()}>
          <div class="act-win-panel">
            <div class="act-win-toolbar">
              <div class="act-win-tabs">
                <button
                  type="button"
                  class={`act-tab ${filter() === "all" ? "active" : ""}`}
                  onClick={() => setFilter("all")}
                >
                  All ({items().length})
                </button>
                <Show when={thoughtCount() > 0}>
                  <button
                    type="button"
                    class={`act-tab ${filter() === "thought" ? "active" : ""}`}
                    onClick={() => setFilter("thought")}
                  >
                    Thinking ({thoughtCount()})
                  </button>
                </Show>
                <Show when={cmdCount() > 0}>
                  <button
                    type="button"
                    class={`act-tab ${filter() === "command" ? "active" : ""}`}
                    onClick={() => setFilter("command")}
                  >
                    Commands ({cmdCount()})
                  </button>
                </Show>
                <Show when={toolCount() > 0}>
                  <button
                    type="button"
                    class={`act-tab ${filter() === "tool" ? "active" : ""}`}
                    onClick={() => setFilter("tool")}
                  >
                    Tools ({toolCount()})
                  </button>
                </Show>
              </div>
              <div class="act-win-tools">
                <button
                  type="button"
                  class="act-mini-btn"
                  title="Copy activity log"
                  onClick={() => copyAll()}
                >
                  {copiedKey() === "__all" ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  class={`act-mini-btn ${taller() ? "active" : ""}`}
                  title={taller() ? "Compact height" : "Expand taller"}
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
              class={`act-win-scroll ${taller() ? "tall" : ""}`}
            >
              <For each={visibleItems()} keyed={(it) => it.key}>
                {(item) => (
                  <Show
                    when={item().category === "thought"}
                    fallback={
                      <Show
                        when={item().category === "command"}
                        fallback={
                          <div class="act-item act-tool">
                            <span class="act-badge tool">tool</span>
                            <span class="act-tool-text">{item().text}</span>
                            <span class="act-ts">{formatRelTime(item().ts, baseTs())}</span>
                          </div>
                        }
                      >
                        <div class="act-item act-cmd">
                          <span class="act-cmd-ico">
                            <IconTerminal size={11} />
                          </span>
                          <code class="act-cmd-code">{item().text}</code>
                          <span class="act-ts">{formatRelTime(item().ts, baseTs())}</span>
                          <button
                            type="button"
                            class="act-copy-cmd"
                            title="Copy command"
                            onClick={() => copyText(item().key, item().text)}
                          >
                            {copiedKey() === item().key ? "✓" : "Copy"}
                          </button>
                        </div>
                      </Show>
                    }
                  >
                    <div class="act-item act-thought">
                      <div class="act-thought-head">
                        <span class="act-badge thought">thinking</span>
                        <span class="act-ts">{formatRelTime(item().ts, baseTs())}</span>
                      </div>
                      <div class="act-thought-body">{item().text}</div>
                    </div>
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
