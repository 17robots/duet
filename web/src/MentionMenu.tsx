import { For, Loading, Show, createEffect, createMemo, createSignal, lazy, onCleanup } from "solid-js";
import { api } from "./api";
const ImageAnnotatorModal = lazy(() => import("./ImageAnnotatorModal"), {
  export: "ImageAnnotatorModal",
});
import { IconBranch, IconCommand, IconFileCode, IconPaperclip, IconSparkles } from "./icons";
import { isComposerSubmitKey } from "./keybinds";
import { type PromptSnippet, loadPromptSnippets } from "./snippets";
import {
  applyAllSpellFixes,
  applySpellFix,
  ignoreSpellWord,
  isSpellCheckEnabled,
  scanProseTypos,
} from "./spellcheck";
import { detectPastedSecrets, redactSecretsInText } from "./secretDetect";
import type { CommandInfo, FileTreeEntry, SkillInfo } from "./types";
import {
  type ContextTag,
  PROMPT_CLIP_LIMIT,
  buildTaggedPrompt,
  formatByteSize,
} from "./taggedPrompt";
export { type ContextTag, PROMPT_CLIP_LIMIT, buildTaggedPrompt };

export type BuiltinSlashCommand =
  | "side"
  | "delegate"
  | "verify"
  | "loop"
  | "done"
  | "settle"
  | "compact"
  | "ship"
  | "fork"
  | "copy"
  | "export"
  | "new"
  | "terminal"
  | "files"
  | "diff"
  | "preview"
  | "focus"
  | "overview"
  | "theme"
  | "settings"
  | "clear";

export interface BuiltinCommandDef {
  id: BuiltinSlashCommand;
  name: string;
  desc: string;
  hint?: string;
}

export const BUILTIN_COMMANDS: BuiltinCommandDef[] = [
  { id: "done", name: "done", desc: "Mark this thread Done, optionally commit & clean up worktree" },
  { id: "settle", name: "settle", desc: "Alias for /done — mark this thread Done" },
  { id: "verify", name: "verify", desc: "Run the workspace's verification command (tests / checks)" },
  { id: "loop", name: "loop", desc: "Loop until verify/tests pass — /loop [rounds] [cmd] (or /loop 0 to disable)" },
  { id: "ship", name: "ship", desc: "Commit changes or open a GitHub Pull Request" },
  { id: "compact", name: "compact", desc: "Compact earlier turns into a concise context summary" },
  { id: "fork", name: "fork", desc: "Fork a new independent thread from this conversation" },
  { id: "copy", name: "copy", desc: "Copy thread transcript as Markdown to clipboard" },
  { id: "export", name: "export", desc: "Download thread transcript as Markdown (.md)" },
  { id: "side", name: "side", desc: "Open a Side Chat branched from this thread", hint: "Alt+S" },
  { id: "delegate", name: "delegate", desc: "Spawn a subagent on any provider inside this thread" },
  { id: "new", name: "new", desc: "Open a fresh Chat column right", hint: "Alt+N" },
  { id: "terminal", name: "terminal", desc: "Open a native PTY Terminal column", hint: "Alt+T" },
  { id: "files", name: "files", desc: "Open Files Viewer column", hint: "Alt+P" },
  { id: "diff", name: "diff", desc: "Open PR & Git Diff column", hint: "Alt+D" },
  { id: "preview", name: "preview", desc: "Open Live Dev Preview column", hint: "Alt+V" },
  { id: "focus", name: "focus", desc: "Toggle single-thread Focus Mode", hint: "Alt+F" },
  { id: "overview", name: "overview", desc: "Toggle Workspace Overview", hint: "Alt+O" },
  { id: "theme", name: "theme", desc: "Switch theme (obsidian, tokyo-night, catppuccin, rose-pine, nord, paper)" },
  { id: "settings", name: "settings", desc: "Open Settings & Keybinds", hint: "Alt+," },
  { id: "clear", name: "clear", desc: "Clear composer text and attached tags" },
];

const BUILTIN_MAP = new Map<string, BuiltinSlashCommand>(
  BUILTIN_COMMANDS.map((c) => [c.name, c.id]),
);
// Friendly aliases
BUILTIN_MAP.set("branch", "side");
BUILTIN_MAP.set("subagent", "delegate");
BUILTIN_MAP.set("pr", "diff");
BUILTIN_MAP.set("term", "terminal");

export interface MentionThreadOption {
  id: string;
  title: string;
  workspace: string;
  status: string;
  updatedAt: number;
}

const LIVE_CONTEXT_MENTIONS: Array<{ source: "diff" | "terminal" | "pr"; name: string; desc: string }> = [
  { source: "diff", name: "diff", desc: "Attach current Git working diff (staged & unstaged)" },
  { source: "terminal", name: "terminal", desc: "Attach recent output from your open PTY terminal" },
  { source: "pr", name: "pr", desc: "Attach current branch & open GitHub PR summary" },
];

const PROMPT_HISTORY_KEY = "duet.prompt.history.v1";

export function recordPromptHistory(text: string) {
  const clean = text.trim();
  if (!clean) return;
  try {
    const prev = JSON.parse(localStorage.getItem(PROMPT_HISTORY_KEY) || "[]") as string[];
    const next = [clean, ...prev.filter((x) => x !== clean)].slice(0, 35);
    localStorage.setItem(PROMPT_HISTORY_KEY, JSON.stringify(next));
  } catch {}
}

function loadPromptHistory(): string[] {
  try {
    const arr = JSON.parse(localStorage.getItem(PROMPT_HISTORY_KEY) || "[]");
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

interface DirCache {
  files: FileTreeEntry[];
  skills: SkillInfo[];
  commands: CommandInfo[];
  ts: number;
}

const dirCache = new Map<string, DirCache>();
const dirInFlight = new Map<string, Promise<DirCache>>();

async function loadDirContext(dir: string): Promise<DirCache> {
  const key = dir || ".";
  const existing = dirCache.get(key);
  if (existing && Date.now() - existing.ts < 60_000) {
    return existing;
  }
  const inflight = dirInFlight.get(key);
  if (inflight) return inflight;

  const p = Promise.all([
    api.filesTree(key).catch(() => [] as FileTreeEntry[]),
    api.skillsList(key).catch(() => [] as SkillInfo[]),
    api.commandsList(key).catch(() => [] as CommandInfo[]),
  ]).then(([files, skills, commands]) => {
    const entry: DirCache = {
      files: files.filter((f) => !f.is_dir),
      skills: [...skills].sort((a, b) => a.name.localeCompare(b.name)),
      commands: [...commands].sort((a, b) => a.name.localeCompare(b.name)),
      ts: Date.now(),
    };
    if (dirCache.size >= 24) {
      const oldest = dirCache.keys().next().value;
      if (oldest !== undefined) dirCache.delete(oldest);
    }
    dirCache.set(key, entry);
    dirInFlight.delete(key);
    return entry;
  });
  dirInFlight.set(key, p);
  return p;
}

export type ParsedAttachment =
  | { kind: "file"; path: string; label: string }
  | { kind: "thread"; runId: string; title: string; workspace: string; label: string }
  | { kind: "skill"; name: string; label: string }
  | { kind: "command"; name: string; label: string }
  | { kind: "image"; name: string; path: string; url: string }
  | { kind: "attachment"; name: string; size: string; path: string; url: string }
  | { kind: "paste"; lines: number; label: string; content: string };

export interface ParsedUserMessage {
  text: string;
  attachments: ParsedAttachment[];
}

function uploadUrlFromPath(p: string): string {
  const m = p.match(/\.duet\/uploads\/([^/\s\]]+)$/);
  return m ? `/api/uploads/${encodeURIComponent(m[1])}` : "";
}

/**
 * Separates injected prompt context wrappers (<side_chat>, <file>, <skill>,
 * <command>, <pasted_snippet>, [Attached image/file ...]) from the exact text
 * the user typed so sent chat bubbles only display what the user actually wrote.
 */
export function parseUserMessage(raw: string): ParsedUserMessage {
  let rest = (raw || "").trimStart();
  const attachments: ParsedAttachment[] = [];

  while (rest.length > 0) {
    // 1. Hidden side-chat parent context wrapper
    const sideMatch = rest.match(/^<side_chat\b[^>]*>[\s\S]*?<\/side_chat>\s*/i);
    if (sideMatch) {
      rest = rest.slice(sideMatch[0].length);
      continue;
    }

    // 2. Attached image marker: [Attached image "name" saved at: path]
    const imgMatch = rest.match(/^\[Attached image "([^"]+)" saved at:\s*([^\]]+)\]\s*/);
    if (imgMatch) {
      const name = imgMatch[1];
      const p = imgMatch[2].trim();
      attachments.push({ kind: "image", name, path: p, url: uploadUrlFromPath(p) });
      rest = rest.slice(imgMatch[0].length);
      continue;
    }

    // 2b. Mobile / markdown attached image marker: [Attached image: name](/api/uploads/...)
    const mdImgMatch = rest.match(/^!?\[Attached image:\s*([^\]]+)\]\(([^)]+)\)\s*/i);
    if (mdImgMatch) {
      const name = mdImgMatch[1].trim();
      const rawUrl = mdImgMatch[2].trim();
      const url = rawUrl.startsWith("/") || /^https?:\/\//i.test(rawUrl) ? rawUrl : uploadUrlFromPath(rawUrl);
      attachments.push({ kind: "image", name, path: rawUrl, url });
      rest = rest.slice(mdImgMatch[0].length);
      continue;
    }

    // 3. Attached file marker: [Attached file "name" (12KB) saved at: path]
    const attMatch = rest.match(/^\[Attached file "([^"]+)" \(([^)]+)\) saved at:\s*([^\]]+)\]\s*/);
    if (attMatch) {
      const name = attMatch[1];
      const size = attMatch[2];
      const p = attMatch[3].trim();
      attachments.push({ kind: "attachment", name, size, path: p, url: uploadUrlFromPath(p) });
      rest = rest.slice(attMatch[0].length);
      continue;
    }

    // 3b. Mobile / markdown attached file marker: [Attached file: name](/api/uploads/...)
    const mdAttMatch = rest.match(/^\[Attached file:\s*([^\]]+)\]\(([^)]+)\)\s*/i);
    if (mdAttMatch) {
      const name = mdAttMatch[1].trim();
      const rawUrl = mdAttMatch[2].trim();
      const url = rawUrl.startsWith("/") || /^https?:\/\//i.test(rawUrl) ? rawUrl : uploadUrlFromPath(rawUrl);
      attachments.push({ kind: "attachment", name, size: "", path: rawUrl, url });
      rest = rest.slice(mdAttMatch[0].length);
      continue;
    }

    // 4. Injected <file path="...">...</file> or <file path="..." />
    const fileMatch =
      rest.match(/^<file\s+path="([^"]+)"\s*\/>\s*/) ||
      rest.match(/^<file\s+path="([^"]+)"[^>]*>[\s\S]*?<\/file>\s*/);
    if (fileMatch) {
      const p = fileMatch[1];
      const label = p.split("/").pop() || p;
      attachments.push({ kind: "file", path: p, label });
      rest = rest.slice(fileMatch[0].length);
      continue;
    }

    // 5. Injected <skill name="..." ...>...</skill> or self-closing
    const skillMatch =
      rest.match(/^<skill\s+name="([^"]+)"[^>]*\/>\s*/) ||
      rest.match(/^<skill\s+name="([^"]+)"[^>]*>[\s\S]*?<\/skill>\s*/);
    if (skillMatch) {
      const name = skillMatch[1];
      attachments.push({ kind: "skill", name, label: `/${name}` });
      rest = rest.slice(skillMatch[0].length);
      continue;
    }

    // 6. Injected <command name="..." ...>...</command> or self-closing
    const cmdMatch =
      rest.match(/^<command\s+name="([^"]+)"[^>]*\/>\s*/) ||
      rest.match(/^<command\s+name="([^"]+)"[^>]*>[\s\S]*?<\/command>\s*/);
    if (cmdMatch) {
      const name = cmdMatch[1];
      attachments.push({ kind: "command", name, label: `/${name}` });
      rest = rest.slice(cmdMatch[0].length);
      continue;
    }

    // 7. Injected <pasted_snippet lines="N">...</pasted_snippet>
    const pasteMatch = rest.match(/^<pasted_snippet\s+lines="(\d+)"[^>]*>\n?([\s\S]*?)\n?<\/pasted_snippet>\s*/);
    if (pasteMatch) {
      const lines = Number.parseInt(pasteMatch[1], 10) || 1;
      const content = pasteMatch[2] ?? "";
      attachments.push({ kind: "paste", lines, label: `Pasted · ${lines} lines`, content });
      rest = rest.slice(pasteMatch[0].length);
      continue;
    }

    // 8. Injected live context blocks (<git_diff>, <terminal_output>, <pull_requests>)
    const ctxMatch =
      rest.match(/^<(git_diff|terminal_output|pull_requests)[^>]*\/>\s*/) ||
      rest.match(/^<(git_diff|terminal_output|pull_requests)[^>]*>[\s\S]*?<\/\1>\s*/);
    if (ctxMatch) {
      const tag = ctxMatch[1];
      const lbl = tag === "git_diff" ? "@diff" : tag === "terminal_output" ? "@terminal" : "@pr";
      attachments.push({ kind: "file", path: lbl, label: lbl });
      rest = rest.slice(ctxMatch[0].length);
      continue;
    }

    // 9. Injected referenced thread (<referenced_thread id="..." title="..." workspace="...">...</referenced_thread>)
    const threadMatch =
      rest.match(/^<referenced_thread\b([^>]*)\/>\s*/) ||
      rest.match(/^<referenced_thread\b([^>]*)>[\s\S]*?<\/referenced_thread>\s*/);
    if (threadMatch) {
      const attrs = threadMatch[1] || "";
      const readAttr = (name: string) => {
        const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs);
        return (m?.[1] || "")
          .replace(/&quot;/g, '"')
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&amp;/g, "&");
      };
      const runId = readAttr("id").trim();
      const title = readAttr("title").trim() || runId || "Referenced thread";
      const workspace = readAttr("workspace").trim();
      attachments.push({ kind: "thread", runId, title, workspace, label: title });
      rest = rest.slice(threadMatch[0].length);
      continue;
    }

    break;
  }

  // Also extract any inline mobile/desktop image attachment markers embedded later in the message
  rest = rest
    .replace(/!?\[Attached image:\s*([^\]]+)\]\(([^)]+)\)/gi, (_m, rawName: string, rawUrl: string) => {
      const name = rawName.trim();
      const u = rawUrl.trim();
      const url = u.startsWith("/") || /^https?:\/\//i.test(u) ? u : uploadUrlFromPath(u);
      attachments.push({ kind: "image", name, path: u, url });
      return "";
    })
    .replace(/\[Attached image "([^"]+)" saved at:\s*([^\]]+)\]/g, (_m, name: string, rawPath: string) => {
      const p = rawPath.trim();
      attachments.push({ kind: "image", name, path: p, url: uploadUrlFromPath(p) });
      return "";
    })
    .replace(/\n{3,}/g, "\n\n");

  return {
    text: rest.trim(),
    attachments,
  };
}

export function cleanPromptText(raw: string, fallback = ""): string {
  const parsed = parseUserMessage(raw);
  if (parsed.text) return parsed.text;
  if (parsed.attachments.length > 0) {
    const first = parsed.attachments[0];
    if (first.kind === "image") return first.name;
    if (first.kind === "attachment") return first.name;
    if (first.kind === "paste") return first.label;
    return first.label;
  }
  return fallback;
}

export function tagsToParsedAttachments(tags: ContextTag[]): ParsedAttachment[] {
  return tags.map((t): ParsedAttachment => {
    if (t.kind === "file") return { kind: "file", path: t.path, label: t.label };
    if (t.kind === "thread") {
      return { kind: "thread", runId: t.runId, title: t.title, workspace: t.workspace, label: t.title };
    }
    if (t.kind === "context") return { kind: "file", path: t.label, label: t.label };
    if (t.kind === "skill") return { kind: "skill", name: t.name, label: `/${t.name}` };
    if (t.kind === "command") return { kind: "command", name: t.name, label: `/${t.name}` };
    if (t.kind === "image") return { kind: "image", name: t.name, path: t.path, url: t.url };
    if (t.kind === "attachment") {
      return { kind: "attachment", name: t.name, size: formatByteSize(t.size), path: t.path, url: t.url };
    }
    return { kind: "paste", lines: t.lines, label: t.label, content: t.content };
  });
}

interface MentionTrigger {
  mode: "all" | "slash";
  query: string;
  start: number;
  end: number;
  segIdx?: number;
}

function detectTrigger(text: string, caret: number): MentionTrigger | null {
  const before = text.slice(0, caret);
  const m = before.match(/(?:^|\s)([@/])([^\s]*)$/);
  if (!m) return null;
  const sym = m[1];
  const query = m[2] ?? "";
  const tokenStart = before.length - query.length - 1;
  return {
    mode: sym === "/" ? "slash" : "all",
    query,
    start: tokenStart,
    end: caret,
  };
}

type MentionItem =
  | { kind: "builtin"; key: string; name: string; sub: string; hint?: string; cmd: BuiltinCommandDef }
  | { kind: "snippet"; key: string; name: string; sub: string; snippet: PromptSnippet }
  | { kind: "command"; key: string; name: string; sub: string; source: string; cmd: CommandInfo }
  | { kind: "skill"; key: string; name: string; sub: string; source: string; skill: SkillInfo }
  | { kind: "context"; key: string; name: string; sub: string; source: "diff" | "terminal" | "pr" }
  | { kind: "thread"; key: string; name: string; sub: string; thread: MentionThreadOption }
  | { kind: "file"; key: string; name: string; sub: string; file: FileTreeEntry };

export interface MentionComposerProps {
  dir: string;
  value: string;
  tags: ContextTag[];
  threads?: MentionThreadOption[];
  currentRunId?: string;
  placeholder: string;
  rows?: number;
  disabled?: boolean;
  dataAttr?: string;
  sendShortcut?: "enter" | "mod-enter";
  forceOpenSignal?: { mode: "all" | "slash"; seq: number };
  attachPulse?: number;
  voiceInterim?: string;
  onPreviewImage?: (url: string, name: string) => void;
  onOpenFileRef?: (path: string, line?: number) => void;
  onOpenThreadRef?: (runId: string) => void;
  onValueChange: (val: string) => void;
  onTagsChange: (tags: ContextTag[]) => void;
  onBuiltinCommand?: (cmd: BuiltinSlashCommand, arg: string) => void;
  onSubmit: () => void;
  submitRef?: (submit: () => void) => void;
}

export type ComposerSlashAction =
  | { kind: "builtin"; cmd: BuiltinSlashCommand; arg: string }
  | { kind: "snippet"; expandedText: string };

export function resolveComposerSlashAction(
  rawValue: string,
  snippets: readonly PromptSnippet[],
): ComposerSlashAction | null {
  const trimmed = rawValue.trim();
  const m = trimmed.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const key = m[1].toLowerCase();
  const arg = (m[2] ?? "").trim();
  const cmdId = BUILTIN_MAP.get(key);
  if (cmdId) {
    return { kind: "builtin", cmd: cmdId, arg };
  }
  const sn = snippets.find((s) => s.name.toLowerCase() === key);
  if (sn) {
    return {
      kind: "snippet",
      expandedText: arg ? `${sn.body}\n\n${arg}` : sn.body,
    };
  }
  return null;
}

function escapeComposerHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function highlightInlineMd(raw: string): string {
  // Exact 1:1 character-preserving inline Markdown highlighter (0px caret drift).
  const re = /(\*\*[^*\n]+\*\*|~~[^~\n]+~~|`[^`\n]+`|\*[^*\n]+\*|\[[^\]\n]+\]\([^)\n]+\))/g;
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (m.index > last) out += escapeComposerHtml(raw.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      out += `<span class="md-syn">**</span><span class="md-bold">${escapeComposerHtml(tok.slice(2, -2))}</span><span class="md-syn">**</span>`;
    } else if (tok.startsWith("~~") && tok.endsWith("~~") && tok.length > 4) {
      out += `<span class="md-syn">~~</span><span class="md-strike">${escapeComposerHtml(tok.slice(2, -2))}</span><span class="md-syn">~~</span>`;
    } else if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      out += `<span class="md-code-wrap"><span class="md-syn">\`</span><span class="md-code">${escapeComposerHtml(tok.slice(1, -1))}</span><span class="md-syn">\`</span></span>`;
    } else if (tok.startsWith("*") && tok.endsWith("*") && tok.length > 2) {
      out += `<span class="md-syn">*</span><span class="md-italic">${escapeComposerHtml(tok.slice(1, -1))}</span><span class="md-syn">*</span>`;
    } else if (tok.startsWith("[")) {
      const mid = tok.indexOf("](");
      if (mid > 0) {
        const lbl = tok.slice(1, mid);
        const url = tok.slice(mid + 2, -1);
        out += `<span class="md-syn">[</span><span class="md-link">${escapeComposerHtml(lbl)}</span><span class="md-syn">](</span><span class="md-link-url">${escapeComposerHtml(url)}</span><span class="md-syn">)</span>`;
      } else {
        out += escapeComposerHtml(tok);
      }
    } else {
      out += escapeComposerHtml(tok);
    }
    last = m.index + tok.length;
  }
  if (last < raw.length) out += escapeComposerHtml(raw.slice(last));
  return out;
}

type ComposerSegment =
  | { kind: "text"; text: string }
  | { kind: "code"; lang: string; code: string };

function parseComposerSegments(raw: string): ComposerSegment[] {
  const text = (raw || "").replace(/\r\n?/g, "\n");
  if (!text.includes("```")) {
    return [{ kind: "text", text }];
  }
  const lines = text.split("\n");
  const segs: ComposerSegment[] = [];
  let textLines: string[] = [];
  let i = 0;
  let foundCode = false;
  while (i < lines.length) {
    const openM = /^\s*```([^\s`]*)\s*$/.exec(lines[i]);
    // Only convert into an embedded code block once a newline or closing fence follows the opening ```lang
    if (openM && i < lines.length - 1) {
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s*```\s*$/.test(lines[j])) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx >= 0 || lines.length > i + 1) {
        foundCode = true;
        segs.push({ kind: "text", text: textLines.join("\n") });
        textLines = [];
        const bodyLines = closeIdx >= 0 ? lines.slice(i + 1, closeIdx) : lines.slice(i + 1);
        segs.push({
          kind: "code",
          lang: (openM[1] || "").trim(),
          code: bodyLines.join("\n"),
        });
        i = closeIdx >= 0 ? closeIdx + 1 : lines.length;
        continue;
      }
    }
    textLines.push(lines[i]);
    i += 1;
  }
  if (!foundCode) {
    return [{ kind: "text", text }];
  }
  segs.push({ kind: "text", text: textLines.join("\n") });
  return segs;
}

function serializeComposerSegments(segs: ComposerSegment[]): string {
  const parts: string[] = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.kind === "text") {
      if (seg.text.length > 0) parts.push(seg.text);
    } else {
      parts.push(
        seg.code.length > 0
          ? `\`\`\`${seg.lang}\n${seg.code}\n\`\`\``
          : `\`\`\`${seg.lang}\n\`\`\``,
      );
    }
  }
  return parts.join("\n");
}

function hasLiveMarkdownSyntax(text: string): boolean {
  if (!text) return false;
  return (
    /\*\*[^*\n]+\*\*/.test(text) ||
    /~~[^~\n]+~~/.test(text) ||
    /`[^`\n]+`/.test(text) ||
    /(?:^|[^*])\*[^*\n]+\*(?:[^*]|$)/.test(text) ||
    /\[[^\]\n]+\]\([^)\n]+\)/.test(text) ||
    /(?:^|\n)\s*(?:#{1,4}\s+|>\s?|(?:[-*+]|\d+\.)\s+)/.test(text)
  );
}

let composerInstanceCounter = 0;

function renderLiveMarkdownHtml(text: string): string {
  if (!text) return "";
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let inFence = false;
  const rendered: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const emptyFallback = "\u200b";
    if (/^\s*```/.test(line)) {
      if (!inFence) {
        inFence = true;
        const openM = /^(\s*```)([^\s`]*)(.*)$/.exec(line);
        const body = openM
          ? `<span class="md-fence">${escapeComposerHtml(openM[1])}</span><span class="md-fence-lang">${escapeComposerHtml(openM[2])}</span><span class="md-fence">${escapeComposerHtml(openM[3])}</span>`
          : `<span class="md-fence">${escapeComposerHtml(line)}</span>`;
        rendered.push(`<div class="md-line md-fence-open">${body}</div>`);
      } else {
        inFence = false;
        rendered.push(`<div class="md-line md-fence-close"><span class="md-fence">${escapeComposerHtml(line)}</span></div>`);
      }
      continue;
    }
    if (inFence) {
      rendered.push(
        `<div class="md-line md-fence-body">${line ? escapeComposerHtml(line) : emptyFallback}</div>`,
      );
      continue;
    }
    const hMatch = /^(\s*#{1,4}\s+)(.*)$/.exec(line);
    if (hMatch) {
      rendered.push(
        `<div class="md-line"><span class="md-syn">${escapeComposerHtml(hMatch[1])}</span><span class="md-heading">${highlightInlineMd(hMatch[2])}</span></div>`,
      );
      continue;
    }
    const qMatch = /^(\s*>\s?)(.*)$/.exec(line);
    if (qMatch) {
      rendered.push(
        `<div class="md-line"><span class="md-quote-bar">${escapeComposerHtml(qMatch[1])}</span><span class="md-quote">${highlightInlineMd(qMatch[2])}</span></div>`,
      );
      continue;
    }
    const lMatch = /^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/.exec(line);
    if (lMatch) {
      rendered.push(
        `<div class="md-line"><span class="md-list-mark">${escapeComposerHtml(lMatch[1])}</span>${highlightInlineMd(lMatch[2])}</div>`,
      );
      continue;
    }
    rendered.push(`<div class="md-line">${line ? highlightInlineMd(line) : emptyFallback}</div>`);
  }
  return rendered.join("");
}

export function MentionComposer(props: MentionComposerProps) {
  const sendShortcut = () => props.sendShortcut ?? "enter";
  const [files, setFiles] = createSignal<FileTreeEntry[]>([]);
  const [skills, setSkills] = createSignal<SkillInfo[]>([]);
  const [commands, setCommands] = createSignal<CommandInfo[]>([]);
  const [snippets, setSnippets] = createSignal<PromptSnippet[]>(loadPromptSnippets());
  const [trigger, setTrigger] = createSignal<MentionTrigger | null>(null);
  const [dismissedSecretsKey, setDismissedSecretsKey] = createSignal("");
  const [annotatingImg, setAnnotatingImg] = createSignal<{ key: string; url: string; name: string } | null>(null);

  createEffect(
    () => true,
    () => {
      const onChange = () => setSnippets(loadPromptSnippets());
      window.addEventListener("duet:snippets-changed", onChange);
      return () => window.removeEventListener("duet:snippets-changed", onChange);
    },
  );
  const composerId = `mc-${++composerInstanceCounter}`;
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [dragActive, setDragActive] = createSignal(false);
  const [histIdx, setHistIdx] = createSignal(-1);
  const [previewPasteKey, setPreviewPasteKey] = createSignal<string | null>(null);
  const [fileSizeByPath, setFileSizeByPath] = createSignal<Record<string, number>>({});

  // Lazily check file sizes for tagged @file pills so >12KB files display a subtle "clipped 12KB" badge
  createEffect(
    () => [props.dir, props.tags.filter((t) => t.kind === "file").map((t) => (t as { path: string }).path).join("|")] as const,
    ([dir, keyStr]) => {
      if (!keyStr) return;
      const paths = keyStr.split("|").filter(Boolean);
      const known = fileSizeByPath();
      for (const p of paths) {
        const cacheKey = `${dir}::${p}`;
        if (known[cacheKey] !== undefined) continue;
        void api
          .filesRead(p, dir)
          .then((res) => {
            if (!res) return;
            const len = res.binary ? res.size : res.content.length;
            setFileSizeByPath((prev) => (prev[cacheKey] === len ? prev : { ...prev, [cacheKey]: len }));
          })
          .catch(() => {});
      }
    },
  );

  const activePreviewPaste = createMemo(() => {
    const k = previewPasteKey();
    if (!k) return null;
    const found = props.tags.find((t) => t.kind === "paste" && t.key === k);
    return found && found.kind === "paste" ? found : null;
  });
  const [draftBeforeHist, setDraftBeforeHist] = createSignal("");
  const [showTopProse, setShowTopProse] = createSignal(false);
  const segments = createMemo(() => parseComposerSegments(props.value));
  const hasCodeBlocks = createMemo(() => segments().length > 1);
  // Stable structural key list (`index:kind`) so typing inside a code block or prose segment
  // NEVER remounts the <textarea> or drops cursor/focus.
  const segmentSlots = createMemo<Array<{ idx: number; kind: "text" | "code"; key: string }>>(
    () => segments().map((s, i) => ({ idx: i, kind: s.kind, key: `${i}:${s.kind}` })),
    {
      equals: (a, b) =>
        a.length === b.length && a.every((item, i) => item.key === b[i].key),
    },
  );
  const useLiveMdBackdrop = createMemo(() => !hasCodeBlocks() && hasLiveMarkdownSyntax(props.value));
  let taRef: HTMLTextAreaElement | undefined;
  let backdropRef: HTMLDivElement | undefined;
  let backdropInnerRef: HTMLDivElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;
  const segTextRefs = new Map<number, HTMLTextAreaElement>();
  const segCodeRefs = new Map<number, HTMLTextAreaElement>();

  // Isolate drag-and-drop overlay strictly to the single composer under the cursor
  createEffect(
    () => true,
    () => {
      const onOtherDrag = (ev: Event) => {
        const activeId = (ev as CustomEvent<string>).detail;
        if (activeId !== composerId && dragActive()) {
          setDragActive(false);
        }
      };
      const clearAllDrags = () => {
        if (dragActive()) setDragActive(false);
      };
      window.addEventListener("duet:composer-drag", onOtherDrag);
      window.addEventListener("drop", clearAllDrags);
      window.addEventListener("dragend", clearAllDrags);
      return () => {
        window.removeEventListener("duet:composer-drag", onOtherDrag);
        window.removeEventListener("drop", clearAllDrags);
        window.removeEventListener("dragend", clearAllDrags);
      };
    },
  );

  // Smooth auto-growing textarea (up to 190px = 10 × 19px lines) without 2x forced reflows per keystroke
  let lastTaHeight = 0;
  let lastTaLen = 0;
  let lastTaLines = 1;
  let syncHeightRaf: number | null = null;
  let disposed = false;
  const pendingRafs = new Set<number>();
  const pendingTimers = new Set<number>();

  const scheduleRaf = (fn: () => void) => {
    if (disposed) return;
    const id = requestAnimationFrame(() => {
      pendingRafs.delete(id);
      if (!disposed) fn();
    });
    pendingRafs.add(id);
  };

  const scheduleTimeout = (fn: () => void, ms: number) => {
    if (disposed) return;
    const id = window.setTimeout(() => {
      pendingTimers.delete(id);
      if (!disposed) fn();
    }, ms);
    pendingTimers.add(id);
  };

  onCleanup(() => {
    disposed = true;
    if (syncHeightRaf !== null) {
      cancelAnimationFrame(syncHeightRaf);
      syncHeightRaf = null;
    }
    for (const id of pendingRafs) cancelAnimationFrame(id);
    pendingRafs.clear();
    for (const id of pendingTimers) window.clearTimeout(id);
    pendingTimers.clear();
  });

  const syncBackdropScroll = () => {
    if (!taRef) return;
    if (backdropRef) {
      const cw = taRef.clientWidth;
      if (cw > 0) backdropRef.style.width = `${cw}px`;
    }
    if (backdropInnerRef) {
      backdropInnerRef.style.transform = `translate3d(0, ${-taRef.scrollTop}px, 0)`;
    }
  };

  // Keep backdrop inner width pinned 1:1 to textarea's exact clientWidth across resizes/scrollbars
  createEffect(
    () => useLiveMdBackdrop(),
    (active) => {
      if (!active || !taRef || typeof ResizeObserver === "undefined") return;
      syncBackdropScroll();
      const ro = new ResizeObserver(() => syncBackdropScroll());
      ro.observe(taRef);
      return () => ro.disconnect();
    },
  );

  const syncHeight = () => {
    syncHeightRaf = null;
    if (!taRef) return;
    const val = props.value || "";
    const minH = (props.rows ?? 2) <= 1 ? 30 : 48;
    if (!val) {
      if (lastTaHeight !== minH) {
        taRef.style.height = `${minH}px`;
        lastTaHeight = minH;
      }
      lastTaLen = 0;
      lastTaLines = 1;
      syncBackdropScroll();
      return;
    }
    const lineCount = val.split("\n").length;
    const mayShrink = lastTaHeight > minH && (val.length < lastTaLen || lineCount < lastTaLines);
    lastTaLen = val.length;
    lastTaLines = lineCount;

    if (mayShrink) {
      taRef.style.height = "auto";
      const nextH = Math.min(190, Math.max(minH, taRef.scrollHeight));
      taRef.style.height = `${nextH}px`;
      lastTaHeight = nextH;
      syncBackdropScroll();
      return;
    }
    const curH = lastTaHeight || minH;
    // Only grow if content actually overflows current height (0 style writes on normal line-1 typing)
    if (curH < 190 && taRef.scrollHeight > curH + 2) {
      const nextH = Math.min(190, Math.max(minH, taRef.scrollHeight));
      taRef.style.height = `${nextH}px`;
      lastTaHeight = nextH;
    } else if (lastTaHeight === 0) {
      taRef.style.height = `${minH}px`;
      lastTaHeight = minH;
    }
    syncBackdropScroll();
  };

  createEffect(
    () => [props.value, useLiveMdBackdrop()] as const,
    ([val]) => {
      if (!val && taRef) {
        const minH = (props.rows ?? 2) <= 1 ? 30 : 48;
        if (lastTaHeight !== minH) {
          taRef.style.height = `${minH}px`;
          lastTaHeight = minH;
        }
        lastTaLen = 0;
        lastTaLines = 1;
        syncBackdropScroll();
        return;
      }
      syncBackdropScroll();
      scheduleRaf(syncBackdropScroll);
      if (syncHeightRaf === null) {
        syncHeightRaf = requestAnimationFrame(syncHeight);
      }
    },
  );

  // External attach paperclip trigger (ignore stale pulse values on mount/re-hydration)
  let lastAttachPulse = props.attachPulse ?? 0;
  createEffect(
    () => props.attachPulse ?? 0,
    (seq) => {
      if (seq > lastAttachPulse) {
        lastAttachPulse = seq;
        fileInputRef?.click();
      } else {
        lastAttachPulse = seq;
      }
    },
  );

  // Helpers for Obsidian/Teams-style inline editable code block segments
  const updateSegments = (nextSegs: ComposerSegment[]) => {
    const serialized = serializeComposerSegments(nextSegs);
    setHistIdx(-1);
    props.onValueChange(serialized);
  };

  const focusSegmentCode = (segIdx: number, pos?: number) => {
    const attempt = (tries = 0) => {
      const el = segCodeRefs.get(segIdx);
      if (el) {
        el.focus({ preventScroll: true });
        const p = pos !== undefined ? Math.max(0, Math.min(pos, el.value.length)) : el.value.length;
        el.setSelectionRange(p, p);
        return;
      }
      if (tries < 6) scheduleRaf(() => attempt(tries + 1));
    };
    scheduleRaf(() => attempt(0));
  };

  const focusSegmentText = (segIdx: number, pos?: number) => {
    if (segIdx === 0) setShowTopProse(true);
    const attempt = (tries = 0) => {
      const el = segments().length <= 1 ? taRef : segTextRefs.get(segIdx);
      if (el) {
        el.focus({ preventScroll: true });
        const p = pos !== undefined ? Math.max(0, Math.min(pos, el.value.length)) : el.value.length;
        el.setSelectionRange(p, p);
        return;
      }
      if (tries < 6) scheduleRaf(() => attempt(tries + 1));
    };
    scheduleRaf(() => attempt(0));
  };

  const insertCodeBlockInSegment = (segIdx: number, beforeText: string, lang: string, afterText: string) => {
    const cur = segments().map((s) => ({ ...s })) as ComposerSegment[];
    const cleanBefore = beforeText.replace(/\n$/, "");
    const cleanAfter = afterText.replace(/^\n/, "");
    const replacement: ComposerSegment[] = [
      { kind: "text", text: cleanBefore },
      { kind: "code", lang, code: "" },
      { kind: "text", text: cleanAfter },
    ];
    cur.splice(segIdx, 1, ...replacement);
    updateSegments(cur);
    focusSegmentCode(segIdx + 1, 0);
  };

  const removeCodeSegment = (codeIdx: number) => {
    const cur = segments().map((s) => ({ ...s })) as ComposerSegment[];
    if (codeIdx <= 0 || codeIdx >= cur.length - 1) return;
    const prev = cur[codeIdx - 1];
    const next = cur[codeIdx + 1];
    const prevText = prev?.kind === "text" ? prev.text : "";
    const nextText = next?.kind === "text" ? next.text : "";
    const joined =
      prevText && nextText ? `${prevText}\n${nextText}` : prevText || nextText;
    const caretPos = prevText.length;
    cur.splice(codeIdx - 1, 3, { kind: "text", text: joined });
    updateSegments(cur);
    focusSegmentText(codeIdx - 1, caretPos);
  };

  const ensureLoaded = () => {
    const reqDir = props.dir;
    void loadDirContext(reqDir).then((ctx) => {
      if (disposed || props.dir !== reqDir) return;
      setFiles(ctx.files);
      setSkills(ctx.skills);
      setCommands(ctx.commands);
    });
  };

  // Lazy-load directory files/skills/commands only when @ or / is actually triggered
  // (hydrates synchronously from cache if already warm — zero mount-time network churn!)
  createEffect(
    () => props.dir,
    (dir) => {
      const cached = dirCache.get(dir || ".");
      if (cached) {
        setFiles(cached.files);
        setSkills(cached.skills);
        setCommands(cached.commands);
      }
    },
  );

  // Allow external `@` or `/` footer button to open the popover cleanly
  createEffect(
    () => props.forceOpenSignal?.seq ?? 0,
    (seq) => {
      if (seq <= 0) return;
      const mode = props.forceOpenSignal?.mode ?? "all";
      const sym = mode === "slash" ? "/" : "@";
      ensureLoaded();
      if (hasCodeBlocks()) {
        const curSegs = segments().map((s) => ({ ...s })) as ComposerSegment[];
        let targetIdx = curSegs.length - 1;
        while (targetIdx >= 0 && curSegs[targetIdx].kind !== "text") targetIdx -= 1;
        if (targetIdx >= 0 && curSegs[targetIdx].kind === "text") {
          const seg = curSegs[targetIdx] as { kind: "text"; text: string };
          const needsSpace = seg.text.length > 0 && !/\s$/.test(seg.text);
          const nextSegText = `${seg.text}${needsSpace ? " " : ""}${sym}`;
          seg.text = nextSegText;
          updateSegments(curSegs);
          setTrigger({
            mode,
            query: "",
            start: nextSegText.length - 1,
            end: nextSegText.length,
            segIdx: targetIdx,
          });
          setSelectedIdx(0);
          focusSegmentText(targetIdx, nextSegText.length);
          return;
        }
      }
      const cur = props.value;
      const needsSpace = cur.length > 0 && !/\s$/.test(cur);
      const next = `${cur}${needsSpace ? " " : ""}${sym}`;
      props.onValueChange(next);
      setTrigger({ mode, query: "", start: next.length - 1, end: next.length });
      setSelectedIdx(0);
      scheduleTimeout(() => {
        if (taRef) {
          taRef.focus();
          taRef.selectionStart = taRef.selectionEnd = next.length;
        }
      }, 10);
    },
  );

  const items = createMemo<MentionItem[]>(() => {
    const tr = trigger();
    if (!tr) return [];
    const q = tr.query.toLowerCase();
    const out: MentionItem[] = [];

    if (tr.mode === "slash") {
      // 1. Built-in slash commands (/side, /terminal, /files, /diff, /preview, /lab, ...)
      const matchedBuiltins = BUILTIN_COMMANDS.filter(
        (c) => !q || c.name.includes(q) || c.desc.toLowerCase().includes(q),
      );
      for (const c of matchedBuiltins.slice(0, 8)) {
        out.push({
          kind: "builtin",
          key: `builtin:${c.id}`,
          name: `/${c.name}`,
          sub: c.desc,
          hint: c.hint,
          cmd: c,
        });
      }
      // 2. Custom .md commands (.claude/commands, .agents/commands)
      const matchedCmds = commands().filter(
        (c) => !q || c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q),
      );
      for (const c of matchedCmds.slice(0, 6)) {
        out.push({
          kind: "command",
          key: `cmd:${c.name}`,
          name: `/${c.name}`,
          sub: c.description || `${c.source} command`,
          source: c.source,
          cmd: c,
        });
      }
      // 2. Saved prompt snippets (/snippet)
      const matchedSnippets = snippets().filter(
        (sn) => !q || sn.name.toLowerCase().includes(q) || sn.body.toLowerCase().includes(q),
      );
      for (const sn of matchedSnippets.slice(0, 8)) {
        out.push({
          kind: "snippet",
          key: `snippet:${sn.name}`,
          name: `/${sn.name}`,
          sub: sn.body.replace(/\s+/g, " ").slice(0, 68),
          snippet: sn,
        });
      }
      // 3. Skills (SKILL.md)
      const matchedSkills = skills().filter(
        (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
      );
      for (const s of matchedSkills.slice(0, 10)) {
        out.push({
          kind: "skill",
          key: `skill:${s.name}`,
          name: `/${s.name}`,
          sub: s.description || `${s.source} skill`,
          source: s.source,
          skill: s,
        });
      }
    } else {
      const matchedCtx = LIVE_CONTEXT_MENTIONS.filter(
        (c) => !q || c.name.includes(q) || c.desc.toLowerCase().includes(q),
      );
      for (const c of matchedCtx) {
        out.push({
          kind: "context",
          key: `ctx:${c.source}`,
          name: `@${c.name}`,
          sub: c.desc,
          source: c.source,
        });
      }
      // Reference other threads via @thread or searching by thread title / workspace / ID
      const threadPrefix = q.startsWith("thread:")
        ? q.slice(7).trim()
        : q === "thread" || q === "threads"
          ? ""
          : q;
      const forceThreads = q === "thread" || q === "threads" || q.startsWith("thread:");
      const allThreads = (props.threads ?? []).filter((th) => th.id !== props.currentRunId);
      const matchedThreads = allThreads.filter((th) => {
        if (!threadPrefix) return true;
        return (
          th.title.toLowerCase().includes(threadPrefix) ||
          th.workspace.toLowerCase().includes(threadPrefix) ||
          th.id.toLowerCase().includes(threadPrefix)
        );
      });
      const threadLimit = forceThreads ? 10 : q ? 5 : 4;
      for (const th of matchedThreads.slice(0, threadLimit)) {
        const wsLabel = th.workspace === "home" ? "Home" : `/${th.workspace || "main"}`;
        out.push({
          kind: "thread",
          key: `thread:${th.id}`,
          name: th.title,
          sub: `${wsLabel} · ${th.status || "thread"}`,
          thread: th,
        });
      }
      const matchedFiles = files().filter(
        (f) => !q || f.path.toLowerCase().includes(q) || f.name.toLowerCase().includes(q),
      );
      for (const f of matchedFiles.slice(0, 8)) {
        out.push({
          kind: "file",
          key: `file:${f.path}`,
          name: f.name,
          sub: f.path,
          file: f,
        });
      }
      const matchedSkills = skills().filter(
        (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
      );
      for (const s of matchedSkills.slice(0, 5)) {
        out.push({
          kind: "skill",
          key: `skill:${s.name}`,
          name: s.name,
          sub: s.description || `${s.source} skill`,
          source: s.source,
          skill: s,
        });
      }
    }
    return out;
  });

  const executeOrSubmit = () => {
    const action = resolveComposerSlashAction(props.value, snippets());
    if (action?.kind === "builtin") {
      if (action.cmd === "clear") {
        props.onValueChange("");
        props.onTagsChange([]);
        setTrigger(null);
        return;
      }
      props.onValueChange("");
      setTrigger(null);
      props.onBuiltinCommand?.(action.cmd, action.arg);
      return;
    }
    if (action?.kind === "snippet") {
      props.onValueChange(action.expandedText);
      setTrigger(null);
      queueMicrotask(() => props.onSubmit());
      return;
    }
    props.onSubmit();
  };

  props.submitRef?.(executeOrSubmit);

  const pickItem = (item: MentionItem) => {
    const tr = trigger();
    const cur = props.value;

    const replaceInTarget = (replacement: string): { caret: number; segIdx?: number; fullText: string } => {
      if (tr && tr.segIdx !== undefined && hasCodeBlocks()) {
        const curSegs = segments().map((s) => ({ ...s })) as ComposerSegment[];
        const target = curSegs[tr.segIdx];
        if (target && target.kind === "text") {
          target.text = target.text.slice(0, tr.start) + replacement + target.text.slice(tr.end);
          return {
            caret: tr.start + replacement.length,
            segIdx: tr.segIdx,
            fullText: serializeComposerSegments(curSegs),
          };
        }
      }
      const next = tr ? cur.slice(0, tr.start) + replacement + cur.slice(tr.end) : replacement;
      return {
        caret: (tr ? tr.start : 0) + replacement.length,
        fullText: next,
      };
    };

    if (item.kind === "builtin") {
      // Remove the `/query` token cleanly and execute right away!
      const cleaned = tr ? replaceInTarget("").fullText.trim() : cur.trim();
      setTrigger(null);
      setSelectedIdx(0);
      if (item.cmd.id === "clear") {
        props.onValueChange("");
        props.onTagsChange([]);
        return;
      }
      props.onValueChange("");
      props.onBuiltinCommand?.(item.cmd.id, cleaned);
      return;
    }

    if (item.kind === "snippet") {
      const body = item.snippet.body;
      const res = replaceInTarget(body);
      props.onValueChange(res.fullText);
      setTrigger(null);
      setSelectedIdx(0);
      if (res.segIdx !== undefined) {
        focusSegmentText(res.segIdx, res.caret);
      } else {
        scheduleTimeout(() => {
          if (taRef) {
            taRef.focus();
            taRef.selectionStart = taRef.selectionEnd = res.caret;
          }
        }, 10);
      }
      return;
    }

    const token =
      item.kind === "file"
        ? `@${item.file.path} `
        : item.kind === "thread"
          ? `"${item.thread.title.slice(0, 48)}" `
          : item.kind === "context"
            ? `@${item.source} `
            : item.kind === "command"
              ? `/${item.cmd.name} `
              : `/${item.skill.name} `;

    if (tr) {
      const res = replaceInTarget(token);
      props.onValueChange(res.fullText);
      if (res.segIdx !== undefined) {
        focusSegmentText(res.segIdx, res.caret);
      } else {
        scheduleTimeout(() => {
          if (taRef) {
            taRef.focus();
            taRef.selectionStart = taRef.selectionEnd = res.caret;
          }
        }, 10);
      }
    }

    const newTag: ContextTag =
      item.kind === "file"
        ? { kind: "file", key: `file:${item.file.path}`, path: item.file.path, label: item.file.name }
        : item.kind === "thread"
          ? {
              kind: "thread",
              key: `thread:${item.thread.id}`,
              runId: item.thread.id,
              title: item.thread.title,
              workspace: item.thread.workspace,
            }
          : item.kind === "context"
          ? {
              kind: "context",
              key: `ctx:${item.source}`,
              source: item.source,
              label: `@${item.source}`,
              description: item.sub,
            }
          : item.kind === "command"
            ? {
                kind: "command",
                key: `cmd:${item.cmd.name}`,
                name: item.cmd.name,
                description: item.cmd.description,
                source: item.cmd.source,
              }
            : {
                kind: "skill",
                key: `skill:${item.skill.name}`,
                name: item.skill.name,
                description: item.skill.description,
                source: item.skill.source,
              };

    if (!props.tags.some((t) => t.key === newTag.key)) {
      props.onTagsChange([...props.tags, newTag]);
    }
    setTrigger(null);
    setSelectedIdx(0);
  };

  const removeTag = (key: string) => {
    props.onTagsChange(props.tags.filter((t) => t.key !== key));
  };

  const handleDroppedOrPickedFiles = (fileList: FileList | null | undefined) => {
    if (!fileList) return;
    for (const file of Array.from(fileList)) {
      const isImg = file.type.startsWith("image/");
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === "string" ? reader.result : "";
        if (!dataUrl) return;
        void api
          .uploadFile(file.name || (isImg ? "pasted.png" : "attachment.txt"), dataUrl)
          .then((res) => {
            const tag: ContextTag = isImg
              ? {
                  kind: "image",
                  key: `img:${res.name}`,
                  name: file.name || res.name,
                  path: res.path,
                  url: res.url,
                }
              : {
                  kind: "attachment",
                  key: `att:${res.name}`,
                  name: file.name || res.name,
                  path: res.path,
                  url: res.url,
                  size: res.size || file.size,
                  mime: file.type || "application/octet-stream",
                };
            if (!props.tags.some((t) => t.key === tag.key)) {
              props.onTagsChange([...props.tags, tag]);
            }
          })
          .catch(() => {});
      };
      reader.readAsDataURL(file);
    }
  };

  const syncTriggerFromCaret = (val: string, caret: number, segIdx?: number) => {
    const detected = detectTrigger(val, caret);
    setTrigger(detected ? { ...detected, segIdx } : null);
    if (detected) {
      ensureLoaded();
      setSelectedIdx(0);
    }
  };

  return (
    <div
      class={`mention-composer-wrap ${dragActive() ? "drag-over" : ""}`}
      onDragEnter={(e) => {
        const types = e.dataTransfer?.types ?? [];
        if (types.includes("Files") || types.includes("text/x-duet-file")) {
          e.preventDefault();
          e.stopPropagation();
          setDragActive(true);
          window.dispatchEvent(new CustomEvent("duet:composer-drag", { detail: composerId }));
        }
      }}
      onDragOver={(e) => {
        const types = e.dataTransfer?.types ?? [];
        if (types.includes("Files") || types.includes("text/x-duet-file")) {
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
          if (!dragActive()) {
            setDragActive(true);
            window.dispatchEvent(new CustomEvent("duet:composer-drag", { detail: composerId }));
          }
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDragActive(false);
      }}
      onDrop={(e) => {
        setDragActive(false);
        window.dispatchEvent(new CustomEvent("duet:composer-drag", { detail: "" }));
        const duetFileRaw = e.dataTransfer?.getData("text/x-duet-file");
        if (duetFileRaw) {
          e.preventDefault();
          e.stopPropagation();
          try {
            const parsed = JSON.parse(duetFileRaw) as { path?: string; label?: string };
            const fPath = (parsed.path || "").trim();
            if (fPath) {
              const key = `file:${fPath}`;
              if (!props.tags.some((t) => t.key === key)) {
                props.onTagsChange([
                  ...props.tags,
                  {
                    kind: "file",
                    key,
                    path: fPath,
                    label: (parsed.label || fPath.split("/").pop() || fPath).trim(),
                  },
                ]);
              }
            }
          } catch {}
          return;
        }
        // Check for dropped directories via webkitGetAsEntry before falling back to regular files
        const dtItems = e.dataTransfer?.items;
        const dirEntries: Array<{ name: string; isDirectory?: boolean; createReader?: () => { readEntries: (cb: (entries: any[]) => void, err?: () => void) => void } }> = [];
        const regularFiles: File[] = [];
        if (dtItems && dtItems.length > 0) {
          for (let i = 0; i < dtItems.length; i++) {
            const item = dtItems[i];
            if (item.kind !== "file") continue;
            const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => any }).webkitGetAsEntry?.();
            if (entry && entry.isDirectory) {
              dirEntries.push(entry);
            } else {
              const f = item.getAsFile();
              if (f) regularFiles.push(f);
            }
          }
        }
        if (dirEntries.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          const IGNORED = new Set([".git", "node_modules", "dist", "build", ".next", "target", "__pycache__", ".venv", ".cache"]);
          const walkDir = async (dirEntry: any, prefix: string, depth: number, out: string[], cap: number): Promise<void> => {
            if (depth > 4 || out.length >= cap || !dirEntry?.createReader) return;
            const reader = dirEntry.createReader();
            const all: any[] = [];
            while (true) {
              const batch: any[] = await new Promise((resolve) =>
                reader.readEntries((entries: any[]) => resolve(entries || []), () => resolve([])),
              );
              if (!batch.length) break;
              all.push(...batch);
              if (all.length > cap) break;
            }
            all.sort((a, b) => Number(Boolean(b.isDirectory)) - Number(Boolean(a.isDirectory)) || String(a.name).localeCompare(String(b.name)));
            for (const child of all) {
              if (out.length >= cap) break;
              const name = String(child.name || "");
              if (!name || IGNORED.has(name)) continue;
              if (child.isDirectory) {
                out.push(`${prefix}${name}/`);
                await walkDir(child, `${prefix}  `, depth + 1, out, cap);
              } else {
                out.push(`${prefix}${name}`);
              }
            }
          };
          void Promise.all(
            dirEntries.map(async (dir) => {
              const lines: string[] = [];
              await walkDir(dir, "  ", 0, lines, 120);
              const dirName = String(dir.name || "folder");
              const trunc = lines.length >= 120 ? "\n  … (truncated at 120 entries)" : "";
              const content = `Dropped folder: ${dirName}/\n${lines.join("\n")}${trunc}`;
              return {
                kind: "paste" as const,
                key: `folder:${dirName}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
                label: `${dirName}/ (${lines.length} items)`,
                lines: Math.max(1, lines.length),
                content,
              };
            }),
          ).then((chips) => {
            if (chips.length > 0) {
              props.onTagsChange([...props.tags, ...chips]);
            }
          });
          if (regularFiles.length > 0) {
            const dt = new DataTransfer();
            for (const f of regularFiles) dt.items.add(f);
            handleDroppedOrPickedFiles(dt.files);
          }
          return;
        }
        if (e.dataTransfer?.files?.length) {
          e.preventDefault();
          e.stopPropagation();
          handleDroppedOrPickedFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style="display:none;"
        onChange={(e) => {
          handleDroppedOrPickedFiles(e.currentTarget.files);
          e.currentTarget.value = "";
        }}
      />

      <Show when={dragActive()}>
        <div class="composer-drop-overlay">
          <IconPaperclip size={15} />
          <span>Drop files, folders, or images to attach</span>
        </div>
      </Show>

      <Show when={props.voiceInterim}>
        <div class="voice-interim-bar">
          <span class="t-dot err" />
          <span class="voice-interim-text">{props.voiceInterim}</span>
        </div>
      </Show>

      {/* Tagged files, skills, commands, pasted snippets & attachments */}
      <Show when={props.tags.length > 0}>
        <div class="ctx-tag-bar">
          <For each={props.tags} keyed={(t) => t.key}>
            {(tag) => (
              <Show
                when={tag().kind !== "image"}
                fallback={
                  <span class="ctx-chip image" title={(tag() as { path: string }).path}>
                    <button
                      type="button"
                      class="ctx-img-btn"
                      title="Click to zoom image"
                      onClick={() => {
                        const t = tag() as { url: string; name: string };
                        props.onPreviewImage?.(t.url, t.name);
                      }}
                    >
                      <img
                        class="ctx-img-thumb"
                        src={(tag() as { url: string }).url}
                        alt={(tag() as { name: string }).name}
                      />
                    </button>
                    <span class="ctx-chip-label">{(tag() as { name: string }).name}</span>
                    <button
                      type="button"
                      class="ctx-chip-edit"
                      title="Annotate screenshot (arrows, boxes, callouts)"
                      onClick={() => {
                        const t = tag() as { key: string; url: string; name: string };
                        setAnnotatingImg({ key: t.key, url: t.url, name: t.name });
                      }}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      class="ctx-chip-x"
                      onClick={() => removeTag(tag().key)}
                      title="Remove image"
                    >
                      ×
                    </button>
                  </span>
                }
              >
                <span
                  class={`ctx-chip ${tag().kind}${
                    (tag().kind === "file" && props.onOpenFileRef) ||
                    (tag().kind === "thread" && props.onOpenThreadRef) ||
                    tag().kind === "paste"
                      ? " is-clickable"
                      : ""
                  }${tag().kind === "paste" && previewPasteKey() === tag().key ? " is-previewing" : ""}`}
                  title={
                    tag().kind === "file"
                      ? `${(tag() as { path: string }).path}${props.onOpenFileRef ? " — click to open" : ""}`
                      : tag().kind === "thread"
                        ? `Thread: ${(tag() as { title: string }).title}${props.onOpenThreadRef ? " — click to open" : ""}`
                        : tag().kind === "attachment"
                          ? (tag() as { path: string }).path
                          : tag().kind === "paste"
                            ? "Click to preview pasted text"
                            : (tag() as { description: string }).description
                  }
                >
                  <Show
                    when={
                      (tag().kind === "file" && props.onOpenFileRef) ||
                      (tag().kind === "thread" && props.onOpenThreadRef) ||
                      tag().kind === "paste"
                    }
                    fallback={
                      <>
                        <Show
                          when={tag().kind === "file"}
                          fallback={
                            <Show
                              when={tag().kind === "thread"}
                              fallback={
                                <Show
                                  when={tag().kind === "attachment"}
                                  fallback={
                                    <Show
                                      when={tag().kind === "command"}
                                      fallback={<IconSparkles size={11} />}
                                    >
                                      <IconCommand size={11} />
                                    </Show>
                                  }
                                >
                                  <IconPaperclip size={11} />
                                </Show>
                              }
                            >
                              <IconBranch size={11} />
                            </Show>
                          }
                        >
                          <IconFileCode size={11} />
                        </Show>
                        <span class="ctx-chip-label">
                          {tag().kind === "file"
                            ? (tag() as { label: string }).label
                            : tag().kind === "thread"
                              ? (tag() as { title: string }).title
                              : tag().kind === "context"
                                ? (tag() as { label: string }).label
                                : tag().kind === "attachment"
                                  ? `${(tag() as { name: string }).name} (${formatByteSize((tag() as { size: number }).size)})`
                                  : `/${(tag() as { name: string }).name}`}
                        </span>
                      </>
                    }
                  >
                    <button
                      type="button"
                      class="ctx-chip-hit"
                      style="display:inline-flex;align-items:center;gap:4px;background:none;border:none;color:inherit;font:inherit;padding:0;cursor:pointer;min-width:0;"
                      onClick={(e) => {
                        e.stopPropagation();
                        const t = tag();
                        if (t.kind === "file") {
                          props.onOpenFileRef?.(t.path);
                        } else if (t.kind === "thread") {
                          props.onOpenThreadRef?.(t.runId);
                        } else if (t.kind === "paste") {
                          setPreviewPasteKey((cur) => (cur === t.key ? null : t.key));
                        }
                      }}
                    >
                      <Show
                        when={tag().kind === "file"}
                        fallback={
                          <Show
                            when={tag().kind === "thread"}
                            fallback={<span class="paste-glyph">¶</span>}
                          >
                            <IconBranch size={11} />
                          </Show>
                        }
                      >
                        <IconFileCode size={11} />
                      </Show>
                      <span class="ctx-chip-label">
                        {tag().kind === "thread"
                          ? (tag() as { title: string }).title
                          : (tag() as { label: string }).label}
                      </span>
                    </button>
                  </Show>
                  <Show
                    when={
                      (tag().kind === "paste" &&
                        (tag() as { content: string }).content.length > PROMPT_CLIP_LIMIT) ||
                      (tag().kind === "file" &&
                        ((tag() as { size?: number }).size ??
                          fileSizeByPath()[`${props.dir}::${(tag() as { path: string }).path}`] ??
                          0) > PROMPT_CLIP_LIMIT)
                    }
                  >
                    <span
                      class="ctx-chip-clipped"
                      style="font-size:9.5px;padding:0 4px;border-radius:4px;background:rgba(251,191,36,0.16);color:var(--warn, #f59e0b);white-space:nowrap;"
                      title="Content exceeds 12KB and will be clipped when injected into the prompt"
                    >
                      clipped 12KB
                    </span>
                  </Show>
                  <button
                    type="button"
                    class="ctx-chip-x"
                    onClick={() => {
                      if (previewPasteKey() === tag().key) setPreviewPasteKey(null);
                      removeTag(tag().key);
                    }}
                    title="Remove tag"
                  >
                    ×
                  </button>
                </span>
              </Show>
            )}
          </For>
        </div>
        <Show when={activePreviewPaste()}>
          {(paste) => (
            <div
              class="ctx-paste-preview"
              style="margin-top:6px;border:1px solid var(--border);border-radius:8px;background:var(--surface);overflow:hidden;"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div style="display:flex;align-items:center;gap:6px;padding:5px 8px;border-bottom:1px solid var(--border);font-size:11px;color:var(--text-dim);">
                <span style="color:var(--text);font-weight:500;">{paste().label}</span>
                <span>· {paste().content.length.toLocaleString()} chars</span>
                <Show when={paste().content.length > PROMPT_CLIP_LIMIT}>
                  <span style="color:var(--warn, #f59e0b);">· clipped at 12KB on send</span>
                </Show>
                <span class="spacer" />
                <button
                  type="button"
                  class="mini-btn"
                  style="height:20px;padding:0 6px;font-size:10.5px;"
                  onClick={() => {
                    void navigator.clipboard?.writeText(paste().content).catch(() => {});
                  }}
                >
                  Copy
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  style="width:20px;height:20px;"
                  title="Close preview"
                  onClick={() => setPreviewPasteKey(null)}
                >
                  ×
                </button>
              </div>
              <pre style="margin:0;padding:8px 10px;max-height:180px;overflow:auto;font-family:var(--mono);font-size:11px;line-height:1.45;white-space:pre-wrap;word-break:break-word;color:var(--text-soft);">
                {paste().content.slice(0, PROMPT_CLIP_LIMIT)}
                {paste().content.length > PROMPT_CLIP_LIMIT ? "\n… (preview truncated at 12KB)" : ""}
              </pre>
            </div>
          )}
        </Show>
      </Show>

      {/* Frosted-glass @file / /command / /skill autocomplete popover */}
      <Show when={trigger() && items().length > 0}>
        <div class="glass-menu mention-popover">
          <div class="ws-menu-head">
            <span class="menu-section-label">
              {trigger()?.mode === "slash" ? "Commands & Skills" : "Tag Thread, File or Context"}
            </span>
            <span class="ws-head-hint">↑↓ · Enter</span>
          </div>
          <div class="mention-list">
            <For each={items()}>
              {(item, idx) => (
                <button
                  type="button"
                  class={`menu-row mention-row ${selectedIdx() === idx() ? "active" : ""}`}
                  onMouseEnter={() => setSelectedIdx(idx())}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickItem(item);
                  }}
                >
                  <span class={`mention-ico ${item.kind}`}>
                    <Show
                      when={item.kind === "file"}
                      fallback={
                        <Show
                          when={item.kind === "thread"}
                          fallback={
                            <Show
                              when={item.kind === "builtin"}
                              fallback={
                                <Show
                                  when={item.kind === "command"}
                                  fallback={<IconSparkles size={12} />}
                                >
                                  <IconCommand size={12} />
                                </Show>
                              }
                            >
                              <Show
                                when={item.kind === "builtin" && item.cmd.id === "side"}
                                fallback={<IconCommand size={12} />}
                              >
                                <IconBranch size={12} />
                              </Show>
                            </Show>
                          }
                        >
                          <IconBranch size={12} />
                        </Show>
                      }
                    >
                      <IconFileCode size={12} />
                    </Show>
                  </span>
                  <span class="menu-row-stack">
                    <span class="menu-row-label">{item.name}</span>
                    <span class="menu-row-path">{item.sub}</span>
                  </span>
                  <span class="spacer" />
                  <Show
                    when={item.kind === "builtin" && item.hint}
                    fallback={
                      <span class="menu-row-meta">
                        {item.kind === "file"
                          ? "file"
                          : item.kind === "thread"
                            ? "thread"
                            : item.kind === "context"
                              ? "context"
                              : item.kind === "builtin"
                                ? "cmd"
                                : item.kind === "snippet"
                                  ? "snippet"
                                  : item.kind === "command"
                                    ? item.source
                                    : "skill"}
                      </span>
                    }
                  >
                    <span class="kbd">{item.kind === "builtin" ? item.hint : ""}</span>
                  </Show>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>

      {/* Obsidian / Teams-style inline editable code blocks interleaved directly with prose */}
      <Show
        when={!hasCodeBlocks()}
        fallback={
          <div class="composer-blocks-flow">
            <For each={segmentSlots()} keyed={(s) => s.key}>
              {(slot) => {
                const segIdx = () => slot().idx;
                const isLast = () => segIdx() === segments().length - 1;
                if (slot().kind === "code") {
                  const codeSeg = () => {
                    const s = segments()[segIdx()];
                    return s && s.kind === "code" ? s : { kind: "code" as const, lang: "", code: "" };
                  };
                  const lineCount = () => (codeSeg().code ? codeSeg().code.split("\n").length : 1);
                  const boxH = () => Math.min(240, Math.max(42, lineCount() * 19 + 16));
                  return (
                    <div class="composer-code-editor">
                      <div class="composer-code-editor-head">
                        <span class="composer-code-editor-lang">
                          <IconFileCode size={11} />
                          <input
                            type="text"
                            class="composer-code-lang-input"
                            placeholder="plain"
                            value={codeSeg().lang}
                            aria-label="Code block language"
                            onInput={(e) => {
                              const nextLang = e.currentTarget.value.replace(/[\s`]/g, "");
                              const cur = segments().map((s) => ({ ...s })) as ComposerSegment[];
                              const target = cur[segIdx()];
                              if (target && target.kind === "code") {
                                target.lang = nextLang;
                                updateSegments(cur);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === "Tab") {
                                e.preventDefault();
                                focusSegmentCode(segIdx(), 0);
                              }
                            }}
                          />
                        </span>
                        <span class="composer-code-editor-meta">
                          {lineCount()} {lineCount() === 1 ? "line" : "lines"}
                        </span>
                        <span class="composer-code-editor-hint">
                          ↵ newline · ⇧↵ exit · ⌘↵ send
                        </span>
                        <button
                          type="button"
                          class="composer-code-editor-btn"
                          title="Exit code block to text below (Shift+Enter)"
                          onClick={() => focusSegmentText(segIdx() + 1, 0)}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          class="composer-code-editor-btn danger"
                          title="Remove code block"
                          onClick={() => removeCodeSegment(segIdx())}
                        >
                          ×
                        </button>
                      </div>
                      <textarea
                        ref={(el) => segCodeRefs.set(segIdx(), el)}
                        class="composer-code-ta"
                        spellcheck={false}
                        placeholder="Write or paste code…"
                        style={`height:${boxH()}px;`}
                        value={codeSeg().code}
                        onPaste={(e) => {
                          e.stopPropagation();
                          const files = e.clipboardData?.files;
                          if (files && files.length > 0) {
                            e.preventDefault();
                            handleDroppedOrPickedFiles(files);
                          }
                        }}
                        onInput={(e) => {
                          const nextCode = e.currentTarget.value;
                          const cur = segments().map((s) => ({ ...s })) as ComposerSegment[];
                          const target = cur[segIdx()];
                          if (target && target.kind === "code") {
                            target.code = nextCode;
                            updateSegments(cur);
                          }
                        }}
                        onKeyDown={(e) => {
                          const ta = e.currentTarget;
                          const val = ta.value;
                          const start = ta.selectionStart ?? val.length;
                          const end = ta.selectionEnd ?? start;
                          // Ctrl/Cmd+Enter sends the whole message from inside a code block
                          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
                            e.preventDefault();
                            recordPromptHistory(props.value);
                            setHistIdx(-1);
                            executeOrSubmit();
                            return;
                          }
                          // Shift+Enter or Escape exits the code block into the text box below
                          if ((e.key === "Enter" && e.shiftKey) || e.key === "Escape") {
                            e.preventDefault();
                            focusSegmentText(segIdx() + 1, 0);
                            return;
                          }
                          // Enter inserts newline with auto-indentation (just like Obsidian / Teams)
                          if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
                            e.preventDefault();
                            const lineStart = val.lastIndexOf("\n", start - 1) + 1;
                            const curLine = val.slice(lineStart, start);
                            const baseIndent = /^([ \t]*)/.exec(curLine)?.[1] ?? "";
                            const extraIndent = /[{[(:]$/.test(curLine.trimEnd()) ? "  " : "";
                            const ins = `\n${baseIndent}${extraIndent}`;
                            const nextCode = val.slice(0, start) + ins + val.slice(end);
                            const nextPos = start + ins.length;
                            const cur = segments().map((s) => ({ ...s })) as ComposerSegment[];
                            const target = cur[segIdx()];
                            if (target && target.kind === "code") {
                              target.code = nextCode;
                              updateSegments(cur);
                              scheduleRaf(() => ta.setSelectionRange(nextPos, nextPos));
                            }
                            return;
                          }
                          // Tab / Shift+Tab indents or outdents single or multi-line selection by 2 spaces
                          if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey) {
                            e.preventDefault();
                            const lineStart = val.lastIndexOf("\n", start - 1) + 1;
                            const endLineEndRaw = val.indexOf("\n", end);
                            const endLineEnd = endLineEndRaw < 0 ? val.length : endLineEndRaw;
                            const block = val.slice(lineStart, endLineEnd);
                            const blockLines = block.split("\n");
                            let nextBlock = "";
                            let nextStart = start;
                            let nextEnd = end;
                            if (e.shiftKey) {
                              let removedFirst = 0;
                              let removedTotal = 0;
                              const out = blockLines.map((ln, li) => {
                                const strip = ln.startsWith("  ") ? 2 : ln.startsWith(" ") || ln.startsWith("\t") ? 1 : 0;
                                if (li === 0) removedFirst = strip;
                                removedTotal += strip;
                                return ln.slice(strip);
                              });
                              nextBlock = out.join("\n");
                              nextStart = Math.max(lineStart, start - removedFirst);
                              nextEnd = Math.max(nextStart, end - removedTotal);
                            } else {
                              const out = blockLines.map((ln) => `  ${ln}`);
                              nextBlock = out.join("\n");
                              nextStart = start + 2;
                              nextEnd = end + blockLines.length * 2;
                            }
                            const nextCode = val.slice(0, lineStart) + nextBlock + val.slice(endLineEnd);
                            const cur = segments().map((s) => ({ ...s })) as ComposerSegment[];
                            const target = cur[segIdx()];
                            if (target && target.kind === "code") {
                              target.code = nextCode;
                              updateSegments(cur);
                              scheduleRaf(() => ta.setSelectionRange(nextStart, nextEnd));
                            }
                            return;
                          }
                          // Backspace on an empty code block removes it cleanly
                          if (e.key === "Backspace" && val.length === 0 && start === 0 && end === 0) {
                            e.preventDefault();
                            removeCodeSegment(segIdx());
                            return;
                          }
                          // ArrowUp at very start jumps to text above
                          if (e.key === "ArrowUp" && start === 0 && end === 0 && !e.shiftKey) {
                            e.preventDefault();
                            focusSegmentText(segIdx() - 1);
                            return;
                          }
                          // ArrowDown at very end jumps to text below
                          if (e.key === "ArrowDown" && start === val.length && end === val.length && !e.shiftKey) {
                            e.preventDefault();
                            focusSegmentText(segIdx() + 1, 0);
                            return;
                          }
                        }}
                      />
                    </div>
                  );
                }

                // Prose segment before, between, or after embedded code blocks
                const textSeg = () => {
                  const s = segments()[segIdx()];
                  return s && s.kind === "text" ? s : { kind: "text" as const, text: "" };
                };
                const visible = () => segIdx() > 0 || textSeg().text.length > 0 || showTopProse();
                const proseLines = () => (textSeg().text ? textSeg().text.split("\n").length : 1);
                const proseH = () => Math.min(133, Math.max(24, proseLines() * 19 + 4));
                return (
                  <Show when={visible()}>
                    <textarea
                      ref={(el) => segTextRefs.set(segIdx(), el)}
                      data-draft-input={isLast() ? props.dataAttr : undefined}
                      class="tp-input composer-prose-seg"
                      rows={1}
                      spellcheck={isSpellCheckEnabled()}
                      autocorrect={isSpellCheckEnabled() ? "on" : "off"}
                      style={`height:${proseH()}px;`}
                      placeholder={
                        isLast()
                          ? sendShortcut() === "mod-enter"
                            ? "Continue typing… (Ctrl/Cmd+Enter to send, ``` for another code block)"
                            : "Continue typing… (Enter to send, ``` for another code block)"
                          : "Add text above code block…"
                      }
                      value={textSeg().text}
                      onPaste={(e) => {
                        e.stopPropagation();
                        const files = e.clipboardData?.files;
                        if (files && files.length > 0) {
                          e.preventDefault();
                          handleDroppedOrPickedFiles(files);
                          return;
                        }
                      }}
                      onInput={(e) => {
                        const nextTxt = e.currentTarget.value;
                        const cur = segments().map((s) => ({ ...s })) as ComposerSegment[];
                        const target = cur[segIdx()];
                        if (target && target.kind === "text") {
                          target.text = nextTxt;
                          updateSegments(cur);
                        }
                        syncTriggerFromCaret(
                          nextTxt,
                          e.currentTarget.selectionStart ?? nextTxt.length,
                          segIdx(),
                        );
                      }}
                      onClick={(e) => {
                        syncTriggerFromCaret(
                          e.currentTarget.value,
                          e.currentTarget.selectionStart ?? e.currentTarget.value.length,
                          segIdx(),
                        );
                      }}
                      onBlur={() => {
                        scheduleTimeout(() => setTrigger(null), 120);
                      }}
                      onKeyDown={(e) => {
                        if (e.defaultPrevented) return;
                        const list = items();
                        if (trigger() && list.length > 0) {
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setSelectedIdx((i) => (i + 1) % list.length);
                            return;
                          }
                          if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setSelectedIdx((i) => (i - 1 + list.length) % list.length);
                            return;
                          }
                          if (e.key === "Enter" || e.key === "Tab") {
                            e.preventDefault();
                            const chosen = list[selectedIdx()] ?? list[0];
                            if (chosen) pickItem(chosen);
                            return;
                          }
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setTrigger(null);
                            return;
                          }
                        }
                        const ta = e.currentTarget;
                        const val = ta.value;
                        const start = ta.selectionStart ?? val.length;
                        const end = ta.selectionEnd ?? start;
                        // Trigger another embedded code block with ```lang + Space/Enter/Shift+Enter
                        if (
                          (e.key === " " || e.key === "Enter") &&
                          !e.altKey &&
                          !e.ctrlKey &&
                          !e.metaKey &&
                          start === end
                        ) {
                          const lineStart = val.lastIndexOf("\n", start - 1) + 1;
                          const beforeCaret = val.slice(lineStart, start);
                          const fenceM = /^\s*```([a-zA-Z0-9_+#.-]*)$/.exec(beforeCaret);
                          if (fenceM) {
                            e.preventDefault();
                            insertCodeBlockInSegment(
                              segIdx(),
                              val.slice(0, lineStart),
                              fenceM[1] || "",
                              val.slice(start),
                            );
                            return;
                          }
                        }
                        // Backspace or ArrowUp at start of prose after a code block enters the code block
                        if (
                          segIdx() > 0 &&
                          !e.shiftKey &&
                          start === 0 &&
                          end === 0 &&
                          (e.key === "Backspace" || e.key === "ArrowUp")
                        ) {
                          e.preventDefault();
                          focusSegmentCode(segIdx() - 1);
                          return;
                        }
                        // ArrowDown at end of prose before a code block enters that code block
                        if (
                          !isLast() &&
                          !e.shiftKey &&
                          start === val.length &&
                          end === val.length &&
                          e.key === "ArrowDown"
                        ) {
                          e.preventDefault();
                          focusSegmentCode(segIdx() + 1, 0);
                          return;
                        }
                        if (isComposerSubmitKey(e, sendShortcut())) {
                          e.preventDefault();
                          recordPromptHistory(props.value);
                          setHistIdx(-1);
                          executeOrSubmit();
                        }
                      }}
                    />
                  </Show>
                );
              }}
            </For>
          </div>
        }
      >
      <div class="md-composer-stage">
        <Show when={useLiveMdBackdrop()}>
          <div ref={backdropRef} class="md-composer-backdrop" aria-hidden="true">
            <div
              ref={backdropInnerRef}
              class="md-composer-backdrop-inner"
              innerHTML={renderLiveMarkdownHtml(props.value)}
            />
          </div>
        </Show>
        <textarea
          ref={taRef}
          data-draft-input={props.dataAttr}
          class={`tp-input ${useLiveMdBackdrop() ? "md-live-ta" : ""}`}
          rows={props.rows ?? 2}
          disabled={props.disabled}
          spellcheck={isSpellCheckEnabled()}
          autocorrect={isSpellCheckEnabled() ? "on" : "off"}
          placeholder={props.placeholder}
          value={props.value}
          onScroll={() => syncBackdropScroll()}
          onSelect={() => syncBackdropScroll()}
          onKeyUp={() => syncBackdropScroll()}
          onPaste={(e) => {
          e.stopPropagation();
          const files = e.clipboardData?.files;
          if (files && files.length > 0) {
            e.preventDefault();
            handleDroppedOrPickedFiles(files);
            return;
          }
          const pasted = e.clipboardData?.getData("text/plain") ?? "";
          // Keep pasted Markdown code blocks directly editable inline instead of collapsing into a paste chip
          if (pasted.includes("```")) {
            return;
          }
          const lineCount = pasted.split(/\r?\n/).length;
          if (lineCount >= 12 || pasted.length >= 900) {
            e.preventDefault();
            const key = `paste:${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const pasteTag: ContextTag = {
              kind: "paste",
              key,
              label: `Pasted ${lineCount} lines`,
              lines: lineCount,
              content: pasted,
            };
            props.onTagsChange([...props.tags, pasteTag]);
          }
        }}
        onInput={(e) => {
          const val = e.currentTarget.value;
          setHistIdx(-1);
          props.onValueChange(val);
          syncTriggerFromCaret(val, e.currentTarget.selectionStart ?? val.length);
          syncBackdropScroll();
        }}
        onClick={(e) => {
          syncTriggerFromCaret(
            e.currentTarget.value,
            e.currentTarget.selectionStart ?? e.currentTarget.value.length,
          );
          syncBackdropScroll();
        }}
        onBlur={() => {
          scheduleTimeout(() => setTrigger(null), 120);
        }}
        onKeyDown={(e) => {
          if (e.defaultPrevented) return;
          const list = items();
          if (trigger() && list.length > 0) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelectedIdx((i) => (i + 1) % list.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelectedIdx((i) => (i - 1 + list.length) % list.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              const chosen = list[selectedIdx()] ?? list[0];
              if (chosen) pickItem(chosen);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setTrigger(null);
              return;
            }
          }
          // Prompt history recall with unmodified Up/Down when box is empty or browsing history
          if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === "ArrowUp" && (!props.value || histIdx() >= 0)) {
            const hist = loadPromptHistory();
            if (hist.length > 0) {
              e.preventDefault();
              if (histIdx() === -1) setDraftBeforeHist(props.value);
              const nextIdx = Math.min(hist.length - 1, histIdx() + 1);
              setHistIdx(nextIdx);
              props.onValueChange(hist[nextIdx]);
              return;
            }
          }
          if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === "ArrowDown" && histIdx() >= 0) {
            const hist = loadPromptHistory();
            e.preventDefault();
            const nextIdx = histIdx() - 1;
            setHistIdx(nextIdx);
            props.onValueChange(nextIdx < 0 ? draftBeforeHist() : hist[nextIdx] ?? "");
            return;
          }
          // Live Markdown formatting shortcuts: Ctrl/Cmd+B (bold), Ctrl/Cmd+I (italic), Ctrl/Cmd+E (inline code)
          if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
            const k = e.key.toLowerCase();
            const wrapTok = k === "b" ? "**" : k === "i" ? "*" : k === "e" ? "`" : "";
            if (wrapTok && taRef) {
              e.preventDefault();
              const start = taRef.selectionStart ?? props.value.length;
              const end = taRef.selectionEnd ?? start;
              const selected = props.value.slice(start, end);
              const nextVal =
                props.value.slice(0, start) +
                wrapTok +
                selected +
                wrapTok +
                props.value.slice(end);
              props.onValueChange(nextVal);
              scheduleRaf(() => {
                if (!taRef) return;
                if (selected.length > 0) {
                  taRef.setSelectionRange(start + wrapTok.length, end + wrapTok.length);
                } else {
                  taRef.setSelectionRange(start + wrapTok.length, start + wrapTok.length);
                }
              });
              return;
            }
          }
          // Typing ``` or ```lang + Space/Enter/Shift+Enter converts straight into an inline editable code block (Obsidian / Teams style)
          if (
            (e.key === " " || e.key === "Enter") &&
            !e.altKey &&
            !e.ctrlKey &&
            !e.metaKey &&
            taRef
          ) {
            const start = taRef.selectionStart ?? props.value.length;
            const end = taRef.selectionEnd ?? start;
            if (start === end) {
              const lineStart = props.value.lastIndexOf("\n", start - 1) + 1;
              const beforeCaret = props.value.slice(lineStart, start);
              const fenceM = /^\s*```([a-zA-Z0-9_+#.-]*)$/.exec(beforeCaret);
              if (fenceM) {
                e.preventDefault();
                insertCodeBlockInSegment(
                  0,
                  props.value.slice(0, lineStart),
                  fenceM[1] || "",
                  props.value.slice(start),
                );
                return;
              }
            }
          }
          // Auto-indent when starting a Markdown list at column 0 (`- `, `* `, `+ `, `1. `)
          if (e.key === " " && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && taRef) {
            const start = taRef.selectionStart ?? props.value.length;
            const end = taRef.selectionEnd ?? start;
            if (start === end) {
              const lineStart = props.value.lastIndexOf("\n", start - 1) + 1;
              const beforeCaret = props.value.slice(lineStart, start);
              if (/^(?:[-*+]|\d+\.)$/.test(beforeCaret)) {
                e.preventDefault();
                const nextVal =
                  props.value.slice(0, lineStart) + "  " + beforeCaret + " " + props.value.slice(start);
                const nextPos = start + 3;
                props.onValueChange(nextVal);
                scheduleRaf(() => taRef?.setSelectionRange(nextPos, nextPos));
                return;
              }
            }
          }
          // Smart Backspace on an empty indented list prefix (`  - ` -> cleared, `    - ` -> `  - `)
          if (e.key === "Backspace" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && taRef) {
            const start = taRef.selectionStart ?? props.value.length;
            const end = taRef.selectionEnd ?? start;
            if (start === end) {
              const lineStart = props.value.lastIndexOf("\n", start - 1) + 1;
              const lineEndRaw = props.value.indexOf("\n", start);
              const lineEnd = lineEndRaw < 0 ? props.value.length : lineEndRaw;
              const beforeCaret = props.value.slice(lineStart, start);
              const afterCaret = props.value.slice(start, lineEnd);
              const emptyM = /^(\s+)(?:[-*+]|\d+\.)\s$/.exec(beforeCaret);
              if (emptyM && afterCaret.length === 0) {
                e.preventDefault();
                if (emptyM[1].length > 2) {
                  const reduced = beforeCaret.slice(2);
                  const nextVal = props.value.slice(0, lineStart) + reduced + props.value.slice(start);
                  const nextPos = lineStart + reduced.length;
                  props.onValueChange(nextVal);
                  scheduleRaf(() => taRef?.setSelectionRange(nextPos, nextPos));
                } else {
                  const nextVal = props.value.slice(0, lineStart) + props.value.slice(start);
                  props.onValueChange(nextVal);
                  scheduleRaf(() => taRef?.setSelectionRange(lineStart, lineStart));
                }
                return;
              }
            }
          }
          // Tab / Shift+Tab indents or outdents Markdown list items by 2 spaces
          if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey && taRef) {
            const pos = taRef.selectionStart ?? props.value.length;
            const lineStart = props.value.lastIndexOf("\n", pos - 1) + 1;
            const lineEndRaw = props.value.indexOf("\n", pos);
            const lineEnd = lineEndRaw < 0 ? props.value.length : lineEndRaw;
            const curLine = props.value.slice(lineStart, lineEnd);
            if (/^\s*(?:[-*+]|\d+\.)\s/.test(curLine)) {
              e.preventDefault();
              if (e.shiftKey) {
                const strip = curLine.startsWith("  ") ? 2 : curLine.startsWith(" ") || curLine.startsWith("\t") ? 1 : 0;
                if (strip > 0) {
                  const nextVal = props.value.slice(0, lineStart) + curLine.slice(strip) + props.value.slice(lineEnd);
                  const nextPos = Math.max(lineStart, pos - strip);
                  props.onValueChange(nextVal);
                  scheduleRaf(() => taRef?.setSelectionRange(nextPos, nextPos));
                }
              } else {
                const nextVal = props.value.slice(0, lineStart) + "  " + curLine + props.value.slice(lineEnd);
                const nextPos = pos + 2;
                props.onValueChange(nextVal);
                scheduleRaf(() => taRef?.setSelectionRange(nextPos, nextPos));
              }
              return;
            }
          }
          // Newline Enter inside a Markdown list (Shift+Enter in "enter" mode, or plain/Shift+Enter in "mod-enter" mode).
          if (
            e.key === "Enter" &&
            !e.altKey &&
            !e.ctrlKey &&
            !e.metaKey &&
            (e.shiftKey || sendShortcut() === "mod-enter") &&
            taRef
          ) {
            const pos = taRef.selectionStart ?? props.value.length;
            const lineStart = props.value.lastIndexOf("\n", pos - 1) + 1;
            const curLine = props.value.slice(lineStart, pos);
            const emptyBullet = /^(\s*)(?:[-*+]|\d+\.)\s*$/.exec(curLine);
            if (emptyBullet) {
              e.preventDefault();
              const indent = emptyBullet[1];
              if (indent.length > 2) {
                // Outdent empty nested bullet by 2 spaces
                const reduced = curLine.slice(2);
                const nextVal = props.value.slice(0, lineStart) + reduced + props.value.slice(pos);
                const nextPos = lineStart + reduced.length;
                props.onValueChange(nextVal);
                scheduleRaf(() => taRef?.setSelectionRange(nextPos, nextPos));
              } else {
                // Exit top-level list cleanly
                const nextVal = props.value.slice(0, lineStart) + props.value.slice(pos);
                props.onValueChange(nextVal);
                scheduleRaf(() => taRef?.setSelectionRange(lineStart, lineStart));
              }
              return;
            }
            const bulletM = /^(\s*)([-*+])\s+(.+)$/.exec(curLine);
            const numM = /^(\s*)(\d+)\.\s+(.+)$/.exec(curLine);
            if (bulletM || numM) {
              e.preventDefault();
              const prefix = bulletM
                ? `\n${bulletM[1]}${bulletM[2]} `
                : `\n${numM![1]}${Number(numM![2]) + 1}. `;
              const nextVal = props.value.slice(0, pos) + prefix + props.value.slice(pos);
              props.onValueChange(nextVal);
              scheduleRaf(() => {
                if (taRef) taRef.setSelectionRange(pos + prefix.length, pos + prefix.length);
              });
              return;
            }
          }
          if (isComposerSubmitKey(e, sendShortcut())) {
            e.preventDefault();
            recordPromptHistory(props.value);
            setHistIdx(-1);
            executeOrSubmit();
          }
        }}
        />
      </div>
      </Show>
      <Show when={!props.disabled && detectPastedSecrets(props.value).length > 0}>
        {(() => {
          const secrets = () => detectPastedSecrets(props.value);
          const secKey = () => secrets().map((s) => s.masked).join("|");
          return (
            <Show when={dismissedSecretsKey() !== secKey()}>
              <div class="composer-secret-bar" role="alert">
                <span class="composer-secret-dot" aria-hidden="true" />
                <span class="composer-secret-txt">
                  Detected {secrets().length === 1 ? secrets()[0].kind : `${secrets().length} possible secrets`}
                  {" "}
                  <code class="composer-secret-mask">{secrets()[0].masked}</code>
                </span>
                <button
                  type="button"
                  class="composer-secret-redact"
                  onClick={() => {
                    props.onValueChange(redactSecretsInText(props.value, secrets()));
                    scheduleRaf(() => taRef?.focus());
                  }}
                >
                  Redact {secrets().length > 1 ? "all" : "secret"}
                </button>
                <button
                  type="button"
                  class="composer-secret-dismiss"
                  title="Keep raw value in prompt"
                  onClick={() => setDismissedSecretsKey(secKey())}
                >
                  Keep
                </button>
              </div>
            </Show>
          );
        })()}
      </Show>
      <Show when={isSpellCheckEnabled() && !props.disabled && scanProseTypos(props.value, 4).length > 0}>
        {(() => {
          const issues = () => scanProseTypos(props.value, 4);
          return (
            <div class="composer-spell-bar" role="region" aria-label="Spelling suggestions">
              <span class="composer-spell-label">Spell</span>
              <For each={issues()} keyed={(it) => `${it.start}:${it.word}`}>
                {(it) => (
                  <span class="composer-spell-chip">
                    <button
                      type="button"
                      class="composer-spell-fix"
                      title={
                        it().kind === "duplicate"
                          ? `Remove repeated word "${it().word}"`
                          : `Replace "${it().word}" with "${it().suggestion}"`
                      }
                      onClick={() => {
                        props.onValueChange(applySpellFix(props.value, it()));
                        scheduleRaf(() => taRef?.focus());
                      }}
                    >
                      <span class="composer-spell-bad">{it().word}</span>
                      <span class="composer-spell-arrow">→</span>
                      <span class="composer-spell-good">
                        {it().kind === "duplicate" ? "remove dup" : it().suggestion}
                      </span>
                    </button>
                    <Show when={it().kind === "typo"}>
                      <button
                        type="button"
                        class="composer-spell-ignore"
                        title={`Add "${it().word}" to personal dictionary`}
                        aria-label={`Ignore ${it().word}`}
                        onClick={() => ignoreSpellWord(it().word)}
                      >
                        ×
                      </button>
                    </Show>
                  </span>
                )}
              </For>
              <Show when={issues().length > 1}>
                <button
                  type="button"
                  class="composer-spell-all"
                  onClick={() => {
                    props.onValueChange(applyAllSpellFixes(props.value, issues()));
                    scheduleRaf(() => taRef?.focus());
                  }}
                >
                  Fix all
                </button>
              </Show>
            </div>
          );
        })()}
      </Show>
      <Show when={annotatingImg()}>
        {(img) => (
          <Loading fallback={null}>
            <ImageAnnotatorModal
              imageUrl={img().url}
              imageName={img().name}
              onClose={() => setAnnotatingImg(null)}
              onSave={(uploaded) => {
                props.onTagsChange(
                  props.tags.map((t) =>
                    t.key === img().key && t.kind === "image"
                      ? { ...t, name: uploaded.name, path: uploaded.path, url: uploaded.url }
                      : t,
                  ),
                );
              }}
            />
          </Loading>
        )}
      </Show>
    </div>
  );
}
