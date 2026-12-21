import type { EventRecord, RunPromptRecord } from "./types";

export interface TimelineEntry {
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

export interface TimelineDisplayItem {
  kind: "entry" | "group";
  key: string;
  entry?: TimelineEntry;
  groupLabel?: string;
  entries?: TimelineEntry[];
}

export interface FlatActivityItem {
  key: string;
  category: "thought" | "command" | "tool";
  summary: string;
  text: string;
  ts: number;
  failed: boolean;
  exitCode: number | null;
  mcpServer: string;
  groupCount?: number;
  groupLabel?: string;
}

export type ActivityVisibilityMode = "all" | "hide_ok" | "zen";
export type ActivityCategoryFilter = "all" | "thought" | "command" | "approval";

export function isToolApprovalPrompt(p: RunPromptRecord): boolean {
  const title = (p.title || "").trim();
  if (/^(?:dangerous|approve)\s/i.test(title)) return true;
  const spec = p.spec_json || "";
  return (
    spec.includes('"id":"decision"') &&
    (spec.includes('"Allow once"') || spec.includes('"Deny"'))
  );
}

export function summarizeApprovalPrompt(p: RunPromptRecord): {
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

export function parseEntryMeta(
  category: TimelineEntry["category"],
  text: string,
  computeSummary = true,
): {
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
  const mcpMatch = text.match(/\bmcp__([a-zA-Z0-9_-]+?)__([a-zA-Z0-9_.-]+)/);
  if (mcpMatch) {
    mcpServer = mcpMatch[1];
  } else if (/(?:^|[\s([`])duet:[a-zA-Z0-9_-]+/.test(text)) {
    mcpServer = "duet";
  }

  return { summary, failed, exitCode, mcpServer };
}

export function normalizeTimeline(
  events: EventRecord[],
  approvals?: RunPromptRecord[],
  opts?: { onlyActivityKinds?: boolean },
): TimelineEntry[] {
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
    if (
      opts?.onlyActivityKinds &&
      ev.kind !== "thought" &&
      ev.kind !== "tool" &&
      ev.kind !== "command"
    ) {
      continue;
    }
    const isCommand =
      ev.kind === "command" ||
      (ev.kind === "tool" && ev.text.trim().startsWith("$ "));
    const category: TimelineEntry["category"] =
      ev.kind === "thought" ? "thought" : isCommand ? "command" : "tool";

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

/** Identify calm collapsible read-only tool categories (never groups failures or edits/commands). */
export function classifyCollapsibleToolVerb(
  entry: Pick<TimelineEntry, "category" | "failed" | "summary">,
): string | null {
  if (entry.category !== "tool" || entry.failed) return null;
  const s = entry.summary.trim().toLowerCase();
  if (/^(?:read|read_file|view_file|cat|open)\b/.test(s)) return "Read";
  if (/^(?:grep|search|rg|find|glob|grep_search|find_by_name)\b/.test(s)) return "Search";
  if (/^(?:ls|list|list_dir|tree)\b/.test(s)) return "List";
  return null;
}

/**
 * Group runs of >=3 consecutive passing homogeneous read-only tool calls
 * (e.g. Read ×6, Search ×4) into calm expandable sub-groups.
 */
export function groupConsecutiveToolRuns(
  entries: TimelineEntry[],
  minGroupSize = 3,
): TimelineDisplayItem[] {
  const out: TimelineDisplayItem[] = [];
  let i = 0;
  while (i < entries.length) {
    const verb = classifyCollapsibleToolVerb(entries[i]);
    if (!verb) {
      out.push({ kind: "entry", key: entries[i].key, entry: entries[i] });
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < entries.length && classifyCollapsibleToolVerb(entries[j]) === verb) {
      j += 1;
    }
    const count = j - i;
    if (count >= minGroupSize) {
      const slice = entries.slice(i, j);
      out.push({
        kind: "group",
        key: `grp-${slice[0].key}-${count}`,
        groupLabel: `${verb} ×${count}`,
        entries: slice,
      });
    } else {
      for (let k = i; k < j; k += 1) {
        out.push({ kind: "entry", key: entries[k].key, entry: entries[k] });
      }
    }
    i = j;
  }
  return out;
}

export function filterTimelineByVisibility(
  items: TimelineEntry[],
  mode: ActivityVisibilityMode,
): TimelineEntry[] {
  if (mode === "all") return items;
  // hide_ok and zen suppress non-failed tool/command noise; keep thoughts and failures
  return items.filter((i) => i.category === "thought" || i.failed);
}

export function filterTimelineItems(
  items: TimelineEntry[],
  mode: ActivityVisibilityMode,
  filter: ActivityCategoryFilter,
): TimelineEntry[] {
  // Explicitly selecting Approvals always shows approval entries even under hide_ok/zen.
  if (filter === "approval") {
    return items.filter((i) => i.category === "approval");
  }
  const base = filterTimelineByVisibility(items, mode);
  if (filter === "all") return base;
  if (filter === "thought") return base.filter((i) => i.category === "thought");
  return base.filter((i) => i.category === "command" || i.category === "tool");
}

/**
 * Flatten normalized timeline items into a single-level list (used by Mobile),
 * collapsing 3+ consecutive passing read-only tool runs into summary items.
 */
export function normalizeFlatActivityTimeline(
  events: EventRecord[],
  opts?: { hideOk?: boolean; collapseToolRuns?: boolean; minGroupSize?: number },
): FlatActivityItem[] {
  const normalized = normalizeTimeline(events, undefined, { onlyActivityKinds: true });
  const filtered = opts?.hideOk
    ? filterTimelineByVisibility(normalized, "hide_ok")
    : normalized;

  const toFlat = (e: TimelineEntry): FlatActivityItem => ({
    key: e.key,
    category: e.category === "approval" ? "tool" : e.category,
    summary: e.summary,
    text: e.text,
    ts: e.ts,
    failed: e.failed,
    exitCode: e.exitCode,
    mcpServer: e.mcpServer,
  });

  if (opts?.collapseToolRuns === false) {
    return filtered.map(toFlat);
  }

  const display = groupConsecutiveToolRuns(filtered, opts?.minGroupSize ?? 3);
  const grouped: FlatActivityItem[] = [];
  for (const item of display) {
    if (item.kind === "group" && item.entries && item.entries.length > 0) {
      const last = item.entries[item.entries.length - 1];
      grouped.push({
        key: item.key,
        category: "tool",
        summary: last.summary,
        text: item.entries.map((x) => x.summary).join("\n"),
        ts: last.ts,
        failed: false,
        exitCode: null,
        mcpServer: "",
        groupCount: item.entries.length,
        groupLabel: item.groupLabel,
      });
    } else if (item.entry) {
      grouped.push(toFlat(item.entry));
    }
  }
  return grouped;
}
