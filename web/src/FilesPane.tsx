import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import type {
  ColumnWidthPreset,
  FileReadResponse,
  FileSearchHit,
  FileTreeEntry,
  LabRunResponse,
} from "./types";

let filesHlMod: (typeof import("./highlighter")) | null = null;
let filesHlPromise: Promise<typeof import("./highlighter")> | null = null;
function ensureFilesHighlighter() {
  if (!filesHlPromise) {
    filesHlPromise = import("./highlighter").then((m) => {
      filesHlMod = m;
      return m;
    });
  }
  return filesHlPromise;
}

const WIDTH_LABELS: Record<ColumnWidthPreset, string> = {
  narrow: "⅓",
  half: "½",
  wide: "⅔",
  full: "1",
};

const EXT_TO_LAB: Record<string, string> = {
  dyn: "dyn",
  dcf: "dcf",
  ts: "ts",
  tsx: "ts",
  js: "ts",
  py: "python",
  rs: "rust",
  go: "go",
  c: "c",
  zig: "zig",
  lua: "lua",
  sh: "bash",
};

function extOf(path: string): string {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return "";
  return path.slice(dot + 1).toLowerCase();
}

export interface FilesPaneProps {
  dir: string;
  initialPath?: string;
  initialLine?: number;
  focused: boolean;
  zenFocused: boolean;
  overviewMode: boolean;
  columnWidth: ColumnWidthPreset;
  isStacked: boolean;
  canConsumeRight: boolean;
  onFocus: () => void;
  onToggleZenFocus: () => void;
  onCycleWidth: () => void;
  onConsumeRight: () => void;
  onExpel: () => void;
  onSpawnChatWithPrompt: (prompt: string) => void;
  onClosePane: () => void;
}

function sortTreeEntries(entries: FileTreeEntry[]): FileTreeEntry[] {
  const byParent = new Map<string, FileTreeEntry[]>();
  for (const e of entries) {
    const slash = e.path.lastIndexOf("/");
    const parent = slash >= 0 ? e.path.slice(0, slash) : "";
    const list = byParent.get(parent) ?? [];
    list.push(e);
    byParent.set(parent, list);
  }
  const out: FileTreeEntry[] = [];
  const walk = (parent: string) => {
    const list = byParent.get(parent);
    if (!list) return;
    list.sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const item of list) {
      out.push(item);
      if (item.is_dir) walk(item.path);
    }
  };
  walk("");
  return out;
}

export function FilesPane(props: FilesPaneProps) {
  const [tree, setTree] = createSignal<FileTreeEntry[]>([]);
  const [collapsedDirs, setCollapsedDirs] = createSignal<Record<string, boolean>>({});
  const [filter, setFilter] = createSignal("");
  const [selectedPath, setSelectedPath] = createSignal("");
  const [fileData, setFileData] = createSignal<FileReadResponse | null>(null);
  const [highlightLine, setHighlightLine] = createSignal<number>(0);
  const [loading, setLoading] = createSignal(false);
  let codeScrollRef: HTMLDivElement | undefined;
  const [copied, setCopied] = createSignal(false);
  const [running, setRunning] = createSignal(false);
  const [runResult, setRunResult] = createSignal<LabRunResponse | null>(null);
  const [railMode, setRailMode] = createSignal<"tree" | "search">("tree");
  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchHits, setSearchHits] = createSignal<FileSearchHit[]>([]);
  const [searchTruncated, setSearchTruncated] = createSignal(false);
  const [searching, setSearching] = createSignal(false);
  let searchTimer: number | undefined;
  let searchInputRef: HTMLInputElement | undefined;
  const [editing, setEditing] = createSignal(false);
  const [editDraft, setEditDraft] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [saveNote, setSaveNote] = createSignal("");
  const [selectedSnippet, setSelectedSnippet] = createSignal<{ text: string; lineRange: string } | null>(null);

  const isDirty = createMemo(() => editing() && editDraft() !== (fileData()?.content ?? ""));

  const runSearch = (q: string) => {
    setSearchQuery(q);
    if (searchTimer) window.clearTimeout(searchTimer);
    const trimmed = q.trim();
    if (!trimmed) {
      setSearchHits([]);
      setSearchTruncated(false);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchTimer = window.setTimeout(() => {
      void api
        .filesSearch(props.dir, trimmed)
        .then((res) => {
          if (searchQuery().trim() === trimmed) {
            setSearchHits(res.hits ?? []);
            setSearchTruncated(Boolean(res.truncated));
          }
        })
        .catch(() => {
          setSearchHits([]);
        })
        .finally(() => setSearching(false));
    }, 180);
  };

  const saveEdit = async () => {
    const fd = fileData();
    if (!fd || saving()) return;
    setSaving(true);
    setSaveNote("");
    try {
      const res = await api.filesWrite(props.dir, fd.path, editDraft());
      if (!res.ok) {
        setSaveNote(res.error || "Save failed");
      } else {
        setFileData({ ...fd, content: editDraft(), size: res.size });
        setSaveNote("Saved");
        window.setTimeout(() => setSaveNote(""), 1800);
      }
    } catch (err) {
      setSaveNote(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const captureCodeSelection = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    if (!text || text.length < 3 || !codeScrollRef || !sel?.anchorNode || !codeScrollRef.contains(sel.anchorNode)) {
      setSelectedSnippet(null);
      return;
    }
    const anchorTr = (sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode.parentElement)?.closest("tr[data-ln]");
    const focusTr = (sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement)?.closest("tr[data-ln]");
    const lnA = Number(anchorTr?.getAttribute("data-ln") || 0);
    const lnB = Number(focusTr?.getAttribute("data-ln") || 0);
    let lineRange = "";
    if (lnA > 0 && lnB > 0) {
      const lo = Math.min(lnA, lnB);
      const hi = Math.max(lnA, lnB);
      lineRange = lo === hi ? `:${lo}` : `:${lo}-${hi}`;
    } else if (lnA > 0) {
      lineRange = `:${lnA}`;
    }
    setSelectedSnippet({ text: text.slice(0, 4500), lineRange });
  };

  const loadTree = async () => {
    try {
      const items = sortTreeEntries(await api.filesTree(props.dir));
      setTree(items);
      if (!selectedPath()) {
        const firstFile =
          items.find((i) => !i.is_dir && i.name === "README.md") ??
          items.find((i) => !i.is_dir && i.name.endsWith(".dyn")) ??
          items.find((i) => !i.is_dir);
        if (firstFile) {
          void openFile(firstFile.path);
        }
      }
    } catch {
      // Ignore transient error
    }
  };

  const openFile = async (path: string, line = 0) => {
    setSelectedPath(path);
    setHighlightLine(line);
    setEditing(false);
    setSaveNote("");
    setSelectedSnippet(null);
    setRunResult(null);
    setLoading(true);
    try {
      const data = await api.filesRead(path, props.dir);
      setFileData(data);
      if (line > 0) {
        requestAnimationFrame(() => {
          const row = codeScrollRef?.querySelector(`[data-ln="${line}"]`);
          row?.scrollIntoView({ behavior: "auto", block: "center" });
        });
      }
    } catch {
      setFileData(null);
    } finally {
      setLoading(false);
    }
  };

  createEffect(
    () => props.dir,
    () => {
      void loadTree();
    },
  );

  createEffect(
    () => ({ dir: props.dir, path: props.initialPath ?? "", line: props.initialLine ?? 0 }),
    ({ path, line }) => {
      if (path) {
        void openFile(path, line);
      }
    },
  );

  const filteredTree = createMemo(() => {
    const q = filter().trim().toLowerCase();
    if (q) return tree().filter((entry) => entry.path.toLowerCase().includes(q));
    const collapsed = collapsedDirs();
    return tree().filter((entry) => {
      let slash = entry.path.lastIndexOf("/");
      while (slash > 0) {
        const ancestor = entry.path.slice(0, slash);
        if (collapsed[ancestor]) return false;
        slash = ancestor.lastIndexOf("/");
      }
      return true;
    });
  });

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  };

  const labLang = createMemo(() => EXT_TO_LAB[extOf(selectedPath())] ?? "");

  const [hlReady, setHlReady] = createSignal(Boolean(filesHlMod));
  createEffect(
    () => hlReady(),
    (ready) => {
      if (!ready) void ensureFilesHighlighter().then(() => setHlReady(true));
    },
  );

  const highlightedLines = createMemo(() => {
    const fd = fileData();
    if (!fd || fd.binary || !fd.content) return [];
    const ext = extOf(fd.path);
    const html = hlReady() && filesHlMod ? filesHlMod.highlightCode(fd.content, ext) : "";
    if (!html) {
      return fd.content.split("\n").map((line) => ({ raw: line, html: "" }));
    }
    return html.split("\n").map((line) => ({ raw: "", html: line }));
  });

  const runCurrentFile = async () => {
    const fd = fileData();
    const lang = labLang();
    if (!fd || !lang || running()) return;
    setRunning(true);
    try {
      const res = await api.labRun(lang, fd.content, "run");
      setRunResult(res);
    } catch (err) {
      setRunResult({
        ok: false,
        exit_code: 1,
        timed_out: false,
        duration_ms: 0,
        stdout: "",
        stderr: err instanceof Error ? err.message : "Run failed",
      });
    } finally {
      setRunning(false);
    }
  };

  const askAboutFile = () => {
    const fd = fileData();
    if (!fd) return;
    const ext = extOf(fd.path);
    const sel = selectedSnippet();
    if (sel) {
      props.onSpawnChatWithPrompt(
        `Inspect \`${fd.path}${sel.lineRange}\`:\n\n\`\`\`${ext}\n${sel.text}\n\`\`\``,
      );
      setSelectedSnippet(null);
      return;
    }
    const snippet = fd.content.slice(0, 6000);
    props.onSpawnChatWithPrompt(
      `Inspect \`${fd.path}\`:\n\n\`\`\`${ext}\n${snippet}\n\`\`\``,
    );
  };

  return (
    <article
      class={`thread-pane files-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => props.onFocus()}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
          e.preventDefault();
          setRailMode("search");
          requestAnimationFrame(() => searchInputRef?.focus());
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && editing()) {
          e.preventDefault();
          void saveEdit();
        }
      }}
    >
      <header class="tp-header">
        <div class="tp-header-left">
          <span class="status-pill st-muted">Files</span>
          <span class="tp-title">
            {selectedPath() || props.dir}
            <Show when={isDirty()}> •</Show>
          </span>
          <Show when={saveNote()}>
            <span class="tp-tag">{saveNote()}</span>
          </Show>
          <Show when={!saveNote() && fileData()}>
            {(fd) => <span class="tp-tag">{(fd().size / 1024).toFixed(1)} KB</span>}
          </Show>
        </div>

        <Show when={!props.overviewMode}>
          <div class="tp-actions">
            <Show when={labLang() && fileData() && !fileData()!.binary}>
              <button
                type="button"
                class="icon-btn run"
                disabled={running()}
                title={`Run ${selectedPath()} via Code Lab`}
                onClick={(e) => {
                  e.stopPropagation();
                  void runCurrentFile();
                }}
              >
                {running() ? "…" : "▶"}
              </button>
            </Show>
            <Show when={fileData() && !fileData()!.binary}>
              <Show when={editing()}>
                <button
                  type="button"
                  class="icon-btn run"
                  disabled={saving() || !isDirty()}
                  title="Save file (Ctrl+S)"
                  onClick={(e) => {
                    e.stopPropagation();
                    void saveEdit();
                  }}
                >
                  {saving() ? "…" : "Save"}
                </button>
              </Show>
              <button
                type="button"
                class={`icon-btn ${editing() ? "active" : ""}`}
                title={editing() ? "Return to read view" : "Quick-edit this file (Ctrl+S to save)"}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!editing()) {
                    setEditDraft(fileData()!.content);
                    setEditing(true);
                  } else {
                    setEditing(false);
                  }
                }}
              >
                {editing() ? "View" : "Edit"}
              </button>
              <button
                type="button"
                class={`icon-btn ${selectedSnippet() ? "active" : ""}`}
                title={
                  selectedSnippet()
                    ? `Send selected lines (${selectedPath()}${selectedSnippet()!.lineRange}) to agent`
                    : "Ask a chat agent about this file"
                }
                onClick={(e) => {
                  e.stopPropagation();
                  askAboutFile();
                }}
              >
                {selectedSnippet() ? "Send sel" : "Ask"}
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Copy file contents"
                onClick={(e) => {
                  e.stopPropagation();
                  void navigator.clipboard?.writeText(fileData()!.content).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1200);
                  });
                }}
              >
                {copied() ? "✓" : "Copy"}
              </button>
            </Show>
            <button
              type="button"
              class={`icon-btn ${props.zenFocused ? "active" : ""}`}
              title="Focus files (Alt+F)"
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleZenFocus();
              }}
            >
              {props.zenFocused ? "⤡" : "⤢"}
            </button>
            <Show when={!props.zenFocused}>
              <button
                type="button"
                class="icon-btn"
                title="Cycle column width (Alt+R)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCycleWidth();
                }}
              >
                {WIDTH_LABELS[props.columnWidth]}
              </button>
              <Show when={props.isStacked}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Expel pane (Alt+E)"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onExpel();
                  }}
                >
                  ↗
                </button>
              </Show>
              <Show when={!props.isStacked && props.canConsumeRight}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Stack right column (Alt+C)"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onConsumeRight();
                  }}
                >
                  ⇳
                </button>
              </Show>
              <button
                type="button"
                class="icon-btn"
                title="Close files (Alt+W)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onClosePane();
                }}
              >
                ×
              </button>
            </Show>
          </div>
        </Show>
      </header>

      <div class="files-split">
        <aside class="files-tree-rail">
          <div class="files-rail-tabs">
            <button
              type="button"
              class={`files-rail-tab ${railMode() === "tree" ? "active" : ""}`}
              onClick={() => setRailMode("tree")}
            >
              Tree
            </button>
            <button
              type="button"
              class={`files-rail-tab ${railMode() === "search" ? "active" : ""}`}
              title="Project-wide ripgrep search (Ctrl+Shift+F)"
              onClick={() => {
                setRailMode("search");
                requestAnimationFrame(() => searchInputRef?.focus());
              }}
            >
              Search
            </button>
          </div>
          <Show
            when={railMode() === "search"}
            fallback={
              <>
                <input
                  class="files-filter"
                  type="text"
                  placeholder="Filter files…"
                  value={filter()}
                  onInput={(e) => setFilter(e.currentTarget.value)}
                />
                <div class="files-tree-list">
                  <For each={filteredTree()} keyed={(e) => e.path}>
                    {(entry) => (
                      <button
                        type="button"
                        class={`tree-row ${entry().is_dir ? "dir" : "file"} ${selectedPath() === entry().path ? "active" : ""}`}
                        style={`padding-left: ${10 + entry().depth * 12}px;`}
                        draggable={entry().is_dir ? undefined : "true"}
                        title={entry().is_dir ? entry().path : `${entry().path} (drag into any chat composer to attach @file)`}
                        onDragStart={(e) => {
                          if (entry().is_dir) return;
                          e.dataTransfer?.setData(
                            "text/x-duet-file",
                            JSON.stringify({ path: entry().path, label: entry().name }),
                          );
                          e.dataTransfer?.setData("text/plain", `@${entry().path}`);
                          if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
                        }}
                        onClick={() => {
                          if (entry().is_dir) toggleDir(entry().path);
                          else void openFile(entry().path);
                        }}
                      >
                        <span class="tree-icon">
                          {entry().is_dir ? (collapsedDirs()[entry().path] ? "▸" : "▾") : "·"}
                        </span>
                        <span class="tree-name">{entry().name}</span>
                      </button>
                    )}
                  </For>
                </div>
              </>
            }
          >
            <input
              ref={searchInputRef}
              class="files-filter"
              type="text"
              placeholder="Search in project (rg)…"
              value={searchQuery()}
              onInput={(e) => runSearch(e.currentTarget.value)}
            />
            <div class="files-search-list">
              <Show when={searching()}>
                <div class="files-search-hint">Searching…</div>
              </Show>
              <Show when={!searching() && searchQuery().trim() && searchHits().length === 0}>
                <div class="files-search-hint">No matches</div>
              </Show>
              <For each={searchHits()}>
                {(hit) => (
                  <button
                    type="button"
                    class={`files-search-hit ${selectedPath() === hit.path && highlightLine() === hit.line ? "active" : ""}`}
                    onClick={() => void openFile(hit.path, hit.line)}
                  >
                    <div class="files-search-loc">
                      <span class="files-search-path">{hit.path}</span>
                      <span class="files-search-ln">:{hit.line}</span>
                    </div>
                    <div class="files-search-line">{hit.text}</div>
                  </button>
                )}
              </For>
              <Show when={searchTruncated()}>
                <div class="files-search-hint">Showing first 80 matches</div>
              </Show>
            </div>
          </Show>
        </aside>

        <section class="files-code-pane">
          <Show
            when={!loading()}
            fallback={
              <div class="files-empty">
                <span class="mini-spinner" />
              </div>
            }
          >
            <Show
              when={fileData()}
              fallback={<div class="files-empty">Select a file to view.</div>}
            >
              {(fd) => (
                <Show
                  when={!fd().binary}
                  fallback={<div class="files-empty">Binary file ({fd().size} bytes)</div>}
                >
                  <Show
                    when={!editing()}
                    fallback={
                      <textarea
                        class="files-editor-area"
                        spellcheck={false}
                        value={editDraft()}
                        onInput={(e) => setEditDraft(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                            e.preventDefault();
                            void saveEdit();
                          } else if (e.key === "Tab") {
                            e.preventDefault();
                            const el = e.currentTarget;
                            const s = el.selectionStart;
                            const end = el.selectionEnd;
                            const next = editDraft().slice(0, s) + "  " + editDraft().slice(end);
                            setEditDraft(next);
                            requestAnimationFrame(() => {
                              el.selectionStart = el.selectionEnd = s + 2;
                            });
                          }
                        }}
                      />
                    }
                  >
                    <div
                      ref={codeScrollRef}
                      class="code-lines-scroll"
                      onMouseUp={captureCodeSelection}
                      onKeyUp={captureCodeSelection}
                    >
                      <table class="code-table">
                        <tbody>
                          <For each={highlightedLines()}>
                            {(line, idx) => (
                              <tr
                                data-ln={idx() + 1}
                                class={highlightLine() === idx() + 1 ? "hl-target" : ""}
                              >
                                <td class="code-ln">{idx() + 1}</td>
                                <td class="code-cell">
                                  <Show
                                    when={line.html}
                                    fallback={<code>{line.raw || " "}</code>}
                                  >
                                    <code class="hljs" innerHTML={line.html || " "} />
                                  </Show>
                                </td>
                              </tr>
                            )}
                          </For>
                        </tbody>
                      </table>
                    </div>
                  </Show>
                </Show>
              )}
            </Show>
          </Show>

          <Show when={runResult()}>
            {(res) => (
              <div class="md-run-tray file-run-tray">
                <div class="md-run-tray-head">
                  <span class={`status-pill ${res().ok ? "st-ok" : "st-err"}`}>
                    {res().ok ? "✓ Passed" : `✕ Exit ${res().exit_code}`}
                  </span>
                  <span class="tp-tag">{res().duration_ms}ms</span>
                  <span class="spacer" />
                  <button
                    type="button"
                    class="md-copy-btn"
                    onClick={() => setRunResult(null)}
                  >
                    Hide
                  </button>
                </div>
                <Show when={res().stdout}>
                  <pre class="lab-pre ok">{res().stdout}</pre>
                </Show>
                <Show when={res().stderr}>
                  <pre class="lab-pre err">{res().stderr}</pre>
                </Show>
              </div>
            )}
          </Show>
        </section>
      </div>
    </article>
  );
}
