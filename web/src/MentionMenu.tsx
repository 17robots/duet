import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconFileCode, IconSparkles } from "./icons";
import type { FileTreeEntry, SkillInfo } from "./types";

export type ContextTag =
  | { kind: "file"; key: string; path: string; label: string }
  | { kind: "skill"; key: string; name: string; description: string; source: string };

interface DirCache {
  files: FileTreeEntry[];
  skills: SkillInfo[];
  ts: number;
}

const dirCache = new Map<string, DirCache>();

async function loadDirContext(dir: string): Promise<DirCache> {
  const key = dir || ".";
  const existing = dirCache.get(key);
  if (existing && Date.now() - existing.ts < 20_000) {
    return existing;
  }
  const [files, skills] = await Promise.all([
    api.filesTree(key).catch(() => [] as FileTreeEntry[]),
    api.skillsList(key).catch(() => [] as SkillInfo[]),
  ]);
  const entry: DirCache = {
    files: files.filter((f) => !f.is_dir),
    skills: [...skills].sort((a, b) => a.name.localeCompare(b.name)),
    ts: Date.now(),
  };
  dirCache.set(key, entry);
  return entry;
}

/**
 * Expands any tagged skills and files into clean structured context blocks
 * prepended to the user's message before sending to the agent.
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
  mode: "all" | "skill";
  query: string;
  start: number;
  end: number;
}

function detectTrigger(text: string, caret: number): MentionTrigger | null {
  const before = text.slice(0, caret);
  // Match `@query` or `/query` preceded by start-of-string or whitespace
  const m = before.match(/(?:^|\s)([@/])([^\s]*)$/);
  if (!m) return null;
  const sym = m[1];
  const query = m[2] ?? "";
  const tokenStart = before.length - query.length - 1;
  return {
    mode: sym === "/" ? "skill" : "all",
    query,
    start: tokenStart,
    end: caret,
  };
}

type MentionItem =
  | { kind: "skill"; key: string; name: string; sub: string; source: string; skill: SkillInfo }
  | { kind: "file"; key: string; name: string; sub: string; file: FileTreeEntry };

export interface MentionComposerProps {
  dir: string;
  value: string;
  tags: ContextTag[];
  placeholder: string;
  rows?: number;
  dataAttr?: string;
  forceOpenSignal?: number;
  onValueChange: (val: string) => void;
  onTagsChange: (tags: ContextTag[]) => void;
  onSubmit: () => void;
}

export function MentionComposer(props: MentionComposerProps) {
  const [files, setFiles] = createSignal<FileTreeEntry[]>([]);
  const [skills, setSkills] = createSignal<SkillInfo[]>([]);
  const [trigger, setTrigger] = createSignal<MentionTrigger | null>(null);
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  let taRef: HTMLTextAreaElement | undefined;

  const ensureLoaded = () => {
    void loadDirContext(props.dir).then((ctx) => {
      setFiles(ctx.files);
      setSkills(ctx.skills);
    });
  };

  createEffect(
    () => props.dir,
    () => ensureLoaded(),
  );

  // Allow external `@` footer button to open the mention popover cleanly
  createEffect(
    () => props.forceOpenSignal ?? 0,
    (sig) => {
      if (sig <= 0) return;
      ensureLoaded();
      const cur = props.value;
      const needsSpace = cur.length > 0 && !/\s$/.test(cur);
      const next = `${cur}${needsSpace ? " " : ""}@`;
      props.onValueChange(next);
      setTrigger({ mode: "all", query: "", start: next.length - 1, end: next.length });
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

    // Skills first when `/` is typed, or matching skills + files when `@` is typed
    const matchingSkills = skills().filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q),
    );
    const matchingFiles =
      tr.mode === "skill"
        ? []
        : files().filter(
            (f) => !q || f.path.toLowerCase().includes(q) || f.name.toLowerCase().includes(q),
          );

    if (tr.mode === "skill") {
      for (const s of matchingSkills.slice(0, 12)) {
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
      for (const f of matchingFiles.slice(0, 8)) {
        out.push({
          kind: "file",
          key: `file:${f.path}`,
          name: f.name,
          sub: f.path,
          file: f,
        });
      }
      for (const s of matchingSkills.slice(0, 6)) {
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

  const pickItem = (item: MentionItem) => {
    const tr = trigger();
    const cur = props.value;
    const token = item.kind === "file" ? `@${item.file.path} ` : `/${item.skill.name} `;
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

  const syncTriggerFromCaret = (val: string, caret: number) => {
    const detected = detectTrigger(val, caret);
    setTrigger(detected);
    if (detected) {
      ensureLoaded();
      setSelectedIdx(0);
    }
  };

  return (
    <div class="mention-composer-wrap">
      {/* Tagged files & skills chips */}
      <Show when={props.tags.length > 0}>
        <div class="ctx-tag-bar">
          <For each={props.tags} keyed={(t) => t.key}>
            {(tag) => (
              <span
                class={`ctx-chip ${tag().kind}`}
                title={
                  tag().kind === "file"
                    ? (tag() as { path: string }).path
                    : (tag() as { description: string }).description
                }
              >
                <Show when={tag().kind === "file"} fallback={<IconSparkles size={11} />}>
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
            )}
          </For>
        </div>
      </Show>

      {/* Frosted-glass @file / /skill autocomplete popover */}
      <Show when={trigger() && items().length > 0}>
        <div class="glass-menu mention-popover">
          <div class="ws-menu-head">
            <span class="menu-section-label">
              {trigger()?.mode === "skill" ? "Skills" : "Tag File or Skill"}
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
                    <Show when={item.kind === "file"} fallback={<IconSparkles size={12} />}>
                      <IconFileCode size={12} />
                    </Show>
                  </span>
                  <span class="menu-row-stack">
                    <span class="menu-row-label">{item.name}</span>
                    <span class="menu-row-path">{item.sub}</span>
                  </span>
                  <span class="spacer" />
                  <span class="menu-row-meta">
                    {item.kind === "file" ? "file" : item.source}
                  </span>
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
            props.onSubmit();
          }
        }}
      />
    </div>
  );
}
