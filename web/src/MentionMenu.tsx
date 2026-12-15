import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconBranch, IconCommand, IconFileCode, IconPaperclip, IconSparkles } from "./icons";
import { type PromptSnippet, loadPromptSnippets } from "./snippets";
import type { CommandInfo, FileTreeEntry, SkillInfo } from "./types";

export type BuiltinSlashCommand =
  | "side"
  | "delegate"
  | "verify"
  | "loop"
  | "settle"
  | "compact"
  | "ship"
  | "fork"
  | "export"
  | "new"
  | "terminal"
  | "files"
  | "diff"
  | "preview"
  | "lab"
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
  { id: "settle", name: "settle", desc: "Settle this thread, optionally commit & clean up worktree" },
  { id: "verify", name: "verify", desc: "Run the project's verification command (tests / checks)" },
  { id: "loop", name: "loop", desc: "Loop until verify/tests pass — /loop [rounds] [cmd] (or /loop 0 to disable)" },
  { id: "ship", name: "ship", desc: "Commit changes or open a GitHub Pull Request" },
  { id: "compact", name: "compact", desc: "Compact earlier turns into a concise context summary" },
  { id: "fork", name: "fork", desc: "Fork a new independent thread from this conversation" },
  { id: "export", name: "export", desc: "Download thread transcript as Markdown (.md)" },
  { id: "side", name: "side", desc: "Open a Side Chat branched from this thread", hint: "Alt+S" },
  { id: "delegate", name: "delegate", desc: "Spawn a subagent on any provider inside this thread" },
  { id: "new", name: "new", desc: "Open a fresh Chat column right", hint: "Alt+N" },
  { id: "terminal", name: "terminal", desc: "Open a native PTY Terminal column", hint: "Alt+T" },
  { id: "files", name: "files", desc: "Open Files Viewer column", hint: "Alt+P" },
  { id: "diff", name: "diff", desc: "Open PR & Git Diff column", hint: "Alt+D" },
  { id: "preview", name: "preview", desc: "Open Live Dev Preview column", hint: "Alt+V" },
  { id: "lab", name: "lab", desc: "Open Polyglot Code Lab", hint: "Alt+B" },
  { id: "focus", name: "focus", desc: "Toggle single-thread Focus Mode", hint: "Alt+F" },
  { id: "overview", name: "overview", desc: "Toggle Niri Overview", hint: "Alt+O" },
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

export type ContextTag =
  | { kind: "file"; key: string; path: string; label: string }
  | { kind: "context"; key: string; source: "diff" | "terminal" | "pr"; label: string; description: string }
  | { kind: "skill"; key: string; name: string; description: string; source: string }
  | { kind: "command"; key: string; name: string; description: string; source: string }
  | { kind: "image"; key: string; name: string; path: string; url: string }
  | { kind: "attachment"; key: string; name: string; path: string; url: string; size: number; mime: string }
  | { kind: "paste"; key: string; label: string; lines: number; content: string };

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

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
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

/**
 * Expands any tagged skills, custom .md commands, and files into structured
 * context blocks prepended to the user's message before sending to the agent.
 */
export async function buildTaggedPrompt(
  rawPrompt: string,
  tags: ContextTag[],
  dir: string,
): Promise<string> {
  if (tags.length === 0) return rawPrompt;
  const blocks: string[] = [];
  for (const tag of tags) {
    if (tag.kind === "skill") {
      try {
        const res = await api.skillRead(tag.name, dir);
        blocks.push(
          `<skill name="${res.name}" source="${res.source}">\n${res.content.slice(0, 14000)}\n</skill>`,
        );
      } catch {
        blocks.push(`<skill name="${tag.name}" />`);
      }
    } else if (tag.kind === "command") {
      try {
        const res = await api.commandRead(tag.name, dir);
        const rendered = res.content.replace(/\$ARGUMENTS/g, rawPrompt.trim());
        blocks.push(
          `<command name="${res.name}" source="${res.source}">\n${rendered.slice(0, 14000)}\n</command>`,
        );
      } catch {
        blocks.push(`<command name="${tag.name}" />`);
      }
    } else if (tag.kind === "image") {
      blocks.push(`[Attached image "${tag.name}" saved at: ${tag.path}]`);
    } else if (tag.kind === "attachment") {
      blocks.push(
        `[Attached file "${tag.name}" (${formatByteSize(tag.size)}) saved at: ${tag.path}]`,
      );
    } else if (tag.kind === "paste") {
      blocks.push(`<pasted_snippet lines="${tag.lines}">\n${tag.content}\n</pasted_snippet>`);
    } else if (tag.kind === "context") {
      if (tag.source === "diff") {
        try {
          const ov = await api.gitOverview(dir);
          const diffBody = (ov.diff || "").slice(0, 14000);
          blocks.push(
            `<git_diff branch="${ov.branch || "HEAD"}">\n${diffBody || "(no local changes)"}\n</git_diff>`,
          );
        } catch {
          blocks.push(`<git_diff branch="HEAD" />`);
        }
      } else if (tag.source === "terminal") {
        try {
          const tail = await api.terminalTail({ dir });
          const outText = (tail.output || "").trim().slice(-6000);
          blocks.push(
            `<terminal_output cwd="${tail.cwd || dir}">\n${outText || "(no active terminal output)"}\n</terminal_output>`,
          );
        } catch {
          blocks.push(`<terminal_output />`);
        }
      } else if (tag.source === "pr") {
        try {
          const prRes = await api.prsList(dir);
          const lines = (prRes.prs ?? [])
            .slice(0, 10)
            .map((p) => `#${p.number} [${p.state}] ${p.title} (${p.head_ref} -> ${p.base_ref}) by @${p.author}`);
          blocks.push(
            `<pull_requests>\n${lines.join("\n") || "(no open pull requests)"}\n</pull_requests>`,
          );
        } catch {
          blocks.push(`<pull_requests />`);
        }
      }
    } else {
      try {
        const res = await api.filesRead(tag.path, dir);
        if (!res.binary) {
          const clipped =
            res.content.length > 12000
              ? `${res.content.slice(0, 12000)}\n... (truncated)`
              : res.content;
          blocks.push(`<file path="${res.path}">\n${clipped}\n</file>`);
        }
      } catch {
        blocks.push(`<file path="${tag.path}" />`);
      }
    }
  }
  if (blocks.length === 0) return rawPrompt;
  return `${blocks.join("\n\n")}\n\n${rawPrompt}`;
}

export type ParsedAttachment =
  | { kind: "file"; path: string; label: string }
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

    break;
  }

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
  | { kind: "file"; key: string; name: string; sub: string; file: FileTreeEntry };

export interface MentionComposerProps {
  dir: string;
  value: string;
  tags: ContextTag[];
  placeholder: string;
  rows?: number;
  dataAttr?: string;
  forceOpenSignal?: { mode: "all" | "slash"; seq: number };
  attachPulse?: number;
  voiceInterim?: string;
  onPreviewImage?: (url: string, name: string) => void;
  onValueChange: (val: string) => void;
  onTagsChange: (tags: ContextTag[]) => void;
  onBuiltinCommand?: (cmd: BuiltinSlashCommand, arg: string) => void;
  onSubmit: () => void;
}

export function MentionComposer(props: MentionComposerProps) {
  const [files, setFiles] = createSignal<FileTreeEntry[]>([]);
  const [skills, setSkills] = createSignal<SkillInfo[]>([]);
  const [commands, setCommands] = createSignal<CommandInfo[]>([]);
  const [snippets, setSnippets] = createSignal<PromptSnippet[]>(loadPromptSnippets());
  const [trigger, setTrigger] = createSignal<MentionTrigger | null>(null);

  createEffect(
    () => true,
    () => {
      const onChange = () => setSnippets(loadPromptSnippets());
      window.addEventListener("duet:snippets-changed", onChange);
      return () => window.removeEventListener("duet:snippets-changed", onChange);
    },
  );
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [dragActive, setDragActive] = createSignal(false);
  const [histIdx, setHistIdx] = createSignal(-1);
  const [draftBeforeHist, setDraftBeforeHist] = createSignal("");
  let taRef: HTMLTextAreaElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;

  // Smooth auto-growing textarea (up to 184px ~8 lines) without 2x forced reflows per keystroke
  let lastTaHeight = 0;
  let lastTaLen = 0;
  let lastTaLines = 1;
  let syncHeightRaf: number | null = null;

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
      return;
    }
    const lineCount = val.split("\n").length;
    const mayShrink = lastTaHeight > minH && (val.length < lastTaLen || lineCount < lastTaLines);
    lastTaLen = val.length;
    lastTaLines = lineCount;

    if (mayShrink) {
      taRef.style.height = "auto";
      const nextH = Math.min(184, Math.max(minH, taRef.scrollHeight));
      taRef.style.height = `${nextH}px`;
      lastTaHeight = nextH;
      return;
    }
    const curH = lastTaHeight || minH;
    // Only grow if content actually overflows current height (0 style writes on normal line-1 typing)
    if (curH < 184 && taRef.scrollHeight > curH + 2) {
      const nextH = Math.min(184, Math.max(minH, taRef.scrollHeight));
      taRef.style.height = `${nextH}px`;
      lastTaHeight = nextH;
    } else if (lastTaHeight === 0) {
      taRef.style.height = `${minH}px`;
      lastTaHeight = minH;
    }
  };

  createEffect(
    () => props.value,
    (val) => {
      if (!val && taRef) {
        const minH = (props.rows ?? 2) <= 1 ? 30 : 48;
        if (lastTaHeight !== minH) {
          taRef.style.height = `${minH}px`;
          lastTaHeight = minH;
        }
        lastTaLen = 0;
        lastTaLines = 1;
        return;
      }
      if (syncHeightRaf === null) {
        syncHeightRaf = requestAnimationFrame(syncHeight);
      }
    },
  );

  // External attach paperclip trigger
  createEffect(
    () => props.attachPulse ?? 0,
    (seq) => {
      if (seq > 0) fileInputRef?.click();
    },
  );

  const ensureLoaded = () => {
    void loadDirContext(props.dir).then((ctx) => {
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
      const cur = props.value;
      const needsSpace = cur.length > 0 && !/\s$/.test(cur);
      const next = `${cur}${needsSpace ? " " : ""}${sym}`;
      props.onValueChange(next);
      setTrigger({ mode, query: "", start: next.length - 1, end: next.length });
      setSelectedIdx(0);
      setTimeout(() => {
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
    const trimmed = props.value.trim();
    const m = trimmed.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/);
    if (m) {
      const cmdId = BUILTIN_MAP.get(m[1].toLowerCase());
      if (cmdId) {
        const arg = (m[2] ?? "").trim();
        if (cmdId === "clear") {
          props.onValueChange("");
          props.onTagsChange([]);
          setTrigger(null);
          return;
        }
        props.onValueChange("");
        setTrigger(null);
        props.onBuiltinCommand?.(cmdId, arg);
        return;
      }
      const sn = snippets().find((s) => s.name.toLowerCase() === m[1].toLowerCase());
      if (sn) {
        const extra = (m[2] ?? "").trim();
        props.onValueChange(extra ? `${sn.body}\n\n${extra}` : sn.body);
        setTrigger(null);
        queueMicrotask(() => props.onSubmit());
        return;
      }
    }
    props.onSubmit();
  };

  const pickItem = (item: MentionItem) => {
    const tr = trigger();
    const cur = props.value;

    if (item.kind === "builtin") {
      // Remove the `/query` token cleanly and execute right away!
      const cleaned = tr ? (cur.slice(0, tr.start) + cur.slice(tr.end)).trim() : cur.trim();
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
      const next = tr ? cur.slice(0, tr.start) + body + cur.slice(tr.end) : body;
      props.onValueChange(next);
      setTrigger(null);
      setSelectedIdx(0);
      const nextCaret = (tr ? tr.start : 0) + body.length;
      setTimeout(() => {
        if (taRef) {
          taRef.focus();
          taRef.selectionStart = taRef.selectionEnd = nextCaret;
        }
      }, 10);
      return;
    }

    const token =
      item.kind === "file"
        ? `@${item.file.path} `
        : item.kind === "context"
          ? `@${item.source} `
          : item.kind === "command"
            ? `/${item.cmd.name} `
            : `/${item.skill.name} `;

    if (tr) {
      const next = cur.slice(0, tr.start) + token + cur.slice(tr.end);
      props.onValueChange(next);
      const nextCaret = tr.start + token.length;
      setTimeout(() => {
        if (taRef) {
          taRef.focus();
          taRef.selectionStart = taRef.selectionEnd = nextCaret;
        }
      }, 10);
    }

    const newTag: ContextTag =
      item.kind === "file"
        ? { kind: "file", key: `file:${item.file.path}`, path: item.file.path, label: item.file.name }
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

  const syncTriggerFromCaret = (val: string, caret: number) => {
    const detected = detectTrigger(val, caret);
    setTrigger(detected);
    if (detected) {
      ensureLoaded();
      setSelectedIdx(0);
    }
  };

  return (
    <div
      class={`mention-composer-wrap ${dragActive() ? "drag-over" : ""}`}
      onDragOver={(e) => {
        const types = e.dataTransfer?.types ?? [];
        if (types.includes("Files") || types.includes("text/x-duet-file")) {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
          setDragActive(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDragActive(false);
      }}
      onDrop={(e) => {
        setDragActive(false);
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
        if (e.dataTransfer?.files?.length) {
          e.preventDefault();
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
          <span>Drop files or images to attach</span>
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
                  class={`ctx-chip ${tag().kind}`}
                  title={
                    tag().kind === "file"
                      ? (tag() as { path: string }).path
                      : tag().kind === "attachment"
                        ? (tag() as { path: string }).path
                        : tag().kind === "paste"
                          ? (tag() as { content: string }).content.slice(0, 260)
                          : (tag() as { description: string }).description
                  }
                >
                  <Show
                    when={tag().kind === "file"}
                    fallback={
                      <Show
                        when={tag().kind === "attachment"}
                        fallback={
                          <Show
                            when={tag().kind === "paste"}
                            fallback={
                              <Show
                                when={tag().kind === "command"}
                                fallback={<IconSparkles size={11} />}
                              >
                                <IconCommand size={11} />
                              </Show>
                            }
                          >
                            <span class="paste-glyph">¶</span>
                          </Show>
                        }
                      >
                        <IconPaperclip size={11} />
                      </Show>
                    }
                  >
                    <IconFileCode size={11} />
                  </Show>
                  <span class="ctx-chip-label">
                    {tag().kind === "file"
                      ? (tag() as { label: string }).label
                      : tag().kind === "context"
                        ? (tag() as { label: string }).label
                        : tag().kind === "attachment"
                          ? `${(tag() as { name: string }).name} (${formatByteSize((tag() as { size: number }).size)})`
                          : tag().kind === "paste"
                            ? (tag() as { label: string }).label
                            : `/${(tag() as { name: string }).name}`}
                  </span>
                  <button
                    type="button"
                    class="ctx-chip-x"
                    onClick={() => removeTag(tag().key)}
                    title="Remove tag"
                  >
                    ×
                  </button>
                </span>
              </Show>
            )}
          </For>
        </div>
      </Show>

      {/* Frosted-glass @file / /command / /skill autocomplete popover */}
      <Show when={trigger() && items().length > 0}>
        <div class="glass-menu mention-popover">
          <div class="ws-menu-head">
            <span class="menu-section-label">
              {trigger()?.mode === "slash" ? "Commands & Skills" : "Tag File or Skill"}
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

      <textarea
        ref={taRef}
        data-draft-input={props.dataAttr}
        class="tp-input"
        rows={props.rows ?? 2}
        placeholder={props.placeholder}
        value={props.value}
        onPaste={(e) => {
          const files = e.clipboardData?.files;
          if (files && files.length > 0) {
            e.preventDefault();
            handleDroppedOrPickedFiles(files);
            return;
          }
          const pasted = e.clipboardData?.getData("text/plain") ?? "";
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
        }}
        onClick={(e) => {
          syncTriggerFromCaret(
            e.currentTarget.value,
            e.currentTarget.selectionStart ?? e.currentTarget.value.length,
          );
        }}
        onBlur={() => {
          setTimeout(() => setTrigger(null), 120);
        }}
        onKeyDown={(e) => {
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
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            recordPromptHistory(props.value);
            setHistIdx(-1);
            executeOrSubmit();
          }
        }}
      />
    </div>
  );
}
