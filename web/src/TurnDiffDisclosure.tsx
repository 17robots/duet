import { For, Show, createMemo, createSignal } from "solid-js";
import { type ParsedDiffFile, parseUnifiedDiffFiles } from "./diffParse";
export { type ParsedDiffFile, parseUnifiedDiffFiles };

export function TurnDiffDisclosure(props: {
  diff: string;
  opId?: string;
  projectFree?: boolean;
  onRewind: (opId?: string) => void;
  onCommit?: () => void;
  onOpenFile?: (path: string) => void;
  onOpenDiff?: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  const [expandedFile, setExpandedFile] = createSignal<string | null>(null);
  const parsedFiles = createMemo(() => parseUnifiedDiffFiles(props.diff));
  const stats = createMemo(() => {
    let adds = 0;
    let dels = 0;
    for (const f of parsedFiles()) {
      adds += f.adds;
      dels += f.dels;
    }
    return { adds, dels, count: parsedFiles().length };
  });

  const basenameOf = (p: string) => {
    const clean = p.replace(/^\/+/, "");
    const seg = clean.split("/").filter(Boolean).pop();
    return seg || p;
  };

  return (
    <Show when={props.diff.trim().length > 0}>
      <div class="turn-diff-wrap">
        <div class="turn-diff-bar">
          <button
            type="button"
            class="activity-toggle"
            onClick={() => setOpen((v) => !v)}
          >
            <span class={`caret ${open() ? "open" : ""}`}>▸</span>
            <span>
              {stats().count === 1 ? "1 file" : `${stats().count} files`}
            </span>
            <span class="diff-plus">+{stats().adds}</span>
            <span class="diff-minus">−{stats().dels}</span>
          </button>
          <Show when={!open() && parsedFiles().length > 0 && parsedFiles()[0].path !== "changes"}>
            <div class="turn-diff-chips">
              <For each={parsedFiles().slice(0, 4)}>
                {(f) => (
                  <button
                    type="button"
                    class="turn-diff-chip"
                    title={`${f.path} (+${f.adds} −${f.dels}) — click to open`}
                    onClick={() => {
                      if (props.onOpenFile) props.onOpenFile(f.path);
                      else {
                        setExpandedFile(f.path);
                        setOpen(true);
                      }
                    }}
                  >
                    {basenameOf(f.path)}
                  </button>
                )}
              </For>
              <Show when={parsedFiles().length > 4}>
                <span class="turn-diff-more">+{parsedFiles().length - 4}</span>
              </Show>
            </div>
          </Show>
          <div class="turn-diff-acts">
            <Show when={!props.projectFree && props.onOpenDiff}>
              <button
                type="button"
                class="turn-diff-ghost-btn"
                title="Open Git Diff pane beside this thread"
                onClick={() => props.onOpenDiff?.()}
              >
                Diff ↗
              </button>
            </Show>
            <Show when={!props.projectFree && props.onCommit}>
              <button
                type="button"
                class="turn-diff-ghost-btn"
                title="Review & commit these changes"
                onClick={() => props.onCommit?.()}
              >
                Commit
              </button>
            </Show>
            <button
              type="button"
              class="turn-diff-ghost-btn"
              title={
                props.opId
                  ? `Restore jj operation ${props.opId}`
                  : "Discard working-tree edits back to HEAD"
              }
              onClick={() => props.onRewind(props.opId)}
            >
              {props.opId ? `↺ ${props.opId.slice(0, 6)}` : "↺ Rewind"}
            </button>
          </div>
        </div>
        <Show when={open()}>
          <div class="turn-diff-files">
            <For each={parsedFiles()}>
              {(f) => {
                const isOpen = () => expandedFile() === f.path || parsedFiles().length === 1;
                return (
                  <div class="turn-diff-file-item">
                    <div class="turn-diff-file-row">
                      <button
                        type="button"
                        class="turn-diff-file-hit"
                        onClick={() =>
                          setExpandedFile((cur) => (cur === f.path ? null : f.path))
                        }
                      >
                        <span class={`caret ${isOpen() ? "open" : ""}`}>▸</span>
                        <span class="turn-diff-file-path">{f.path}</span>
                        <span class="diff-plus">+{f.adds}</span>
                        <span class="diff-minus">−{f.dels}</span>
                      </button>
                      <Show when={props.onOpenFile && f.path !== "changes"}>
                        <button
                          type="button"
                          class="turn-diff-open-btn"
                          title={`Open ${f.path} in Files pane`}
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onOpenFile?.(f.path);
                          }}
                        >
                          Open
                        </button>
                      </Show>
                    </div>
                    <Show when={isOpen()}>
                      <div class="turn-diff-box">
                        <For each={f.lines.slice(0, 140)}>
                          {(line) => (
                            <div
                              class={`diff-line ${
                                line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git")
                                  ? "dl-file"
                                  : line.startsWith("@@")
                                    ? "dl-hunk"
                                    : line.startsWith("+")
                                      ? "dl-add"
                                      : line.startsWith("-")
                                        ? "dl-del"
                                        : "dl-ctx"
                              }`}
                            >
                              {line || " "}
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}
