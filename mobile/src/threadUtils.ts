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

export interface MobileTurnDiffFile {
  path: string;
  added: number;
  removed: number;
  patch: string;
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
      /<(?:duet_context|side_chat|referenced_thread|file|git_diff|terminal_tail|open_prs|skill|command|pasted_snippet|project_rules|user_instructions|SYSTEM_MESSAGE|ADDITIONAL_METADATA)\b[^>]*>[\s\S]*?<\/(?:duet_context|side_chat|referenced_thread|file|git_diff|terminal_tail|open_prs|skill|command|pasted_snippet|project_rules|user_instructions|SYSTEM_MESSAGE|ADDITIONAL_METADATA)>/gi,
      "",
    )
    .replace(/<referenced_thread\b[^>]*\/>/gi, "")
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




