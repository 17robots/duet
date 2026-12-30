import type { PromptQuestion } from "@duet/core/prompts";

/**
 * Grace period (in ms) before clearing unsaved secret fields after the app leaves
 * foreground, so users can switch to password managers like 1Password to copy/paste.
 */
export const SECRET_BACKGROUND_GRACE_MS = 60_000;

/**
 * Returns the set of question IDs whose values should be treated as secrets and wiped
 * when the background grace timer expires.
 * - If any question explicitly has `type === "secret"`, ONLY those IDs are returned
 *   so non-secret questions in the same prompt are never wiped.
 * - Otherwise, if the prompt itself is marked secret, all question IDs are returned.
 */
export function getSecretQuestionIds(
  questions: ReadonlyArray<PromptQuestion>,
  promptMarkedSecret: boolean,
): Set<string> {
  const explicitSecretIds = new Set<string>();
  for (const q of questions) {
    if (q.type === "secret") explicitSecretIds.add(q.id);
  }
  if (explicitSecretIds.size > 0) return explicitSecretIds;
  if (promptMarkedSecret) {
    return new Set(questions.map((q) => q.id));
  }
  return explicitSecretIds;
}

/**
 * Removes ONLY the specified secret question IDs from an answers map, preserving all
 * non-secret answers untouched. Returns the original object reference if nothing changed.
 */
export function stripSecretAnswerKeys(
  answers: Record<string, unknown>,
  secretIds: ReadonlySet<string>,
): Record<string, unknown> {
  if (secretIds.size === 0) return answers;
  let changed = false;
  const next: Record<string, unknown> = { ...answers };
  for (const id of secretIds) {
    if (Object.prototype.hasOwnProperty.call(next, id)) {
      delete next[id];
      changed = true;
    }
  }
  return changed ? next : answers;
}

/**
 * Validates interactive prompt answers before submission.
 * Returns a map of `questionId -> inline error message`. An empty map means valid.
 */
export function validatePromptAnswers(
  questions: ReadonlyArray<PromptQuestion>,
  answers: Record<string, unknown>,
  otherActive: Record<string, boolean>,
  otherText: Record<string, string>,
): Record<string, string> {
  const errors: Record<string, string> = {};

  for (const q of questions) {
    const raw = answers[q.id];
    const isOtherOn = Boolean(otherActive[q.id]);
    const customText = (otherText[q.id] || "").trim();

    if (q.type === "confirm") {
      if (raw !== true && raw !== false) {
        const yesLbl = q.yesLabel || "Yes";
        const noLbl = q.noLabel || "No";
        errors[q.id] = `Please choose "${yesLbl}" or "${noLbl}".`;
      }
      continue;
    }

    if (q.type === "number") {
      const str = raw === undefined || raw === null ? "" : String(raw).trim();
      if (str === "") {
        if (q.required) {
          errors[q.id] = "Please enter a number.";
        }
        continue;
      }
      const parsed = Number(str);
      if (!Number.isFinite(parsed)) {
        errors[q.id] = "Enter a valid number.";
        continue;
      }
      if (q.min !== undefined && parsed < q.min) {
        errors[q.id] =
          q.max !== undefined
            ? `Must be between ${q.min} and ${q.max}.`
            : `Must be at least ${q.min}.`;
        continue;
      }
      if (q.max !== undefined && parsed > q.max) {
        errors[q.id] =
          q.min !== undefined
            ? `Must be between ${q.min} and ${q.max}.`
            : `Must be at most ${q.max}.`;
        continue;
      }
      continue;
    }

    if (q.type === "single") {
      if (isOtherOn) {
        if (!customText) {
          errors[q.id] = "Enter a custom answer or select an option.";
        }
      } else if (q.required) {
        const val = raw === undefined || raw === null ? "" : String(raw).trim();
        if (!val) {
          errors[q.id] = "Please select an option.";
        }
      }
      continue;
    }

    if (q.type === "multi") {
      const list = Array.isArray(raw) ? raw.filter((v) => String(v ?? "").trim() !== "") : [];
      const totalSelected = list.length + (isOtherOn && customText ? 1 : 0);
      if (q.required && totalSelected === 0) {
        errors[q.id] = "Please select at least one option.";
      }
      continue;
    }

    // text, textarea, secret
    const textVal = raw === undefined || raw === null ? "" : String(raw).trim();
    if (q.required && !textVal) {
      errors[q.id] = q.type === "secret" ? "This secret is required." : "This field is required.";
    }
  }

  return errors;
}

export interface InlinePromptResolution {
  status: "answered" | "dismissed";
  answers: Record<string, unknown>;
}

const MAX_INLINE_PROMPT_ENTRIES = 500;
const inlinePromptResolutions = new Map<string, InlinePromptResolution>();

function hashInlineSpec(specJson: string): string {
  let h = 5381;
  for (let i = 0; i < specJson.length; i++) {
    h = ((h << 5) + h + specJson.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

/**
 * Stable session key for inline `duet_ask` prompt blocks rendered inside MarkdownView,
 * so virtualized FlatList scrolling never resets an answered card back to "Input Needed".
 */
export function makeInlinePromptKey(
  stepId: string | undefined,
  blockIdx: number,
  specJson: string,
): string {
  const scope = (stepId || "").trim() || "inline";
  return `${scope}:${blockIdx}:${hashInlineSpec(specJson)}`;
}

export function getInlinePromptResolution(key: string): InlinePromptResolution | undefined {
  return inlinePromptResolutions.get(key);
}

export function setInlinePromptResolution(key: string, resolution: InlinePromptResolution): void {
  if (!key) return;
  if (inlinePromptResolutions.has(key)) {
    inlinePromptResolutions.delete(key);
  }
  inlinePromptResolutions.set(key, resolution);
  if (inlinePromptResolutions.size > MAX_INLINE_PROMPT_ENTRIES) {
    const oldest = inlinePromptResolutions.keys().next().value;
    if (oldest !== undefined) inlinePromptResolutions.delete(oldest);
  }
}

export function clearInlinePromptResolutions(): void {
  inlinePromptResolutions.clear();
}
