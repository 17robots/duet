import { describe, expect, test } from "bun:test";
import type { PromptQuestion } from "@duet/core/prompts";
import {
  clearInlinePromptResolutions,
  getInlinePromptResolution,
  getSecretQuestionIds,
  makeInlinePromptKey,
  SECRET_BACKGROUND_GRACE_MS,
  setInlinePromptResolution,
  stripSecretAnswerKeys,
  validatePromptAnswers,
} from "./promptUtils";

describe("mobile promptUtils", () => {
  test("SECRET_BACKGROUND_GRACE_MS is 60 seconds", () => {
    expect(SECRET_BACKGROUND_GRACE_MS).toBe(60_000);
  });

  test("getSecretQuestionIds and stripSecretAnswerKeys wipe ONLY secret keys in mixed prompts", () => {
    const questions: PromptQuestion[] = [
      { id: "env", type: "single", question: "Environment?" },
      { id: "api_key", type: "secret", question: "API Key" },
      { id: "notes", type: "text", question: "Notes" },
    ];
    const secretIds = getSecretQuestionIds(questions, true);
    expect(Array.from(secretIds)).toEqual(["api_key"]);

    const answers = { env: "prod", api_key: "sk-live-123", notes: "keep me" };
    const stripped = stripSecretAnswerKeys(answers, secretIds);
    expect(stripped).toEqual({ env: "prod", notes: "keep me" });
    expect("api_key" in stripped).toBe(false);

    // Fallback: prompt marked secret with no explicit type:"secret" question wipes all keys
    const legacyQuestions: PromptQuestion[] = [
      { id: "token", type: "text", question: "Enter token" },
    ];
    const legacySecretIds = getSecretQuestionIds(legacyQuestions, true);
    expect(Array.from(legacySecretIds)).toEqual(["token"]);
    expect(stripSecretAnswerKeys({ token: "abc" }, legacySecretIds)).toEqual({});
  });

  test("validatePromptAnswers blocks blank confirm instead of silently denying", () => {
    const questions: PromptQuestion[] = [
      { id: "proceed", type: "confirm", question: "Deploy to prod?", yesLabel: "Deploy", noLabel: "Cancel" },
    ];
    const errsBlank = validatePromptAnswers(questions, {}, {}, {});
    expect(errsBlank.proceed).toContain("Deploy");
    expect(errsBlank.proceed).toContain("Cancel");

    expect(validatePromptAnswers(questions, { proceed: true }, {}, {})).toEqual({});
    expect(validatePromptAnswers(questions, { proceed: false }, {}, {})).toEqual({});
  });

  test("validatePromptAnswers validates required fields and numeric min/max constraints", () => {
    const questions: PromptQuestion[] = [
      { id: "count", type: "number", question: "Replicas", min: 1, max: 10, required: true },
      { id: "choice", type: "single", question: "Region", required: true, allowOther: true },
      { id: "tags", type: "multi", question: "Tags", required: true },
      { id: "secret", type: "secret", question: "Token", required: true },
    ];

    // Non-numeric text, missing required fields
    const errs1 = validatePromptAnswers(
      questions,
      { count: "abc", tags: [] },
      {},
      {},
    );
    expect(errs1.count).toBe("Enter a valid number.");
    expect(errs1.choice).toBe("Please select an option.");
    expect(errs1.tags).toBe("Please select at least one option.");
    expect(errs1.secret).toBe("This secret is required.");

    // Out-of-range numbers
    const errsLow = validatePromptAnswers(
      questions,
      { count: "0", choice: "us-east", tags: ["a"], secret: "tok" },
      {},
      {},
    );
    expect(errsLow.count).toBe("Must be between 1 and 10.");

    const errsHigh = validatePromptAnswers(
      questions,
      { count: "42", choice: "us-east", tags: ["a"], secret: "tok" },
      {},
      {},
    );
    expect(errsHigh.count).toBe("Must be between 1 and 10.");

    // Single "Other" selected with blank text
    const errsOther = validatePromptAnswers(
      questions,
      { count: "3", tags: ["a"], secret: "tok" },
      { choice: true },
      { choice: "   " },
    );
    expect(errsOther.choice).toBe("Enter a custom answer or select an option.");

    // Valid answers pass
    expect(
      validatePromptAnswers(
        questions,
        { count: "5", tags: ["a"], secret: "tok" },
        { choice: true },
        { choice: "eu-west" },
      ),
    ).toEqual({});
  });

  test("inline prompt resolution cache persists answered state by stepId + blockIdx", () => {
    clearInlinePromptResolutions();
    const spec = JSON.stringify({ question: "Continue?", type: "confirm" });
    const key = makeInlinePromptKey("run_1:step_2", 3, spec);
    expect(getInlinePromptResolution(key)).toBeUndefined();

    setInlinePromptResolution(key, {
      status: "answered",
      answers: { q1: true },
    });

    const reloaded = getInlinePromptResolution(makeInlinePromptKey("run_1:step_2", 3, spec));
    expect(reloaded).toEqual({
      status: "answered",
      answers: { q1: true },
    });
    expect(getInlinePromptResolution(makeInlinePromptKey("run_1:step_2", 4, spec))).toBeUndefined();
  });
});
