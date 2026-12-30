import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { duetApi, openSafeExternalUrl } from "./api";
import { parsePrUrl, prChecksSummary, type PrReference, usePrInspect } from "./prUtils";
import { MONO_FONT, useTheme } from "./theme";
import type { PairedHost, PrFullResponse } from "./types";
import { contrastOnFill } from "./ui";

interface PrReviewViewProps {
  host: PairedHost;
  dir: string;
  prNumber: string;
  prTitleHint?: string;
  prUrlHint?: string;
  compactReviewOnly?: boolean;
  onSelectPrNumber?: (num: string) => void;
  onOpenRun?: (runId: string) => void;
  onBack?: () => void;
}

function authorName(a?: { login?: string } | string): string {
  if (!a) return "";
  if (typeof a === "string") return a;
  return a.login || "";
}

function extractHandles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const val =
      typeof item === "string"
        ? item.trim()
        : item && typeof item === "object"
          ? String((item as { login?: string; name?: string }).login || (item as { name?: string }).name || "").trim()
          : "";
    if (val && !seen.has(val)) {
      seen.add(val);
      out.push(val);
    }
  }
  return out;
}

export function PrReviewView({
  host,
  dir,
  prNumber,
  prTitleHint,
  prUrlHint,
  compactReviewOnly = false,
  onSelectPrNumber,
  onOpenRun,
  onBack,
}: PrReviewViewProps) {
  const { theme } = useTheme();
  const [data, setData] = useState<PrFullResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [viewedSaving, setViewedSaving] = useState<Record<string, boolean>>({});

  // Review form
  const [reviewBody, setReviewBody] = useState("");
  const [replyOpenId, setReplyOpenId] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState("");

  // Mutations
  const [labelInput, setLabelInput] = useState("");
  const [reviewerInput, setReviewerInput] = useState("");
  const [assigneeInput, setAssigneeInput] = useState("");
  const [editingMeta, setEditingMeta] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [mergeMethod, setMergeMethod] = useState<"squash" | "merge" | "rebase">("squash");
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [deleteBranchOnMerge, setDeleteBranchOnMerge] = useState(true);
  const [stripAiCredits, setStripAiCredits] = useState(false);
  const [inlinePath, setInlinePath] = useState("");
  const [inlineLine, setInlineLine] = useState("");
  const [inlineBody, setInlineBody] = useState("");
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [customInlinePath, setCustomInlinePath] = useState(false);
  const [reactOpenId, setReactOpenId] = useState<string | null>(null);

  const loadReqIdRef = useRef(0);
  const mountedRef = useRef(true);
  const rerunTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewedSavingRef = useRef<Record<string, boolean>>({});
  const contextKey = `${host.id}\0${dir}\0${prNumber}`;
  const contextKeyRef = useRef(contextKey);
  contextKeyRef.current = contextKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (rerunTimerRef.current) {
        clearTimeout(rerunTimerRef.current);
        rerunTimerRef.current = null;
      }
    };
  }, []);

  const prRef = useMemo<PrReference>(() => {
    const rawUrl = data?.pr?.url || prUrlHint || "";
    const parsed = rawUrl ? parsePrUrl(rawUrl) : null;
    if (parsed) return { ...parsed, titleHint: data?.pr?.title || prTitleHint };
    return {
      url: rawUrl,
      repo: data?.owner_repo || "",
      number: String(prNumber),
      titleHint: data?.pr?.title || prTitleHint,
    };
  }, [data?.pr?.url, data?.pr?.title, data?.owner_repo, prUrlHint, prTitleHint, prNumber]);

  // Fast reactive PR inspection + 10s auto-polling whenever checks_pending > 0
  const {
    data: inspectData,
    loading: inspectLoading,
    refresh: refreshInspect,
  } = usePrInspect(host, prRef, { dir, enabled: !compactReviewOnly });

  const load = useCallback(async () => {
    const reqId = ++loadReqIdRef.current;
    const reqCtx = contextKeyRef.current;
    setLoading(true);
    setErr("");
    try {
      const res = await duetApi.prFull(host, prNumber, dir);
      if (!mountedRef.current || reqId !== loadReqIdRef.current || contextKeyRef.current !== reqCtx) return;
      if (!res.ok) {
        setErr(res.error || "Could not load full PR review details");
      }
      setData(res);
    } catch (e) {
      if (!mountedRef.current || reqId !== loadReqIdRef.current || contextKeyRef.current !== reqCtx) return;
      setErr(e instanceof Error ? e.message : "Failed loading PR");
    } finally {
      if (mountedRef.current && reqId === loadReqIdRef.current && contextKeyRef.current === reqCtx) {
        setLoading(false);
      }
    }
  }, [host, prNumber, dir]);

  // Immediately clear stale PR display, draft inputs, and pending timers whenever target PR context changes
  useEffect(() => {
    if (rerunTimerRef.current) {
      clearTimeout(rerunTimerRef.current);
      rerunTimerRef.current = null;
    }
    loadReqIdRef.current += 1;
    viewedSavingRef.current = {};
    setData(null);
    setLoading(true);
    setErr("");
    setStatusMsg("");
    setBusyAction(null);
    setViewedSaving({});
    setReviewBody("");
    setReplyOpenId(null);
    setReplyBody("");
    setLabelInput("");
    setReviewerInput("");
    setAssigneeInput("");
    setEditingMeta(false);
    setEditTitle("");
    setEditBody("");
    setConfirmMerge(false);
    setInlinePath("");
    setInlineLine("");
    setInlineBody("");
    setFilePickerOpen(false);
    setCustomInlinePath(false);
    setReactOpenId(null);
  }, [host.id, dir, prNumber]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRefreshAll = async () => {
    if (busyAction === "refresh") return;
    const reqCtx = contextKeyRef.current;
    setBusyAction("refresh");
    try {
      await Promise.all(compactReviewOnly ? [load()] : [load(), refreshInspect(true)]);
    } finally {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setBusyAction((cur) => (cur === "refresh" ? null : cur));
      }
    }
  };

  const handleRerunFailed = async () => {
    if (busyAction) return;
    const reqCtx = contextKeyRef.current;
    setBusyAction("rerun");
    setErr("");
    setStatusMsg("");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const res = await duetApi.prRerun(host, {
        url: inspectData?.url || prRef.url,
        number: String(prNumber),
        dir,
      });
      if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
      if (!res.ok) setErr(res.error || "Rerun failed");
      else {
        const countSuffix =
          typeof res.rerun_count === "number" && res.rerun_count > 0
            ? ` (${res.rerun_count} workflow${res.rerun_count === 1 ? "" : "s"})`
            : "";
        setStatusMsg(res.message || `Re-triggered failed checks${countSuffix}.`);
        // Wait ~1.8s so GitHub flips checks to pending and the 10s live poll kicks in
        if (rerunTimerRef.current) clearTimeout(rerunTimerRef.current);
        rerunTimerRef.current = setTimeout(() => {
          rerunTimerRef.current = null;
          if (mountedRef.current && contextKeyRef.current === reqCtx) void refreshInspect(true);
        }, 1800);
      }
    } catch (e) {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setErr(e instanceof Error ? e.message : "Rerun failed");
      }
    } finally {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setBusyAction((cur) => (cur === "rerun" ? null : cur));
      }
    }
  };

  const submitReview = async (event: "APPROVE" | "COMMENT" | "REQUEST_CHANGES") => {
    if (busyAction) return;
    if (event === "REQUEST_CHANGES" && !reviewBody.trim()) {
      setErr("Add a note explaining requested changes.");
      return;
    }
    const reqCtx = contextKeyRef.current;
    const actionKey =
      event === "APPROVE" ? "approve" : event === "REQUEST_CHANGES" ? "request_changes" : "comment";
    setBusyAction(actionKey);
    setErr("");
    setStatusMsg("");
    try {
      const res = await duetApi.prReviewAction(host, prNumber, "review", {
        dir,
        event,
        body: reviewBody.trim(),
      });
      if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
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
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setErr(e instanceof Error ? e.message : "Review failed");
      }
    } finally {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setBusyAction((cur) => (cur === actionKey ? null : cur));
      }
    }
  };

  const handleReplyThread = async (threadId: string) => {
    const body = replyBody.trim();
    if (!body || busyAction) return;
    const reqCtx = contextKeyRef.current;
    const actionKey = `reply:${threadId}`;
    setBusyAction(actionKey);
    setErr("");
    try {
      const res = await duetApi.prReviewAction(host, prNumber, "reply", {
        dir,
        thread_id: threadId,
        body,
      });
      if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
      if (!res.ok) setErr(res.error || "Reply failed");
      else {
        void Haptics.selectionAsync();
        setReplyBody("");
        setReplyOpenId(null);
        setStatusMsg("Replied to review thread.");
        void load();
      }
    } catch (e) {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setErr(e instanceof Error ? e.message : "Reply failed");
      }
    } finally {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setBusyAction((cur) => (cur === actionKey ? null : cur));
      }
    }
  };

  const handleToggleResolve = async (threadId: string, currentlyResolved: boolean) => {
    if (busyAction) return;
    const reqCtx = contextKeyRef.current;
    const actionKey = `resolve:${threadId}`;
    setBusyAction(actionKey);
    setErr("");
    try {
      const res = await duetApi.prReviewAction(host, prNumber, "resolve", {
        dir,
        thread_id: threadId,
        resolved: !currentlyResolved,
      });
      if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
      if (!res.ok) setErr(res.error || "Could not update thread");
      else {
        void Haptics.selectionAsync();
        void load();
      }
    } catch (e) {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setErr(e instanceof Error ? e.message : "Resolve failed");
      }
    } finally {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setBusyAction((cur) => (cur === actionKey ? null : cur));
      }
    }
  };

  const handleReact = async (commentId: string, reaction = "THUMBS_UP") => {
    if (busyAction || !commentId) return;
    const reqCtx = contextKeyRef.current;
    const actionKey = `react:${commentId}`;
    setBusyAction(actionKey);
    setErr("");
    setReactOpenId(null);
    try {
      const res = await duetApi.prReviewAction(host, prNumber, "react", {
        dir,
        comment_id: commentId,
        reaction,
      });
      if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
      if (!res.ok) {
        setErr(res.error || "Reaction failed");
      } else {
        void Haptics.selectionAsync();
        void load();
      }
    } catch (e) {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setErr(e instanceof Error ? e.message : "Reaction failed");
      }
    } finally {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setBusyAction((cur) => (cur === actionKey ? null : cur));
      }
    }
  };

  const handleSubmitInlineComment = async () => {
    if (busyAction || !inlinePath.trim() || !inlineBody.trim()) return;
    const reqCtx = contextKeyRef.current;
    setBusyAction("inline_comment");
    setErr("");
    try {
      const res = await duetApi.prReviewAction(host, prNumber, "comment", {
        dir,
        path: inlinePath.trim(),
        line: Number(inlineLine) || 1,
        body: inlineBody.trim(),
      });
      if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
      if (!res.ok) setErr(res.error || "Inline comment failed");
      else {
        setInlinePath("");
        setInlineLine("");
        setInlineBody("");
        setStatusMsg("Inline comment posted.");
        void load();
      }
    } catch (e) {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setErr(e instanceof Error ? e.message : "Inline comment failed");
      }
    } finally {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setBusyAction((cur) => (cur === "inline_comment" ? null : cur));
      }
    }
  };

  const handleToggleViewed = async (filePath: string, currentlyViewed: boolean) => {
    if (viewedSaving[filePath] || viewedSavingRef.current[filePath]) return;
    const reqCtx = contextKeyRef.current;
    const nextViewed = !currentlyViewed;
    const wasStale = Boolean(data?.stale_viewed_files?.includes(filePath));
    void Haptics.selectionAsync();
    setErr("");

    // Optimistic local state update without triggering a full 4-gh reload
    setData((prev) => {
      if (!prev) return prev;
      const curViewed = prev.viewed_files ?? [];
      const updatedViewed = nextViewed
        ? curViewed.includes(filePath)
          ? curViewed
          : [...curViewed, filePath]
        : curViewed.filter((p) => p !== filePath);
      const updatedStale = nextViewed
        ? (prev.stale_viewed_files ?? []).filter((p) => p !== filePath)
        : prev.stale_viewed_files;
      return {
        ...prev,
        viewed_files: updatedViewed,
        stale_viewed_files: updatedStale,
      };
    });
    viewedSavingRef.current[filePath] = true;
    setViewedSaving((prev) => ({ ...prev, [filePath]: true }));
    try {
      await duetApi.prViewedSet(host, prNumber, dir, filePath, nextViewed);
    } catch (e) {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setData((prev) => {
          if (!prev) return prev;
          const curViewed = prev.viewed_files ?? [];
          const revertedViewed = currentlyViewed
            ? curViewed.includes(filePath)
              ? curViewed
              : [...curViewed, filePath]
            : curViewed.filter((p) => p !== filePath);
          const curStale = prev.stale_viewed_files ?? [];
          const revertedStale =
            wasStale && nextViewed
              ? curStale.includes(filePath)
                ? curStale
                : [...curStale, filePath]
              : curStale;
          return {
            ...prev,
            viewed_files: revertedViewed,
            stale_viewed_files: revertedStale,
          };
        });
        setErr(e instanceof Error ? e.message : "Could not update reviewed state");
      }
    } finally {
      if (contextKeyRef.current === reqCtx) {
        delete viewedSavingRef.current[filePath];
      }
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setViewedSaving((prev) => {
          if (!prev[filePath]) return prev;
          const copy = { ...prev };
          delete copy[filePath];
          return copy;
        });
      }
    }
  };

  const handleMutate = async (
    action: string,
    value = "",
    method = mergeMethod,
    extra?: { title?: string; body?: string; base?: string },
  ) => {
    if (busyAction) return;
    const reqCtx = contextKeyRef.current;
    const actionKey =
      action === "remove_label" || action === "remove_reviewer" || action === "remove_assignee"
        ? `${action}:${value}`
        : action;
    setBusyAction(actionKey);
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
        ...extra,
      });
      if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
      if (!res.ok) setErr(res.error || `PR ${action} failed`);
      else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setStatusMsg(res.output?.trim() || `Updated (${action}).`);
        if (action === "add_label") setLabelInput("");
        if (action === "add_reviewer") setReviewerInput("");
        if (action === "add_assignee") setAssigneeInput("");
        if (action === "edit_meta") setEditingMeta(false);
        setConfirmMerge(false);
        void load();
        if (!compactReviewOnly) void refreshInspect(true);
      }
    } catch (e) {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setErr(e instanceof Error ? e.message : "Action failed");
      }
    } finally {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setBusyAction((cur) => (cur === actionKey ? null : cur));
      }
    }
  };

  const openEditMeta = () => {
    setEditTitle(pr?.title || prTitleHint || "");
    setEditBody(pr?.body || "");
    setEditingMeta(true);
  };

  const confirmApproveReview = () => {
    if (isBusy) return;
    const reqCtx = contextKeyRef.current;
    Alert.alert(
      "Approve Pull Request?",
      `Submit an approval review for PR #${prNumber} ("${title}") on GitHub?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Approve",
          onPress: () => {
            if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
            void submitReview("APPROVE");
          },
        },
      ],
    );
  };

  const confirmRemovePrItem = (heading: string, detail: string, onConfirm: () => void) => {
    if (isBusy) return;
    const reqCtx = contextKeyRef.current;
    Alert.alert(heading, detail, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => {
          if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
          onConfirm();
        },
      },
    ]);
  };

  const confirmClosePr = () => {
    if (isBusy) return;
    const reqCtx = contextKeyRef.current;
    Alert.alert(
      "Close Pull Request?",
      `Close PR #${prNumber} ("${title}") without merging? You can reopen it later if needed.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Close PR",
          style: "destructive",
          onPress: () => {
            if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
            void handleMutate("close");
          },
        },
      ],
    );
  };

  const handleCheckoutWorktree = async () => {
    if (busyAction) return;
    const reqCtx = contextKeyRef.current;
    setBusyAction("checkout");
    setErr("");
    try {
      const res = await duetApi.gitCheckoutPr(host, dir, prNumber, true);
      if (!mountedRef.current || contextKeyRef.current !== reqCtx) return;
      if (!res.ok) setErr(res.error || "Checkout failed");
      else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setStatusMsg(`Checked out PR #${prNumber}${res.branch ? ` (${res.branch})` : ""}`);
      }
    } catch (e) {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setErr(e instanceof Error ? e.message : "Checkout failed");
      }
    } finally {
      if (mountedRef.current && contextKeyRef.current === reqCtx) {
        setBusyAction((cur) => (cur === "checkout" ? null : cur));
      }
    }
  };

  const pr = data?.pr;
  const title = pr?.title || prTitleHint || `PR #${prNumber}`;
  const url = pr?.url || prUrlHint || "";
  const state = (pr?.state || "OPEN").toUpperCase();
  const isDraft = Boolean(pr?.isDraft);
  const labels = (pr?.labels ?? []).map((l) => (typeof l === "string" ? l : l.name || "")).filter(Boolean);
  const reviewers = useMemo(() => extractHandles(pr?.reviewRequests), [pr?.reviewRequests]);
  const assignees = useMemo(
    () => extractHandles((pr as { assignees?: unknown } | undefined)?.assignees),
    [pr],
  );
  const prFilePaths = useMemo(
    () =>
      Array.from(
        new Set(
          (pr?.files ?? [])
            .map((f) => (typeof f === "string" ? f : f?.path || ""))
            .filter(Boolean),
        ),
      ),
    [pr?.files],
  );
  const stack = data?.stack ?? [];
  const threads = data?.review_threads ?? [];
  const unresolvedCount = threads.filter((t) => !t.is_resolved).length;
  const loc = data?.loc_breakdown;
  const checksSummary = prChecksSummary(inspectData);
  const sortedChecks = useMemo(() => {
    const list = inspectData?.checks ?? [];
    const rank = (b: string) => (b === "fail" ? 0 : b === "pending" ? 1 : b === "pass" ? 2 : 3);
    return [...list].sort((a, b) => rank(a.bucket) - rank(b.bucket) || a.name.localeCompare(b.name));
  }, [inspectData?.checks]);
  const isBusy = Boolean(busyAction);

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={styles.body}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={busyAction === "refresh"}
          tintColor={theme.accent}
          colors={[theme.accent]}
          onRefresh={() => void handleRefreshAll()}
        />
      }
    >
      {!compactReviewOnly && (
        <>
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
              disabled={isBusy}
              onPress={openEditMeta}
            >
              <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Edit</Text>
            </Pressable>
            <Pressable
              style={[styles.smallBtn, styles.btnInlineRow, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
              disabled={busyAction === "refresh" || loading}
              onPress={() => void handleRefreshAll()}
            >
              {busyAction === "refresh" || (loading && Boolean(data)) ? (
                <>
                  <ActivityIndicator size="small" color={theme.textSoft} style={styles.miniSpinner} />
                  <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Refreshing…</Text>
                </>
              ) : (
                <Text style={[styles.smallTxt, { color: theme.textSoft }]}>↻</Text>
              )}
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
        </>
      )}

      {editingMeta && (
        <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.accentBorder, padding: 11, gap: 8 }]}>
          <Text style={[styles.secLabel, { color: theme.accent, marginTop: 0 }]}>EDIT PR TITLE &amp; DESCRIPTION</Text>
          <TextInput
            style={[styles.inlineInput, { flex: 0, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
            placeholder="Pull request title…"
            placeholderTextColor={theme.textDim}
            value={editTitle}
            onChangeText={setEditTitle}
          />
          <TextInput
            style={[styles.textArea, { minHeight: 88, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
            placeholder="Pull request description…"
            placeholderTextColor={theme.textDim}
            multiline
            value={editBody}
            onChangeText={setEditBody}
          />
          <View style={styles.btnWrap}>
            <Pressable
              style={[
                styles.actBtn,
                styles.btnInlineRow,
                { backgroundColor: theme.accent, opacity: isBusy || !editTitle.trim() ? 0.55 : 1 },
              ]}
              disabled={isBusy || !editTitle.trim()}
              onPress={() =>
                void handleMutate("edit_meta", "", mergeMethod, {
                  title: editTitle.trim(),
                  body: editBody,
                })
              }
            >
              {busyAction === "edit_meta" ? (
                <>
                  <ActivityIndicator size="small" color={theme.accentText} style={styles.miniSpinner} />
                  <Text style={[styles.actTxt, { color: theme.accentText }]}>Saving…</Text>
                </>
              ) : (
                <Text style={[styles.actTxt, { color: theme.accentText }]}>Save Changes</Text>
              )}
            </Pressable>
            <Pressable
              style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
              disabled={busyAction === "edit_meta"}
              onPress={() => setEditingMeta(false)}
            >
              <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      )}

      {statusMsg ? <Text style={[styles.okTxt, { color: theme.ok }]}>{statusMsg}</Text> : null}
      {err ? <Text style={[styles.errTxt, { color: theme.err }]}>{err}</Text> : null}
      {inspectData?.diff_truncated ? (
        <View
          style={[
            styles.card,
            { backgroundColor: theme.warnBg, borderColor: theme.warn, paddingHorizontal: 10, paddingVertical: 7 },
          ]}
        >
          <Text style={[styles.tinyTxt, { color: theme.warn }]}>
            Large PR diff was truncated for mobile preview. Open on GitHub for the complete diff.
          </Text>
        </View>
      ) : null}

      {loading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : (
        <>
          {/* Live CI Checks Summary & Auto-Polling */}
          {!compactReviewOnly && (sortedChecks.length > 0 || inspectLoading) && (
            <>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={[styles.secLabel, { color: theme.textMuted, marginTop: 0 }]}>
                    CI CHECKS{checksSummary.label ? ` · ${checksSummary.label.toUpperCase()}` : ""}
                  </Text>
                  {(inspectLoading || (inspectData?.checks_pending ?? 0) > 0) && (
                    <ActivityIndicator size="small" color={theme.warn} style={styles.miniSpinner} />
                  )}
                </View>
                {(inspectData?.checks_fail ?? 0) > 0 && (
                  <Pressable
                    style={[styles.tinyBtn, styles.btnInlineRow, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                    disabled={isBusy}
                    onPress={() => void handleRerunFailed()}
                  >
                    {busyAction === "rerun" ? (
                      <>
                        <ActivityIndicator size="small" color={theme.text} style={styles.miniSpinner} />
                        <Text style={[styles.tinyTxt, { color: theme.text }]}>Rerunning…</Text>
                      </>
                    ) : (
                      <Text style={[styles.tinyTxt, { color: theme.text }]}>Rerun Failed</Text>
                    )}
                  </Pressable>
                )}
              </View>
              {sortedChecks.length > 0 && (
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  {sortedChecks.slice(0, 12).map((chk, idx) => {
                    const isPending = chk.bucket === "pending";
                    const cColor =
                      chk.bucket === "pass"
                        ? theme.ok
                        : chk.bucket === "fail"
                          ? theme.err
                          : isPending
                            ? theme.warn
                            : theme.textMuted;
                    const glyph =
                      chk.bucket === "pass" ? "✓" : chk.bucket === "fail" ? "✕" : chk.bucket === "skipping" ? "○" : "⋯";
                    return (
                      <Pressable
                        key={`${chk.name}-${idx}`}
                        style={[
                          styles.stackRow,
                          idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                        ]}
                        onPress={() => {
                          if (chk.link) void openSafeExternalUrl(chk.link);
                        }}
                      >
                        {isPending ? (
                          <ActivityIndicator size="small" color={theme.warn} style={styles.miniSpinner} />
                        ) : (
                          <Text style={{ fontSize: 12, fontWeight: "700", color: cColor, width: 14, textAlign: "center" }}>
                            {glyph}
                          </Text>
                        )}
                        <Text style={[styles.stackTitle, { color: theme.text }]} numberOfLines={1}>
                          {chk.name}
                        </Text>
                        <Text style={[styles.tinyTxt, { color: cColor }]}>
                          {(chk.state || chk.bucket || "pending").toLowerCase()}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </>
          )}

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
          {!compactReviewOnly && pr?.body ? (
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
                    {lt.title || lt.run_id.slice(0, 8)} →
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
                style={[styles.actBtn, styles.btnInlineRow, { backgroundColor: theme.ok, opacity: isBusy && busyAction !== "approve" ? 0.55 : 1 }]}
                disabled={isBusy}
                onPress={confirmApproveReview}
              >
                {busyAction === "approve" ? (
                  <>
                    <ActivityIndicator size="small" color={contrastOnFill(theme.ok)} style={styles.miniSpinner} />
                    <Text style={[styles.actTxt, { color: contrastOnFill(theme.ok) }]}>Posting…</Text>
                  </>
                ) : (
                  <Text style={[styles.actTxt, { color: contrastOnFill(theme.ok) }]}>Approve</Text>
                )}
              </Pressable>
              <Pressable
                style={[styles.actBtn, styles.btnInlineRow, { borderWidth: 1, borderColor: theme.borderStrong, backgroundColor: theme.bgElevated, opacity: (isBusy && busyAction !== "comment") || !reviewBody.trim() ? 0.55 : 1 }]}
                disabled={isBusy || !reviewBody.trim()}
                onPress={() => void submitReview("COMMENT")}
              >
                {busyAction === "comment" ? (
                  <>
                    <ActivityIndicator size="small" color={theme.text} style={styles.miniSpinner} />
                    <Text style={[styles.actTxt, { color: theme.text }]}>Posting…</Text>
                  </>
                ) : (
                  <Text style={[styles.actTxt, { color: theme.text }]}>Comment</Text>
                )}
              </Pressable>
              <Pressable
                style={[styles.actBtn, styles.btnInlineRow, { borderWidth: 1, borderColor: theme.err, opacity: isBusy && busyAction !== "request_changes" ? 0.55 : 1 }]}
                disabled={isBusy}
                onPress={() => void submitReview("REQUEST_CHANGES")}
              >
                {busyAction === "request_changes" ? (
                  <>
                    <ActivityIndicator size="small" color={theme.err} style={styles.miniSpinner} />
                    <Text style={[styles.actTxt, { color: theme.err }]}>Posting…</Text>
                  </>
                ) : (
                  <Text style={[styles.actTxt, { color: theme.err }]}>Req Changes</Text>
                )}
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
                      style={[styles.tinyBtn, styles.btnInlineRow, { borderColor: th.is_resolved ? theme.ok : theme.border }]}
                      disabled={isBusy}
                      onPress={() => void handleToggleResolve(th.id, th.is_resolved)}
                    >
                      {busyAction === `resolve:${th.id}` ? (
                        <>
                          <ActivityIndicator size="small" color={th.is_resolved ? theme.ok : theme.textSoft} style={styles.miniSpinner} />
                          <Text style={[styles.tinyTxt, { color: th.is_resolved ? theme.ok : theme.textSoft }]}>
                            {th.is_resolved ? "Updating…" : "Resolving…"}
                          </Text>
                        </>
                      ) : (
                        <Text style={[styles.tinyTxt, { color: th.is_resolved ? theme.ok : theme.textSoft }]}>
                          {th.is_resolved ? "✓ Resolved" : "Resolve"}
                        </Text>
                      )}
                    </Pressable>
                  </View>
                  {(th.comments ?? []).map((c) => (
                    <View key={c.id} style={styles.commentItem}>
                      <View style={styles.commentHead}>
                        <Text style={[styles.commentAuthor, { color: theme.text }]}>{c.author}</Text>
                        <Pressable
                          disabled={isBusy}
                          style={styles.btnInlineRow}
                          onPress={() => setReactOpenId((cur) => (cur === c.id ? null : c.id))}
                        >
                          {busyAction === `react:${c.id}` ? (
                            <>
                              <ActivityIndicator size="small" color={theme.textMuted} style={styles.miniSpinner} />
                              <Text style={[styles.tinyTxt, { color: theme.textMuted }]}>Updating…</Text>
                            </>
                          ) : (
                            <Text style={[styles.tinyTxt, { color: theme.textMuted }]}>
                              +1 {c.reactions?.THUMBS_UP || ""} +
                            </Text>
                          )}
                        </Pressable>
                      </View>
                      {reactOpenId === c.id && (
                        <View style={[styles.btnWrap, { marginVertical: 4 }]}>
                          {(
                            [
                              { k: "THUMBS_UP", e: "+1" },
                              { k: "HEART", e: "Heart" },
                              { k: "HOORAY", e: "Hooray" },
                              { k: "ROCKET", e: "Rocket" },
                              { k: "EYES", e: "Eyes" },
                              { k: "CONFUSED", e: "Hmm" },
                              { k: "THUMBS_DOWN", e: "-1" },
                            ] as const
                          ).map((r) => (
                            <Pressable
                              key={r.k}
                              disabled={isBusy}
                              onPress={() => {
                                const existing = (c.reactions as Record<string, number> | undefined)?.[r.k] ?? 0;
                                if (existing > 0) {
                                  confirmRemovePrItem(
                                    "Update Reaction?",
                                    `Toggle "${r.e}" reaction on @${c.author}'s comment?`,
                                    () => void handleReact(c.id, r.k),
                                  );
                                } else {
                                  void handleReact(c.id, r.k);
                                }
                              }}
                              style={[styles.tinyBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                            >
                              <Text style={{ fontSize: 12, color: theme.textSoft }}>{r.e}</Text>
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
                        style={[styles.smallBtn, styles.btnInlineRow, { backgroundColor: theme.accent, borderColor: theme.accent, opacity: isBusy || !replyBody.trim() ? 0.55 : 1 }]}
                        disabled={isBusy || !replyBody.trim()}
                        onPress={() => void handleReplyThread(th.id)}
                      >
                        {busyAction === `reply:${th.id}` ? (
                          <>
                            <ActivityIndicator size="small" color={theme.accentText} style={styles.miniSpinner} />
                            <Text style={[styles.smallTxt, { color: theme.accentText }]}>Posting…</Text>
                          </>
                        ) : (
                          <Text style={[styles.smallTxt, { color: theme.accentText }]}>Send</Text>
                        )}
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
              {prFilePaths.length > 0 && !customInlinePath ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Select PR file"
                  style={[
                    styles.inlineInput,
                    styles.filePickerBtn,
                    {
                      flex: 2,
                      backgroundColor: theme.bgInput,
                      borderColor: filePickerOpen ? theme.accent : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setFilePickerOpen((v) => !v);
                  }}
                >
                  <Text
                    style={[
                      styles.mono,
                      { flex: 1, color: inlinePath ? theme.text : theme.textDim },
                    ]}
                    numberOfLines={1}
                  >
                    {inlinePath || "Select changed file…"}
                  </Text>
                  <Text style={{ fontSize: 11, color: theme.textMuted }}>
                    {filePickerOpen ? "▴" : "▾"}
                  </Text>
                </Pressable>
              ) : (
                <>
                  <TextInput
                    style={[styles.inlineInput, { flex: 2, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                    placeholder="src/file.ts"
                    placeholderTextColor={theme.textDim}
                    value={inlinePath}
                    onChangeText={setInlinePath}
                    autoCapitalize="none"
                  />
                  {prFilePaths.length > 0 && (
                    <Pressable
                      style={[styles.tinyBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                      onPress={() => {
                        setCustomInlinePath(false);
                        setFilePickerOpen(true);
                      }}
                    >
                      <Text style={[styles.tinyTxt, { color: theme.textSoft }]}>Files</Text>
                    </Pressable>
                  )}
                </>
              )}
              <TextInput
                style={[styles.inlineInput, { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                placeholder="Line #"
                placeholderTextColor={theme.textDim}
                keyboardType="number-pad"
                value={inlineLine}
                onChangeText={setInlineLine}
              />
            </View>
            {filePickerOpen && prFilePaths.length > 0 && !customInlinePath && (
              <ScrollView
                nestedScrollEnabled
                style={[styles.filePickerList, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
              >
                {prFilePaths.map((fp, idx) => {
                  const selected = inlinePath === fp;
                  return (
                    <Pressable
                      key={`pick:${fp}`}
                      style={[
                        styles.filePickerRow,
                        idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                        selected && { backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setInlinePath(fp);
                        setFilePickerOpen(false);
                      }}
                    >
                      <Text
                        style={[
                          styles.mono,
                          { color: selected ? theme.accent : theme.textSoft, flex: 1 },
                        ]}
                        numberOfLines={1}
                      >
                        {fp}
                      </Text>
                      {selected ? (
                        <Text style={[styles.tinyTxt, { color: theme.accent }]}>✓</Text>
                      ) : null}
                    </Pressable>
                  );
                })}
                <Pressable
                  style={[
                    styles.filePickerRow,
                    { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                  onPress={() => {
                    setCustomInlinePath(true);
                    setFilePickerOpen(false);
                  }}
                >
                  <Text style={[styles.tinyTxt, { color: theme.textMuted }]}>
                    Enter custom file path…
                  </Text>
                </Pressable>
              </ScrollView>
            )}
            <View style={styles.inlineRow}>
              <TextInput
                style={[styles.inlineInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                placeholder="Inline comment text…"
                placeholderTextColor={theme.textDim}
                value={inlineBody}
                onChangeText={setInlineBody}
              />
              <Pressable
                style={[styles.smallBtn, styles.btnInlineRow, { backgroundColor: theme.accent, borderColor: theme.accent, opacity: isBusy || !inlinePath.trim() || !inlineBody.trim() ? 0.55 : 1 }]}
                disabled={isBusy || !inlinePath.trim() || !inlineBody.trim()}
                onPress={() => void handleSubmitInlineComment()}
              >
                {busyAction === "inline_comment" ? (
                  <>
                    <ActivityIndicator size="small" color={theme.accentText} style={styles.miniSpinner} />
                    <Text style={[styles.smallTxt, { color: theme.accentText }]}>Posting…</Text>
                  </>
                ) : (
                  <Text style={[styles.smallTxt, { color: theme.accentText }]}>Post</Text>
                )}
              </Pressable>
            </View>
          </View>

          {/* Labels, Reviewers, Assignees, Auto-Merge & Merge Controls */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>
            {compactReviewOnly ? "LABELS, REVIEWERS & ACTIONS" : "LABELS, REVIEWERS & MERGE"}
          </Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 11, gap: 9 }]}>
            {labels.length > 0 && (
              <View style={styles.btnWrap}>
                {labels.map((lbl) => (
                  <Pressable
                    key={lbl}
                    disabled={isBusy}
                    style={[styles.labelChip, styles.btnInlineRow, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                    onPress={() =>
                      confirmRemovePrItem(
                        "Remove Label?",
                        `Remove label "${lbl}" from PR #${prNumber}?`,
                        () => void handleMutate("remove_label", lbl),
                      )
                    }
                  >
                    {busyAction === `remove_label:${lbl}` ? (
                      <>
                        <ActivityIndicator size="small" color={theme.textSoft} style={styles.miniSpinner} />
                        <Text style={[styles.tinyTxt, { color: theme.textSoft }]}>Updating…</Text>
                      </>
                    ) : (
                      <Text style={[styles.tinyTxt, { color: theme.textSoft }]}>{lbl} ×</Text>
                    )}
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
                style={[styles.smallBtn, styles.btnInlineRow, { borderColor: theme.border, backgroundColor: theme.bgElevated, opacity: !labelInput.trim() || isBusy ? 0.55 : 1 }]}
                disabled={!labelInput.trim() || isBusy}
                onPress={() => void handleMutate("add_label", labelInput.trim())}
              >
                {busyAction === "add_label" ? (
                  <>
                    <ActivityIndicator size="small" color={theme.text} style={styles.miniSpinner} />
                    <Text style={[styles.smallTxt, { color: theme.text }]}>Updating…</Text>
                  </>
                ) : (
                  <Text style={[styles.smallTxt, { color: theme.text }]}>+ Label</Text>
                )}
              </Pressable>
            </View>
            {reviewers.length > 0 && (
              <View style={styles.btnWrap}>
                {reviewers.map((rev) => (
                  <Pressable
                    key={`rev:${rev}`}
                    disabled={isBusy}
                    style={[styles.labelChip, styles.btnInlineRow, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
                    onPress={() =>
                      confirmRemovePrItem(
                        "Remove Reviewer?",
                        `Remove review request for @${rev} from PR #${prNumber}?`,
                        () => void handleMutate("remove_reviewer", rev),
                      )
                    }
                  >
                    {busyAction === `remove_reviewer:${rev}` ? (
                      <>
                        <ActivityIndicator size="small" color={theme.accent} style={styles.miniSpinner} />
                        <Text style={[styles.tinyTxt, { color: theme.accent }]}>Updating…</Text>
                      </>
                    ) : (
                      <Text style={[styles.tinyTxt, { color: theme.accent }]}>Review @{rev} ×</Text>
                    )}
                  </Pressable>
                ))}
              </View>
            )}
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
                style={[styles.smallBtn, styles.btnInlineRow, { borderColor: theme.border, backgroundColor: theme.bgElevated, opacity: !reviewerInput.trim() || isBusy ? 0.55 : 1 }]}
                disabled={!reviewerInput.trim() || isBusy}
                onPress={() => void handleMutate("add_reviewer", reviewerInput.trim().replace(/^@/, ""))}
              >
                {busyAction === "add_reviewer" ? (
                  <>
                    <ActivityIndicator size="small" color={theme.text} style={styles.miniSpinner} />
                    <Text style={[styles.smallTxt, { color: theme.text }]}>Updating…</Text>
                  </>
                ) : (
                  <Text style={[styles.smallTxt, { color: theme.text }]}>+ Reviewer</Text>
                )}
              </Pressable>
            </View>
            {assignees.length > 0 && (
              <View style={styles.btnWrap}>
                {assignees.map((asg) => (
                  <Pressable
                    key={`asg:${asg}`}
                    disabled={isBusy}
                    style={[styles.labelChip, styles.btnInlineRow, { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong }]}
                    onPress={() =>
                      confirmRemovePrItem(
                        "Remove Assignee?",
                        `Unassign @${asg} from PR #${prNumber}?`,
                        () => void handleMutate("remove_assignee", asg),
                      )
                    }
                  >
                    {busyAction === `remove_assignee:${asg}` ? (
                      <>
                        <ActivityIndicator size="small" color={theme.textSoft} style={styles.miniSpinner} />
                        <Text style={[styles.tinyTxt, { color: theme.textSoft }]}>Updating…</Text>
                      </>
                    ) : (
                      <Text style={[styles.tinyTxt, { color: theme.textSoft }]}>@{asg} ×</Text>
                    )}
                  </Pressable>
                ))}
              </View>
            )}
            <View style={styles.inlineRow}>
              <TextInput
                style={[styles.inlineInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                placeholder="Add assignee (@user)…"
                placeholderTextColor={theme.textDim}
                value={assigneeInput}
                onChangeText={setAssigneeInput}
                autoCapitalize="none"
              />
              <Pressable
                style={[styles.smallBtn, styles.btnInlineRow, { borderColor: theme.border, backgroundColor: theme.bgElevated, opacity: !assigneeInput.trim() || isBusy ? 0.55 : 1 }]}
                disabled={!assigneeInput.trim() || isBusy}
                onPress={() => void handleMutate("add_assignee", assigneeInput.trim().replace(/^@/, ""))}
              >
                {busyAction === "add_assignee" ? (
                  <>
                    <ActivityIndicator size="small" color={theme.text} style={styles.miniSpinner} />
                    <Text style={[styles.smallTxt, { color: theme.text }]}>Updating…</Text>
                  </>
                ) : (
                  <Text style={[styles.smallTxt, { color: theme.text }]}>+ Assignee</Text>
                )}
              </Pressable>
            </View>

            <View style={styles.btnWrap}>
              {compactReviewOnly && !editingMeta && (
                <Pressable
                  style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated, opacity: isBusy ? 0.55 : 1 }]}
                  disabled={isBusy}
                  onPress={openEditMeta}
                >
                  <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Edit Title / Body</Text>
                </Pressable>
              )}
              <Pressable
                style={[styles.smallBtn, styles.btnInlineRow, { borderColor: theme.border, backgroundColor: theme.bgElevated, opacity: isBusy && busyAction !== "checkout" ? 0.55 : 1 }]}
                disabled={isBusy}
                onPress={() => void handleCheckoutWorktree()}
              >
                {busyAction === "checkout" ? (
                  <>
                    <ActivityIndicator size="small" color={theme.textSoft} style={styles.miniSpinner} />
                    <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Checking out…</Text>
                  </>
                ) : (
                  <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Checkout Worktree</Text>
                )}
              </Pressable>
              {state === "OPEN" && (
                <>
                  <Pressable
                    style={[styles.smallBtn, styles.btnInlineRow, { borderColor: theme.border, backgroundColor: theme.bgElevated, opacity: isBusy && busyAction !== "update_branch" ? 0.55 : 1 }]}
                    disabled={isBusy}
                    onPress={() => void handleMutate("update_branch")}
                  >
                    {busyAction === "update_branch" ? (
                      <>
                        <ActivityIndicator size="small" color={theme.textSoft} style={styles.miniSpinner} />
                        <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Updating…</Text>
                      </>
                    ) : (
                      <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Update Branch</Text>
                    )}
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, styles.btnInlineRow, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg, opacity: isBusy && busyAction !== "auto_merge" && busyAction !== "disable_auto_merge" ? 0.55 : 1 }]}
                    disabled={isBusy}
                    onPress={() => void handleMutate(pr?.autoMergeRequest ? "disable_auto_merge" : "auto_merge", "", mergeMethod)}
                  >
                    {busyAction === "auto_merge" || busyAction === "disable_auto_merge" ? (
                      <>
                        <ActivityIndicator size="small" color={theme.accent} style={styles.miniSpinner} />
                        <Text style={[styles.smallTxt, { color: theme.accent }]}>Updating…</Text>
                      </>
                    ) : (
                      <Text style={[styles.smallTxt, { color: theme.accent }]}>
                        {pr?.autoMergeRequest ? "Disable Auto-Merge" : "Auto-Merge"}
                      </Text>
                    )}
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, styles.btnInlineRow, { borderColor: theme.border, backgroundColor: theme.bgElevated, opacity: isBusy && busyAction !== "ready" && busyAction !== "draft" ? 0.55 : 1 }]}
                    disabled={isBusy}
                    onPress={() => void handleMutate(isDraft ? "ready" : "draft")}
                  >
                    {busyAction === "ready" || busyAction === "draft" ? (
                      <>
                        <ActivityIndicator size="small" color={theme.textSoft} style={styles.miniSpinner} />
                        <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Updating…</Text>
                      </>
                    ) : (
                      <Text style={[styles.smallTxt, { color: theme.textSoft }]}>
                        {isDraft ? "Mark Ready" : "Convert to Draft"}
                      </Text>
                    )}
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, styles.btnInlineRow, { borderColor: theme.err, backgroundColor: theme.errBg, opacity: isBusy && busyAction !== "close" ? 0.55 : 1 }]}
                    disabled={isBusy}
                    onPress={confirmClosePr}
                  >
                    {busyAction === "close" ? (
                      <>
                        <ActivityIndicator size="small" color={theme.err} style={styles.miniSpinner} />
                        <Text style={[styles.smallTxt, { color: theme.err }]}>Closing…</Text>
                      </>
                    ) : (
                      <Text style={[styles.smallTxt, { color: theme.err }]}>Close PR</Text>
                    )}
                  </Pressable>
                </>
              )}
              {state === "CLOSED" && (
                <Pressable
                  style={[styles.smallBtn, styles.btnInlineRow, { borderColor: theme.ok, backgroundColor: theme.okBg, opacity: isBusy && busyAction !== "reopen" ? 0.55 : 1 }]}
                  disabled={isBusy}
                  onPress={() => void handleMutate("reopen")}
                >
                  {busyAction === "reopen" ? (
                    <>
                      <ActivityIndicator size="small" color={theme.ok} style={styles.miniSpinner} />
                      <Text style={[styles.smallTxt, { color: theme.ok }]}>Reopening…</Text>
                    </>
                  ) : (
                    <Text style={[styles.smallTxt, { color: theme.ok }]}>Reopen PR</Text>
                  )}
                </Pressable>
              )}
            </View>

            {!compactReviewOnly && state === "OPEN" && !isDraft && (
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

            {!compactReviewOnly && state === "OPEN" && !isDraft && (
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
                    onPress={() => {
                      setMergeMethod(m);
                      setConfirmMerge(false);
                    }}
                  >
                    <Text style={[styles.tinyTxt, { color: mergeMethod === m ? theme.accent : theme.textMuted }]}>
                      {m}
                    </Text>
                  </Pressable>
                ))}
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginLeft: "auto" }}>
                  {confirmMerge && (
                    <Pressable
                      style={[
                        styles.smallBtn,
                        { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                      ]}
                      disabled={isBusy}
                      onPress={() => setConfirmMerge(false)}
                    >
                      <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Cancel</Text>
                    </Pressable>
                  )}
                  <Pressable
                    style={[
                      styles.actBtn,
                      styles.btnInlineRow,
                      { backgroundColor: confirmMerge ? theme.warn : theme.ok, opacity: isBusy && busyAction !== "merge_clean" ? 0.55 : 1 },
                    ]}
                    disabled={isBusy}
                    onPress={() => {
                      if (!confirmMerge) setConfirmMerge(true);
                      else void handleMutate("merge_clean", "", mergeMethod);
                    }}
                  >
                    {busyAction === "merge_clean" ? (
                      <>
                        <ActivityIndicator size="small" color={contrastOnFill(confirmMerge ? theme.warn : theme.ok)} style={styles.miniSpinner} />
                        <Text style={[styles.actTxt, { color: contrastOnFill(confirmMerge ? theme.warn : theme.ok) }]}>
                          Merging…
                        </Text>
                      </>
                    ) : (
                      <Text style={[styles.actTxt, { color: contrastOnFill(confirmMerge ? theme.warn : theme.ok) }]}>
                        {confirmMerge ? `Confirm ${mergeMethod}` : "Merge PR"}
                      </Text>
                    )}
                  </Pressable>
                </View>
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
  filePickerBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingVertical: 7,
  },
  filePickerList: {
    maxHeight: 168,
    borderRadius: 8,
    borderWidth: 1,
    overflow: "hidden",
  },
  filePickerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  inlineInput: { flex: 1, height: 34, borderRadius: 8, borderWidth: 1, paddingHorizontal: 9, fontSize: 12 },
  labelChip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  okTxt: { fontSize: 12, fontWeight: "600" },
  errTxt: { fontSize: 12 },
  btnInlineRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 },
  miniSpinner: { width: 13, height: 13, transform: [{ scale: 0.7 }] },
});
