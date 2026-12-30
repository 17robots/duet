import {
  buildCompactAnswerSummary,
  formatAnswersMarkdown,
  isPromptPending,
  lookupPromptAnswerValue,
  parsePromptResponseAnswers,
  parsePromptSpec,
  promptTypeBadgeLabel,
  resolveAnswerDisplay,
  type PromptQuestion,
} from "@duet/core/prompts";
import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  AppState,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { isInsecureSecretTransport } from "./hosts";
import {
  getSecretQuestionIds,
  SECRET_BACKGROUND_GRACE_MS,
  stripSecretAnswerKeys,
  validatePromptAnswers,
} from "./promptUtils";
import { MONO_FONT, useTheme } from "./theme";
import type { RunPromptRecord } from "./types";
import { pressStyle } from "./ui";

export interface MobilePromptCardProps {
  prompt?: RunPromptRecord;
  specJson?: string;
  title?: string;
  description?: string;
  status?: "pending" | "answered" | "dismissed" | string;
  responseJson?: string;
  isSecret?: boolean;
  inlineMode?: boolean;
  sourceBadge?: string;
  submitLabel?: string;
  helperNote?: string;
  hostUrl?: string;
  onSubmit?: (answers: Record<string, unknown>, formattedText: string) => void | Promise<void>;
  onDismiss?: () => void | Promise<void>;
}

function buildInitialAnswers(questions: PromptQuestion[]): Record<string, unknown> {
  const init: Record<string, unknown> = {};
  for (const q of questions) {
    if (q.defaultValue !== undefined) {
      init[q.id] = q.defaultValue;
    } else if (q.type === "number") {
      init[q.id] = q.min !== undefined ? q.min : q.max !== undefined && q.max < 0 ? q.max : 0;
    } else if (q.type === "multi") {
      init[q.id] = [];
    }
  }
  return init;
}

export const MobilePromptCard = memo(function MobilePromptCard({
  prompt,
  specJson: specJsonProp,
  title: titleProp,
  description: descriptionProp,
  status: statusProp,
  responseJson: responseJsonProp,
  isSecret: isSecretProp,
  inlineMode = false,
  sourceBadge: sourceBadgeProp,
  submitLabel,
  helperNote,
  hostUrl = "",
  onSubmit,
  onDismiss,
}: MobilePromptCardProps) {
  const { theme } = useTheme();

  const rawSpecJson = specJsonProp ?? prompt?.spec_json ?? "";
  const rawTitle = titleProp ?? prompt?.title ?? "";
  const rawDescription = descriptionProp ?? prompt?.description ?? "";
  const rawStatus = statusProp ?? prompt?.status ?? "pending";
  const rawResponseJson = responseJsonProp ?? prompt?.response_json ?? "";
  const isT3Synced = Boolean(prompt?.id?.startsWith("t3prm_"));
  const sourceBadge = sourceBadgeProp ?? (isT3Synced ? "T3 Code" : undefined);

  const spec = useMemo(
    () => parsePromptSpec(rawSpecJson, rawTitle || undefined),
    [rawSpecJson, rawTitle],
  );
  const questions = spec?.questions ?? [];

  const [answers, setAnswers] = useState<Record<string, unknown>>(() =>
    buildInitialAnswers(questions),
  );
  const [otherActive, setOtherActive] = useState<Record<string, boolean>>({});
  const [otherText, setOtherText] = useState<Record<string, string>>({});
  const [confirmNote, setConfirmNote] = useState<Record<string, string>>({});
  const [revealSecret, setRevealSecret] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [submitErr, setSubmitErr] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [localDone, setLocalDone] = useState<"pending" | "answered" | "dismissed">("pending");
  const [localAnswers, setLocalAnswers] = useState<Record<string, unknown> | null>(null);

  const promptMarkedSecret = Boolean(isSecretProp || prompt?.is_secret || spec?.is_secret);
  const secretQuestionIds = useMemo(
    () => getSecretQuestionIds(questions, promptMarkedSecret),
    [questions, promptMarkedSecret],
  );
  const secretQuestionIdsRef = useRef(secretQuestionIds);
  secretQuestionIdsRef.current = secretQuestionIds;

  const hasSecretField = useMemo(
    () => promptMarkedSecret || secretQuestionIds.size > 0,
    [promptMarkedSecret, secretQuestionIds],
  );

  const clearFieldError = (qid: string) => {
    setFieldErrors((prev) => {
      if (!prev[qid]) return prev;
      const next = { ...prev };
      delete next[qid];
      return next;
    });
    if (submitErr) setSubmitErr("");
  };

  // Reset local form state whenever the prompt identity or spec changes
  const resetKey = `${prompt?.id ?? ""}|${rawSpecJson}`;
  useEffect(() => {
    setAnswers(buildInitialAnswers(questions));
    setOtherActive({});
    setOtherText({});
    setConfirmNote({});
    setRevealSecret({});
    setSubmitErr("");
    setFieldErrors({});
    setLocalDone("pending");
    setLocalAnswers(null);
  }, [resetKey]);

  const effectiveStatus = useMemo(() => {
    if (!isPromptPending({ status: rawStatus })) return rawStatus;
    return localDone;
  }, [rawStatus, localDone]);

  const isPending = isPromptPending({ status: effectiveStatus });

  // Default resolved non-secret answered prompts to expanded so questions & answers are immediately legible on mobile
  const [resolvedExpanded, setResolvedExpanded] = useState(
    () => effectiveStatus === "answered" && !hasSecretField,
  );
  useEffect(() => {
    setResolvedExpanded(effectiveStatus === "answered" && !hasSecretField);
  }, [resetKey, effectiveStatus, hasSecretField]);

  const insecureSecretHost = hasSecretField && Boolean(hostUrl) && isInsecureSecretTransport(hostUrl);

  // Clear ONLY secret-typed answer keys after a 60s background grace period (or unmount)
  // so users can switch to password managers like 1Password without losing answers.
  useEffect(() => {
    if (!hasSecretField) return;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let backgroundedAt: number | null = null;

    const clearSecretOnly = () => {
      setAnswers((prev) => stripSecretAnswerKeys(prev, secretQuestionIdsRef.current));
      setRevealSecret({});
    };

    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") {
        if (graceTimer) {
          clearTimeout(graceTimer);
          graceTimer = null;
        }
        if (
          backgroundedAt !== null &&
          Date.now() - backgroundedAt >= SECRET_BACKGROUND_GRACE_MS
        ) {
          clearSecretOnly();
        }
        backgroundedAt = null;
        return;
      }
      if (backgroundedAt === null) {
        backgroundedAt = Date.now();
      }
      if (!graceTimer) {
        graceTimer = setTimeout(() => {
          graceTimer = null;
          clearSecretOnly();
        }, SECRET_BACKGROUND_GRACE_MS);
      }
    });
    return () => {
      sub.remove();
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      backgroundedAt = null;
      clearSecretOnly();
    };
  }, [hasSecretField]);

  const resolvedAnswers = useMemo<Record<string, unknown>>(() => {
    if (localAnswers) return localAnswers;
    return parsePromptResponseAnswers(rawResponseJson);
  }, [localAnswers, rawResponseJson]);

  const displayTitle = (rawTitle || spec?.title || "Question").replace(/^⚠\s*/, "").trim();
  const displayDesc = (rawDescription || spec?.description || "").trim();
  const isCommandDesc = displayDesc.startsWith("$ ");

  const compactSummary = useMemo(
    () => buildCompactAnswerSummary(spec, effectiveStatus, resolvedAnswers, hasSecretField),
    [spec, effectiveStatus, resolvedAnswers, hasSecretField],
  );

  const buildFinalAnswers = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const q of questions) {
      const raw = answers[q.id];
      if (q.type === "single" && otherActive[q.id]) {
        const custom = (otherText[q.id] || "").trim();
        if (custom) out[q.id] = custom;
      } else if (q.type === "multi") {
        const list = Array.isArray(raw) ? [...(raw as string[])] : [];
        const custom = otherActive[q.id] ? (otherText[q.id] || "").trim() : "";
        if (custom && !list.includes(custom)) list.push(custom);
        out[q.id] = list;
      } else if (q.type === "confirm") {
        const note = (confirmNote[q.id] || "").trim();
        if (typeof raw === "boolean") {
          out[q.id] = raw;
        }
        if (note) out[`${q.id}_note`] = note;
      } else if (q.type === "number") {
        const str = raw === undefined || raw === null ? "" : String(raw).trim();
        if (str !== "") {
          const parsedNum = Number(str);
          if (Number.isFinite(parsedNum)) {
            out[q.id] = parsedNum;
          }
        }
      } else if (raw !== undefined) {
        out[q.id] = raw;
      }
    }
    return out;
  };

  // Resolved (answered / dismissed) card
  if (!isPending) {
    const isDismissed = effectiveStatus === "dismissed";
    const isDenied = compactSummary.tone === "denied";
    const statusColor = isDismissed
      ? theme.textMuted
      : isDenied
        ? theme.err
        : theme.ok;
    const statusBg = isDismissed
      ? theme.bgElevated
      : isDenied
        ? theme.errBg
        : theme.okBg;
    const statusGlyph = isDenied ? "✕" : isDismissed ? "–" : "✓";

    // Build Q&A display rows for answered non-secret prompts
    const qaRows: Array<{ key: string; header?: string; question: string; answer: string }> = [];
    if (effectiveStatus === "answered" && !hasSecretField) {
      if (questions.length > 0) {
        for (const q of questions) {
          if (q.type === "secret") continue;
          const rawVal = lookupPromptAnswerValue(q, resolvedAnswers, questions.length);
          const ansText = resolveAnswerDisplay(q, rawVal, resolvedAnswers[`${q.id}_note`]);
          qaRows.push({
            key: q.id,
            header: q.header && q.header !== q.question ? q.header : undefined,
            question: q.question,
            answer: ansText,
          });
        }
      } else {
        for (const [k, v] of Object.entries(resolvedAnswers)) {
          if (k === "redacted" || k.endsWith("_note") || v === undefined || v === null || v === "") {
            continue;
          }
          const ansText = Array.isArray(v)
            ? v.map(String).join(", ")
            : typeof v === "boolean"
              ? v
                ? "Yes"
                : "No"
              : typeof v === "object"
                ? JSON.stringify(v)
                : String(v);
          qaRows.push({ key: k, question: k, answer: ansText });
        }
      }
    }

    return (
      <View
        style={[
          styles.resolvedCard,
          { borderColor: theme.border, backgroundColor: theme.bgCard },
        ]}
      >
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setResolvedExpanded((v) => !v);
          }}
          style={({ pressed }) => [styles.resolvedBar, pressStyle(pressed, 0.99)]}
        >
          <View style={[styles.statusGlyphPill, { backgroundColor: statusBg }]}>
            <Text style={[styles.statusGlyphTxt, { color: statusColor }]}>{statusGlyph}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text
              style={[styles.resolvedTitle, { color: theme.text }]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {displayTitle}
            </Text>
            {sourceBadge ? (
              <View style={[styles.badgePill, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
                <Text style={[styles.badgePillTxt, { color: theme.textMuted }]}>{sourceBadge}</Text>
              </View>
            ) : null}
          </View>
          {!resolvedExpanded && (
            <Text
              style={[styles.resolvedCompactAns, { color: statusColor }]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {compactSummary.label}
            </Text>
          )}
          <Text style={[styles.resolvedChev, { color: theme.textDim }]}>
            {resolvedExpanded ? "▾" : "▸"}
          </Text>
        </Pressable>

        {resolvedExpanded && (
          <View style={[styles.resolvedBody, { borderTopColor: theme.border }]}>
            {displayDesc ? (
              <Text
                style={[
                  styles.promptDesc,
                  isCommandDesc && styles.promptDescCmd,
                  { color: theme.textMuted },
                ]}
              >
                {displayDesc}
              </Text>
            ) : null}

            {isDismissed ? (
              <Text style={[styles.mutedNote, { color: theme.textMuted }]}>
                Skipped by user.
              </Text>
            ) : hasSecretField ? (
              <Text style={[styles.mutedNote, { color: theme.textMuted }]}>
                Secret delivered securely (redacted from history)
              </Text>
            ) : qaRows.length > 0 ? (
              <View style={styles.qaList}>
                {qaRows.map((row) => (
                  <View
                    key={row.key}
                    style={[
                      styles.qaItem,
                      { borderColor: theme.border, backgroundColor: theme.bgElevated },
                    ]}
                  >
                    {row.header ? (
                      <Text style={[styles.qaHeader, { color: theme.accent }]}>
                        {row.header}
                      </Text>
                    ) : null}
                    <Text style={[styles.qaQuestion, { color: theme.textSoft }]}>
                      {row.question}
                    </Text>
                    <View style={styles.qaAnswerRow}>
                      <Text style={[styles.qaAnswerPrefix, { color: statusColor }]}>↳</Text>
                      <Text style={[styles.qaAnswerText, { color: theme.text }]}>
                        {row.answer}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={[styles.mutedNote, { color: theme.textMuted }]}>
                {compactSummary.label}
              </Text>
            )}
          </View>
        )}
      </View>
    );
  }

  // Pending interactive prompt card
  const canSubmit = Boolean(onSubmit);
  const firstTypeLabel = questions.length === 1 ? promptTypeBadgeLabel(questions[0].type) : "";

  const handlePressSubmit = () => {
    if (!onSubmit || busy) return;
    const validationErrors = validatePromptAnswers(questions, answers, otherActive, otherText);
    const errKeys = Object.keys(validationErrors);
    if (errKeys.length > 0) {
      setFieldErrors(validationErrors);
      setSubmitErr(
        errKeys.length === 1
          ? validationErrors[errKeys[0]]
          : "Please fix the highlighted fields above before submitting.",
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    setFieldErrors({});
    setSubmitErr("");

    const runSubmit = () => {
      const finalAns = buildFinalAnswers();
      const formatted = formatAnswersMarkdown(questions, finalAns, hasSecretField);
      setBusy(true);
      setSubmitErr("");
      void Promise.resolve(onSubmit(finalAns, formatted))
        .then(() => {
          if (hasSecretField) {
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
        })
        .catch((err: unknown) => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          setSubmitErr(err instanceof Error && err.message ? err.message : "Could not send response. Please retry.");
        })
        .finally(() => setBusy(false));
    };

    if (insecureSecretHost) {
      Alert.alert(
        "Unencrypted HTTP Connection",
        `This host (${hostUrl}) uses an unencrypted HTTP connection. Sending a secret without HTTPS exposes it to interception.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Send Anyway", style: "destructive", onPress: runSubmit },
        ],
      );
      return;
    }
    runSubmit();
  };

  return (
    <View
      style={[
        styles.promptCard,
        {
          borderColor: hasSecretField ? theme.warn : theme.accent,
          backgroundColor: theme.bgCard,
        },
      ]}
    >
      <View style={styles.pendingHeadRow}>
        <View
          style={[
            styles.kindBadge,
            {
              backgroundColor: hasSecretField ? theme.warnBg : theme.accentBg,
            },
          ]}
        >
          <Text
            style={[
              styles.kindBadgeTxt,
              { color: hasSecretField ? theme.warn : theme.accent },
            ]}
          >
            {hasSecretField ? "Secret Input" : "Input Needed"}
          </Text>
        </View>
        {sourceBadge ? (
          <View style={[styles.badgePill, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
            <Text style={[styles.badgePillTxt, { color: theme.textMuted }]}>{sourceBadge}</Text>
          </View>
        ) : null}
        <View style={{ flex: 1 }} />
        {firstTypeLabel ? (
          <Text style={[styles.typeBadgeTxt, { color: theme.textDim }]}>{firstTypeLabel}</Text>
        ) : questions.length > 1 ? (
          <Text style={[styles.typeBadgeTxt, { color: theme.textDim }]}>
            {questions.length} questions
          </Text>
        ) : null}
      </View>

      <Text style={[styles.promptTitle, { color: theme.text }]}>{displayTitle}</Text>

      {displayDesc ? (
        <Text
          style={[
            styles.promptDesc,
            isCommandDesc && styles.promptDescCmd,
            { color: theme.textSoft },
          ]}
        >
          {displayDesc}
        </Text>
      ) : null}

      {insecureSecretHost ? (
        <Text style={{ fontSize: 11.5, color: theme.warn, fontWeight: "600" }}>
          Warning: {hostUrl} uses an unencrypted HTTP connection.
        </Text>
      ) : null}

      {questions.map((q, idx) => {
        const qid = q.id;
        const opts = q.options ?? [];
        const qtype = q.type;
        const isSecretQ = secretQuestionIds.has(qid);
        const cur = answers[qid];
        const isOtherOn = Boolean(otherActive[qid]);
        const fieldErr = fieldErrors[qid] || "";

        return (
          <View
            key={qid}
            style={[
              styles.questionSection,
              idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, paddingTop: 10 },
            ]}
          >
            <View style={styles.questionHeaderRow}>
              {q.header && q.header !== q.question ? (
                <Text style={[styles.qaHeader, { color: theme.accent }]}>{q.header}</Text>
              ) : null}
              {questions.length > 1 ? (
                <Text style={[styles.typeBadgeTxt, { color: theme.textDim }]}>
                  {idx + 1}/{questions.length} · {promptTypeBadgeLabel(qtype)}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.promptQ, { color: theme.text }]}>
              {q.question}
              {q.required || qtype === "confirm" ? (
                <Text style={{ color: theme.err }}> *</Text>
              ) : null}
            </Text>
            {q.description ? (
              <Text style={[styles.promptQDesc, { color: theme.textMuted }]}>
                {q.description}
              </Text>
            ) : null}

            {qtype === "single" || qtype === "multi" ? (
              <View style={{ gap: 6 }}>
                {opts.map((opt) => {
                  const selected =
                    qtype === "multi"
                      ? Array.isArray(cur) && cur.includes(opt.value)
                      : !isOtherOn && cur === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      disabled={!canSubmit}
                      style={({ pressed }) => [
                        styles.promptOpt,
                        {
                          borderColor: selected ? theme.accent : theme.border,
                          backgroundColor: selected ? theme.accentBg : theme.bgInput,
                        },
                        canSubmit && pressStyle(pressed, 0.99),
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        clearFieldError(qid);
                        if (qtype === "multi") {
                          const arr = Array.isArray(cur) ? [...(cur as string[])] : [];
                          const i = arr.indexOf(opt.value);
                          if (i >= 0) arr.splice(i, 1);
                          else arr.push(opt.value);
                          setAnswers((p) => ({ ...p, [qid]: arr }));
                        } else {
                          setOtherActive((p) => ({ ...p, [qid]: false }));
                          setAnswers((p) => ({ ...p, [qid]: opt.value }));
                        }
                      }}
                    >
                      <View style={styles.optRow}>
                        <View
                          style={[
                            qtype === "multi" ? styles.checkIndicator : styles.radioIndicator,
                            {
                              borderColor: selected ? theme.accent : theme.borderStrong,
                              backgroundColor: selected ? theme.accent : "transparent",
                            },
                          ]}
                        >
                          {selected ? (
                            qtype === "multi" ? (
                              <Text style={[styles.checkGlyph, { color: theme.accentText }]}>✓</Text>
                            ) : (
                              <View style={[styles.radioInnerDot, { backgroundColor: theme.accentText }]} />
                            )
                          ) : null}
                        </View>
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <View style={styles.optLabelRow}>
                            <Text style={[styles.optLabelTxt, { color: theme.text }]}>
                              {opt.label}
                            </Text>
                            {opt.recommended ? (
                              <View
                                style={[
                                  styles.recPill,
                                  { backgroundColor: theme.accentBg, borderColor: theme.accent },
                                ]}
                              >
                                <Text style={[styles.recPillTxt, { color: theme.accent }]}>
                                  Recommended
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          {opt.description ? (
                            <Text style={[styles.optDescTxt, { color: theme.textMuted }]}>
                              {opt.description}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    </Pressable>
                  );
                })}

                {q.allowOther && canSubmit ? (
                  <View
                    style={[
                      styles.otherWrap,
                      {
                        borderColor: isOtherOn ? theme.accent : theme.border,
                        backgroundColor: isOtherOn ? theme.accentBg : theme.bgInput,
                      },
                    ]}
                  >
                    <Pressable
                      style={styles.optRow}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        clearFieldError(qid);
                        setOtherActive((p) => ({
                          ...p,
                          [qid]: qtype === "multi" ? !p[qid] : true,
                        }));
                      }}
                    >
                      <View
                        style={[
                          qtype === "multi" ? styles.checkIndicator : styles.radioIndicator,
                          {
                            borderColor: isOtherOn ? theme.accent : theme.borderStrong,
                            backgroundColor: isOtherOn ? theme.accent : "transparent",
                          },
                        ]}
                      >
                        {isOtherOn ? (
                          qtype === "multi" ? (
                            <Text style={[styles.checkGlyph, { color: theme.accentText }]}>✓</Text>
                          ) : (
                            <View style={[styles.radioInnerDot, { backgroundColor: theme.accentText }]} />
                          )
                        ) : null}
                      </View>
                      <Text style={[styles.optLabelTxt, { color: theme.textSoft }]}>
                        {qtype === "multi" ? "Add custom option…" : "Other…"}
                      </Text>
                    </Pressable>
                    {isOtherOn ? (
                      <TextInput
                        style={[
                          styles.promptInput,
                          {
                            marginTop: 8,
                            borderColor: theme.borderStrong,
                            backgroundColor: theme.bgCard,
                            color: theme.text,
                          },
                        ]}
                        placeholder={
                          qtype === "multi" ? "Type custom item…" : "Type your custom answer…"
                        }
                        placeholderTextColor={theme.textDim}
                        value={otherText[qid] || ""}
                        onChangeText={(txt) => {
                          clearFieldError(qid);
                          setOtherText((p) => ({ ...p, [qid]: txt }));
                        }}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : qtype === "confirm" ? (
              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Pressable
                    disabled={!canSubmit}
                    style={[
                      styles.promptOpt,
                      {
                        flex: 1,
                        alignItems: "center",
                        borderColor:
                          cur === true ? theme.ok : fieldErr ? theme.err : theme.border,
                        backgroundColor: cur === true ? theme.okBg : theme.bgInput,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      clearFieldError(qid);
                      setAnswers((p) => ({ ...p, [qid]: true }));
                    }}
                  >
                    <Text style={{ color: theme.text, fontWeight: "600", fontSize: 13 }}>
                      ✓ {q.yesLabel || "Yes"}
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={!canSubmit}
                    style={[
                      styles.promptOpt,
                      {
                        flex: 1,
                        alignItems: "center",
                        borderColor:
                          cur === false ? theme.err : fieldErr ? theme.err : theme.border,
                        backgroundColor: cur === false ? theme.errBg : theme.bgInput,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      clearFieldError(qid);
                      setAnswers((p) => ({ ...p, [qid]: false }));
                    }}
                  >
                    <Text style={{ color: theme.text, fontWeight: "600", fontSize: 13 }}>
                      ✕ {q.noLabel || "No"}
                    </Text>
                  </Pressable>
                </View>
                {canSubmit ? (
                  <TextInput
                    style={[
                      styles.promptInput,
                      {
                        borderColor: theme.borderStrong,
                        backgroundColor: theme.bgInput,
                        color: theme.text,
                      },
                    ]}
                    placeholder="Optional note or guidance…"
                    placeholderTextColor={theme.textDim}
                    value={confirmNote[qid] || ""}
                    onChangeText={(txt) => setConfirmNote((p) => ({ ...p, [qid]: txt }))}
                  />
                ) : null}
              </View>
            ) : qtype === "secret" ? (
              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <TextInput
                    style={[
                      styles.promptInput,
                      {
                        flex: 1,
                        borderColor: fieldErr ? theme.err : theme.borderStrong,
                        backgroundColor: theme.bgInput,
                        color: theme.text,
                      },
                    ]}
                    editable={canSubmit}
                    secureTextEntry={!revealSecret[qid]}
                    autoCorrect={false}
                    autoCapitalize="none"
                    spellCheck={false}
                    autoComplete="off"
                    textContentType="none"
                    placeholder={q.placeholder || "Paste secret, API key, or password…"}
                    placeholderTextColor={theme.textDim}
                    value={String(cur ?? "")}
                    onChangeText={(txt) => {
                      clearFieldError(qid);
                      setAnswers((p) => ({ ...p, [qid]: txt }));
                    }}
                  />
                  {canSubmit ? (
                    <Pressable
                      style={[
                        styles.retryBtn,
                        { borderColor: theme.borderStrong, alignSelf: "center" },
                      ]}
                      onPress={() =>
                        setRevealSecret((p) => ({ ...p, [qid]: !p[qid] }))
                      }
                    >
                      <Text style={[styles.retryTxt, { color: theme.textSoft }]}>
                        {revealSecret[qid] ? "Hide" : "Show"}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                <Text style={{ fontSize: 11, color: theme.textMuted }}>
                  Delivered directly to the waiting agent and automatically redacted from thread history.
                </Text>
              </View>
            ) : qtype === "textarea" ? (
              <TextInput
                style={[
                  styles.promptTextarea,
                  {
                    borderColor: fieldErr ? theme.err : theme.borderStrong,
                    backgroundColor: theme.bgInput,
                    color: theme.text,
                  },
                ]}
                editable={canSubmit}
                multiline
                numberOfLines={4}
                textAlignVertical="top"
                placeholder={q.placeholder || "Write your detailed response…"}
                placeholderTextColor={theme.textDim}
                value={String(cur ?? "")}
                onChangeText={(txt) => {
                  clearFieldError(qid);
                  setAnswers((p) => ({ ...p, [qid]: txt }));
                }}
              />
            ) : (
              <View style={{ gap: 4 }}>
                <TextInput
                  style={[
                    styles.promptInput,
                    {
                      borderColor: fieldErr ? theme.err : theme.borderStrong,
                      backgroundColor: theme.bgInput,
                      color: theme.text,
                    },
                  ]}
                  editable={canSubmit}
                  secureTextEntry={isSecretQ}
                  autoCorrect={!isSecretQ}
                  autoCapitalize={isSecretQ ? "none" : "sentences"}
                  spellCheck={!isSecretQ}
                  autoComplete={isSecretQ ? "off" : undefined}
                  textContentType={isSecretQ ? "none" : undefined}
                  keyboardType={qtype === "number" ? "numeric" : "default"}
                  placeholder={q.placeholder || "Type answer…"}
                  placeholderTextColor={theme.textDim}
                  value={String(cur ?? "")}
                  onChangeText={(txt) => {
                    clearFieldError(qid);
                    setAnswers((p) => ({ ...p, [qid]: txt }));
                  }}
                />
                {qtype === "number" && (q.min !== undefined || q.max !== undefined) ? (
                  <Text style={{ fontSize: 11, color: theme.textMuted }}>
                    {q.min !== undefined && q.max !== undefined
                      ? `Range: ${q.min} – ${q.max}`
                      : q.min !== undefined
                        ? `Min: ${q.min}`
                        : `Max: ${q.max}`}
                  </Text>
                ) : null}
              </View>
            )}
            {fieldErr ? (
              <Text
                accessibilityLiveRegion="polite"
                style={{ fontSize: 11.5, color: theme.err, fontWeight: "600", marginTop: 2 }}
              >
                {fieldErr}
              </Text>
            ) : null}
          </View>
        );
      })}

      {helperNote ? (
        <Text style={{ fontSize: 11.5, color: theme.textMuted }}>{helperNote}</Text>
      ) : null}

      {submitErr ? (
        <View
          accessibilityLiveRegion="polite"
          style={{
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: theme.err,
            backgroundColor: theme.errBg,
          }}
        >
          <Text style={{ fontSize: 12, color: theme.err, fontWeight: "600" }}>{submitErr}</Text>
        </View>
      ) : null}

      {canSubmit ? (
        <View style={styles.footRow}>
          {onDismiss && !isT3Synced ? (
            <Pressable
              style={[styles.retryBtn, { borderColor: theme.borderStrong }]}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Dismiss prompt"
              onPress={() => {
                setBusy(true);
                setSubmitErr("");
                void Promise.resolve(onDismiss())
                  .then(() => setLocalDone("dismissed"))
                  .catch((err: unknown) => {
                    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
                    setSubmitErr(
                      err instanceof Error && err.message
                        ? err.message
                        : "Could not dismiss prompt. Please retry.",
                    );
                  })
                  .finally(() => setBusy(false));
              }}
            >
              <Text style={[styles.retryTxt, { color: theme.textMuted }]}>Dismiss</Text>
            </Pressable>
          ) : null}
          <Pressable
            style={[
              styles.approveBtn,
              { backgroundColor: theme.accent, opacity: busy ? 0.6 : 1 },
            ]}
            disabled={busy}
            onPress={handlePressSubmit}
          >
            <Text style={[styles.approveTxt, { color: theme.accentText }]}>
              {busy
                ? "Sending…"
                : submitLabel
                  ? submitLabel
                  : isT3Synced
                    ? "Reply in Duet"
                    : inlineMode
                      ? "Send Answers"
                      : "Submit"}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  resolvedCard: {
    borderRadius: 11,
    borderWidth: 1,
    overflow: "hidden",
    marginVertical: 4,
  },
  resolvedBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  statusGlyphPill: {
    width: 20,
    height: 20,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  statusGlyphTxt: {
    fontSize: 11,
    fontWeight: "700",
  },
  resolvedTitle: {
    fontSize: 13,
    fontWeight: "600",
    flexShrink: 1,
  },
  resolvedCompactAns: {
    fontSize: 12,
    fontWeight: "600",
    maxWidth: "42%",
  },
  resolvedChev: {
    fontSize: 12,
    paddingLeft: 2,
  },
  resolvedBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 8,
  },
  qaList: {
    gap: 6,
  },
  qaItem: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 3,
  },
  qaHeader: {
    fontSize: 10.5,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  qaQuestion: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  qaAnswerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 5,
    marginTop: 1,
  },
  qaAnswerPrefix: {
    fontSize: 12.5,
    fontWeight: "700",
    lineHeight: 18,
  },
  qaAnswerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 18,
  },
  mutedNote: {
    fontSize: 12,
    lineHeight: 17,
  },
  promptCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
    marginVertical: 6,
  },
  pendingHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  kindBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  kindBadgeTxt: {
    fontSize: 10.5,
    fontWeight: "700",
  },
  badgePill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  badgePillTxt: {
    fontSize: 10,
    fontWeight: "600",
  },
  typeBadgeTxt: {
    fontSize: 11,
    fontWeight: "500",
  },
  promptTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  promptDesc: {
    fontSize: 12.5,
    lineHeight: 17.5,
  },
  promptDescCmd: {
    fontFamily: MONO_FONT,
    fontSize: 11.5,
  },
  questionSection: {
    gap: 6,
  },
  questionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  promptQ: {
    fontSize: 13.5,
    fontWeight: "500",
    lineHeight: 19,
  },
  promptQDesc: {
    fontSize: 12,
    lineHeight: 16.5,
  },
  promptOpt: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  otherWrap: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  optRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
  },
  radioIndicator: {
    width: 16,
    height: 16,
    borderRadius: 999,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  radioInnerDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
  },
  checkIndicator: {
    width: 16,
    height: 16,
    borderRadius: 4,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  checkGlyph: {
    fontSize: 10.5,
    fontWeight: "800",
    lineHeight: 12,
  },
  optLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  optLabelTxt: {
    fontSize: 13,
    fontWeight: "500",
    lineHeight: 18,
  },
  optDescTxt: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  recPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  recPillTxt: {
    fontSize: 10,
    fontWeight: "700",
  },
  promptInput: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13.5,
  },
  promptTextarea: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13.5,
    minHeight: 88,
  },
  footRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  retryBtn: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: 1,
  },
  retryTxt: {
    fontSize: 12,
    fontWeight: "500",
  },
  approveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  approveTxt: {
    fontSize: 12.5,
    fontWeight: "700",
  },
});
