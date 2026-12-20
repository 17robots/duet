import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconAlertTriangle, IconLock } from "./icons";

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

export interface PromptInputCardProps {
  title?: string;
  description?: string;
  specJson: string;
  status?: "pending" | "answered" | "dismissed" | string;
  responseJson?: string;
  isSecret?: boolean;
  inlineMode?: boolean;
  docked?: boolean;
  approveHotkeyLabel?: string;
  sourceBadge?: string;
  submitLabel?: string;
  helperNote?: string;
  onSubmit: (answers: Record<string, unknown>, formattedText: string) => void | Promise<void>;
  onDismiss?: () => void | Promise<void>;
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
  if (t === "multi" || t === "multiselect" || t === "multi_select" || t === "checkbox" || raw.is_multi_select === true || raw.multiSelect === true) {
    return "multi";
  }
  if (t === "single" || t === "select" || t === "radio" || t === "choice") return "single";
  if (t === "confirm" || t === "boolean" || t === "yesno" || t === "yes_no") return "confirm";
  if (t === "textarea" || t === "multiline" || t === "long_text") return "textarea";
  if (t === "secret" || t === "password" || t === "token" || raw.is_secret === true || raw.secret === true) {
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
      } else if (typeof parsed.question === "string" || typeof parsed.prompt === "string") {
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
        allowOther: q.allowOther !== false && q.allow_other !== false && (type === "single" || type === "multi"),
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

function resolveAnswerDisplay(q: PromptQuestion, val: unknown): string {
  if (val === undefined || val === null || val === "") return "—";
  const lookup = (v: string): string => {
    if (!q.options || q.options.length === 0) return v;
    const hit = q.options.find((o) => o.value === v || o.label === v);
    return hit ? hit.label : v;
  };
  if (Array.isArray(val)) {
    return val.map((item) => lookup(String(item))).join(", ") || "—";
  }
  if (typeof val === "boolean") {
    return val ? q.yesLabel || "Yes" : q.noLabel || "No";
  }
  return lookup(String(val));
}

function formatAnswersMarkdown(questions: PromptQuestion[], answers: Record<string, unknown>, isSecret: boolean): string {
  if (isSecret) return "[Secret submitted securely]";
  const lines: string[] = [];
  for (const q of questions) {
    const val = answers[q.id];
    if (val === undefined || val === "" || (Array.isArray(val) && val.length === 0)) continue;
    const disp = resolveAnswerDisplay(q, val);
    lines.push(`- **${q.header || q.question}**: ${disp}`);
  }
  return lines.join("\n") || "Confirmed.";
}

function typeBadgeLabel(t: PromptQuestionType): string {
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

export function PromptInputCard(props: PromptInputCardProps) {
  const spec = createMemo(() => parsePromptSpec(props.specJson, props.title));
  const [stepIdx, setStepIdx] = createSignal(0);
  const [answers, setAnswers] = createSignal<Record<string, unknown>>({});
  const [otherActive, setOtherActive] = createSignal<Record<string, boolean>>({});
  const [otherText, setOtherText] = createSignal<Record<string, string>>({});
  const [confirmNote, setConfirmNote] = createSignal<Record<string, string>>({});
  const [revealSecret, setRevealSecret] = createSignal<Record<string, boolean>>({});
  const [submitting, setSubmitting] = createSignal(false);
  const [localDone, setLocalDone] = createSignal<"pending" | "answered" | "dismissed">("pending");
  const [localAnswers, setLocalAnswers] = createSignal<Record<string, unknown> | null>(null);
  const [answeredExpanded, setAnsweredExpanded] = createSignal(false);

  // Reset local form state and initialize defaults whenever specJson changes
  createEffect(
    () => props.specJson,
    () => {
      const s = spec();
      setStepIdx(0);
      setLocalDone("pending");
      setLocalAnswers(null);
      setRevealSecret({});
      setOtherActive({});
      setOtherText({});
      setConfirmNote({});
      setAnsweredExpanded(false);
      if (!s) {
        setAnswers({});
        return;
      }
      const init: Record<string, unknown> = {};
      for (const q of s.questions) {
        if (q.defaultValue !== undefined) {
          init[q.id] = q.defaultValue;
        } else if (q.type === "number") {
          init[q.id] = q.min ?? 0;
        } else if (q.type === "multi") {
          init[q.id] = [];
        }
      }
      setAnswers(init);
    },
  );

  const effectiveStatus = createMemo(() => {
    if (props.status && props.status !== "pending") return props.status;
    return localDone();
  });

  const resolvedAnswers = createMemo<Record<string, unknown>>(() => {
    if (localAnswers()) return localAnswers()!;
    if (props.responseJson) {
      try {
        const parsed = JSON.parse(props.responseJson) as Record<string, unknown>;
        if (parsed && typeof parsed === "object") {
          if (parsed.answers && typeof parsed.answers === "object") {
            return parsed.answers as Record<string, unknown>;
          }
          return parsed;
        }
      } catch {
        // ignore
      }
    }
    return {};
  });

  const questions = () => spec()?.questions ?? [];
  const currentQ = () => questions()[Math.min(stepIdx(), Math.max(0, questions().length - 1))];
  const isSecretCard = () => Boolean(props.isSecret || spec()?.is_secret);
  const rawTitle = () => (props.title || spec()?.title || "").replace(/^⚠\s*/, "").trim();
  const isDangerCard = () => {
    const t = rawTitle().toLowerCase();
    const q0 = questions()[0]?.question?.toLowerCase() ?? "";
    return t.startsWith("dangerous ") || q0.includes("destructive command");
  };
  const isApprovalCard = () => {
    if (isDangerCard()) return true;
    const t = rawTitle().toLowerCase();
    const q0 = questions()[0];
    return (
      t.startsWith("approve ") ||
      Boolean(
        q0 &&
          q0.id === "decision" &&
          q0.type === "single" &&
          (q0.options ?? []).some((o) => /^allow\b/i.test(o.label)),
      )
    );
  };
  const isOneClickDecision = () => {
    const qs = questions();
    if (!isApprovalCard() || qs.length !== 1) return false;
    const q0 = qs[0];
    return q0.type === "single" && !q0.allowOther && (q0.options?.length ?? 0) >= 2 && (q0.options?.length ?? 0) <= 4;
  };
  const submitQuickDecision = async (q: PromptQuestion, value: string) => {
    if (submitting()) return;
    const secret = isSecretCard();
    const finalAns: Record<string, unknown> = { [q.id]: value };
    const formatted = formatAnswersMarkdown(questions(), finalAns, secret);
    setSubmitting(true);
    try {
      await props.onSubmit(finalAns, formatted);
      if (secret) {
        setAnswers({});
        setRevealSecret({});
        setOtherText({});
        setConfirmNote({});
        setLocalAnswers({ [q.id]: "••••••••" });
      } else {
        setLocalAnswers(finalAns);
      }
      setLocalDone("answered");
    } finally {
      setSubmitting(false);
    }
  };

  const isAnswered = (q: PromptQuestion): boolean => {
    const v = answers()[q.id];
    if (q.type === "multi") {
      const arr = Array.isArray(v) ? v : [];
      const ot = otherActive()[q.id] ? (otherText()[q.id] || "").trim() : "";
      return arr.length > 0 || ot.length > 0;
    }
    if (q.type === "single") {
      if (otherActive()[q.id]) return (otherText()[q.id] || "").trim().length > 0;
      return typeof v === "string" && v.trim().length > 0;
    }
    if (q.type === "confirm") return typeof v === "boolean";
    if (q.type === "number") return typeof v === "number" && Number.isFinite(v);
    return typeof v === "string" && v.trim().length > 0;
  };

  const buildFinalAnswers = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const q of questions()) {
      const raw = answers()[q.id];
      if (q.type === "single" && otherActive()[q.id]) {
        const custom = (otherText()[q.id] || "").trim();
        if (custom) out[q.id] = custom;
      } else if (q.type === "multi") {
        const list = Array.isArray(raw) ? [...(raw as string[])] : [];
        const custom = otherActive()[q.id] ? (otherText()[q.id] || "").trim() : "";
        if (custom && !list.includes(custom)) list.push(custom);
        out[q.id] = list;
      } else if (q.type === "confirm") {
        const note = (confirmNote()[q.id] || "").trim();
        out[q.id] = raw === true;
        if (note) out[`${q.id}_note`] = note;
      } else if (raw !== undefined) {
        out[q.id] = raw;
      }
    }
    return out;
  };

  const handleSubmit = async () => {
    if (submitting()) return;
    const secret = isSecretCard();
    const finalAns = buildFinalAnswers();
    const formatted = formatAnswersMarkdown(questions(), finalAns, secret);
    setSubmitting(true);
    try {
      await props.onSubmit(finalAns, formatted);
      if (secret) {
        const redacted: Record<string, unknown> = {};
        for (const key of Object.keys(finalAns)) {
          redacted[key] = "••••••••";
        }
        setAnswers({});
        setRevealSecret({});
        setOtherText({});
        setConfirmNote({});
        setLocalAnswers(redacted);
      } else {
        setLocalAnswers(finalAns);
      }
      setLocalDone("answered");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDismiss = async () => {
    if (submitting()) return;
    setSubmitting(true);
    try {
      await props.onDismiss?.();
      setLocalDone("dismissed");
    } finally {
      setSubmitting(false);
    }
  };

  const selectSingle = (q: PromptQuestion, value: string) => {
    setOtherActive((p) => ({ ...p, [q.id]: false }));
    setAnswers((p) => ({ ...p, [q.id]: value }));
  };

  const toggleMulti = (q: PromptQuestion, value: string) => {
    setAnswers((p) => {
      const cur = Array.isArray(p[q.id]) ? [...(p[q.id] as string[])] : [];
      const idx = cur.indexOf(value);
      if (idx >= 0) cur.splice(idx, 1);
      else cur.push(value);
      return { ...p, [q.id]: cur };
    });
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (effectiveStatus() !== "pending") return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA";
    const q = currentQ();
    if (!q) return;

    if (!typing && (q.type === "single" || q.type === "multi") && q.options) {
      const num = Number(e.key);
      if (num >= 1 && num <= q.options.length) {
        e.preventDefault();
        const opt = q.options[num - 1];
        if (q.type === "single") {
          if (isOneClickDecision()) {
            void submitQuickDecision(q, opt.value);
          } else {
            selectSingle(q, opt.value);
          }
        } else {
          toggleMulti(q, opt.value);
        }
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && (!typing || tag === "INPUT")) {
      if (q.type === "textarea" && !e.metaKey && !e.ctrlKey) return;
      if (stepIdx() < questions().length - 1) {
        e.preventDefault();
        setStepIdx((i) => Math.min(questions().length - 1, i + 1));
      } else if (isAnswered(q) || !q.required) {
        e.preventDefault();
        void handleSubmit();
      }
    }
  };

  const compactAnswerLabel = createMemo(() => {
    if (effectiveStatus() === "dismissed") return "Skipped";
    if (isSecretCard()) return "Delivered";
    const qs = questions();
    const ans = resolvedAnswers();
    if (qs.length === 1) {
      const val = resolveAnswerDisplay(qs[0], ans[qs[0].id]);
      return val.length > 44 ? `${val.slice(0, 41)}…` : val;
    }
    const parts = qs
      .map((q) => resolveAnswerDisplay(q, ans[q.id]))
      .filter((v) => v && v !== "—");
    if (parts.length === 0) return "Answered";
    const joined = parts.join(" · ");
    return joined.length > 48 ? `${joined.slice(0, 45)}…` : joined;
  });

  const compactAnswerTone = createMemo(() => {
    if (effectiveStatus() === "dismissed") return "dismissed";
    const lbl = compactAnswerLabel().toLowerCase();
    if (lbl === "deny" || lbl === "denied" || lbl === "no") return "denied";
    return "answered";
  });

  const descriptionText = () => (props.description || spec()?.description || "").trim();
  const isCommandDesc = () => descriptionText().startsWith("$ ");
  const singleLineDesc = () => descriptionText().replace(/\s+/g, " ").trim();

  return (
    <Show when={spec()}>
      {(s) => (
        <Show
          when={effectiveStatus() === "pending"}
          fallback={
            <div class={`prompt-card-done ${compactAnswerTone()} ${answeredExpanded() ? "expanded" : ""}`}>
              <button
                type="button"
                class="prompt-done-bar"
                title={answeredExpanded() ? "Collapse prompt details" : "Click to inspect prompt details"}
                onClick={() => setAnsweredExpanded((v) => !v)}
              >
                <span class={`prompt-pill-badge ${compactAnswerTone()}`}>
                  {compactAnswerTone() === "denied"
                    ? "✕"
                    : effectiveStatus() === "dismissed"
                      ? "–"
                      : "✓"}
                </span>
                <span class="prompt-done-title">
                  {props.title || s().title || "Prompt"}
                </span>
                <Show when={singleLineDesc()}>
                  <span class={`prompt-done-preview ${isCommandDesc() ? "is-cmd" : ""}`}>
                    {singleLineDesc()}
                  </span>
                </Show>
                <span class={`prompt-done-answer ${compactAnswerTone()}`}>
                  {compactAnswerLabel()}
                </span>
                <span class="prompt-done-chev" aria-hidden="true">
                  {answeredExpanded() ? "▾" : "▸"}
                </span>
              </button>
              <Show when={answeredExpanded()}>
                <div class="prompt-done-details">
                  <Show when={descriptionText()}>
                    <div class={`prompt-card-desc ${isCommandDesc() ? "is-cmd" : ""}`}>
                      {descriptionText()}
                    </div>
                  </Show>
                  <div class="prompt-summary">
                    <Show
                      when={effectiveStatus() === "answered"}
                      fallback={<span class="prompt-summary-muted">Skipped by user.</span>}
                    >
                      <Show
                        when={!isSecretCard()}
                        fallback={
                          <span class="prompt-summary-muted" style="display:inline-flex;align-items:center;gap:5px;">
                            <IconLock size={11} />
                            <span>Secret delivered securely (redacted from history)</span>
                          </span>
                        }
                      >
                        <For each={questions()} keyed={(q) => q.id}>
                          {(q) => {
                            const formatted = () => resolveAnswerDisplay(q(), resolvedAnswers()[q().id]);
                            return (
                              <div class="prompt-summary-row">
                                <span class="prompt-summary-q">{q().header || q().question}</span>
                                <span class="prompt-summary-a">{formatted()}</span>
                              </div>
                            );
                          }}
                        </For>
                      </Show>
                    </Show>
                  </div>
                </div>
              </Show>
            </div>
          }
        >
        <div
          class={`prompt-card ${effectiveStatus()} ${isSecretCard() ? "is-secret" : ""} ${isDangerCard() ? "is-danger" : isApprovalCard() ? "is-approval" : ""} ${props.docked ? "is-docked" : ""}`}
          tabindex={0}
          onKeyDown={handleKeyDown}
        >
          {/* Header */}
          <div class="prompt-card-head">
            <div class="prompt-head-left">
              <span
                class={`prompt-pill-badge ${effectiveStatus()} ${isDangerCard() ? "danger" : isApprovalCard() ? "approval" : ""}`}
                style="display:inline-flex;align-items:center;gap:4px;"
              >
                <Show
                  when={isDangerCard()}
                  fallback={
                    <Show
                      when={isSecretCard()}
                      fallback={isApprovalCard() ? "Tool Approval" : "Input Needed"}
                    >
                      <IconLock size={11} />
                      <span>Secret Input</span>
                    </Show>
                  }
                >
                  <IconAlertTriangle size={11} />
                  <span>Dangerous Command</span>
                </Show>
              </span>
              <span class="prompt-card-title">
                {rawTitle() || "Input Needed"}
              </span>
              <Show when={props.sourceBadge}>
                <span class="tp-tag">{props.sourceBadge}</span>
              </Show>
            </div>
            <Show when={currentQ() && !isOneClickDecision()}>
              <span class="prompt-type-tag">{typeBadgeLabel(currentQ()!.type)}</span>
            </Show>
            <Show when={isOneClickDecision() && props.approveHotkeyLabel}>
              <kbd class="gate-kbd" title="Approve with keyboard">{props.approveHotkeyLabel}</kbd>
            </Show>
          </div>

          <Show when={descriptionText()}>
            <div class={`prompt-card-desc ${isCommandDesc() ? "is-cmd" : ""}`}>
              {descriptionText()}
            </div>
          </Show>

          {/* Multi-step wizard stepper */}
          <Show when={questions().length > 1}>
              <div class="prompt-stepper">
                <For each={questions()} keyed={(q) => q.id}>
                  {(q, idx) => (
                    <button
                      type="button"
                      class={`prompt-step-pill ${stepIdx() === idx() ? "active" : ""} ${
                        isAnswered(q()) ? "done" : ""
                      }`}
                      onClick={() => setStepIdx(idx())}
                    >
                      <span class="prompt-step-num">
                        {isAnswered(q()) ? "✓" : idx() + 1}
                      </span>
                      <span class="prompt-step-lbl">
                        {q().header || `Q${idx() + 1}`}
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </Show>

            {/* Active Question Body — dynamically changes UI by question.type */}
            <Show when={currentQ()}>
              {(q) => (
                <div class="prompt-q-body">
                  <div class="prompt-q-text">{q().question}</div>
                  <Show when={q().description}>
                    <div class="prompt-q-sub">{q().description}</div>
                  </Show>

                  {/* 1. Single-select: 1-click bar for tool approvals / dangerous commands, radio cards for questions */}
                  <Show when={q().type === "single"}>
                    <Show
                      when={isOneClickDecision()}
                      fallback={
                        <div class="prompt-opt-list">
                          <For each={q().options ?? []} keyed={(o) => o.value}>
                            {(opt, idx) => {
                              const selected = () =>
                                !otherActive()[q().id] && answers()[q().id] === opt().value;
                              return (
                                <button
                                  type="button"
                                  class={`prompt-opt-card ${selected() ? "selected" : ""}`}
                                  onClick={() => selectSingle(q(), opt().value)}
                                >
                              <span class="prompt-opt-key">{idx() + 1}</span>
                              <span class={`prompt-radio-dot ${selected() ? "on" : ""}`} />
                              <div class="prompt-opt-copy">
                                <div class="prompt-opt-label-row">
                                  <span class="prompt-opt-label">{opt().label}</span>
                                  <Show when={opt().recommended}>
                                    <span class="prompt-rec-badge">Recommended</span>
                                  </Show>
                                </div>
                                <Show when={opt().description}>
                                  <span class="prompt-opt-desc">{opt().description}</span>
                                </Show>
                              </div>
                            </button>
                          );
                        }}
                      </For>

                      <Show when={q().allowOther}>
                        <div class={`prompt-opt-other ${otherActive()[q().id] ? "selected" : ""}`}>
                          <button
                            type="button"
                            class="prompt-opt-other-head"
                            onClick={() =>
                              setOtherActive((p) => ({ ...p, [q().id]: true }))
                            }
                          >
                            <span class="prompt-opt-key">{(q().options?.length ?? 0) + 1}</span>
                            <span class={`prompt-radio-dot ${otherActive()[q().id] ? "on" : ""}`} />
                            <span class="prompt-opt-label">Other…</span>
                          </button>
                          <Show when={otherActive()[q().id]}>
                            <input
                              type="text"
                              class="prompt-text-input"
                              placeholder="Type your custom answer…"
                              value={otherText()[q().id] || ""}
                              onInput={(e) =>
                                setOtherText((p) => ({ ...p, [q().id]: e.currentTarget.value }))
                              }
                            />
                          </Show>
                        </div>
                      </Show>
                        </div>
                      }
                    >
                      <div class="prompt-quick-actions">
                        <For each={q().options ?? []} keyed={(o) => o.value}>
                          {(opt, idx) => {
                            const isDeny = () => /^deny\b|^reject\b/i.test(opt().label);
                            const isAllowPrimary = () => idx() === 0 && !isDeny();
                            return (
                              <button
                                type="button"
                                class={`prompt-quick-btn ${isDeny() ? "deny" : isAllowPrimary() ? (isDangerCard() ? "danger-allow" : "allow") : "secondary"}`}
                                disabled={submitting()}
                                onClick={() => void submitQuickDecision(q(), opt().value)}
                              >
                                <span class="prompt-opt-key">{idx() + 1}</span>
                                <span>{opt().label}</span>
                              </button>
                            );
                          }}
                        </For>
                      </div>
                    </Show>
                  </Show>

                  {/* 2. Multi-select checkable cards */}
                  <Show when={q().type === "multi"}>
                    <div class="prompt-opt-list">
                      <For each={q().options ?? []} keyed={(o) => o.value}>
                        {(opt, idx) => {
                          const selected = () => {
                            const cur = answers()[q().id];
                            return Array.isArray(cur) && cur.includes(opt().value);
                          };
                          return (
                            <button
                              type="button"
                              class={`prompt-opt-card ${selected() ? "selected" : ""}`}
                              onClick={() => toggleMulti(q(), opt().value)}
                            >
                              <span class="prompt-opt-key">{idx() + 1}</span>
                              <span class={`prompt-check-box ${selected() ? "on" : ""}`}>
                                {selected() ? "✓" : ""}
                              </span>
                              <div class="prompt-opt-copy">
                                <div class="prompt-opt-label-row">
                                  <span class="prompt-opt-label">{opt().label}</span>
                                  <Show when={opt().recommended}>
                                    <span class="prompt-rec-badge">Recommended</span>
                                  </Show>
                                </div>
                                <Show when={opt().description}>
                                  <span class="prompt-opt-desc">{opt().description}</span>
                                </Show>
                              </div>
                            </button>
                          );
                        }}
                      </For>

                      <Show when={q().allowOther}>
                        <div class={`prompt-opt-other ${otherActive()[q().id] ? "selected" : ""}`}>
                          <button
                            type="button"
                            class="prompt-opt-other-head"
                            onClick={() =>
                              setOtherActive((p) => ({ ...p, [q().id]: !p[q().id] }))
                            }
                          >
                            <span class={`prompt-check-box ${otherActive()[q().id] ? "on" : ""}`}>
                              {otherActive()[q().id] ? "✓" : ""}
                            </span>
                            <span class="prompt-opt-label">Add custom option…</span>
                          </button>
                          <Show when={otherActive()[q().id]}>
                            <input
                              type="text"
                              class="prompt-text-input"
                              placeholder="Type custom item…"
                              value={otherText()[q().id] || ""}
                              onInput={(e) =>
                                setOtherText((p) => ({ ...p, [q().id]: e.currentTarget.value }))
                              }
                            />
                          </Show>
                        </div>
                      </Show>
                    </div>
                  </Show>

                  {/* 3. Confirm / Yes-No */}
                  <Show when={q().type === "confirm"}>
                    <div class="prompt-confirm-wrap">
                      <div class="prompt-confirm-row">
                        <button
                          type="button"
                          class={`prompt-confirm-btn yes ${answers()[q().id] === true ? "selected" : ""}`}
                          onClick={() => setAnswers((p) => ({ ...p, [q().id]: true }))}
                        >
                          ✓ {q().yesLabel || "Yes, proceed"}
                        </button>
                        <button
                          type="button"
                          class={`prompt-confirm-btn no ${answers()[q().id] === false ? "selected" : ""}`}
                          onClick={() => setAnswers((p) => ({ ...p, [q().id]: false }))}
                        >
                          ✕ {q().noLabel || "No, cancel"}
                        </button>
                      </div>
                      <input
                        type="text"
                        class="prompt-text-input"
                        placeholder="Optional note or guidance…"
                        value={confirmNote()[q().id] || ""}
                        onInput={(e) =>
                          setConfirmNote((p) => ({ ...p, [q().id]: e.currentTarget.value }))
                        }
                      />
                    </div>
                  </Show>

                  {/* 4. Short text */}
                  <Show when={q().type === "text"}>
                    <input
                      type="text"
                      class="prompt-text-input"
                      placeholder={q().placeholder || "Type your answer…"}
                      value={String(answers()[q().id] ?? "")}
                      onInput={(e) =>
                        setAnswers((p) => ({ ...p, [q().id]: e.currentTarget.value }))
                      }
                    />
                  </Show>

                  {/* 5. Multi-line textarea */}
                  <Show when={q().type === "textarea"}>
                    <textarea
                      class="prompt-textarea"
                      rows={4}
                      placeholder={q().placeholder || "Write your detailed response… (Ctrl+Enter to submit)"}
                      value={String(answers()[q().id] ?? "")}
                      onInput={(e) =>
                        setAnswers((p) => ({ ...p, [q().id]: e.currentTarget.value }))
                      }
                    />
                  </Show>

                  {/* 6. Secret / Password / Token */}
                  <Show when={q().type === "secret"}>
                    <div class="prompt-secret-wrap">
                      <div class="prompt-secret-row">
                        <input
                          type={revealSecret()[q().id] ? "text" : "password"}
                          class="prompt-text-input"
                          autocomplete="off"
                          placeholder={q().placeholder || "Paste secret, API key, or password…"}
                          value={String(answers()[q().id] ?? "")}
                          onInput={(e) =>
                            setAnswers((p) => ({ ...p, [q().id]: e.currentTarget.value }))
                          }
                        />
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() =>
                            setRevealSecret((p) => ({ ...p, [q().id]: !p[q().id] }))
                          }
                        >
                          {revealSecret()[q().id] ? "Hide" : "Show"}
                        </button>
                      </div>
                      <span class="prompt-secret-note">
                        Delivered directly to the waiting agent and automatically redacted from thread history.
                      </span>
                    </div>
                  </Show>

                  {/* 7. Number / Range slider */}
                  <Show when={q().type === "number"}>
                    <div class="prompt-number-wrap">
                      <Show when={q().min !== undefined && q().max !== undefined}>
                        <input
                          type="range"
                          class="prompt-range"
                          min={q().min}
                          max={q().max}
                          step={q().step ?? 1}
                          value={Number(answers()[q().id] ?? q().min ?? 0)}
                          onInput={(e) =>
                            setAnswers((p) => ({
                              ...p,
                              [q().id]: Number(e.currentTarget.value),
                            }))
                          }
                        />
                      </Show>
                      <input
                        type="number"
                        class="prompt-text-input prompt-num-input"
                        min={q().min}
                        max={q().max}
                        step={q().step ?? 1}
                        value={String(answers()[q().id] ?? q().min ?? 0)}
                        onInput={(e) =>
                          setAnswers((p) => ({
                            ...p,
                            [q().id]: Number(e.currentTarget.value),
                          }))
                        }
                      />
                    </div>
                  </Show>
                </div>
              )}
            </Show>

            {/* Footer Controls */}
            <Show when={props.helperNote}>
              <div class="prompt-card-desc" style="margin-top: 8px; opacity: 0.8;">
                {props.helperNote}
              </div>
            </Show>
            <Show when={!isOneClickDecision()}>
              <div class="prompt-card-foot">
                <Show when={props.onDismiss}>
                  <button
                    type="button"
                    class="mini-btn"
                    disabled={submitting()}
                    onClick={() => void handleDismiss()}
                  >
                    Dismiss
                  </button>
                </Show>
                <span class="spacer" />
                <Show when={questions().length > 1 && stepIdx() > 0}>
                  <button
                    type="button"
                    class="mini-btn"
                    onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                  >
                    ← Back
                  </button>
                </Show>
                <Show
                  when={stepIdx() < questions().length - 1}
                  fallback={
                    <button
                      type="button"
                      class="primary-btn prompt-submit-btn"
                      disabled={submitting()}
                      onClick={() => void handleSubmit()}
                    >
                      {submitting()
                        ? "Sending…"
                        : props.submitLabel
                          ? props.submitLabel
                          : props.inlineMode
                            ? "Send Answers ↵"
                            : "Submit ↵"}
                    </button>
                  }
                >
                  <button
                    type="button"
                    class="primary-btn prompt-submit-btn"
                    onClick={() => setStepIdx((i) => Math.min(questions().length - 1, i + 1))}
                  >
                    Next →
                  </button>
                </Show>
              </div>
            </Show>
        </div>
        </Show>
      )}
    </Show>
  );
}
