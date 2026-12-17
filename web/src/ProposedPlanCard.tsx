import { Show, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconCheck, IconChevronsDownUp, IconChevronsUpDown, IconCopy, IconDownload, IconFileCode, IconPlay } from "./icons";
import { RichText } from "./markdown";

export interface ExtractedProposedPlan {
  title: string;
  content: string;
  before: string;
  after: string;
  lineCount: number;
  charCount: number;
}

function extractHeadingFromPlan(content: string): string {
  const lines = content.split("\n");
  for (const line of lines) {
    const m = line.trim().match(/^#{1,3}\s+(.+)$/);
    if (m && m[1].trim()) {
      return m[1].trim().replace(/\*+/g, "");
    }
  }
  return "Proposed Plan";
}

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "proposed-plan";
}

/**
 * Extracts a structured proposed plan from assistant markdown.
 * Recognizes <proposed_plan>...</proposed_plan>, ```proposed-plan / ```duet-plan fences,
 * and top-level "# Proposed Plan" / "# Implementation Plan" documents with structured steps.
 */
export function extractProposedPlan(markdown: string): ExtractedProposedPlan | null {
  if (!markdown || !markdown.trim()) return null;

  // 1. Explicit <proposed_plan>...</proposed_plan> tags
  const xmlMatch = markdown.match(/<proposed_plan>([\s\S]*?)<\/proposed_plan>/i);
  if (xmlMatch && xmlMatch[1].trim()) {
    const content = xmlMatch[1].trim();
    const idx = xmlMatch.index ?? 0;
    const before = markdown.slice(0, idx).trim();
    const after = markdown.slice(idx + xmlMatch[0].length).trim();
    return {
      title: extractHeadingFromPlan(content),
      content,
      before,
      after,
      lineCount: content.split("\n").length,
      charCount: content.length,
    };
  }

  // 2. Fenced ```proposed-plan or ```duet-plan block
  const fenceMatch = markdown.match(/```(?:proposed-plan|duet-plan)\s*\n([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1].trim()) {
    const content = fenceMatch[1].trim();
    const idx = fenceMatch.index ?? 0;
    const before = markdown.slice(0, idx).trim();
    const after = markdown.slice(idx + fenceMatch[0].length).trim();
    return {
      title: extractHeadingFromPlan(content),
      content,
      before,
      after,
      lineCount: content.split("\n").length,
      charCount: content.length,
    };
  }

  // 3. Explicit top-level plan heading with numbered or checklist steps
  const headingMatch = markdown.match(
    /(?:^|\n)(#{1,2}\s+(?:(?:Proposed|Implementation|Execution|Migration|Refactor)\s+Plan|Plan\s*:\s*[^\n]+)\b[^\n]*)/i,
  );
  if (headingMatch && headingMatch.index !== undefined) {
    const startIdx = headingMatch.index + (headingMatch[0].startsWith("\n") ? 1 : 0);
    const content = markdown.slice(startIdx).trim();
    const hasSteps = /(?:^|\n)\s*(?:\d+\.|[-*]\s+\[[ xX]\])\s+/m.test(content);
    if (hasSteps && content.length >= 120) {
      const before = markdown.slice(0, startIdx).trim();
      return {
        title: extractHeadingFromPlan(content),
        content,
        before,
        after: "",
        lineCount: content.split("\n").length,
        charCount: content.length,
      };
    }
  }

  return null;
}

export interface ProposedPlanCardProps {
  markdown: string;
  title?: string;
  runId?: string;
  defaultPath?: string;
  onImplement?: (markdown: string) => void;
  onSaved?: (path: string) => void;
  onError?: (msg: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
}

export function ProposedPlanCard(props: ProposedPlanCardProps) {
  const [expanded, setExpanded] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const [saveOpen, setSaveOpen] = createSignal(false);
  const [savePath, setSavePath] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [savedPath, setSavedPath] = createSignal("");
  const [saveErr, setSaveErr] = createSignal("");

  const heading = createMemo(() => props.title?.trim() || extractHeadingFromPlan(props.markdown));
  const lineCount = createMemo(() => (props.markdown ? props.markdown.split("\n").length : 0));
  const charCount = createMemo(() => props.markdown.length);
  const shouldAutoCollapse = createMemo(() => lineCount() > 20 || charCount() > 900);
  const isCollapsed = () => shouldAutoCollapse() && !expanded();

  const resolvedDefaultPath = () =>
    props.defaultPath?.trim() || `plans/${slugifyTitle(heading())}.md`;

  const copyPlan = () => {
    void navigator.clipboard?.writeText(props.markdown).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  const downloadPlan = () => {
    const blob = new Blob([props.markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slugifyTitle(heading())}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const openSavePrompt = () => {
    if (!savePath()) setSavePath(resolvedDefaultPath());
    setSaveErr("");
    setSaveOpen((v) => !v);
  };

  const submitSaveToWorkspace = async () => {
    const targetPath = (savePath().trim() || resolvedDefaultPath()).trim();
    if (!targetPath || saving()) return;
    if (!props.runId) {
      const msg = "No active run ID available to save plan.";
      setSaveErr(msg);
      props.onError?.(msg);
      return;
    }
    setSaving(true);
    setSaveErr("");
    try {
      const res = await api.savePlanToFile(props.runId, targetPath, props.markdown);
      if (res.ok) {
        setSavedPath(targetPath);
        setSaveOpen(false);
        props.onSaved?.(targetPath);
      } else {
        const msg = "Could not save plan to workspace.";
        setSaveErr(msg);
        props.onError?.(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save plan file";
      setSaveErr(msg);
      props.onError?.(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      class="proposed-plan-card"
      style="margin:10px 0;border:1px solid var(--border-strong);border-radius:11px;background:var(--surface-elevated);overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,0.22);"
    >
      {/* Header */}
      <div
        style="display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid var(--border);background:var(--surface-2);flex-wrap:wrap;"
      >
        <span
          style="display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;padding:2px 7px;border-radius:5px;background:rgba(165,180,252,0.16);color:var(--accent-indigo);border:1px solid rgba(165,180,252,0.3);"
        >
          <IconFileCode size={11} />
          Plan
        </span>

        <span
          style="font-size:13px;font-weight:600;color:var(--text);flex:1;min-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
          title={heading()}
        >
          {heading()}
        </span>

        <span
          style="font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(52,211,153,0.14);color:var(--ok);border:1px solid rgba(52,211,153,0.28);flex-shrink:0;"
        >
          Plan Ready
        </span>

        <span style="font-size:11px;color:var(--text-muted);flex-shrink:0;">
          {lineCount()} lines
        </span>
      </div>

      {/* Body with auto-collapse & bottom fade */}
      <div
        style={`position:relative;padding:12px 14px;${
          isCollapsed() ? "max-height:300px;overflow:hidden;" : ""
        }`}
      >
        <RichText
          text={props.markdown}
          onOpenFile={props.onOpenFile}
          showSourceToggle={false}
        />
        <Show when={isCollapsed()}>
          <div
            style="position:absolute;left:0;right:0;bottom:0;height:84px;background:linear-gradient(to bottom, rgba(21,22,25,0), var(--surface-elevated) 82%);display:flex;align-items:flex-end;justify-content:center;padding-bottom:10px;pointer-events:none;"
          >
            <button
              type="button"
              class="mini-btn"
              style="pointer-events:auto;display:inline-flex;align-items:center;gap:5px;background:var(--surface);border:1px solid var(--border-strong);padding:4px 11px;border-radius:999px;font-size:11.5px;color:var(--text);"
              onClick={() => setExpanded(true)}
            >
              <IconChevronsUpDown size={11} />
              <span>Expand plan ({lineCount()} lines)</span>
            </button>
          </div>
        </Show>
      </div>

      {/* Inline Save-to-workspace path prompt */}
      <Show when={saveOpen()}>
        <div
          style="padding:8px 12px;border-top:1px solid var(--border);background:var(--surface);display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;"
        >
          <span style="font-size:11px;color:var(--text-muted);">Workspace path:</span>
          <input
            type="text"
            value={savePath()}
            onInput={(e) => setSavePath(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitSaveToWorkspace();
              } else if (e.key === "Escape") {
                setSaveOpen(false);
              }
            }}
            placeholder={resolvedDefaultPath()}
            style="flex:1;min-width:160px;background:var(--canvas);border:1px solid var(--border-strong);border-radius:6px;padding:4px 8px;font-family:var(--mono);font-size:11.5px;color:var(--text);"
          />
          <button
            type="button"
            class="mini-btn active"
            disabled={saving()}
            onClick={() => void submitSaveToWorkspace()}
          >
            {saving() ? "Saving…" : "Save"}
          </button>
          <button type="button" class="mini-btn" onClick={() => setSaveOpen(false)}>
            Cancel
          </button>
          <Show when={saveErr()}>
            <span style="width:100%;font-size:11px;color:var(--err);">{saveErr()}</span>
          </Show>
        </div>
      </Show>

      {/* Footer actions */}
      <div
        style="display:flex;align-items:center;gap:6px;padding:8px 12px;border-top:1px solid var(--border);background:var(--surface-2);flex-wrap:wrap;"
      >
        <Show when={shouldAutoCollapse()}>
          <button
            type="button"
            class="mini-btn"
            style="display:inline-flex;align-items:center;gap:4px;"
            onClick={() => setExpanded((v) => !v)}
          >
            <Show when={expanded()} fallback={<IconChevronsUpDown size={11} />}>
              <IconChevronsDownUp size={11} />
            </Show>
            <span>{expanded() ? "Collapse plan" : "Expand plan"}</span>
          </button>
        </Show>

        <button
          type="button"
          class="mini-btn"
          style="display:inline-flex;align-items:center;gap:4px;"
          onClick={copyPlan}
        >
          <Show when={copied()} fallback={<IconCopy size={11} />}>
            <IconCheck size={11} />
          </Show>
          <span>{copied() ? "Copied" : "Copy"}</span>
        </button>

        <button
          type="button"
          class="mini-btn"
          style="display:inline-flex;align-items:center;gap:4px;"
          onClick={downloadPlan}
        >
          <IconDownload size={11} />
          <span>Download .md</span>
        </button>

        <Show when={props.runId}>
          <button
            type="button"
            class={`mini-btn ${saveOpen() ? "active" : ""}`}
            onClick={openSavePrompt}
          >
            Save to workspace
          </button>
        </Show>

        <Show when={savedPath()}>
          <span style="font-size:11px;color:var(--ok);">
            Saved: <code>{savedPath()}</code>
          </span>
        </Show>

        <span class="spacer" />

        <Show when={props.onImplement}>
          <button
            type="button"
            class="mini-btn active"
            style="display:inline-flex;align-items:center;gap:5px;background:var(--accent-soft);border-color:var(--focus-border);color:var(--accent);font-weight:600;"
            onClick={() => props.onImplement?.(props.markdown)}
          >
            <IconPlay size={11} />
            <span>Implement plan</span>
          </button>
        </Show>
      </div>
    </div>
  );
}
