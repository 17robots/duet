import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import type { RunRecord, ValidateWorkflowResponse, WorkflowFileInfo } from "./types";

const SAMPLE_DCF = `name = custom-check
description = "Draft a plan, run tests, then review"

steps = [
  {
    id = draft
    title = "Draft Plan"
    provider = claude
    prompt = "Outline a crisp plan for: {{input}}"
  }
  {
    id = test_env
    title = "Verify Repo"
    kind = shell
    needs = [draft]
    command = "git status --short"
  }
  {
    id = review
    title = "Cross-Review"
    provider = codex
    needs = [test_env]
    approval = true
    prompt = "Review this plan:\\n{{steps.draft.output}}"
  }
]`;

export interface CommandPaletteProps {
  open: boolean;
  mode: "palette" | "dcf";
  runs: RunRecord[];
  workflows: WorkflowFileInfo[];
  workspaces: string[];
  onClose: () => void;
  onSelectRun: (run: RunRecord) => void;
  onSpawnDraft: (workflowName?: string) => void;
  onSpawnTerminal: () => void;
  onSwitchWorkspace: (ws: string) => void;
  onToggleOverview: () => void;
  onCycleWidth: () => void;
  onOpenDcfLab: () => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const [query, setQuery] = createSignal("");
  const [dcfSource, setDcfSource] = createSignal(SAMPLE_DCF);
  const [dcfResult, setDcfResult] = createSignal<ValidateWorkflowResponse | null>(null);
  const [validating, setValidating] = createSignal(false);
  let inputRef: HTMLInputElement | undefined;

  createEffect(
    () => props.open && props.mode === "palette",
    (shouldFocus) => {
      if (shouldFocus) {
        setQuery("");
        setTimeout(() => inputRef?.focus(), 20);
      }
    },
  );

  const items = createMemo(() => {
    const q = query().trim().toLowerCase();
    const list: Array<{
      id: string;
      group: string;
      title: string;
      sub: string;
      shortcut?: string;
      run: () => void;
    }> = [
      {
        id: "act-new",
        group: "Actions",
        title: "New Chat",
        sub: "Opens a fresh chat column immediately to the right",
        shortcut: "Alt+N",
        run: () => {
          props.onClose();
          props.onSpawnDraft();
        },
      },
      {
        id: "act-term",
        group: "Actions",
        title: "New Terminal",
        sub: "Opens a live interactive shell (native Dyn PTY) beside your chat",
        shortcut: "Alt+T",
        run: () => {
          props.onClose();
          props.onSpawnTerminal();
        },
      },
      {
        id: "act-overview",
        group: "Actions",
        title: "Toggle Niri Overview",
        sub: "Zoom out to inspect all workspaces and live columns",
        shortcut: "Alt+O",
        run: () => {
          props.onClose();
          props.onToggleOverview();
        },
      },
      {
        id: "act-width",
        group: "Actions",
        title: "Cycle Focused Column Width",
        sub: "1/3 → 1/2 → 2/3 → Full",
        shortcut: "Alt+R",
        run: () => {
          props.onClose();
          props.onCycleWidth();
        },
      },
      {
        id: "act-dcf",
        group: "Actions",
        title: "Open DCF Workflow Schema Lab",
        sub: "Edit and validate .dcf pipelines live against workflow.schema.dcf",
        run: () => props.onOpenDcfLab(),
      },
    ];

    for (const wf of props.workflows) {
      if (!wf.valid) continue;
      list.push({
        id: `wf-${wf.workflow.name}`,
        group: "Workflows (.dcf)",
        title: `Launch ${wf.workflow.name}`,
        sub: `${wf.workflow.steps.length} steps · ${wf.workflow.description}`,
        run: () => {
          props.onClose();
          props.onSpawnDraft(wf.workflow.name);
        },
      });
    }

    for (const ws of props.workspaces) {
      list.push({
        id: `ws-${ws}`,
        group: "Workspaces",
        title: `Switch to workspace / ${ws}`,
        sub: "Glide vertically to this workspace strip",
        run: () => {
          props.onClose();
          props.onSwitchWorkspace(ws);
        },
      });
    }

    for (const r of props.runs.slice(0, 25)) {
      list.push({
        id: `run-${r.id}`,
        group: r.archived ? "Archived Threads" : "Threads",
        title: r.prompt || r.workflow_name,
        sub: `${r.workspace || "main"} · ${r.workflow_name} · ${r.status.replace("_", " ")}${r.archived ? " · reopen" : ""}`,
        run: () => {
          props.onClose();
          props.onSelectRun(r);
        },
      });
    }

    if (!q) return list;
    return list.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.sub.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q),
    );
  });

  const validateDcf = async () => {
    setValidating(true);
    try {
      const res = await api.validateWorkflow(dcfSource());
      setDcfResult(res);
    } catch (err) {
      setDcfResult({
        valid: false,
        error: err instanceof Error ? err.message : "Validation failed",
        workflow: { name: "", description: "", cwd: ".", steps: [] },
      });
    } finally {
      setValidating(false);
    }
  };

  return (
    <Show when={props.open}>
      <div
        class="modal-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <Show
          when={props.mode === "palette"}
          fallback={
            <div class="modal-card wide">
              <div class="modal-head">
                <div>
                  <div class="modal-title">DCF Workflow Schema Lab</div>
                  <div class="modal-sub">
                    Live validation via native <code>dcf</code> against{" "}
                    <code>schemas/workflow.schema.dcf</code>
                  </div>
                </div>
                <div style="display:flex; gap:8px;">
                  <button
                    type="button"
                    class="primary-btn"
                    disabled={validating()}
                    onClick={() => void validateDcf()}
                  >
                    {validating() ? "Validating…" : "Validate with DCF"}
                  </button>
                  <button type="button" class="icon-btn" onClick={() => props.onClose()}>
                    Esc
                  </button>
                </div>
              </div>
              <textarea
                class="dcf-editor"
                value={dcfSource()}
                onInput={(e) => setDcfSource(e.currentTarget.value)}
              />
              <Show when={dcfResult()}>
                {(res) => (
                  <Show
                    when={res().valid}
                    fallback={<div class="turn-error">{res().error}</div>}
                  >
                    <div class="dcf-ok-box">
                      {`✓ Valid DCF workflow "${res().workflow.name}" (${res().workflow.steps.length} steps)\n\n`}
                      {res()
                        .workflow.steps.map(
                          (s) =>
                            `• ${s.id} [${s.kind}${s.provider ? ` / ${s.provider}` : ""}]${
                              s.needs.length ? ` <- ${s.needs.join(", ")}` : ""
                            }${s.approval ? " (approval)" : ""}`,
                        )
                        .join("\n")}
                    </div>
                  </Show>
                )}
              </Show>
            </div>
          }
        >
          <div class="modal-card">
            <div class="palette-search-row">
              <span class="palette-icon">⌘</span>
              <input
                ref={inputRef}
                class="palette-input"
                type="text"
                placeholder="Jump to thread, launch .dcf workflow, switch workspace…"
                value={query()}
                onInput={(e) => setQuery(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") props.onClose();
                  if (e.key === "Enter") {
                    const first = items()[0];
                    if (first) first.run();
                  }
                }}
              />
              <span class="kbd">ESC</span>
            </div>

            <div class="palette-list">
              <For
                each={items()}
                keyed={(item) => item.id}
                fallback={<div class="palette-empty">No matching commands or threads.</div>}
              >
                {(item) => (
                  <button type="button" class="palette-item" onClick={() => item().run()}>
                    <div class="palette-item-left">
                      <span class="palette-group">{item().group}</span>
                      <span class="palette-title">{item().title}</span>
                      <span class="palette-sub">{item().sub}</span>
                    </div>
                    <Show when={item().shortcut}>
                      <span class="kbd">{item().shortcut}</span>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  );
}
