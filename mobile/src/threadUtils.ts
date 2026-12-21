import type { EventRecord, RunPromptRecord } from "./types";

export interface DraftCodeBlock {
  lang: string;
  code: string;
  closed: boolean;
}

export interface ParsedAttachment {
  name: string;
  url: string;
  path?: string;
}

export interface MobileActivityItem {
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

export interface MobileTurnDiffFile {
  path: string;
  added: number;
  removed: number;
  patch: string;
}

function lastNonWs(text: string): string {
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const ch = text[i];
    if (ch !== " " && ch !== "\t" && ch !== "\r" && ch !== "\n") return ch;
  }
  return "";
}

function firstLine(text: string, max = 140): string {
  const nl = text.indexOf("\n");
  const s = (nl >= 0 ? text.slice(0, nl) : text).trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function latestLine(text: string, max = 140): string {
  let end = text.length;
  while (end > 0) {
    const nl = text.lastIndexOf("\n", end - 1);
    const line = text.slice(nl + 1, end).trim();
    if (line) return line.length > max ? `${line.slice(0, max)}…` : line;
    if (nl < 0) break;
    end = nl;
  }
  return "";
}

function classifyReadToolVerb(summary: string): string | null {
  const s = summary.trim().toLowerCase();
  if (/^(?:read|read_file|view_file|cat|open)\b/.test(s)) return "Read";
  if (/^(?:grep|search|rg|find|glob|grep_search|find_by_name)\b/.test(s)) return "Search";
  if (/^(?:ls|list|list_dir|tree)\b/.test(s)) return "List";
  return null;
}

/**
 * Port of Web's calm activity normalizer for Mobile:
 * - Merges consecutive streamed thought deltas into cohesive paragraphs
 * - Parses exit codes, failure badges, and MCP server names
 * - Groups 3+ consecutive passing read-only tool calls (Read ×5, Search ×4)
 */
export function normalizeMobileActivityTimeline(
  events: EventRecord[],
  opts?: { hideOk?: boolean; collapseToolRuns?: boolean },
): MobileActivityItem[] {
  const raw: MobileActivityItem[] = [];
  let activeThoughtParts: string[] | null = null;
  let activeThoughtLen = 0;
  let activeThoughtTail = "";

  const flushThought = () => {
    if (!activeThoughtParts) return;
    const prev = raw[raw.length - 1];
    if (prev && prev.category === "thought") {
      prev.text = activeThoughtParts.length === 1 ? activeThoughtParts[0] : activeThoughtParts.join("");
      prev.summary = latestLine(prev.text);
    }
    activeThoughtParts = null;
    activeThoughtLen = 0;
    activeThoughtTail = "";
  };

  for (const ev of events) {
    if (ev.kind !== "thought" && ev.kind !== "tool" && ev.kind !== "command") continue;
    const isCommand =
      ev.kind === "command" || (ev.kind === "tool" && ev.text.trim().startsWith("$ "));
    const category: MobileActivityItem["category"] =
      ev.kind === "thought" ? "thought" : isCommand ? "command" : "tool";

    const prev = raw[raw.length - 1];
    if (category === "thought" && prev && prev.category === "thought" && activeThoughtParts) {
      const bothFull = activeThoughtLen > 40 && ev.text.length > 40;
      const needsBreak =
        bothFull ||
        (ev.ts - prev.ts > 220 &&
          activeThoughtLen > 24 &&
          (activeThoughtTail === "." ||
            activeThoughtTail === "!" ||
            activeThoughtTail === "?" ||
            activeThoughtTail === ":"));
      if (needsBreak) {
        activeThoughtParts.push("\n\n", ev.text);
        activeThoughtLen += 2 + ev.text.length;
      } else {
        activeThoughtParts.push(ev.text);
        activeThoughtLen += ev.text.length;
      }
      const nextTail = lastNonWs(ev.text);
      if (nextTail) activeThoughtTail = nextTail;
      prev.ts = ev.ts;
      continue;
    }

    flushThought();

    if (category === "thought") {
      activeThoughtParts = [ev.text];
      activeThoughtLen = ev.text.length;
      activeThoughtTail = lastNonWs(ev.text);
      raw.push({
        key: `${raw.length}-thought`,
        category: "thought",
        summary: "",
        text: ev.text,
        ts: ev.ts,
        failed: false,
        exitCode: null,
        mcpServer: "",
      });
      continue;
    }

    let exitCode: number | null = null;
    const exitMatch = ev.text.match(/\bexit(?:ed)?(?:\s+(?:code|status|with))?\s*[:=]?\s*(-?\d+)\b/i);
    if (exitMatch) {
      const n = Number(exitMatch[1]);
      if (Number.isFinite(n)) exitCode = n;
    }
    let failed = exitCode !== null && exitCode !== 0;
    if (!failed && /(?:^|\s)(?:✕|✗|FAILED|ERROR:|ERR!|panic:|command failed|permission denied)/i.test(ev.text)) {
      failed = true;
    }
    let mcpServer = "";
    const mcpMatch = ev.text.match(/\bmcp__([a-zA-Z0-9_-]+?)__([a-zA-Z0-9_.-]+)/);
    if (mcpMatch) mcpServer = mcpMatch[1];
    else if (/(?:^|[\s([`])duet:[a-zA-Z0-9_-]+/.test(ev.text)) mcpServer = "duet";

    raw.push({
      key: `${raw.length}-${category}`,
      category,
      summary: firstLine(ev.text),
      text: ev.text,
      ts: ev.ts,
      failed,
      exitCode,
      mcpServer,
    });
  }

  flushThought();

  const filtered = opts?.hideOk
    ? raw.filter((item) => item.category === "thought" || item.failed)
    : raw;

  if (opts?.collapseToolRuns === false) return filtered;

  const grouped: MobileActivityItem[] = [];
  let i = 0;
  while (i < filtered.length) {
    const cur = filtered[i];
    const verb = cur.category === "tool" && !cur.failed ? classifyReadToolVerb(cur.summary) : null;
    if (!verb) {
      grouped.push(cur);
      i += 1;
      continue;
    }
    let j = i + 1;
    while (
      j < filtered.length &&
      filtered[j].category === "tool" &&
      !filtered[j].failed &&
      classifyReadToolVerb(filtered[j].summary) === verb
    ) {
      j += 1;
    }
    const count = j - i;
    if (count >= 3) {
      const slice = filtered.slice(i, j);
      const last = slice[slice.length - 1];
      grouped.push({
        key: `grp-${cur.key}-${count}`,
        category: "tool",
        summary: last.summary,
        text: slice.map((x) => x.summary).join("\n"),
        ts: last.ts,
        failed: false,
        exitCode: null,
        mcpServer: "",
        groupCount: count,
        groupLabel: `${verb} ×${count}`,
      });
    } else {
      for (let k = i; k < j; k += 1) grouped.push(filtered[k]);
    }
    i = j;
  }
  return grouped;
}

/** Parse a unified diff snapshot into per-file sections with line counts. */
export function parseTurnDiffFiles(diffText: string): MobileTurnDiffFile[] {
  if (!diffText || !diffText.trim()) return [];
  const lines = diffText.split("\n");
  const files: MobileTurnDiffFile[] = [];
  let curPath = "";
  let curLines: string[] = [];
  let added = 0;
  let removed = 0;

  const flush = () => {
    if (!curPath && curLines.length === 0) return;
    files.push({
      path: curPath || "changes.patch",
      added,
      removed,
      patch: curLines.join("\n"),
    });
    curPath = "";
    curLines = [];
    added = 0;
    removed = 0;
  };

  for (const ln of lines) {
    if (ln.startsWith("diff --git ")) {
      flush();
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(ln);
      curPath = m ? m[2] : ln.slice(11).trim();
      curLines.push(ln);
      continue;
    }
    if (!curPath && ln.startsWith("+++ b/")) {
      curPath = ln.slice(6).trim();
    }
    if (ln.startsWith("+") && !ln.startsWith("+++")) added += 1;
    else if (ln.startsWith("-") && !ln.startsWith("---")) removed += 1;
    curLines.push(ln);
  }
  flush();
  return files;
}

/** Guard workspace file links against path traversal or escaping the workspace root. */
export function validateWorkspaceFilePath(rawPath: string, workspaceRoot: string): string | null {
  const p = (rawPath || "").trim();
  if (!p || p.includes("\0")) return null;
  const norm = p.replace(/\\/g, "/");
  const segments = norm.split("/");
  if (segments.some((s) => s === "..")) return null;
  if (norm.startsWith("/")) {
    const root = (workspaceRoot || "").replace(/\\/g, "/").replace(/\/+$/, "");
    if (!root || root === ".") return null;
    if (norm === root) return "";
    if (!norm.startsWith(`${root}/`)) return null;
    return norm.slice(root.length + 1);
  }
  return norm.replace(/^\.\//, "");
}

/** Allow only http(s) URLs or same-host relative paths for mobile HTML previews. */
export function validateHtmlPreviewUrl(rawUrl: string): boolean {
  const s = (rawUrl || "").trim();
  if (!s) return false;
  if (s.startsWith("/")) return !s.startsWith("//");
  return /^https?:\/\/[^\s]+$/i.test(s);
}

/** Extract fenced markdown code blocks (including currently-unclosed ones) from a draft string. */
export function extractDraftCodeBlocks(raw: string): DraftCodeBlock[] {
  if (!raw || !raw.includes("```")) return [];
  const lines = raw.split("\n");
  const blocks: DraftCodeBlock[] = [];
  let inFence = false;
  let curLang = "";
  let curLines: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const openM = /^\s*```([^\s`]*)\s*$/.exec(line);
    if (!inFence && openM) {
      inFence = true;
      curLang = (openM[1] || "").trim();
      curLines = [];
      continue;
    }
    if (inFence) {
      if (/^\s*```\s*$/.test(line)) {
        blocks.push({ lang: curLang, code: curLines.join("\n"), closed: true });
        inFence = false;
        curLang = "";
        curLines = [];
      } else {
        curLines.push(line);
      }
    }
  }
  if (inFence && (curLines.length > 0 || raw.endsWith("\n"))) {
    blocks.push({ lang: curLang, code: curLines.join("\n"), closed: false });
  }
  return blocks;
}

/** Return true when character offset `pos` falls inside an open triple-backtick code fence. */
export function isOffsetInsideFence(text: string, pos: number): boolean {
  const before = text.slice(0, pos);
  if (!before.includes("```")) return false;
  const lines = before.split("\n");
  let inside = false;
  for (let i = 0; i < lines.length - 1; i++) {
    if (/^\s*```/.test(lines[i])) inside = !inside;
  }
  return inside;
}

function uploadUrlFromSavedPath(p: string): string {
  const m = p.match(/\.duet\/uploads\/([^/\s\]]+)$/);
  return m ? `/api/uploads/${encodeURIComponent(m[1])}` : "";
}

const PARSE_USER_CACHE_MAX = 250;
const parseUserTextCache = new Map<string, { text: string; images: ParsedAttachment[] }>();

/** Strip injected system/context wrappers and extract image attachments from a user prompt. */
export function parseUserTextAndImages(raw: string): { text: string; images: ParsedAttachment[] } {
  const key = raw || "";
  const hit = parseUserTextCache.get(key);
  if (hit) {
    parseUserTextCache.delete(key);
    parseUserTextCache.set(key, hit);
    return hit;
  }
  const images: ParsedAttachment[] = [];
  let cleaned = key
    .replace(/!?\[Attached image:\s*([^\]]+)\]\(([^)]+)\)/gi, (_m, name: string, url: string) => {
      images.push({ name: name.trim(), url: url.trim() });
      return "";
    })
    .replace(/\[Attached image "([^"]+)" saved at:\s*([^\]]+)\]/g, (_m, name: string, savedPath: string) => {
      const p = savedPath.trim();
      const url = uploadUrlFromSavedPath(p);
      if (url) images.push({ name: name.trim(), url, path: p });
      return "";
    })
    .replace(/\[Attached file "([^"]+)" \([^)]+\) saved at:\s*([^\]]+)\]/g, "")
    .replace(/\[Attached file:\s*([^\]]+)\]\(([^)]+)\)/gi, "")
    .replace(/!\[[^\]]*\]\(t3-context:\/\/[^)]+\)/gi, "")
    // Strip Duet / agent injected context & system wrapper tags so user bubbles only show human text
    .replace(
      /<(?:duet_context|side_chat|file|skill|command|pasted_snippet|project_rules|user_instructions|SYSTEM_MESSAGE|ADDITIONAL_METADATA)\b[^>]*>[\s\S]*?<\/(?:duet_context|side_chat|file|skill|command|pasted_snippet|project_rules|user_instructions|SYSTEM_MESSAGE|ADDITIONAL_METADATA)>/gi,
      "",
    )
    .replace(/<\/?USER_REQUEST>/gi, "")
    .replace(
      /<(?:command-message|command-name|command-args)\b[^>]*>([^<]*)<\/(?:command-message|command-name|command-args)>/gi,
      "$1",
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // Strip any leading unclosed system preamble if truncated
  if (cleaned.startsWith("<duet_context>")) {
    const end = cleaned.indexOf("</duet_context>");
    cleaned = end >= 0 ? cleaned.slice(end + "</duet_context>".length).trim() : "";
  }
  const result = { text: cleaned, images };
  if (key.length <= 24_000) {
    parseUserTextCache.set(key, result);
    if (parseUserTextCache.size > PARSE_USER_CACHE_MAX) {
      const oldest = parseUserTextCache.keys().next().value;
      if (oldest !== undefined) parseUserTextCache.delete(oldest);
    }
  }
  return result;
}

/** Detect whether a prompt record represents a tool approval confirmation. */
export function isMobileToolApprovalPrompt(p: RunPromptRecord): boolean {
  const title = (p.title || "").trim();
  if (/^(?:dangerous|approve)\s/i.test(title)) return true;
  const spec = p.spec_json || "";
  return (
    spec.includes('"id":"decision"') &&
    (spec.includes('"Allow once"') || spec.includes('"Deny"'))
  );
}

/** Summarize the resolved outcome badge & tone for a tool approval prompt. */
export function summarizeMobileApproval(p: RunPromptRecord): { badge: string; tone: "ok" | "err" | "muted" } {
  if (p.status === "dismissed") return { badge: "Skipped", tone: "muted" };
  try {
    const parsed = JSON.parse(p.response_json || "{}") as { answers?: Record<string, unknown> };
    const dec = parsed?.answers?.decision;
    if (typeof dec === "string" && dec.trim()) {
      const low = dec.toLowerCase();
      const tone = low.includes("deny") || low.includes("reject") || low.includes("block") ? "err" : "ok";
      return { badge: dec.trim(), tone };
    }
  } catch {}
  return { badge: "Resolved", tone: "ok" };
}
