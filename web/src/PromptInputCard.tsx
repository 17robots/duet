import {
  buildCompactAnswerSummary,
  formatAnswersMarkdown,
  lookupPromptAnswerValue,
  parsePromptResponseAnswers,
  parsePromptSpec,
  promptTypeBadgeLabel as typeBadgeLabel,
  resolveAnswerDisplay,
  type PromptOption,
  type PromptQuestion,
  type PromptQuestionType,
  type PromptSpec,
} from "@duet/core/prompts";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconAlertTriangle, IconLock } from "./icons";
import { isSpellCheckEnabled } from "./spellcheck";

export {
  parsePromptSpec,
  type PromptOption,
  type PromptQuestion,
  type PromptQuestionType,
  type PromptSpec,
};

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

export function PromptInputCard(props: PromptInputCardProps) {
  const spec = createMemo(() => parsePromptSpec(props.specJson, props.title));
  const [stepIdx, setStepIdx] = createSignal(0);
  const [answers, setAnswers] = createSignal<Record<string, unknown>>({});
  const [otherActive, setOtherActive] = createSignal<Record<string, boolean>>({});
  const [otherText, setOtherText] = createSignal<Record<string, string>>({});
  const [confirmNote, setConfirmNote] = createSignal<Record<string, string>>({});
  const [revealSecret, setRevealSecret] = createSignal<Record<string, boolean>>({});
  const [submitting, setSubmitting] = createSignal(false);
  const [submitError, setSubmitError] = createSignal("");
  const [localDone, setLocalDone] = createSignal<"pending" | "answered" | "dismissed">("pending");
  const [localAnswers, setLocalAnswers] = createSignal<Record<string, unknown> | null>(null);
  const [answeredExpanded, setAnsweredExpanded] = createSignal(false);
  let otherInputRef: HTMLInputElement | undefined;

  // Reset local form state and initialize defaults whenever specJson changes
  createEffect(
    () => props.specJson,
    () => {
      const s = spec();
      setStepIdx(0);
      setSubmitError("");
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
    return parsePromptResponseAnswers(props.responseJson);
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
    setSubmitError("");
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
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to submit decision");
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

  const missingRequiredIdx = createMemo(() =>
    questions().findIndex((q) => Boolean(q.required) && !isAnswered(q)),
  );
  const allRequiredAnswered = createMemo(() => missingRequiredIdx() === -1);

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
    const missingIdx = missingRequiredIdx();
    if (missingIdx >= 0) {
      const missingQ = questions()[missingIdx];
      if (stepIdx() !== missingIdx) setStepIdx(missingIdx);
      setSubmitError(
        `Please answer the required question${missingQ?.header ? `: ${missingQ.header}` : "."}`,
      );
      return;
    }
    const secret = isSecretCard();
    const finalAns = buildFinalAnswers();
    const formatted = formatAnswersMarkdown(questions(), finalAns, secret);
    setSubmitting(true);
    setSubmitError("");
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
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to submit response");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDismiss = async () => {
    if (submitting()) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      await props.onDismiss?.();
      setLocalDone("dismissed");
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to dismiss prompt");
    } finally {
      setSubmitting(false);
    }
  };

  const selectSingle = (q: PromptQuestion, value: string) => {
    setOtherActive((p) => ({ ...p, [q.id]: false }));
    setAnswers((p) => ({ ...p, [q.id]: value }));
    setSubmitError("");
  };

  const toggleMulti = (q: PromptQuestion, value: string) => {
    setAnswers((p) => {
      const cur = Array.isArray(p[q.id]) ? [...(p[q.id] as string[])] : [];
      const idx = cur.indexOf(value);
      if (idx >= 0) cur.splice(idx, 1);
      else cur.push(value);
      return { ...p, [q.id]: cur };
    });
    setSubmitError("");
  };

  const activateOther = (q: PromptQuestion) => {
    setSubmitError("");
    if (q.type === "single") {
      setOtherActive((p) => ({ ...p, [q.id]: true }));
      requestAnimationFrame(() => otherInputRef?.focus());
    } else {
      const next = !otherActive()[q.id];
      setOtherActive((p) => ({ ...p, [q.id]: next }));
      if (next) requestAnimationFrame(() => otherInputRef?.focus());
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (effectiveStatus() !== "pending") return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA";
    const q = currentQ();
    if (!q) return;

    if (
      !typing &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      (q.type === "single" || q.type === "multi") &&
      /^[1-9]$/.test(e.key)
    ) {
      const num = Number(e.key);
      const opts = q.options ?? [];
      if (num >= 1 && num <= opts.length) {
        e.preventDefault();
        const opt = opts[num - 1];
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
      if (q.allowOther && !isOneClickDecision() && num === opts.length + 1) {
        e.preventDefault();
        activateOther(q);
        return;
      }
    }
    const isModEnter = e.key === "Enter" && (e.ctrlKey || e.metaKey);
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      (!typing || tag === "INPUT" || (tag === "TEXTAREA" && isModEnter))
    ) {
      if (q.type === "textarea" && !isModEnter) return;
      e.preventDefault();
      if (stepIdx() < questions().length - 1) {
        if (q.required && !isAnswered(q)) {
          setSubmitError(
            `Please answer the required question${q.header ? `: ${q.header}` : "."}`,
          );
          return;
        }
        setStepIdx((i) => Math.min(questions().length - 1, i + 1));
      } else {
        void handleSubmit();
      }
    }
  };

  const compactSummary = createMemo(() =>
    buildCompactAnswerSummary(spec(), effectiveStatus(), resolvedAnswers(), isSecretCard()),
  );
  const compactAnswerLabel = () => compactSummary().label;
  const compactAnswerTone = () => compactSummary().tone;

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
                            const formatted = () => {
                              const ans = resolvedAnswers();
                              return resolveAnswerDisplay(
                                q(),
                                lookupPromptAnswerValue(q(), ans, questions().length),
                                ans[`${q().id}_note`],
                              );
                            };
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
                  <div class="prompt-q-text">
                    {q().question}
                    <Show when={q().required}>
                      <span
                        style="margin-left:6px;font-size:10px;font-weight:600;color:var(--warn);text-transform:uppercase;letter-spacing:0.04em;"
                        title="Required field"
                      >
                        Required
                      </span>
                    </Show>
                  </div>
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
                            onClick={() => activateOther(q())}
                          >
                            <span class="prompt-opt-key">{(q().options?.length ?? 0) + 1}</span>
                            <span class={`prompt-radio-dot ${otherActive()[q().id] ? "on" : ""}`} />
                            <span class="prompt-opt-label">Other…</span>
                          </button>
                          <Show when={otherActive()[q().id]}>
                            <input
                              ref={(el) => (otherInputRef = el)}
                              type="text"
                              class="prompt-text-input"
                              placeholder="Type your custom answer…"
                              value={otherText()[q().id] || ""}
                              onInput={(e) => {
                                setOtherText((p) => ({ ...p, [q().id]: e.currentTarget.value }));
                                setSubmitError("");
                              }}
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
                            onClick={() => activateOther(q())}
                          >
                            <span class="prompt-opt-key">{(q().options?.length ?? 0) + 1}</span>
                            <span class={`prompt-check-box ${otherActive()[q().id] ? "on" : ""}`}>
                              {otherActive()[q().id] ? "✓" : ""}
                            </span>
                            <span class="prompt-opt-label">Add custom option…</span>
                          </button>
                          <Show when={otherActive()[q().id]}>
                            <input
                              ref={(el) => (otherInputRef = el)}
                              type="text"
                              class="prompt-text-input"
                              placeholder="Type custom item…"
                              value={otherText()[q().id] || ""}
                              onInput={(e) => {
                                setOtherText((p) => ({ ...p, [q().id]: e.currentTarget.value }));
                                setSubmitError("");
                              }}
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
                          onClick={() => {
                            setAnswers((p) => ({ ...p, [q().id]: true }));
                            setSubmitError("");
                          }}
                        >
                          ✓ {q().yesLabel || "Yes, proceed"}
                        </button>
                        <button
                          type="button"
                          class={`prompt-confirm-btn no ${answers()[q().id] === false ? "selected" : ""}`}
                          onClick={() => {
                            setAnswers((p) => ({ ...p, [q().id]: false }));
                            setSubmitError("");
                          }}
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
                      onInput={(e) => {
                        setAnswers((p) => ({ ...p, [q().id]: e.currentTarget.value }));
                        setSubmitError("");
                      }}
                    />
                  </Show>

                  {/* 5. Multi-line textarea */}
                  <Show when={q().type === "textarea"}>
                    <textarea
                      class="prompt-textarea"
                      rows={4}
                      spellcheck={isSpellCheckEnabled()}
                      placeholder={q().placeholder || "Write your detailed response… (Ctrl+Enter to submit)"}
                      value={String(answers()[q().id] ?? "")}
                      onInput={(e) => {
                        setAnswers((p) => ({ ...p, [q().id]: e.currentTarget.value }));
                        setSubmitError("");
                      }}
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
                          onInput={(e) => {
                            setAnswers((p) => ({ ...p, [q().id]: e.currentTarget.value }));
                            setSubmitError("");
                          }}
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

            <Show when={submitError()}>
              <div
                class="turn-error"
                style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;"
              >
                <span>{submitError()}</span>
                <Show when={/reload|session|403/i.test(submitError())}>
                  <button
                    type="button"
                    class="mini-btn"
                    onClick={() => window.location.reload()}
                  >
                    Reload page
                  </button>
                </Show>
              </div>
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
                      disabled={submitting() || !allRequiredAnswered()}
                      title={!allRequiredAnswered() ? "Please complete all required fields to submit" : undefined}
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
