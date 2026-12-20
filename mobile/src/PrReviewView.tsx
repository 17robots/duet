import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { duetApi, openSafeExternalUrl } from "./api";
import { MONO_FONT, useTheme } from "./theme";
import type { PairedHost, PrFullResponse } from "./types";
import { contrastOnFill } from "./ui";

interface PrReviewViewProps {
  host: PairedHost;
  dir: string;
  prNumber: string;
  prTitleHint?: string;
  prUrlHint?: string;
  onSelectPrNumber?: (num: string) => void;
  onOpenRun?: (runId: string) => void;
  onBack?: () => void;
}

function authorName(a?: { login?: string } | string): string {
  if (!a) return "";
  if (typeof a === "string") return a;
  return a.login || "";
}

export function PrReviewView({
  host,
  dir,
  prNumber,
  prTitleHint,
  prUrlHint,
  onSelectPrNumber,
  onOpenRun,
  onBack,
}: PrReviewViewProps) {
  const { theme } = useTheme();
  const [data, setData] = useState<PrFullResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);

  // Review form
  const [reviewBody, setReviewBody] = useState("");
  const [replyOpenId, setReplyOpenId] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState("");

  // Mutations
  const [labelInput, setLabelInput] = useState("");
  const [reviewerInput, setReviewerInput] = useState("");
  const [mergeMethod, setMergeMethod] = useState<"squash" | "merge" | "rebase">("squash");
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [deleteBranchOnMerge, setDeleteBranchOnMerge] = useState(true);
  const [stripAiCredits, setStripAiCredits] = useState(false);
  const [inlinePath, setInlinePath] = useState("");
  const [inlineLine, setInlineLine] = useState("");
  const [inlineBody, setInlineBody] = useState("");
  const [reactOpenId, setReactOpenId] = useState<string | null>(null);

  const loadReqIdRef = useRef(0);

  const load = useCallback(async () => {
    const reqId = ++loadReqIdRef.current;
    setLoading(true);
    setErr("");
    try {
      const res = await duetApi.prFull(host, prNumber, dir);
      if (reqId !== loadReqIdRef.current) return;
      if (!res.ok) {
        setErr(res.error || "Could not load full PR review details");
      }
      setData(res);
    } catch (e) {
      if (reqId !== loadReqIdRef.current) return;
      setErr(e instanceof Error ? e.message : "Failed loading PR");
    } finally {
      if (reqId === loadReqIdRef.current) setLoading(false);
    }
  }, [host, prNumber, dir]);

  useEffect(() => {
    setConfirmMerge(false);
    setStatusMsg("");
    void load();
  }, [load]);

  const submitReview = async (event: "APPROVE" | "COMMENT" | "REQUEST_CHANGES") => {
    if (busy) return;
    if (event === "REQUEST_CHANGES" && !reviewBody.trim()) {
      setErr("Add a note explaining requested changes.");
      return;
    }
    setBusy(true);
    setErr("");
    setStatusMsg("");
    try {
      const res = await duetApi.prReviewAction(host, prNumber, "review", {
        dir,
        event,
        body: reviewBody.trim(),
      });
      if (!res.ok) {
        setErr(res.error || "Review failed");
      } else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setReviewBody("");
        setStatusMsg(
          event === "APPROVE"
            ? "PR approved."
            : event === "REQUEST_CHANGES"
              ? "Changes requested."
              : "Review comment submitted.",
        );
        void load();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Review failed");
    } finally {
      setBusy(false);
    }
  };

  const handleReplyThread = async (threadId: string) => {
    const body = replyBody.trim();
    if (!body || busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await duetApi.prReviewAction(host, prNumber, "reply", {
        dir,
        thread_id: threadId,
        body,
      });
      if (!res.ok) setErr(res.error || "Reply failed");
      else {
        void Haptics.selectionAsync();
        setReplyBody("");
        setReplyOpenId(null);
        setStatusMsg("Replied to review thread.");
        void load();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Reply failed");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleResolve = async (threadId: string, currentlyResolved: boolean) => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await duetApi.prReviewAction(host, prNumber, "resolve", {
        dir,
        thread_id: threadId,
        resolved: !currentlyResolved,
      });
      if (!res.ok) setErr(res.error || "Could not update thread");
      else {
        void Haptics.selectionAsync();
        void load();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Resolve failed");
    } finally {
      setBusy(false);
    }
  };

  const handleReact = async (commentId: string, reaction = "THUMBS_UP") => {
    if (busy || !commentId) return;
    setBusy(true);
    setErr("");
    setReactOpenId(null);
    try {
      const res = await duetApi.prReviewAction(host, prNumber, "react", {
        dir,
        comment_id: commentId,
        reaction,
      });
      if (!res.ok) {
        setErr(res.error || "Reaction failed");
      } else {
        void Haptics.selectionAsync();
        void load();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Reaction failed");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitInlineComment = async () => {
    if (busy || !inlinePath.trim() || !inlineBody.trim()) return;
    setBusy(true);
    setErr("");
    try {
      const res = await duetApi.prReviewAction(host, prNumber, "comment", {
        dir,
        path: inlinePath.trim(),
        line: Number(inlineLine) || 1,
        body: inlineBody.trim(),
      });
      if (!res.ok) setErr(res.error || "Inline comment failed");
      else {
        setInlinePath("");
        setInlineLine("");
        setInlineBody("");
        setStatusMsg("Inline comment posted.");
        void load();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Inline comment failed");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleViewed = async (filePath: string, currentlyViewed: boolean) => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      await duetApi.prViewedSet(host, prNumber, dir, filePath, !currentlyViewed);
      void Haptics.selectionAsync();
      void load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update reviewed state");
    } finally {
      setBusy(false);
    }
  };

  const handleMutate = async (action: string, value = "", method = mergeMethod) => {
    if (busy) return;
    setBusy(true);
    setErr("");
    setStatusMsg("");
    try {
      const res = await duetApi.prMutate(host, prNumber, {
        dir,
        action,
        value,
        method,
        delete_branch: deleteBranchOnMerge,
        strip_agent_credits: stripAiCredits,
      });
      if (!res.ok) setErr(res.error || `PR ${action} failed`);
      else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setStatusMsg(res.output?.trim() || `Updated (${action}).`);
        if (action === "add_label") setLabelInput("");
        if (action === "add_reviewer") setReviewerInput("");
        setConfirmMerge(false);
        void load();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const handleCheckoutWorktree = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await duetApi.gitCheckoutPr(host, dir, prNumber, true);
      if (!res.ok) setErr(res.error || "Checkout failed");
      else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setStatusMsg(`Checked out PR #${prNumber}${res.branch ? ` (${res.branch})` : ""}`);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Checkout failed");
    } finally {
      setBusy(false);
    }
  };

  const pr = data?.pr;
  const title = pr?.title || prTitleHint || `PR #${prNumber}`;
  const url = pr?.url || prUrlHint || "";
  const state = (pr?.state || "OPEN").toUpperCase();
  const isDraft = Boolean(pr?.isDraft);
  const labels = (pr?.labels ?? []).map((l) => (typeof l === "string" ? l : l.name || "")).filter(Boolean);
  const stack = data?.stack ?? [];
  const threads = data?.review_threads ?? [];
  const unresolvedCount = threads.filter((t) => !t.is_resolved).length;
  const loc = data?.loc_breakdown;

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <View style={styles.topRow}>
        {onBack ? (
          <Pressable
            style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
            onPress={onBack}
          >
            <Text style={[styles.smallTxt, { color: theme.text }]}>‹ PRs</Text>
          </Pressable>
        ) : null}
        <Text style={[styles.prNum, { color: theme.accent }]}>#{prNumber}</Text>
        <View style={{ flex: 1 }} />
        <Pressable
          style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
          onPress={() => void load()}
        >
          <Text style={[styles.smallTxt, { color: theme.textSoft }]}>↻</Text>
        </Pressable>
        {url ? (
          <Pressable
            style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
            onPress={() => void openSafeExternalUrl(url)}
          >
            <Text style={[styles.smallTxt, { color: theme.accent }]}>GitHub ↗</Text>
          </Pressable>
        ) : null}
      </View>

      <Text style={[styles.title, { color: theme.text }]}>{title}</Text>
      <View style={styles.metaRow}>
        <View
          style={[
            styles.stateBadge,
            {
              backgroundColor:
                state === "MERGED" ? "#2e1f45" : state === "CLOSED" ? theme.errBg : theme.accentBg,
            },
          ]}
        >
          <Text
            style={[
              styles.stateTxt,
              { color: state === "MERGED" ? "#c084fc" : state === "CLOSED" ? theme.err : theme.ok },
            ]}
          >
            {isDraft ? "DRAFT" : state}
          </Text>
        </View>
        {pr?.headRefName ? (
          <Text style={[styles.mono, { color: theme.textMuted }]} numberOfLines={1}>
            {pr.headRefName} → {pr.baseRefName || "main"}
          </Text>
        ) : null}
      </View>

      {loc && (
        <Text style={[styles.mono, { color: theme.textMuted }]}>
          Code +{loc.code_add ?? 0} / -{loc.code_del ?? 0}
          {(loc.gen_add ?? 0) + (loc.gen_del ?? 0) > 0 ? ` · Generated +${loc.gen_add ?? 0}/-${loc.gen_del ?? 0}` : ""}
          {pr?.reviewDecision ? ` · ${pr.reviewDecision}` : ""}
        </Text>
      )}

      {statusMsg ? <Text style={[styles.okTxt, { color: theme.ok }]}>{statusMsg}</Text> : null}
      {err ? <Text style={[styles.errTxt, { color: theme.err }]}>{err}</Text> : null}

      {loading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : (
        <>
          {/* Stacked PR Layers */}
          {stack.length > 1 && (
            <>
              <Text style={[styles.secLabel, { color: theme.textMuted }]}>
                PR STACK ({stack.length} LAYERS)
              </Text>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                {stack.map((layer, idx) => (
                  <Pressable
                    key={layer.number}
                    style={[
                      styles.stackRow,
                      idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                      layer.current && { backgroundColor: theme.accentBg },
                    ]}
                    onPress={() => {
                      if (!layer.current && onSelectPrNumber) {
                        void Haptics.selectionAsync();
                        onSelectPrNumber(String(layer.number));
                      }
                    }}
                  >
                    <Text style={[styles.mono, { color: layer.current ? theme.accent : theme.textMuted }]}>
                      {layer.layer}/{layer.total} #{layer.number}
                    </Text>
                    <Text style={[styles.stackTitle, { color: theme.text }]} numberOfLines={1}>
                      {layer.title}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}

          {/* PR Description, Linked Threads & Conversation */}
          {pr?.body ? (
            <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 11 }]}>
              <Text style={[styles.secLabel, { color: theme.textMuted, marginTop: 0, marginBottom: 4 }]}>DESCRIPTION</Text>
              <Text selectable style={[styles.commentBody, { color: theme.textSoft }]}>{pr.body}</Text>
            </View>
          ) : null}

          {(data?.linked_threads ?? []).length > 0 && (
            <View style={styles.btnWrap}>
              {(data?.linked_threads ?? []).map((lt) => (
                <Pressable
                  key={lt.run_id}
                  onPress={() => onOpenRun?.(lt.run_id)}
                  style={[styles.labelChip, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
                >
                  <Text style={[styles.tinyTxt, { color: theme.accent }]}>
                    🧵 {lt.title || lt.run_id.slice(0, 8)} →
                  </Text>
                </Pressable>
              ))}
            </View>
          )}

          {(pr?.comments ?? []).length > 0 && (
            <>
              <Text style={[styles.secLabel, { color: theme.textMuted }]}>
                CONVERSATION ({(pr?.comments ?? []).length})
              </Text>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                {(pr?.comments ?? []).slice(-10).map((cm, idx) => (
                  <View
                    key={cm.id || idx}
                    style={[
                      styles.threadBlock,
                      idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    ]}
                  >
                    <Text style={[styles.commentAuthor, { color: theme.text }]}>
                      {authorName(cm.author)}
                    </Text>
                    <Text selectable style={[styles.commentBody, { color: theme.textSoft }]}>
                      {cm.body}
                    </Text>
                  </View>
                ))}
              </View>
            </>
          )}

          {(() => {
            const prFilePaths = (pr?.files ?? [])
              .map((f) => (typeof f === "string" ? f : f?.path || ""))
              .filter(Boolean);
            const allFiles = Array.from(
              new Set([...prFilePaths, ...(data?.viewed_files ?? []), ...(data?.stale_viewed_files ?? [])]),
            );
            if (allFiles.length === 0) return null;
            const viewedCount = allFiles.filter((fp) => (data?.viewed_files ?? []).includes(fp)).length;
            return (
              <>
                <Text style={[styles.secLabel, { color: theme.textMuted }]}>
                  REVIEWED FILES ({viewedCount}/{allFiles.length})
                </Text>
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 10, gap: 6 }]}>
                  {allFiles.map((fp) => {
                    const isViewed = (data?.viewed_files ?? []).includes(fp);
                    const isStale = (data?.stale_viewed_files ?? []).includes(fp);
                    return (
                      <Pressable
                        key={fp}
                        onPress={() => void handleToggleViewed(fp, isViewed)}
                        style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}
                      >
                        <Text style={[styles.mono, { color: isViewed ? theme.textMuted : theme.textSoft, flex: 1 }]} numberOfLines={1}>
                          {isViewed ? "☑" : "☐"} {fp}
                        </Text>
                        {isStale ? <Text style={[styles.tinyTxt, { color: theme.warn }]}>changed</Text> : null}
                      </Pressable>
                    );
                  })}
                </View>
              </>
            );
          })()}

          {/* Submit Code Review */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>SUBMIT REVIEW</Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 11, gap: 8 }]}>
            <TextInput
              style={[
                styles.textArea,
                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
              ]}
              placeholder="Write review summary or comment…"
              placeholderTextColor={theme.textDim}
              multiline
              value={reviewBody}
              onChangeText={setReviewBody}
            />
            <View style={styles.btnWrap}>
              <Pressable
                style={[styles.actBtn, { backgroundColor: theme.ok }]}
                disabled={busy}
                onPress={() => void submitReview("APPROVE")}
              >
                <Text style={[styles.actTxt, { color: contrastOnFill(theme.ok) }]}>Approve</Text>
              </Pressable>
              <Pressable
                style={[styles.actBtn, { borderWidth: 1, borderColor: theme.borderStrong, backgroundColor: theme.bgElevated }]}
                disabled={busy || !reviewBody.trim()}
                onPress={() => void submitReview("COMMENT")}
              >
                <Text style={[styles.actTxt, { color: theme.text }]}>Comment</Text>
              </Pressable>
              <Pressable
                style={[styles.actBtn, { borderWidth: 1, borderColor: theme.err }]}
                disabled={busy}
                onPress={() => void submitReview("REQUEST_CHANGES")}
              >
                <Text style={[styles.actTxt, { color: theme.err }]}>Req Changes</Text>
              </Pressable>
            </View>
          </View>

          {/* Inline Review Threads */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>
            REVIEW THREADS ({unresolvedCount} UNRESOLVED / {threads.length} TOTAL)
          </Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
            {threads.length === 0 ? (
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>No inline review threads.</Text>
            ) : (
              threads.map((th, idx) => (
                <View
                  key={th.id}
                  style={[
                    styles.threadBlock,
                    idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    th.is_resolved && { opacity: 0.65 },
                  ]}
                >
                  <View style={styles.threadHead}>
                    <Text style={[styles.mono, { color: theme.accent, flex: 1 }]} numberOfLines={1}>
                      {th.path}
                      {th.line ? `:${th.line}` : ""}
                    </Text>
                    <Pressable
                      style={[styles.tinyBtn, { borderColor: th.is_resolved ? theme.ok : theme.border }]}
                      disabled={busy}
                      onPress={() => void handleToggleResolve(th.id, th.is_resolved)}
                    >
                      <Text style={[styles.tinyTxt, { color: th.is_resolved ? theme.ok : theme.textSoft }]}>
                        {th.is_resolved ? "✓ Resolved" : "Resolve"}
                      </Text>
                    </Pressable>
                  </View>
                  {(th.comments ?? []).map((c) => (
                    <View key={c.id} style={styles.commentItem}>
                      <View style={styles.commentHead}>
                        <Text style={[styles.commentAuthor, { color: theme.text }]}>{c.author}</Text>
                        <Pressable onPress={() => setReactOpenId((cur) => (cur === c.id ? null : c.id))}>
                          <Text style={[styles.tinyTxt, { color: theme.textMuted }]}>
                            👍 {c.reactions?.THUMBS_UP || ""} +
                          </Text>
                        </Pressable>
                      </View>
                      {reactOpenId === c.id && (
                        <View style={[styles.btnWrap, { marginVertical: 4 }]}>
                          {(
                            [
                              { k: "THUMBS_UP", e: "👍" },
                              { k: "HEART", e: "❤️" },
                              { k: "HOORAY", e: "🎉" },
                              { k: "ROCKET", e: "🚀" },
                              { k: "EYES", e: "👀" },
                              { k: "CONFUSED", e: "😕" },
                              { k: "THUMBS_DOWN", e: "👎" },
                            ] as const
                          ).map((r) => (
                            <Pressable
                              key={r.k}
                              onPress={() => void handleReact(c.id, r.k)}
                              style={[styles.tinyBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                            >
                              <Text style={{ fontSize: 12 }}>{r.e}</Text>
                            </Pressable>
                          ))}
                        </View>
                      )}
                      <Text style={[styles.commentBody, { color: theme.textSoft }]}>{c.body}</Text>
                    </View>
                  ))}
                  {replyOpenId === th.id ? (
                    <View style={styles.inlineRow}>
                      <TextInput
                        style={[
                          styles.inlineInput,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        placeholder="Reply to thread…"
                        placeholderTextColor={theme.textDim}
                        value={replyBody}
                        onChangeText={setReplyBody}
                      />
                      <Pressable
                        style={[styles.smallBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                        disabled={busy || !replyBody.trim()}
                        onPress={() => void handleReplyThread(th.id)}
                      >
                        <Text style={[styles.smallTxt, { color: theme.accentText }]}>Send</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Pressable onPress={() => setReplyOpenId(th.id)}>
                      <Text style={[styles.tinyTxt, { color: theme.accent }]}>Reply ↩</Text>
                    </Pressable>
                  )}
                </View>
              ))
            )}
          </View>

          {/* Add New Inline File/Line Comment */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>NEW INLINE COMMENT</Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 10, gap: 7 }]}>
            <View style={styles.inlineRow}>
              <TextInput
                style={[styles.inlineInput, { flex: 2, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                placeholder="src/file.ts"
                placeholderTextColor={theme.textDim}
                value={inlinePath}
                onChangeText={setInlinePath}
                autoCapitalize="none"
              />
              <TextInput
                style={[styles.inlineInput, { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                placeholder="Line #"
                placeholderTextColor={theme.textDim}
                keyboardType="number-pad"
                value={inlineLine}
                onChangeText={setInlineLine}
              />
            </View>
            <View style={styles.inlineRow}>
              <TextInput
                style={[styles.inlineInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                placeholder="Inline comment text…"
                placeholderTextColor={theme.textDim}
                value={inlineBody}
                onChangeText={setInlineBody}
              />
              <Pressable
                style={[styles.smallBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                disabled={busy || !inlinePath.trim() || !inlineBody.trim()}
                onPress={() => void handleSubmitInlineComment()}
              >
                <Text style={[styles.smallTxt, { color: theme.accentText }]}>Post</Text>
              </Pressable>
            </View>
          </View>

          {/* Labels, Reviewers, Auto-Merge & Merge Controls */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>
            LABELS, REVIEWERS &amp; MERGE
          </Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 11, gap: 9 }]}>
            {labels.length > 0 && (
              <View style={styles.btnWrap}>
                {labels.map((lbl) => (
                  <Pressable
                    key={lbl}
                    style={[styles.labelChip, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                    onPress={() => void handleMutate("remove_label", lbl)}
                  >
                    <Text style={[styles.tinyTxt, { color: theme.textSoft }]}>{lbl} ×</Text>
                  </Pressable>
                ))}
              </View>
            )}
            <View style={styles.inlineRow}>
              <TextInput
                style={[styles.inlineInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                placeholder="Add label…"
                placeholderTextColor={theme.textDim}
                value={labelInput}
                onChangeText={setLabelInput}
                autoCapitalize="none"
              />
              <Pressable
                style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                disabled={!labelInput.trim() || busy}
                onPress={() => void handleMutate("add_label", labelInput.trim())}
              >
                <Text style={[styles.smallTxt, { color: theme.text }]}>+ Label</Text>
              </Pressable>
            </View>
            <View style={styles.inlineRow}>
              <TextInput
                style={[styles.inlineInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                placeholder="Request reviewer (@user)…"
                placeholderTextColor={theme.textDim}
                value={reviewerInput}
                onChangeText={setReviewerInput}
                autoCapitalize="none"
              />
              <Pressable
                style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                disabled={!reviewerInput.trim() || busy}
                onPress={() => void handleMutate("add_reviewer", reviewerInput.trim().replace(/^@/, ""))}
              >
                <Text style={[styles.smallTxt, { color: theme.text }]}>+ Reviewer</Text>
              </Pressable>
            </View>

            <View style={styles.btnWrap}>
              <Pressable
                style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                disabled={busy}
                onPress={() => void handleCheckoutWorktree()}
              >
                <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Checkout Worktree</Text>
              </Pressable>
              {state === "OPEN" && (
                <>
                  <Pressable
                    style={[styles.smallBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
                    disabled={busy}
                    onPress={() => void handleMutate(pr?.autoMergeRequest ? "disable_auto_merge" : "auto_merge", "", mergeMethod)}
                  >
                    <Text style={[styles.smallTxt, { color: theme.accent }]}>
                      {pr?.autoMergeRequest ? "Disable Auto-Merge" : "Auto-Merge"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                    disabled={busy}
                    onPress={() => void handleMutate(isDraft ? "ready" : "draft")}
                  >
                    <Text style={[styles.smallTxt, { color: theme.textSoft }]}>
                      {isDraft ? "Mark Ready" : "Convert to Draft"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, { borderColor: theme.err, backgroundColor: theme.errBg }]}
                    disabled={busy}
                    onPress={() => void handleMutate("close")}
                  >
                    <Text style={[styles.smallTxt, { color: theme.err }]}>Close PR</Text>
                  </Pressable>
                </>
              )}
            </View>

            {state === "OPEN" && !isDraft && (
              <View style={styles.btnWrap}>
                <Pressable
                  onPress={() => setDeleteBranchOnMerge((v) => !v)}
                  style={[styles.tinyBtn, { borderColor: deleteBranchOnMerge ? theme.accent : theme.border }]}
                >
                  <Text style={[styles.tinyTxt, { color: deleteBranchOnMerge ? theme.accent : theme.textMuted }]}>
                    {deleteBranchOnMerge ? "☑" : "☐"} Delete branch
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setStripAiCredits((v) => !v)}
                  style={[styles.tinyBtn, { borderColor: stripAiCredits ? theme.accent : theme.border }]}
                >
                  <Text style={[styles.tinyTxt, { color: stripAiCredits ? theme.accent : theme.textMuted }]}>
                    {stripAiCredits ? "☑" : "☐"} Strip AI credits
                  </Text>
                </Pressable>
              </View>
            )}

            {state === "OPEN" && !isDraft && (
              <View style={styles.inlineRow}>
                {(["squash", "merge", "rebase"] as const).map((m) => (
                  <Pressable
                    key={m}
                    style={[
                      styles.tinyBtn,
                      {
                        borderColor: mergeMethod === m ? theme.accent : theme.border,
                        backgroundColor: mergeMethod === m ? theme.accentBg : "transparent",
                      },
                    ]}
                    onPress={() => setMergeMethod(m)}
                  >
                    <Text style={[styles.tinyTxt, { color: mergeMethod === m ? theme.accent : theme.textMuted }]}>
                      {m}
                    </Text>
                  </Pressable>
                ))}
                <Pressable
                  style={[
                    styles.actBtn,
                    { backgroundColor: confirmMerge ? theme.warn : theme.ok, marginLeft: "auto" },
                  ]}
                  disabled={busy}
                  onPress={() => {
                    if (!confirmMerge) setConfirmMerge(true);
                    else void handleMutate("merge_clean", "", mergeMethod);
                  }}
                >
                  <Text style={[styles.actTxt, { color: contrastOnFill(confirmMerge ? theme.warn : theme.ok) }]}>
                    {confirmMerge ? `Confirm ${mergeMethod}` : "Merge PR"}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 12, paddingBottom: 32, gap: 9 },
  center: { paddingVertical: 32, alignItems: "center" },
  topRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  prNum: { fontSize: 14, fontWeight: "800", fontFamily: MONO_FONT },
  title: { fontSize: 15.5, fontWeight: "700" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  stateBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  stateTxt: { fontSize: 10.5, fontWeight: "800" },
  mono: { fontSize: 11.5, fontFamily: MONO_FONT },
  secLabel: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.7, marginTop: 4 },
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  stackRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 11, paddingVertical: 9 },
  stackTitle: { flex: 1, fontSize: 12.5, fontWeight: "600" },
  textArea: { minHeight: 62, borderRadius: 9, borderWidth: 1, padding: 9, fontSize: 12.5, textAlignVertical: "top" },
  btnWrap: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  actBtn: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 8 },
  actTxt: { fontSize: 12, fontWeight: "700" },
  smallBtn: { paddingHorizontal: 9, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  smallTxt: { fontSize: 11.5, fontWeight: "600" },
  tinyBtn: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1 },
  tinyTxt: { fontSize: 11, fontWeight: "600" },
  emptyTxt: { padding: 12, fontSize: 12.5 },
  threadBlock: { padding: 11, gap: 7 },
  threadHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  commentItem: { gap: 2, paddingLeft: 6 },
  commentHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  commentAuthor: { fontSize: 12, fontWeight: "700" },
  commentBody: { fontSize: 12.2, lineHeight: 17 },
  inlineRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  inlineInput: { flex: 1, height: 34, borderRadius: 8, borderWidth: 1, paddingHorizontal: 9, fontSize: 12 },
  labelChip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  okTxt: { fontSize: 12, fontWeight: "600" },
  errTxt: { fontSize: 12 },
});
