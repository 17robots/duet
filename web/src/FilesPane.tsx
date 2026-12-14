import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import type { ColumnWidthPreset, FileReadResponse, FileTreeEntry, LabRunResponse } from "./types";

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
    const snippet = fd.content.slice(0, 6000);
    props.onSpawnChatWithPrompt(
      `Inspect \`${fd.path}\`:\n\n\`\`\`${ext}\n${snippet}\n\`\`\``,
    );
  };

  return (
    <article
      class={`thread-pane files-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => props.onFocus()}
    >
      <header class="tp-header">
        <div class="tp-header-left">
          <span class="status-pill st-muted">Files</span>
          <span class="tp-title">{selectedPath() || props.dir}</span>
          <Show when={fileData()}>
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
              <button
                type="button"
                class="icon-btn"
                title="Ask a chat agent about this file"
                onClick={(e) => {
                  e.stopPropagation();
                  askAboutFile();
                }}
              >
                Ask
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
                  <div ref={codeScrollRef} class="code-lines-scroll">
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
