import { isToolApprovalPrompt } from "./activity";
import type { RunPromptRecord, StepRecord } from "./types";

export type PromptQuestionType =
  | "single"
  | "multi"
  | "confirm"
  | "text"
  | "textarea"
  | "secret"
  | "number";

export interface PromptOption {
  value: string;
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface PromptQuestion {
  id: string;
  type: PromptQuestionType;
  header?: string;
  question: string;
  description?: string;
  options?: PromptOption[];
  allowOther?: boolean;
  placeholder?: string;
  defaultValue?: string | number | boolean | string[];
  min?: number;
  max?: number;
  step?: number;
  yesLabel?: string;
  noLabel?: string;
  required?: boolean;
}

export interface PromptSpec {
  title?: string;
  description?: string;
  is_secret?: boolean;
  questions: PromptQuestion[];
}

export interface CompactAnswerSummary {
  label: string;
  tone: "answered" | "denied" | "dismissed";
}

export interface PartitionedPrompts {
  promptsByStep: Record<string, RunPromptRecord[]>;
  orphanPrompts: RunPromptRecord[];
  approvalsByStep: Record<string, RunPromptRecord[]>;
  orphanApprovals: RunPromptRecord[];
}

export function isPromptPending(p: Pick<RunPromptRecord, "status">): boolean {
  return !p.status || p.status === "pending";
}

function normalizeOption(raw: unknown): PromptOption | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const rec = /^\(recommended\)\s*/i.test(trimmed);
    const label = rec ? trimmed.replace(/^\(recommended\)\s*/i, "").trim() : trimmed;
    return { value: label, label, recommended: rec };
  }
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    const rawLabel = String(o.label ?? o.title ?? o.value ?? "").trim();
    if (!rawLabel) return null;
    const rec = Boolean(o.recommended) || /^\(recommended\)\s*/i.test(rawLabel);
    const label = rec ? rawLabel.replace(/^\(recommended\)\s*/i, "").trim() : rawLabel;
    const value = String(o.value ?? label).trim() || label;
    const rawDesc = o.description ? String(o.description).trim() : "";
    const cleanDesc = rawDesc.replace(/^\(recommended\)\s*/i, "").trim();
    const description =
      rawDesc && rawDesc !== rawLabel && rawDesc !== label && cleanDesc !== label
        ? rawDesc
        : undefined;
    return { value, label, description, recommended: rec };
  }
  return null;
}

function normalizeType(raw: Record<string, unknown>, hasOptions: boolean): PromptQuestionType {
  const t = String(raw.type ?? "").toLowerCase().trim();
  if (
    t === "multi" ||
    t === "multiselect" ||
    t === "multi_select" ||
    t === "checkbox" ||
    raw.is_multi_select === true ||
    raw.multiSelect === true
  ) {
    return "multi";
  }
  if (t === "single" || t === "select" || t === "radio" || t === "choice") return "single";
  if (t === "confirm" || t === "boolean" || t === "yesno" || t === "yes_no") return "confirm";
  if (t === "textarea" || t === "multiline" || t === "long_text") return "textarea";
  if (
    t === "secret" ||
    t === "password" ||
    t === "token" ||
    raw.is_secret === true ||
    raw.secret === true
  ) {
    return "secret";
  }
  if (t === "number" || t === "range" || t === "slider" || t === "int" || t === "float") {
    return "number";
  }
  if (t === "text" || t === "input" || t === "string") return "text";
  return hasOptions ? "single" : "text";
}

export function parsePromptSpec(rawJson: string, fallbackTitle?: string): PromptSpec | null {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown> | unknown[];
    if (!parsed || typeof parsed !== "object") return null;

    let rawQuestions: unknown[] = [];
    let title = fallbackTitle;
    let description = "";
    let isSecret = false;

    if (Array.isArray(parsed)) {
      rawQuestions = parsed;
    } else {
      if (typeof parsed.title === "string" && parsed.title.trim()) title = parsed.title.trim();
      if (typeof parsed.description === "string" && parsed.description.trim()) {
        description = parsed.description.trim();
      }
      if (parsed.is_secret === true || parsed.secret === true) isSecret = true;
      if (Array.isArray(parsed.questions)) {
        rawQuestions = parsed.questions;
      } else if (
        typeof parsed.question === "string" ||
        typeof parsed.prompt === "string" ||
        typeof parsed.label === "string"
      ) {
        rawQuestions = [parsed];
      }
    }

    const questions: PromptQuestion[] = [];
    rawQuestions.forEach((item, idx) => {
      if (!item || typeof item !== "object") return;
      const q = item as Record<string, unknown>;
      const qText = String(q.question ?? q.prompt ?? q.label ?? "").trim();
      if (!qText) return;
      const opts = Array.isArray(q.options)
        ? q.options.map(normalizeOption).filter((x): x is PromptOption => x !== null)
        : [];
      const type = normalizeType(q, opts.length > 0);
      if (type === "secret") isSecret = true;
      questions.push({
        id: String(q.id ?? `q${idx + 1}`),
        type,
        header: q.header ? String(q.header).trim() : undefined,
        question: qText,
        description: q.description ? String(q.description).trim() : undefined,
        options: opts.length > 0 ? opts : undefined,
        allowOther:
          q.allowOther !== false &&
          q.allow_other !== false &&
          (type === "single" || type === "multi"),
        placeholder: q.placeholder ? String(q.placeholder) : undefined,
        defaultValue: q.defaultValue as PromptQuestion["defaultValue"],
        min: typeof q.min === "number" ? q.min : undefined,
        max: typeof q.max === "number" ? q.max : undefined,
        step: typeof q.step === "number" ? q.step : undefined,
        yesLabel: q.yesLabel ? String(q.yesLabel) : undefined,
        noLabel: q.noLabel ? String(q.noLabel) : undefined,
        required: q.required === true,
      });
    });

    if (questions.length === 0) return null;
    return { title, description, is_secret: isSecret, questions };
  } catch {
    return null;
  }
}

export function parsePromptResponseAnswers(responseJson?: string): Record<string, unknown> {
  if (!responseJson) return {};
  try {
    const parsed = JSON.parse(responseJson) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      if (parsed.answers && typeof parsed.answers === "object" && !Array.isArray(parsed.answers)) {
        return parsed.answers as Record<string, unknown>;
      }
      return parsed;
    }
  } catch {
    // ignore malformed JSON
  }
  return {};
}

export function lookupPromptAnswerValue(
  q: PromptQuestion,
  answers: Record<string, unknown>,
  totalQuestions?: number,
): unknown {
  if (Object.prototype.hasOwnProperty.call(answers, q.id) && answers[q.id] !== undefined) {
    return answers[q.id];
  }
  if (Object.prototype.hasOwnProperty.call(answers, q.question) && answers[q.question] !== undefined) {
    return answers[q.question];
  }
  if (q.header && Object.prototype.hasOwnProperty.call(answers, q.header) && answers[q.header] !== undefined) {
    return answers[q.header];
  }
  if (totalQuestions === 1) {
    const valueKeys = Object.keys(answers).filter(
      (k) => !k.endsWith("_note") && k !== "redacted" && answers[k] !== undefined,
    );
    if (valueKeys.length === 1) {
      return answers[valueKeys[0]];
    }
  }
  return undefined;
}

function unwrapStructuredAnswer(val: unknown): unknown {
  if (!val || typeof val !== "object" || Array.isArray(val)) return val;
  const o = val as Record<string, unknown>;
  if (Array.isArray(o.answers)) return o.answers;
  if (typeof o.customAnswer === "string" && o.customAnswer.trim()) return o.customAnswer.trim();
  if (typeof o.selectedOptionLabel === "string" && o.selectedOptionLabel.trim()) {
    return o.selectedOptionLabel.trim();
  }
  if (typeof o.label === "string" && o.label.trim()) return o.label.trim();
  if (o.value !== undefined) return o.value;
  if (typeof o.text === "string" && o.text.trim()) return o.text.trim();
  return val;
}

export function resolveAnswerDisplay(
  q: PromptQuestion,
  val: unknown,
  note?: unknown,
): string {
  const unwrapped = unwrapStructuredAnswer(val);
  if (unwrapped === undefined || unwrapped === null || unwrapped === "") return "—";
  const lookup = (v: string): string => {
    const clean = v.replace(/^\(recommended\)\s*/i, "").trim();
    if (!q.options || q.options.length === 0) return clean || v;
    const hit = q.options.find(
      (o) => o.value === v || o.label === v || o.value === clean || o.label === clean,
    );
    return hit ? hit.label : clean || v;
  };
  let base: string;
  if (Array.isArray(unwrapped)) {
    const parts = unwrapped
      .map((item) => {
        const inner = unwrapStructuredAnswer(item);
        return inner === undefined || inner === null ? "" : lookup(String(inner));
      })
      .filter(Boolean);
    base = parts.join(", ") || "—";
  } else if (typeof unwrapped === "boolean") {
    base = unwrapped ? q.yesLabel || "Yes" : q.noLabel || "No";
  } else if (typeof unwrapped === "object") {
    try {
      base = JSON.stringify(unwrapped);
    } catch {
      base = "—";
    }
  } else {
    base = lookup(String(unwrapped));
  }
  const noteStr = typeof note === "string" ? note.trim() : "";
  if (noteStr && base !== "—") {
    return `${base} — ${noteStr}`;
  }
  return base;
}

export function formatAnswersMarkdown(
  questions: PromptQuestion[],
  answers: Record<string, unknown>,
  isSecret: boolean,
): string {
  if (isSecret) return "[Secret submitted securely]";
  const lines: string[] = [];
  for (const q of questions) {
    if (q.type === "secret") continue;
    const val = lookupPromptAnswerValue(q, answers, questions.length);
    if (val === undefined || val === "" || (Array.isArray(val) && val.length === 0)) continue;
    const disp = resolveAnswerDisplay(q, val, answers[`${q.id}_note`]);
    if (disp === "—") continue;
    lines.push(`- **${q.header || q.question}**: ${disp}`);
  }
  return lines.join("\n") || "Confirmed.";
}

export function buildCompactAnswerSummary(
  spec: PromptSpec | null,
  status: string,
  answers: Record<string, unknown>,
  isSecret: boolean,
): CompactAnswerSummary {
  if (status === "dismissed") {
    return { label: "Skipped", tone: "dismissed" };
  }
  if (isSecret) {
    return { label: "Delivered", tone: "answered" };
  }
  const qs = spec?.questions ?? [];
  let label = "Answered";
  if (qs.length === 1) {
    const q = qs[0];
    const val = resolveAnswerDisplay(
      q,
      lookupPromptAnswerValue(q, answers, 1),
      answers[`${q.id}_note`],
    );
    if (val && val !== "—") {
      label = val.length > 44 ? `${val.slice(0, 41)}…` : val;
    }
  } else if (qs.length > 1) {
    const parts = qs
      .filter((q) => q.type !== "secret")
      .map((q) =>
        resolveAnswerDisplay(
          q,
          lookupPromptAnswerValue(q, answers, qs.length),
          answers[`${q.id}_note`],
        ),
      )
      .filter((v) => v && v !== "—");
    if (parts.length > 0) {
      const joined = parts.join(" · ");
      label = joined.length > 48 ? `${joined.slice(0, 45)}…` : joined;
    }
  } else {
    const fallbackVals = Object.entries(answers)
      .filter(([k, v]) => k !== "redacted" && !k.endsWith("_note") && v !== undefined && v !== null && v !== "")
      .map(([, v]) => (Array.isArray(v) ? v.map(String).join(", ") : String(v)));
    if (fallbackVals.length > 0) {
      const joined = fallbackVals.join(" · ");
      label = joined.length > 48 ? `${joined.slice(0, 45)}…` : joined;
    }
  }
  const low = label.toLowerCase();
  const tone: CompactAnswerSummary["tone"] =
    low === "deny" || low === "denied" || low === "no" ? "denied" : "answered";
  return { label, tone };
}

export function promptTypeBadgeLabel(t: PromptQuestionType): string {
  switch (t) {
    case "single":
      return "Select one";
    case "multi":
      return "Select any";
    case "confirm":
      return "Confirm";
    case "textarea":
      return "Long text";
    case "secret":
      return "Secret";
    case "number":
      return "Number";
    default:
      return "Input";
  }
}

/**
 * Partition resolved (answered/dismissed) prompts into per-step non-tool prompts
 * and per-step tool approval prompts, matching each prompt to its owning step.
 * When `hasEarlierSteps` is true (tail-windowed history), prompts explicitly pinned
 * to an unloaded earlier `step_id` are omitted rather than mis-attached to the latest turn.
 */
export function partitionResolvedPromptsByStep(
  prompts: readonly RunPromptRecord[] | undefined,
  steps: ReadonlyArray<Pick<StepRecord, "step_id" | "started_at" | "finished_at">>,
  opts?: { hasEarlierSteps?: boolean },
): PartitionedPrompts {
  const promptsByStep: Record<string, RunPromptRecord[]> = {};
  const orphanPrompts: RunPromptRecord[] = [];
  const approvalsByStep: Record<string, RunPromptRecord[]> = {};
  const orphanApprovals: RunPromptRecord[] = [];

  const resolved = (prompts ?? []).filter((p) => !isPromptPending(p));
  if (resolved.length === 0) {
    return { promptsByStep, orphanPrompts, approvalsByStep, orphanApprovals };
  }

  const stepIds = new Set(steps.map((s) => s.step_id));
  const earliestVisibleStart = steps.length > 0 ? steps[0].started_at || 0 : 0;

  const resolveStepId = (p: RunPromptRecord): string | null | "unloaded" => {
    if (p.step_id) {
      if (stepIds.has(p.step_id)) return p.step_id;
      if (opts?.hasEarlierSteps) return "unloaded";
    }
    if (steps.length === 0) return null;
    const ts = p.created_at || p.answered_at || 0;
    if (ts > 0) {
      if (opts?.hasEarlierSteps && earliestVisibleStart > 0 && ts < earliestVisibleStart - 2000) {
        return "unloaded";
      }
      for (let i = steps.length - 1; i >= 0; i--) {
        const s = steps[i];
        const start = s.started_at || 0;
        const end = s.finished_at || Number.MAX_SAFE_INTEGER;
        if (start > 0 && ts >= start - 2000 && ts <= end + 2000) {
          return s.step_id;
        }
      }
      for (let i = steps.length - 1; i >= 0; i--) {
        const start = steps[i].started_at || 0;
        if (start > 0 && start <= ts) {
          return steps[i].step_id;
        }
      }
    }
    return steps[steps.length - 1].step_id;
  };

  for (const p of resolved) {
    const target = resolveStepId(p);
    if (target === "unloaded") continue;
    if (isToolApprovalPrompt(p)) {
      if (target) {
        if (!approvalsByStep[target]) approvalsByStep[target] = [];
        approvalsByStep[target].push(p);
      } else {
        orphanApprovals.push(p);
      }
    } else if (target) {
      if (!promptsByStep[target]) promptsByStep[target] = [];
      promptsByStep[target].push(p);
    } else {
      orphanPrompts.push(p);
    }
  }

  return { promptsByStep, orphanPrompts, approvalsByStep, orphanApprovals };
}
