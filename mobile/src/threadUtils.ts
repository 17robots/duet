import {
  isToolApprovalPrompt,
  normalizeFlatActivityTimeline,
  summarizeApprovalPrompt,
  type FlatActivityItem,
} from "@duet/core/activity";

export type MobileActivityItem = FlatActivityItem;
export {
  isToolApprovalPrompt as isMobileToolApprovalPrompt,
  normalizeFlatActivityTimeline as normalizeMobileActivityTimeline,
  summarizeApprovalPrompt as summarizeMobileApproval,
};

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

export type ParsedUserChip =
  | { kind: "file"; path: string; label: string }
  | { kind: "thread"; runId: string; title: string; workspace?: string }
  | { kind: "attachment"; name: string; size?: string; path?: string; url?: string }
  | { kind: "paste"; label: string; lines: number; content: string }
  | { kind: "skill"; name: string; label: string }
  | { kind: "command"; name: string; label: string };

export interface MobileTurnDiffFile {
  path: string;
  added: number;
  removed: number;
  patch: string;
}

export interface NumberedDiffLine {
  kind: "meta" | "hunk" | "add" | "del" | "ctx";
  text: string;
  oldNum: number | null;
  newNum: number | null;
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

/** Annotate a unified diff patch with old/new line numbers and semantic line kinds. */
export function annotateDiffLines(patch: string, maxLines = 180): NumberedDiffLine[] {
  if (!patch) return [];
  const raw = patch.split("\n").slice(0, maxLines);
  const out: NumberedDiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const ln of raw) {
    if (
      ln.startsWith("diff --git ") ||
      ln.startsWith("index ") ||
      ln.startsWith("--- ") ||
      ln.startsWith("+++ ") ||
      ln.startsWith("new file ") ||
      ln.startsWith("deleted file ")
    ) {
      out.push({ kind: "meta", text: ln, oldNum: null, newNum: null });
      continue;
    }
    const hm = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(ln);
    if (hm) {
      oldLine = Number(hm[1]);
      newLine = Number(hm[2]);
      inHunk = true;
      out.push({ kind: "hunk", text: ln, oldNum: null, newNum: null });
      continue;
    }
    if (ln.startsWith("+")) {
      out.push({ kind: "add", text: ln, oldNum: null, newNum: inHunk ? newLine : null });
      if (inHunk) newLine += 1;
    } else if (ln.startsWith("-")) {
      out.push({ kind: "del", text: ln, oldNum: inHunk ? oldLine : null, newNum: null });
      if (inHunk) oldLine += 1;
    } else {
      out.push({
        kind: "ctx",
        text: ln,
        oldNum: inHunk ? oldLine : null,
        newNum: inHunk ? newLine : null,
      });
      if (inHunk && !ln.startsWith("\\")) {
        oldLine += 1;
        newLine += 1;
      }
    }
  }
  return out;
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

/**
 * Parse a markdown link href pointing to a Duet / T3 thread or subagent
 * (duet://thread/..., t3://thread/..., conversation://..., thread:..., subagent:..., or /?run=<id>).
 */
export function parseThreadRefHref(rawHref: string): string | null {
  const href = (rawHref || "").trim();
  if (!href) return null;
  const m = /^(?:t3(?:code)?:\/\/thread\/|duet:\/\/(?:thread|run)\/|conversation:\/\/|thread:|subagent:)([^\s?#]+)/i.exec(
    href,
  );
  if (m && m[1]) {
    try {
      return decodeURIComponent(m[1]).trim() || null;
    } catch {
      return m[1].trim() || null;
    }
  }
  if (href.includes("run=")) {
    try {
      const u = new URL(href, "http://127.0.0.1:4321");
      const runId = (u.searchParams.get("run") || "").trim();
      if (runId) return runId;
    } catch {}
  }
  return null;
}

/** Split text into alternating normal and search-highlighted segments (case-insensitive). */
export function splitSearchHighlights(
  text: string,
  query: string,
): Array<{ text: string; match: boolean }> {
  if (!text) return [];
  const q = (query || "").trim();
  if (!q) return [{ text, match: false }];
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const out: Array<{ text: string; match: boolean }> = [];
  let cursor = 0;
  let idx = lower.indexOf(qLower, cursor);
  while (idx >= 0) {
    if (idx > cursor) {
      out.push({ text: text.slice(cursor, idx), match: false });
    }
    out.push({ text: text.slice(idx, idx + q.length), match: true });
    cursor = idx + q.length;
    idx = lower.indexOf(qLower, cursor);
  }
  if (cursor < text.length) {
    out.push({ text: text.slice(cursor), match: false });
  }
  return out;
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

function readAttr(attrs: string, name: string): string {
  const re = new RegExp(`\\b${name}="([^"]*)"`, "i");
  const m = re.exec(attrs);
  return m ? m[1] : "";
}

const PARSE_USER_CACHE_MAX = 250;
const parseUserTextCache = new Map<
  string,
  { text: string; images: ParsedAttachment[]; chips: ParsedUserChip[] }
>();

/** Strip injected system/context wrappers and extract image attachments + interactive chips from a user prompt. */
export function parseUserTextAndImages(raw: string): {
  text: string;
  images: ParsedAttachment[];
  chips: ParsedUserChip[];
} {
  const key = raw || "";
  const hit = parseUserTextCache.get(key);
  if (hit) {
    parseUserTextCache.delete(key);
    parseUserTextCache.set(key, hit);
    return hit;
  }
  const images: ParsedAttachment[] = [];
  const chips: ParsedUserChip[] = [];
  const seenChipKeys = new Set<string>();
  const pushChip = (chipKey: string, chip: ParsedUserChip) => {
    if (seenChipKeys.has(chipKey)) return;
    seenChipKeys.add(chipKey);
    chips.push(chip);
  };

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
    .replace(
      /\[Attached file "([^"]+)" \(([^)]+)\) saved at:\s*([^\]]+)\]/g,
      (_m, name: string, size: string, savedPath: string) => {
        const cleanName = name.trim();
        const p = savedPath.trim();
        pushChip(`att:${cleanName}:${p}`, {
          kind: "attachment",
          name: cleanName,
          size: size.trim(),
          path: p,
          url: uploadUrlFromSavedPath(p) || undefined,
        });
        return "";
      },
    )
    .replace(/\[Attached file:\s*([^\]]+)\]\(([^)]+)\)/gi, (_m, name: string, url: string) => {
      const cleanName = name.trim();
      pushChip(`att:${cleanName}:${url}`, {
        kind: "attachment",
        name: cleanName,
        url: url.trim(),
      });
      return "";
    })
    .replace(/!\[[^\]]*\]\(t3-context:\/\/[^)]+\)/gi, "")
    .replace(/<file\b([^>]*)>[\s\S]*?<\/file>/gi, (_m, attrs: string) => {
      const p = (readAttr(attrs, "path") || readAttr(attrs, "name")).trim();
      if (p) {
        const label = p.split("/").pop() || p;
        pushChip(`file:${p}`, { kind: "file", path: p, label });
      }
      return "";
    })
    .replace(/<referenced_thread\b([^>]*)(?:\/>|>[\s\S]*?<\/referenced_thread>)/gi, (_m, attrs: string) => {
      const runId = (readAttr(attrs, "id") || readAttr(attrs, "run_id")).trim();
      const title = (readAttr(attrs, "title") || "Referenced thread").trim();
      const workspace = readAttr(attrs, "workspace").trim() || undefined;
      if (runId) {
        pushChip(`thread:${runId}`, { kind: "thread", runId, title, workspace });
      }
      return "";
    })
    .replace(/<pasted_snippet\b[^>]*>([\s\S]*?)<\/pasted_snippet>/gi, (_m, body: string) => {
      const content = body.replace(/^\n|\n$/g, "");
      if (content.trim()) {
        const lines = content.split("\n").length;
        chips.push({
          kind: "paste",
          label: `Pasted · ${lines} ${lines === 1 ? "line" : "lines"}`,
          lines,
          content,
        });
      }
      return "";
    })
    .replace(/<skill\b([^>]*)>[\s\S]*?<\/skill>/gi, (_m, attrs: string) => {
      const name = readAttr(attrs, "name").trim();
      if (name) pushChip(`skill:${name}`, { kind: "skill", name, label: `/${name}` });
      return "";
    })
    .replace(/<command\b([^>]*)>[\s\S]*?<\/command>/gi, (_m, attrs: string) => {
      const name = readAttr(attrs, "name").trim();
      if (name) pushChip(`cmd:${name}`, { kind: "command", name, label: `/${name}` });
      return "";
    })
    // Strip remaining Duet / agent injected context & system wrapper tags so user bubbles only show human text
    .replace(
      /<(?:duet_context|side_chat|git_diff|terminal_tail|open_prs|project_rules|user_instructions|SYSTEM_MESSAGE|ADDITIONAL_METADATA)\b[^>]*>[\s\S]*?<\/(?:duet_context|side_chat|git_diff|terminal_tail|open_prs|project_rules|user_instructions|SYSTEM_MESSAGE|ADDITIONAL_METADATA)>/gi,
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
  const result = { text: cleaned, images, chips };
  if (key.length <= 24_000) {
    parseUserTextCache.set(key, result);
    if (parseUserTextCache.size > PARSE_USER_CACHE_MAX) {
      const oldest = parseUserTextCache.keys().next().value;
      if (oldest !== undefined) parseUserTextCache.delete(oldest);
    }
  }
  return result;
}

/**
 * Resolve the raw user prompt string to display for a step bubble.
 * - Turn 1 of `quick` / template workflows stores `{{input}}` (or a template containing `{{input}}`)
 *   in `step.prompt`; substitute `fallbackPrompt` (`run.prompt`) only on the true first step of the run.
 * - Never fall back to `run.prompt` on later turns, truncated tail windows (`has_earlier_steps`), or
 *   SSE placeholder `steer_*` steps whose prompt hasn't arrived yet.
 */
export function resolveStepUserPrompt(
  step: { step_id: string; kind?: string; prompt?: string },
  fallbackPrompt: string,
  isFirstStepOfRun: boolean,
  workflowName = "",
): string {
  if (step.kind === "compact" || step.step_id.startsWith("compact_")) return "";
  const isSteerOrOpt = step.step_id.startsWith("steer_") || step.step_id.startsWith("opt-");
  const trimmed = (step.prompt || "").trim();
  if (isSteerOrOpt) return step.prompt || "";

  const isTemplatePlaceholder =
    trimmed.length === 0 ||
    trimmed === "{{input}}" ||
    trimmed.includes("{{input}}") ||
    trimmed.includes("{{steps.");

  if (workflowName === "import") {
    if (isFirstStepOfRun && isTemplatePlaceholder) return fallbackPrompt;
    return step.prompt || "";
  }

  if (isFirstStepOfRun) {
    return isTemplatePlaceholder ? fallbackPrompt : step.prompt || "";
  }
  // Non-first workflow steps: don't render internal workflow templates as if the user typed them.
  return isTemplatePlaceholder ? "" : step.prompt || "";
}

/**
 * Wrap inline pill text (such as clickable file links) with non-breaking spaces
 * so iOS TextKit never splits the leading padding onto the previous line as an
 * orphan highlighted rectangle when the filename wraps.
 */
export function formatInlinePillText(text: string): string {
  return `\u00A0${(text || "").replace(/ /g, "\u00A0")}\u00A0`;
}

export type PersistedBookmarksMap = Record<string, string[]>;

const MAX_BOOKMARK_RUNS = 40;

/** Parse persisted per-run step bookmarks JSON safely. */
export function parseBookmarksMap(raw: string | null | undefined): PersistedBookmarksMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: PersistedBookmarksMap = {};
    for (const [runId, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!runId || !Array.isArray(list)) continue;
      const ids = list.filter((x): x is string => typeof x === "string" && x.length > 0);
      if (ids.length > 0) out[runId] = Array.from(new Set(ids));
    }
    return out;
  } catch {
    return {};
  }
}

/** Toggle a single step bookmark for a run, capping stored runs for SecureStore size safety. */
export function toggleRunStepBookmark(
  prev: PersistedBookmarksMap,
  runId: string,
  stepId: string,
): PersistedBookmarksMap {
  if (!runId || !stepId) return prev;
  const cur = prev[runId] ?? [];
  const exists = cur.includes(stepId);
  const nextList = exists ? cur.filter((id) => id !== stepId) : [...cur, stepId];
  const next: PersistedBookmarksMap = { ...prev };
  if (nextList.length === 0) {
    delete next[runId];
  } else {
    // Move updated run to the end so eviction drops oldest runs first
    delete next[runId];
    next[runId] = nextList;
  }
  const keys = Object.keys(next);
  if (keys.length > MAX_BOOKMARK_RUNS) {
    for (const k of keys.slice(0, keys.length - MAX_BOOKMARK_RUNS)) {
      delete next[k];
    }
  }
  return next;
}

/**
 * Hysteresis for showing/hiding the floating jump-to-bottom / input-needed pill.
 * Prevents single-threshold flicker while scrolling near the bottom of a thread.
 */
export function computeNextShowJumpBottom(
  prevShow: boolean,
  distFromBottom: number,
  contentHeight: number,
  layoutHeight: number,
): boolean {
  const canScroll = contentHeight > layoutHeight + 120;
  if (!canScroll) return false;
  if (prevShow) return distFromBottom > 90;
  return distFromBottom > 180;
}

export interface StripAutoHideSample {
  prevHidden: boolean;
  y: number;
  dy: number;
  canScroll: boolean;
  userDragging: boolean;
  keyboardVisible: boolean;
  now: number;
  lastToggleAt: number;
}

/**
 * Pure transition for auto-hiding the secondary workspace column strip during scroll.
 * - Never pops back open solely because the user reached the bottom (where prompt cards sit).
 * - Stays frozen while the software keyboard is open or during the post-toggle animation cooldown.
 */
export function computeNextStripAutoHidden(s: StripAutoHideSample): {
  hidden: boolean;
  toggled: boolean;
} {
  if (!s.canScroll || s.y < 24) {
    if (s.prevHidden && s.now - s.lastToggleAt > 260) {
      return { hidden: false, toggled: true };
    }
    return { hidden: s.prevHidden, toggled: false };
  }
  if (s.keyboardVisible) {
    return { hidden: s.prevHidden, toggled: false };
  }
  if (!s.userDragging || s.now - s.lastToggleAt <= 320) {
    return { hidden: s.prevHidden, toggled: false };
  }
  if (!s.prevHidden && s.dy > 28 && s.y > 96) {
    return { hidden: true, toggled: true };
  }
  if (s.prevHidden && s.dy < -28) {
    return { hidden: false, toggled: true };
  }
  return { hidden: s.prevHidden, toggled: false };
}

/** Format a voice recording duration in seconds as MM:SS. */
export function formatVoiceDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Extract a concise 1-line summary of the pending tool/command waiting for approval on a turn.
 */
export function summarizePendingApprovalDetail(
  step: { title?: string; provider?: string },
  acts: ReadonlyArray<{ kind?: string; text?: string }>,
  approvals: ReadonlyArray<{ status?: string; title?: string; description?: string }>,
): string {
  const collapse = (raw: string, maxLen = 120): string => {
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (!cleaned) return "";
    return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
  };

  // 1. Prefer a pending (or latest) approval prompt attached to this step
  const pendingApproval =
    [...approvals].reverse().find((p) => !p.status || p.status === "pending") ??
    approvals[approvals.length - 1];
  if (pendingApproval) {
    const title = collapse((pendingApproval.title || "").replace(/^⚠\s*/, ""), 60);
    const firstDescLine = (pendingApproval.description || "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean);
    const desc = collapse(firstDescLine || "", 100);
    if (title && desc && title.toLowerCase() !== desc.toLowerCase()) {
      return collapse(`${title}: ${desc}`, 120);
    }
    if (desc) return desc;
    if (title) return title;
  }

  // 2. Fallback to the latest command / tool / approval event on this step
  for (let i = acts.length - 1; i >= 0; i--) {
    const ev = acts[i];
    if (!ev) continue;
    const k = (ev.kind || "").toLowerCase();
    if (k === "command" || k === "tool" || k === "approval" || k === "waiting_approval") {
      const firstLine = (ev.text || "")
        .split("\n")
        .map((l) => l.trim())
        .find(Boolean);
      const summary = collapse(firstLine || "", 120);
      if (summary) return summary;
    }
  }

  // 3. Fallback to step title if informative
  const stepTitle = collapse(step.title || "", 100);
  if (stepTitle && !/^(step|turn|assistant)$/i.test(stepTitle)) {
    return stepTitle;
  }

  return "Pending tool or command confirmation";
}
