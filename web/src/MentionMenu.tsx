import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconBranch, IconCommand, IconFileCode, IconSparkles } from "./icons";
import type { CommandInfo, FileTreeEntry, SkillInfo } from "./types";

export type BuiltinSlashCommand =
  | "side"
  | "delegate"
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
  | { kind: "skill"; key: string; name: string; description: string; source: string }
  | { kind: "command"; key: string; name: string; description: string; source: string }
  | { kind: "image"; key: string; name: string; path: string; url: string };

interface DirCache {
  files: FileTreeEntry[];
  skills: SkillInfo[];
  commands: CommandInfo[];
  ts: number;
}

const dirCache = new Map<string, DirCache>();

async function loadDirContext(dir: string): Promise<DirCache> {
  const key = dir || ".";
  const existing = dirCache.get(key);
  if (existing && Date.now() - existing.ts < 20_000) {
    return existing;
  }
  const [files, skills, commands] = await Promise.all([
    api.filesTree(key).catch(() => [] as FileTreeEntry[]),
    api.skillsList(key).catch(() => [] as SkillInfo[]),
    api.commandsList(key).catch(() => [] as CommandInfo[]),
  ]);
  const entry: DirCache = {
    files: files.filter((f) => !f.is_dir),
    skills: [...skills].sort((a, b) => a.name.localeCompare(b.name)),
    commands: [...commands].sort((a, b) => a.name.localeCompare(b.name)),
    ts: Date.now(),
  };
  dirCache.set(key, entry);
  return entry;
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
  | { kind: "command"; key: string; name: string; sub: string; source: string; cmd: CommandInfo }
  | { kind: "skill"; key: string; name: string; sub: string; source: string; skill: SkillInfo }
  | { kind: "file"; key: string; name: string; sub: string; file: FileTreeEntry };

export interface MentionComposerProps {
  dir: string;
  value: string;
  tags: ContextTag[];
  placeholder: string;
  rows?: number;
  dataAttr?: string;
  forceOpenSignal?: { mode: "all" | "slash"; seq: number };
  onValueChange: (val: string) => void;
  onTagsChange: (tags: ContextTag[]) => void;
  onBuiltinCommand?: (cmd: BuiltinSlashCommand, arg: string) => void;
  onSubmit: () => void;
}

export function MentionComposer(props: MentionComposerProps) {
  const [files, setFiles] = createSignal<FileTreeEntry[]>([]);
  const [skills, setSkills] = createSignal<SkillInfo[]>([]);
  const [commands, setCommands] = createSignal<CommandInfo[]>([]);
  const [trigger, setTrigger] = createSignal<MentionTrigger | null>(null);
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  let taRef: HTMLTextAreaElement | undefined;

  const ensureLoaded = () => {
    void loadDirContext(props.dir).then((ctx) => {
      setFiles(ctx.files);
      setSkills(ctx.skills);
      setCommands(ctx.commands);
    });
  };

  createEffect(
    () => props.dir,
    () => ensureLoaded(),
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

    const token =
      item.kind === "file"
        ? `@${item.file.path} `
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

  const handleImageFiles = (fileList: FileList | null | undefined) => {
    if (!fileList) return;
    for (const file of Array.from(fileList)) {
      if (!file.type.startsWith("image/")) continue;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === "string" ? reader.result : "";
        if (!dataUrl) return;
        void api
          .uploadImage(file.name || "pasted.png", dataUrl)
          .then((res) => {
            const imgTag: ContextTag = {
              kind: "image",
              key: `img:${res.name}`,
              name: res.name,
              path: res.path,
              url: res.url,
            };
            if (!props.tags.some((t) => t.key === imgTag.key)) {
              props.onTagsChange([...props.tags, imgTag]);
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
      class="mention-composer-wrap"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.dataTransfer?.files?.length) {
          e.preventDefault();
          handleImageFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Tagged files, skills, commands & pasted image thumbnails */}
      <Show when={props.tags.length > 0}>
        <div class="ctx-tag-bar">
          <For each={props.tags} keyed={(t) => t.key}>
            {(tag) => (
              <Show
                when={tag().kind !== "image"}
                fallback={
                  <span class="ctx-chip image" title={(tag() as { path: string }).path}>
                    <img
                      class="ctx-img-thumb"
                      src={(tag() as { url: string }).url}
                      alt={(tag() as { name: string }).name}
                    />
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
                      : (tag() as { description: string }).description
                  }
                >
                  <Show
                    when={tag().kind === "file"}
                    fallback={
                      <Show
                        when={tag().kind === "command"}
                        fallback={<IconSparkles size={11} />}
                      >
                        <IconCommand size={11} />
                      </Show>
                    }
                  >
                    <IconFileCode size={11} />
                  </Show>
                  <span class="ctx-chip-label">
                    {tag().kind === "file"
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
            handleImageFiles(files);
          }
        }}
        onInput={(e) => {
          const val = e.currentTarget.value;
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
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            executeOrSubmit();
          }
        }}
      />
    </div>
  );
}
