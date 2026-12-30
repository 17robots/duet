import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { IconLock, IconSparkles, IconTerminal } from "./icons";
import type { ProviderStatus, StepDef, WorkflowDef, WorkflowFileInfo } from "./types";

interface EditableStep {
  uid: string;
  id: string;
  title: string;
  kind: "agent" | "shell" | "gate";
  provider: string;
  model: string;
  needs: string[];
  prompt: string;
  system: string;
  command: string;
  approval: boolean;
  retry: number;
}

export interface WorkflowEditorProps {
  providers: ProviderStatus[];
  defaultProvider: string;
  onWorkflowsChanged?: () => void;
  onRunWorkflow?: (workflowName: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

let uidSeq = 1;
function nextUid(): string {
  uidSeq += 1;
  return `st-${uidSeq}`;
}

function slugifyId(raw: string, fallback = "step"): string {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || fallback;
}

function dcfQuote(s: string): string {
  const esc = s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "")
    .replace(/\n/g, "\\n");
  return `"${esc}"`;
}

const DCF_RESERVED_LITERALS = new Set(["true", "false", "null"]);

function dcfIdentOrQuote(s: string): string {
  if (DCF_RESERVED_LITERALS.has(s.toLowerCase())) return dcfQuote(s);
  return /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(s) ? s : dcfQuote(s);
}

export function serializeWorkflowToDcf(
  name: string,
  description: string,
  cwd: string,
  steps: EditableStep[],
): string {
  const lines: string[] = [];
  const cleanName = slugifyId(name, "custom-workflow");
  lines.push(`name = ${dcfIdentOrQuote(cleanName)}`);
  if (description.trim()) {
    lines.push(`description = ${dcfQuote(description.trim())}`);
  }
  if (cwd.trim() && cwd.trim() !== ".") {
    lines.push(`cwd = ${dcfQuote(cwd.trim())}`);
  }
  lines.push("");
  lines.push("steps = [");
  for (const st of steps) {
    lines.push("  {");
    lines.push(`    id = ${dcfIdentOrQuote(slugifyId(st.id, "step"))}`);
    if (st.title.trim()) lines.push(`    title = ${dcfQuote(st.title.trim())}`);
    if (st.kind && st.kind !== "agent") lines.push(`    kind = ${st.kind}`);
    if (st.kind === "agent" && st.provider.trim()) {
      lines.push(`    provider = ${dcfIdentOrQuote(st.provider.trim())}`);
    }
    if (st.kind === "agent" && st.model.trim()) {
      lines.push(`    model = ${dcfQuote(st.model.trim())}`);
    }
    if (st.needs.length > 0) {
      const deps = st.needs.map((d) => dcfIdentOrQuote(d)).join(", ");
      lines.push(`    needs = [${deps}]`);
    }
    if (st.approval) {
      lines.push("    approval = true");
    }
    if (st.retry > 0) {
      lines.push(`    retry = ${Math.min(5, Math.max(0, Math.round(st.retry)))}`);
    }
    if (st.kind === "shell") {
      lines.push(`    command = ${dcfQuote(st.command.trim() || "echo ok")}`);
    } else if (st.kind === "agent") {
      if (st.system.trim()) {
        lines.push(`    system = ${dcfQuote(st.system.trim())}`);
      }
      lines.push(`    prompt = ${dcfQuote(st.prompt.trim() || "{{input}}")}`);
    } else if (st.prompt.trim()) {
      lines.push(`    prompt = ${dcfQuote(st.prompt.trim())}`);
    }
    lines.push("  }");
  }
  lines.push("]");
  return `${lines.join("\n")}\n`;
}

function fromWorkflowDef(wf: WorkflowDef): EditableStep[] {
  return (wf.steps ?? []).map((s: StepDef, i: number) => ({
    uid: nextUid(),
    id: s.id || `step-${i + 1}`,
    title: s.title || s.id || `Step ${i + 1}`,
    kind: s.kind === "shell" || s.kind === "gate" ? s.kind : "agent",
    provider: s.provider || "",
    model: s.model || "",
    needs: Array.isArray(s.needs) ? [...s.needs] : [],
    prompt: s.prompt || "",
    system: s.system || "",
    command: s.command || "",
    approval: Boolean(s.approval),
    retry: Number(s.retry || 0),
  }));
}

function computeDagStages(steps: EditableStep[]): EditableStep[][] {
  const stages: EditableStep[][] = [];
  const placed = new Set<string>();
  const remaining = [...steps];
  let guard = 0;
  while (remaining.length > 0 && guard < 30) {
    guard += 1;
    const ready: EditableStep[] = [];
    for (const s of remaining) {
      const allMet = s.needs.every((d) => placed.has(d) || !steps.some((x) => x.id === d));
      if (allMet) ready.push(s);
    }
    if (ready.length === 0) {
      stages.push(remaining.splice(0));
      break;
    }
    stages.push(ready);
    for (const r of ready) {
      placed.add(r.id);
      const idx = remaining.findIndex((x) => x.uid === r.uid);
      if (idx >= 0) remaining.splice(idx, 1);
    }
  }
  return stages;
}

export function WorkflowEditor(props: WorkflowEditorProps) {
  const [list, setList] = createSignal<WorkflowFileInfo[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [originalFile, setOriginalFile] = createSignal("");
  const [loadedWorkflowName, setLoadedWorkflowName] = createSignal("");
  const [wfName, setWfName] = createSignal("custom-flow");
  const [wfDesc, setWfDesc] = createSignal("");
  const [wfCwd, setWfCwd] = createSignal(".");
  const [steps, setSteps] = createSignal<EditableStep[]>([]);
  const [selectedUid, setSelectedUid] = createSignal<string>("");
  const [viewMode, setViewMode] = createSignal<"visual" | "dcf">("visual");
  const [rawDcf, setRawDcf] = createSignal("");
  const [baselineDcf, setBaselineDcf] = createSignal("");
  const [rawDcfDirty, setRawDcfDirty] = createSignal(false);
  const [confirmSwitchVisual, setConfirmSwitchVisual] = createSignal(false);
  const [confirmVisualSaveOverDcf, setConfirmVisualSaveOverDcf] = createSignal(false);
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);
  const [status, setStatus] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [presetMenuOpen, setPresetMenuOpen] = createSignal(false);

  const availProviders = createMemo(() => props.providers.filter((p) => p.available));
  const primaryProv = () => props.defaultProvider || availProviders()[0]?.id || "claude";
  const secondProv = () =>
    availProviders().find((p) => p.id !== primaryProv())?.id || primaryProv();

  const generatedDcf = createMemo(() =>
    serializeWorkflowToDcf(wfName(), wfDesc(), wfCwd(), steps()),
  );

  const visualDirty = createMemo(() => {
    if (!originalFile() && steps().length === 0) return false;
    return generatedDcf() !== baselineDcf();
  });

  const isDirty = createMemo(() => rawDcfDirty() || visualDirty());

  createEffect(
    () => isDirty(),
    (dirty) => {
      props.onDirtyChange?.(dirty);
    },
  );

  onCleanup(() => {
    props.onDirtyChange?.(false);
  });

  const confirmDiscardUnsaved = (actionLabel: string): boolean => {
    if (!isDirty()) return true;
    const detail = rawDcfDirty()
      ? "You have unsaved manual .dcf source edits."
      : "You have unsaved workflow changes.";
    return window.confirm(`${detail} Discard them and ${actionLabel}?`);
  };

  const loadWorkflowItem = (item: WorkflowFileInfo, opts?: { preserveStatus?: boolean }) => {
    setOriginalFile(item.file);
    setLoadedWorkflowName(item.workflow.name || "");
    setWfName(item.workflow.name || "");
    setWfDesc(item.workflow.description || "");
    setWfCwd(item.workflow.cwd || ".");
    const mapped = fromWorkflowDef(item.workflow);
    setSteps(mapped);
    setSelectedUid(mapped[0]?.uid ?? "");
    const serialized = serializeWorkflowToDcf(
      item.workflow.name || "",
      item.workflow.description || "",
      item.workflow.cwd || ".",
      mapped,
    );
    setRawDcf(serialized);
    setBaselineDcf(serialized);
    setRawDcfDirty(false);
    setConfirmSwitchVisual(false);
    setConfirmVisualSaveOverDcf(false);
    setConfirmDelete(false);
    setPresetMenuOpen(false);
    setViewMode("visual");
    if (!opts?.preserveStatus) setStatus(null);
  };

  const refreshList = async (selectName?: string, opts?: { preserveStatus?: boolean }) => {
    setLoading(true);
    try {
      const items = await api.workflows();
      setList(items);
      if (selectName) {
        const hit = items.find((w) => w.workflow.name === selectName);
        if (hit) {
          loadWorkflowItem(hit, opts);
          return;
        }
      }
      if (!originalFile() && steps().length === 0 && items.length > 0) {
        loadWorkflowItem(items[0], opts);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  createEffect(
    () => props.defaultProvider,
    () => {
      if (list().length === 0 && !loading()) {
        void refreshList();
      }
    },
  );

  const applyPreset = (preset: "blank" | "plan-build-review" | "parallel" | "build-test-fix") => {
    setPresetMenuOpen(false);
    if (!confirmDiscardUnsaved("create a new workflow from preset")) return;
    setOriginalFile("");
    setLoadedWorkflowName("");
    setBaselineDcf("");
    setRawDcfDirty(false);
    setConfirmSwitchVisual(false);
    setConfirmVisualSaveOverDcf(false);
    setConfirmDelete(false);
    setStatus(null);
    const p1 = primaryProv();
    const p2 = secondProv();
    if (preset === "plan-build-review") {
      setWfName("plan-build-review-custom");
      setWfDesc("Plan the approach, pause for approval, implement, then cross-review.");
      setWfCwd(".");
      const next: EditableStep[] = [
        {
          uid: nextUid(),
          id: "plan",
          title: "Plan",
          kind: "agent",
          provider: p1,
          model: "",
          needs: [],
          prompt: "Create a concise, concrete implementation plan for:\n\n{{input}}",
          system: "",
          command: "",
          approval: false,
          retry: 0,
        },
        {
          uid: nextUid(),
          id: "build",
          title: "Implement",
          kind: "agent",
          provider: p1,
          model: "",
          needs: ["plan"],
          prompt: "Implement this approved plan cleanly:\n\n{{steps.plan.output}}\n\nRequest:\n{{input}}",
          system: "",
          command: "",
          approval: true,
          retry: 0,
        },
        {
          uid: nextUid(),
          id: "review",
          title: "Cross-Review",
          kind: "agent",
          provider: p2,
          model: "",
          needs: ["build"],
          prompt: "Review these changes for bugs, edge cases, and regressions:\n\n{{steps.build.output}}",
          system: "",
          command: "",
          approval: false,
          retry: 0,
        },
      ];
      setSteps(next);
      setSelectedUid(next[0].uid);
    } else if (preset === "parallel") {
      setWfName("parallel-opinions");
      setWfDesc("Run two models in parallel and synthesize the strongest parts.");
      setWfCwd(".");
      const next: EditableStep[] = [
        {
          uid: nextUid(),
          id: "model_a",
          title: `Draft (${p1})`,
          kind: "agent",
          provider: p1,
          model: "",
          needs: [],
          prompt: "Solve this clearly and concisely:\n\n{{input}}",
          system: "",
          command: "",
          approval: false,
          retry: 0,
        },
        {
          uid: nextUid(),
          id: "model_b",
          title: `Draft (${p2})`,
          kind: "agent",
          provider: p2,
          model: "",
          needs: [],
          prompt: "Solve this clearly and concisely:\n\n{{input}}",
          system: "",
          command: "",
          approval: false,
          retry: 0,
        },
        {
          uid: nextUid(),
          id: "merge",
          title: "Synthesize Winner",
          kind: "agent",
          provider: p1,
          model: "",
          needs: ["model_a", "model_b"],
          prompt:
            "Compare both solutions and produce the single cleanest final answer:\n\nOption A:\n{{steps.model_a.output}}\n\nOption B:\n{{steps.model_b.output}}",
          system: "",
          command: "",
          approval: false,
          retry: 0,
        },
      ];
      setSteps(next);
      setSelectedUid(next[0].uid);
    } else if (preset === "build-test-fix") {
      setWfName("build-and-verify");
      setWfDesc("Implement changes, run tests in a shell step, and fix any failures.");
      setWfCwd(".");
      const next: EditableStep[] = [
        {
          uid: nextUid(),
          id: "implement",
          title: "Implement",
          kind: "agent",
          provider: p1,
          model: "",
          needs: [],
          prompt: "Implement the requested change:\n\n{{input}}",
          system: "",
          command: "",
          approval: false,
          retry: 0,
        },
        {
          uid: nextUid(),
          id: "verify",
          title: "Run Tests",
          kind: "shell",
          provider: "",
          model: "",
          needs: ["implement"],
          prompt: "",
          system: "",
          command: "deck run test",
          approval: false,
          retry: 0,
        },
        {
          uid: nextUid(),
          id: "audit",
          title: "Final Review",
          kind: "agent",
          provider: p2,
          model: "",
          needs: ["verify"],
          prompt:
            "Inspect the test output and diff to confirm everything is solid:\n\n{{steps.verify.output}}",
          system: "",
          command: "",
          approval: false,
          retry: 0,
        },
      ];
      setSteps(next);
      setSelectedUid(next[0].uid);
    } else {
      setWfName("new-workflow");
      setWfDesc("");
      setWfCwd(".");
      const next: EditableStep[] = [
        {
          uid: nextUid(),
          id: "step_1",
          title: "Step 1",
          kind: "agent",
          provider: p1,
          model: "",
          needs: [],
          prompt: "{{input}}",
          system: "",
          command: "",
          approval: false,
          retry: 0,
        },
      ];
      setSteps(next);
      setSelectedUid(next[0].uid);
    }
    setRawDcf(serializeWorkflowToDcf(wfName(), wfDesc(), wfCwd(), steps()));
    setViewMode("visual");
  };

  const stages = createMemo(() => computeDagStages(steps()));

  const updateStep = (uid: string, patch: Partial<EditableStep>) => {
    setSteps((prev) =>
      prev.map((s) => {
        if (s.uid !== uid) return s;
        return { ...s, ...patch };
      }),
    );
  };

  const renameStepId = (uid: string, nextRawId: string) => {
    const cur = steps();
    const oldStep = cur.find((s) => s.uid === uid);
    if (!oldStep) return;
    const oldId = oldStep.id;
    const clean = slugifyId(nextRawId, oldId);
    if (clean === oldId) return;
    if (cur.some((s) => s.uid !== uid && s.id === clean)) {
      setStatus({ ok: false, text: `Step ID "${clean}" is already in use by another step.` });
      return;
    }
    setStatus(null);
    setSteps((prev) =>
      prev.map((s) => {
        if (s.uid === uid) return { ...s, id: clean };
        if (s.needs.includes(oldId)) {
          return { ...s, needs: s.needs.map((d) => (d === oldId ? clean : d)) };
        }
        return s;
      }),
    );
  };

  const addStep = (kind: "agent" | "shell" | "gate") => {
    const cur = steps();
    const prevLast = cur[cur.length - 1];
    const prefix = kind === "shell" ? "check" : kind === "gate" ? "gate" : "step";
    let num = cur.length + 1;
    let baseId = `${prefix}_${num}`;
    while (cur.some((s) => s.id === baseId)) {
      num += 1;
      baseId = `${prefix}_${num}`;
    }
    const newStep: EditableStep = {
      uid: nextUid(),
      id: baseId,
      title: kind === "shell" ? "Run Verification" : kind === "gate" ? "Approval Gate" : `Step ${num}`,
      kind,
      provider: kind === "agent" ? primaryProv() : "",
      model: "",
      needs: prevLast ? [prevLast.id] : [],
      prompt:
        kind === "agent"
          ? prevLast
            ? `Build on the previous step:\n\n{{steps.${prevLast.id}.output}}`
            : "{{input}}"
          : "",
      system: "",
      command: kind === "shell" ? "deck run test" : "",
      approval: kind === "gate",
      retry: 0,
    };
    setSteps([...cur, newStep]);
    setSelectedUid(newStep.uid);
  };

  const removeStep = (uid: string) => {
    const target = steps().find((s) => s.uid === uid);
    if (!target) return;
    const next = steps()
      .filter((s) => s.uid !== uid)
      .map((s) => ({ ...s, needs: s.needs.filter((d) => d !== target.id) }));
    setSteps(next);
    if (selectedUid() === uid) setSelectedUid(next[0]?.uid ?? "");
  };

  const moveStep = (uid: string, delta: -1 | 1) => {
    const cur = [...steps()];
    const idx = cur.findIndex((s) => s.uid === uid);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= cur.length) return;
    const [item] = cur.splice(idx, 1);
    cur.splice(target, 0, item);
    setSteps(cur);
  };

  const toggleNeed = (uid: string, depId: string) => {
    setSteps((prev) =>
      prev.map((s) => {
        if (s.uid !== uid) return s;
        const has = s.needs.includes(depId);
        return {
          ...s,
          needs: has ? s.needs.filter((d) => d !== depId) : [...s.needs, depId],
        };
      }),
    );
  };

  const saveWorkflow = async (forceMode?: "dcf" | "visual") => {
    if (saving()) return;
    const effectiveMode = forceMode ?? viewMode();
    if (!forceMode && effectiveMode === "visual" && rawDcfDirty()) {
      setConfirmVisualSaveOverDcf(true);
      return;
    }
    setConfirmVisualSaveOverDcf(false);
    const source = effectiveMode === "dcf" ? rawDcf() : generatedDcf();
    const name = effectiveMode === "dcf" ? "" : slugifyId(wfName(), "custom-workflow");
    if (steps().length === 0 && effectiveMode === "visual") {
      setStatus({ ok: false, text: "Add at least one step before saving." });
      return;
    }
    setSaving(true);
    setStatus(null);
    try {
      const res = await api.workflowSave({
        name,
        source,
        original_file: originalFile(),
      });
      if (!res.ok) {
        setStatus({ ok: false, text: res.error || "Workflow failed DCF schema validation" });
        return;
      }
      setBaselineDcf(source);
      setRawDcfDirty(false);
      setConfirmSwitchVisual(false);
      setConfirmVisualSaveOverDcf(false);
      setStatus({ ok: true, text: `Saved ${res.file} ✓ (validated against workflow.schema.dcf)` });
      await refreshList(res.workflow.workflow.name || name, { preserveStatus: true });
      props.onWorkflowsChanged?.();
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : "Failed saving workflow" });
    } finally {
      setSaving(false);
    }
  };

  const deleteCurrentWorkflow = async () => {
    if (!originalFile() || deleting()) return;
    const fileBase = originalFile().trim().replace(/^.*[\\/]/, "").replace(/\.dcf$/i, "").trim();
    const targetName = fileBase || loadedWorkflowName() || wfName();
    if (!targetName) return;
    setDeleting(true);
    setConfirmDelete(false);
    setStatus(null);
    try {
      const res = await api.workflowDelete(targetName);
      if (!res.ok) {
        setStatus({ ok: false, text: "Could not delete workflow file." });
        return;
      }
      setOriginalFile("");
      setLoadedWorkflowName("");
      setBaselineDcf("");
      setRawDcfDirty(false);
      setConfirmSwitchVisual(false);
      setConfirmVisualSaveOverDcf(false);
      setSteps([]);
      await refreshList();
      props.onWorkflowsChanged?.();
      setStatus({ ok: true, text: `Deleted workflow "${targetName}".` });
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : "Delete failed" });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div class="wf-editor">
      {/* Row 1: Saved Workflows + New Presets */}
      <div class="wf-list-pills">
        <For each={list()} keyed={(w) => w.file}>
          {(wf) => {
            const active = () => originalFile() === wf().file;
            return (
              <button
                type="button"
                class={`wf-pill ${active() ? "active" : ""}`}
                onClick={() => {
                  if (active()) return;
                  if (!confirmDiscardUnsaved(`switch to "${wf().workflow.name || wf().file}"`)) {
                    return;
                  }
                  loadWorkflowItem(wf());
                }}
              >
                <span>
                  ⑂ {wf().workflow.name || wf().file}
                  <Show when={active() && isDirty()}> •</Show>
                </span>
                <span class="wf-pill-cnt">{wf().workflow.steps.length}</span>
              </button>
            );
          }}
        </For>
        <div class="wf-new-wrap">
          <button
            type="button"
            class="mini-btn"
            onClick={() => setPresetMenuOpen((v) => !v)}
          >
            + New ▾
          </button>
          <Show when={presetMenuOpen()}>
            <div class="wf-preset-menu">
              <button type="button" onClick={() => applyPreset("plan-build-review")}>
                Plan → Build → Review
              </button>
              <button type="button" onClick={() => applyPreset("parallel")}>
                Parallel 2-Model Compare
              </button>
              <button type="button" onClick={() => applyPreset("build-test-fix")}>
                Build → Shell Test → Review
              </button>
              <button type="button" onClick={() => applyPreset("blank")}>
                Blank 1-Step Workflow
              </button>
            </div>
          </Show>
        </div>
      </div>

      {/* Row 2: View Mode + Actions */}
      <div class="wf-toolbar">
        <div class="wf-mode-seg">
          <button
            type="button"
            class={`wf-mode-btn ${viewMode() === "visual" ? "active" : ""}`}
            onClick={() => {
              if (viewMode() === "dcf" && rawDcfDirty()) {
                setConfirmSwitchVisual(true);
                return;
              }
              setConfirmSwitchVisual(false);
              setViewMode("visual");
            }}
          >
            Visual Builder
          </button>
          <button
            type="button"
            class={`wf-mode-btn ${viewMode() === "dcf" ? "active" : ""}`}
            onClick={() => {
              setConfirmSwitchVisual(false);
              setConfirmVisualSaveOverDcf(false);
              if (!rawDcfDirty()) {
                setRawDcf(generatedDcf());
              }
              setViewMode("dcf");
            }}
          >
            .dcf Source{rawDcfDirty() ? " •" : ""}
          </button>
        </div>
        <div class="wf-toolbar-right">
          <Show when={originalFile() && props.onRunWorkflow}>
            <button
              type="button"
              class="mini-btn"
              onClick={() => {
                if (!confirmDiscardUnsaved("run the saved workflow")) return;
                props.onRunWorkflow?.(loadedWorkflowName() || wfName());
              }}
            >
              ▶ Run
            </button>
          </Show>
          <Show when={originalFile()}>
            <Show
              when={confirmDelete()}
              fallback={
                <button
                  type="button"
                  class="mini-btn danger"
                  disabled={deleting()}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete
                </button>
              }
            >
              <span style="display:inline-flex;align-items:center;gap:4px;">
                <button
                  type="button"
                  class="mini-btn"
                  style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                  disabled={deleting()}
                  onClick={() => void deleteCurrentWorkflow()}
                >
                  {deleting() ? "Deleting…" : `Confirm delete "${loadedWorkflowName() || wfName()}"?`}
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  disabled={deleting()}
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </span>
            </Show>
          </Show>
          <button
            type="button"
            class="ws-slim-save-btn wf-save-btn"
            disabled={saving()}
            title={
              viewMode() === "visual" && rawDcfDirty()
                ? "You have an unsaved .dcf source draft — click to choose which version to save"
                : undefined
            }
            onClick={() => void saveWorkflow()}
          >
            {saving() ? "Saving…" : isDirty() ? "Save workflow •" : "Save workflow"}
          </button>
        </div>
      </div>

      <Show when={confirmVisualSaveOverDcf()}>
        <div
          class="wf-status-banner err"
          style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"
        >
          <span style="flex:1;">
            You have unsaved manual edits preserved in <code>.dcf Source</code>. Saving from Visual Builder will overwrite that raw <code>.dcf</code> draft.
          </span>
          <button
            type="button"
            class="mini-btn primary"
            disabled={saving()}
            onClick={() => void saveWorkflow("dcf")}
          >
            Save .dcf draft instead
          </button>
          <button
            type="button"
            class="mini-btn danger"
            disabled={saving()}
            onClick={() => void saveWorkflow("visual")}
          >
            Overwrite with Visual Builder
          </button>
          <button
            type="button"
            class="mini-btn"
            onClick={() => setConfirmVisualSaveOverDcf(false)}
          >
            Cancel
          </button>
        </div>
      </Show>

      <Show when={confirmSwitchVisual()}>
        <div
          class="wf-status-banner err"
          style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"
        >
          <span style="flex:1;">
            You have unsaved manual edits in <code>.dcf Source</code>. Switching to Visual Builder does not parse raw .dcf edits (your .dcf draft will remain preserved and Save will confirm before overwriting it).
          </span>
          <button
            type="button"
            class="mini-btn"
            onClick={() => {
              setConfirmSwitchVisual(false);
              setViewMode("visual");
            }}
          >
            Switch &amp; keep .dcf draft
          </button>
          <button
            type="button"
            class="mini-btn"
            onClick={() => {
              setRawDcfDirty(false);
              setConfirmSwitchVisual(false);
              setConfirmVisualSaveOverDcf(false);
              setViewMode("visual");
            }}
          >
            Discard .dcf edits
          </button>
          <button
            type="button"
            class="mini-btn"
            onClick={() => setConfirmSwitchVisual(false)}
          >
            Stay in .dcf
          </button>
        </div>
      </Show>

      <Show when={status()}>
        {(st) => (
          <div class={`wf-status-banner ${st().ok ? "ok" : "err"}`}>{st().text}</div>
        )}
      </Show>

      {/* Live Visual Topological DAG Preview */}
      <Show when={steps().length > 0}>
        <div class="wf-dag-strip" aria-label="Workflow step graph">
          <For each={stages()} keyed={(s) => s.map((n) => n.uid).join(",")}>
            {(stage, sIdx) => (
              <>
                <Show when={sIdx() > 0}>
                  <span class="wf-dag-arrow">→</span>
                </Show>
                <div class="wf-dag-stage">
                  <For each={stage()} keyed={(n) => n.uid}>
                    {(node) => {
                      const active = () => selectedUid() === node().uid;
                      return (
                        <button
                          type="button"
                          class={`wf-dag-node kind-${node().kind} ${active() ? "active" : ""}`}
                          onClick={() => setSelectedUid(node().uid)}
                        >
                          <span class="wf-dag-glyph">
                            {node().kind === "shell" ? (
                              <IconTerminal size={11} />
                            ) : node().kind === "gate" ? (
                              <IconLock size={11} />
                            ) : (
                              <IconSparkles size={11} />
                            )}
                          </span>
                          <span class="wf-dag-title">{node().title || node().id}</span>
                          <Show when={node().kind === "agent" && node().provider}>
                            <span class="wf-dag-prov">{node().provider}</span>
                          </Show>
                          <Show when={node().approval && node().kind !== "gate"}>
                            <span class="wf-dag-lock" title="Pauses for approval">
                              <IconLock size={10} />
                            </span>
                          </Show>
                        </button>
                      );
                    }}
                  </For>
                </div>
              </>
            )}
          </For>
        </div>
      </Show>

      <Show
        when={viewMode() === "visual"}
        fallback={
          <div class="wf-dcf-wrap">
            <div class="settings-group-desc" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <span>
                Live generated <code>.dcf</code> file (automatically validated against{" "}
                <code>schemas/workflow.schema.dcf</code> on save).
              </span>
              <Show when={rawDcfDirty()}>
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => {
                    setRawDcf(generatedDcf());
                    setRawDcfDirty(false);
                  }}
                >
                  Regenerate from Visual
                </button>
              </Show>
            </div>
            <textarea
              class="settings-path-input wf-dcf-editor"
              rows={18}
              value={rawDcf()}
              onInput={(e) => {
                const val = e.currentTarget.value;
                setRawDcf(val);
                setRawDcfDirty(val !== generatedDcf());
                setConfirmVisualSaveOverDcf(false);
              }}
            />
          </div>
        }
      >
        {/* Workflow Metadata Row */}
        <div class="wf-meta-grid">
          <label class="ws-preset-field">
            <span>Workflow Name</span>
            <input
              class="ws-slim-input"
              type="text"
              placeholder="e.g. plan-build-review"
              value={wfName()}
              onInput={(e) => setWfName(e.currentTarget.value)}
            />
          </label>
          <label class="ws-preset-field" style="grid-column: span 2;">
            <span>Description</span>
            <input
              class="ws-slim-input"
              type="text"
              placeholder="What this multi-step pipeline does…"
              value={wfDesc()}
              onInput={(e) => setWfDesc(e.currentTarget.value)}
            />
          </label>
        </div>

        {/* Visual Step Builder Cards */}
        <div class="wf-steps-list">
          <For each={steps()} keyed={(s) => s.uid}>
            {(step, idx) => {
              const otherSteps = () => steps().filter((o) => o.uid !== step().uid);
              const isSelected = () => selectedUid() === step().uid;
              return (
                <div
                  class={`wf-step-card ${isSelected() ? "selected" : ""}`}
                  onMouseDown={() => setSelectedUid(step().uid)}
                >
                  <div class="wf-step-head">
                    <span class="wf-step-num">#{idx() + 1}</span>
                    <div class="wf-kind-seg">
                      {(["agent", "shell", "gate"] as const).map((k) => (
                        <button
                          type="button"
                          class={`wf-kind-btn ${step().kind === k ? "active" : ""}`}
                          onClick={() =>
                            updateStep(step().uid, {
                              kind: k,
                              approval: k === "gate" ? true : step().approval,
                              provider: k === "agent" ? step().provider || primaryProv() : "",
                            })
                          }
                        >
                          {k === "agent" ? "Agent" : k === "shell" ? "Shell" : "Gate"}
                        </button>
                      ))}
                    </div>
                    <input
                      class="ws-slim-input wf-step-title-in"
                      type="text"
                      placeholder="Step title"
                      value={step().title}
                      onInput={(e) => updateStep(step().uid, { title: e.currentTarget.value })}
                    />
                    <input
                      class="ws-slim-input wf-step-id-in"
                      type="text"
                      title="Step ID (used in {{steps.<id>.output}})"
                      placeholder="step_id"
                      value={step().id}
                      onChange={(e) => renameStepId(step().uid, e.currentTarget.value)}
                    />
                    <div class="wf-step-acts">
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={idx() === 0}
                        title="Move up"
                        onClick={() => moveStep(step().uid, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={idx() === steps().length - 1}
                        title="Move down"
                        onClick={() => moveStep(step().uid, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        class="conn-del-btn"
                        title="Remove step"
                        onClick={() => removeStep(step().uid)}
                      >
                        ×
                      </button>
                    </div>
                  </div>

                  {/* Provider / Model / Approval / Retries Row */}
                  <div class="wf-step-opts">
                    <Show when={step().kind === "agent"}>
                      <label class="wf-inline-field">
                        <span>Provider</span>
                        <select
                          class="ws-slim-select"
                          value={step().provider || primaryProv()}
                          onChange={(e) => updateStep(step().uid, { provider: e.currentTarget.value })}
                        >
                          <For each={props.providers} keyed={(p) => p.id}>
                            {(p) => (
                              <option value={p().id}>
                                {p().label || p().id}
                                {p().available ? "" : " (unavailable)"}
                              </option>
                            )}
                          </For>
                        </select>
                      </label>
                      <label class="wf-inline-field">
                        <span>Model (optional)</span>
                        <input
                          class="ws-slim-input"
                          style="width:150px;"
                          type="text"
                          placeholder="Default"
                          value={step().model}
                          onInput={(e) => updateStep(step().uid, { model: e.currentTarget.value })}
                        />
                      </label>
                    </Show>

                    <button
                      type="button"
                      class={`wf-approval-toggle ${step().approval ? "active" : ""}`}
                      title="Pause workflow and ask for explicit approval before running this step"
                      onClick={() => updateStep(step().uid, { approval: !step().approval })}
                    >
                      <span style="display:inline-flex;align-items:center;gap:5px;">
                        <Show when={step().approval}>
                          <IconLock size={11} />
                        </Show>
                        <span>{step().approval ? "Approval gate: On" : "Approval gate: Off"}</span>
                      </span>
                    </button>

                    <label class="wf-inline-field">
                      <span>Retries</span>
                      <select
                        class="ws-slim-select"
                        value={String(step().retry)}
                        onChange={(e) =>
                          updateStep(step().uid, { retry: Number(e.currentTarget.value) || 0 })
                        }
                      >
                        <option value="0">0</option>
                        <option value="1">1</option>
                        <option value="2">2</option>
                        <option value="3">3</option>
                      </select>
                    </label>
                  </div>

                  {/* Dependencies (`needs`) */}
                  <Show when={otherSteps().length > 0}>
                    <div class="wf-needs-row">
                      <span class="wf-needs-lbl">Runs after:</span>
                      <For each={otherSteps()} keyed={(o) => o.uid}>
                        {(other) => {
                          const on = () => step().needs.includes(other().id);
                          return (
                            <button
                              type="button"
                              class={`wf-need-chip ${on() ? "active" : ""}`}
                              onClick={() => toggleNeed(step().uid, other().id)}
                            >
                              {on() ? "✓ " : "+ "}
                              {other().title || other().id}
                            </button>
                          );
                        }}
                      </For>
                      <Show when={step().needs.length === 0}>
                        <span class="wf-parallel-hint">Starts immediately (runs in parallel)</span>
                      </Show>
                    </div>
                  </Show>

                  {/* Body: Prompt Template or Shell Command */}
                  <Show
                    when={step().kind === "shell"}
                    fallback={
                      <Show when={step().kind === "agent"}>
                        <div class="wf-prompt-wrap">
                          <div class="wf-var-chips">
                            <span class="wf-needs-lbl">Insert:</span>
                            <button
                              type="button"
                              class="wf-var-chip"
                              onClick={() =>
                                updateStep(step().uid, {
                                  prompt: `${step().prompt}${step().prompt ? " " : ""}{{input}}`,
                                })
                              }
                            >
                              {"{{input}}"}
                            </button>
                            <For each={step().needs} keyed={(d) => d}>
                              {(dep) => (
                                <button
                                  type="button"
                                  class="wf-var-chip"
                                  onClick={() =>
                                    updateStep(step().uid, {
                                      prompt: `${step().prompt}${step().prompt ? "\n" : ""}{{steps.${dep()}.output}}`,
                                    })
                                  }
                                >
                                  {`{{steps.${dep()}.output}}`}
                                </button>
                              )}
                            </For>
                          </div>
                          <textarea
                            class="settings-path-input wf-prompt-ta"
                            rows={3}
                            placeholder="Prompt for this agent step… Use {{input}} for the user request."
                            value={step().prompt}
                            onInput={(e) => updateStep(step().uid, { prompt: e.currentTarget.value })}
                          />
                        </div>
                      </Show>
                    }
                  >
                    <label class="ws-preset-field">
                      <span>Shell Command (runs via sh -c)</span>
                      <input
                        class="ws-slim-input"
                        style="font-family:var(--mono);"
                        type="text"
                        placeholder="e.g. deck run test"
                        value={step().command}
                        onInput={(e) => updateStep(step().uid, { command: e.currentTarget.value })}
                      />
                    </label>
                  </Show>
                </div>
              );
            }}
          </For>

          <div class="wf-add-row">
            <button type="button" class="mini-btn" onClick={() => addStep("agent")}>
              + Add Agent Step
            </button>
            <button type="button" class="mini-btn" onClick={() => addStep("shell")}>
              + Add Shell Check
            </button>
            <button type="button" class="mini-btn" onClick={() => addStep("gate")}>
              + Add Approval Gate
            </button>
          </div>
        </div>
      </Show>
    </div>
  );
}
