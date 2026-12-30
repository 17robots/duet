import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import {
  type ParsedDiffFile,
  parseNumberedDiffLines,
  parseUnifiedDiffFiles,
} from "./diffParse";
export { type ParsedDiffFile, parseUnifiedDiffFiles };

const INITIAL_DIFF_LINE_CAP = 140;

export function TurnDiffDisclosure(props: {
  diff: string;
  opId?: string;
  projectFree?: boolean;
  onRewind: (opId?: string) => void | Promise<void>;
  onCommit?: () => void;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenDiff?: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  const [expandedFile, setExpandedFile] = createSignal<string | null>(null);
  const [uncappedFiles, setUncappedFiles] = createSignal<Record<string, boolean>>({});
  const [confirmRewind, setConfirmRewind] = createSignal(false);
  const [rewinding, setRewinding] = createSignal(false);
  let confirmBtnRef: HTMLButtonElement | undefined;

  createEffect(
    () => confirmRewind(),
    (active) => {
      if (!active) return;
      queueMicrotask(() => confirmBtnRef?.focus());
      const timer = window.setTimeout(() => {
        if (!rewinding()) setConfirmRewind(false);
      }, 6500);
      const onGlobalKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setConfirmRewind(false);
        }
      };
      window.addEventListener("keydown", onGlobalKey, true);
      onCleanup(() => {
        window.clearTimeout(timer);
        window.removeEventListener("keydown", onGlobalKey, true);
      });
    },
  );

  const runConfirmedRewind = () => {
    if (rewinding()) return;
    setRewinding(true);
    void Promise.resolve(props.onRewind(props.opId)).finally(() => {
      setRewinding(false);
      setConfirmRewind(false);
    });
  };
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
          <div class={`turn-diff-acts ${confirmRewind() ? "is-confirming" : ""}`}>
            <Show when={!confirmRewind() && !props.projectFree && props.onOpenDiff}>
              <button
                type="button"
                class="turn-diff-ghost-btn"
                title="Open Git Diff pane beside this thread"
                onClick={() => props.onOpenDiff?.()}
              >
                Diff ↗
              </button>
            </Show>
            <Show when={!confirmRewind() && !props.projectFree && props.onCommit}>
              <button
                type="button"
                class="turn-diff-ghost-btn"
                title="Review & commit these changes"
                onClick={() => props.onCommit?.()}
              >
                Commit
              </button>
            </Show>
            <Show
              when={confirmRewind()}
              fallback={
                <button
                  type="button"
                  class="turn-diff-ghost-btn"
                  title={
                    props.opId
                      ? `Restore jj operation ${props.opId}`
                      : "Discard working-tree edits back to HEAD"
                  }
                  onClick={() => setConfirmRewind(true)}
                >
                  {props.opId ? `↺ ${props.opId.slice(0, 6)}` : "↺ Rewind"}
                </button>
              }
            >
              <div
                class="turn-diff-confirm"
                role="group"
                aria-label="Confirm rewind"
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setConfirmRewind(false);
                  }
                }}
                onFocusOut={(e) => {
                  const next = e.relatedTarget as Node | null;
                  if (!rewinding() && (!next || !e.currentTarget.contains(next))) {
                    setConfirmRewind(false);
                  }
                }}
              >
                <span class="turn-diff-confirm-lbl">
                  {props.opId ? `Rewind to ${props.opId.slice(0, 6)}?` : "Confirm rewind?"}
                </span>
                <button
                  ref={confirmBtnRef}
                  type="button"
                  class="turn-diff-confirm-btn danger"
                  disabled={rewinding()}
                  onClick={() => runConfirmedRewind()}
                >
                  {rewinding() ? "Rewinding…" : "Yes, Rewind"}
                </button>
                <button
                  type="button"
                  class="turn-diff-confirm-btn"
                  disabled={rewinding()}
                  onClick={() => setConfirmRewind(false)}
                >
                  Cancel
                </button>
              </div>
            </Show>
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
                      {(() => {
                        const numbered = createMemo(() => parseNumberedDiffLines(f.lines));
                        const isUncapped = () => Boolean(uncappedFiles()[f.path]);
                        const visibleLines = () =>
                          isUncapped() ? numbered() : numbered().slice(0, INITIAL_DIFF_LINE_CAP);
                        const hiddenCount = () =>
                          Math.max(0, numbered().length - visibleLines().length);
                        const canJumpLine = () => Boolean(props.onOpenFile && f.path !== "changes");
                        return (
                          <div class={`turn-diff-box ${isUncapped() ? "is-uncapped" : ""}`}>
                            <For each={visibleLines()}>
                              {(ln) => {
                                const targetLine = ln.newLine ?? ln.oldLine;
                                const clickable = canJumpLine() && targetLine !== null;
                                return (
                                  <div
                                    class={`diff-line turn-diff-row dl-${ln.kind} ${clickable ? "is-jumpable" : ""}`}
                                    title={clickable ? `Open ${f.path}:${targetLine}` : undefined}
                                    onClick={() => {
                                      if (clickable && targetLine !== null) {
                                        props.onOpenFile?.(f.path, targetLine);
                                      }
                                    }}
                                  >
                                    <span class="turn-diff-ln">{ln.oldLine ?? ""}</span>
                                    <span class="turn-diff-ln">{ln.newLine ?? ""}</span>
                                    <span class="turn-diff-code">{ln.raw || " "}</span>
                                  </div>
                                );
                              }}
                            </For>
                            <Show when={hiddenCount() > 0}>
                              <button
                                type="button"
                                class="turn-diff-more-btn"
                                onClick={() =>
                                  setUncappedFiles((prev) => ({ ...prev, [f.path]: true }))
                                }
                              >
                                Show all {numbered().length} lines (+{hiddenCount()} more) ▾
                              </button>
                            </Show>
                          </div>
                        );
                      })()}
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
