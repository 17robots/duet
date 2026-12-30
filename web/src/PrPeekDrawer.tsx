import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { IconAlertTriangle, IconBranch, IconGitPr, IconLink } from "./icons";
import { RichText } from "./markdown";
import { attachModalFocusTrap } from "./modalFocus";
import {
  type PrReference,
  fetchPrInspectCached,
  getCachedPr,
  normalizePrUrl,
  openInExternalBrowser,
  prAuthorLogin,
  prCacheKey,
  prStateKind,
  prStateLabel,
  registerPrLiveWatch,
} from "./PrCard";
import type { PrCheckItem, PrFullResponse, PrReviewThread } from "./types";
import {
  PrConfirmAction,
  PrDiffCodeLines,
  PrDiffStat,
  PrMetadataTagEditor,
  Spinner,
  extractNamedStrings,
  isLowPriorityFile,
  parseUnifiedDiffLineNumbers,
  prCheckBucketGlyph,
  sortPrChecks,
  splitDiffByFile,
  togglePrFileViewedOptimistic,
} from "./PrShared";
import { safeHttpUrl } from "./urlSafety";
import { loadAppearance } from "./themes";

export interface PrPeekDrawerProps {
  pr: PrReference;
  dir: string;
  embedded?: boolean;
  activeRunId?: string;
  refreshToken?: number;
  onClose: () => void;
  onBackToInfo?: () => void;
  onOpenDiffColumn?: (dir: string) => void;
  onFixCi?: (prompt: string) => void;
  onAddToChat?: (prompt: string) => void;
  onSelectPr?: (pr: PrReference) => void;
  onCheckoutPr?: (prNumber: string, path: string, branch: string) => void;
  onOpenRun?: (runId: string) => void;
  onNotify?: (msg: string) => void;
  onMerged?: (info: { prNumber: string; headBranch?: string; dir: string; sourceRunId?: string }) => void;
}

const DEFAULT_DIFF_PREVIEW_LINES = 260;

type PeekTab = "summary" | "files";
type ActionTrayMode = "" | "review" | "merge";

interface PrGuideStop {
  id: string;
  title: string;
  file: string;
  summary: string;
  excerpt: string;
  read: boolean;
}

const REACTION_GLYPHS: Array<{ key: string; emoji: string; label: string }> = [
  { key: "THUMBS_UP", emoji: "+1", label: "+1" },
  { key: "HEART", emoji: "Heart", label: "Heart" },
  { key: "ROCKET", emoji: "Rocket", label: "Rocket" },
  { key: "EYES", emoji: "Eyes", label: "Eyes" },
  { key: "LAUGH", emoji: "Laugh", label: "Laugh" },
  { key: "HOORAY", emoji: "Hooray", label: "Hooray" },
  { key: "THUMBS_DOWN", emoji: "-1", label: "-1" },
];

function emojiForReaction(key: string): string {
  return REACTION_GLYPHS.find((r) => r.key === key)?.emoji || key;
}

function parseGuideJson(raw: string | undefined): PrGuideStop[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.stops) ? parsed.stops : [];
    return arr
      .filter((x: unknown) => x && typeof x === "object")
      .map((x: Record<string, unknown>, idx: number) => ({
        id: String(x.id || `stop-${idx + 1}`),
        title: String(x.title || x.file || `Stop ${idx + 1}`),
        file: String(x.file || ""),
        summary: String(x.summary || ""),
        excerpt: String(x.excerpt || ""),
        read: Boolean(x.read),
      }));
  } catch {
    return [];
  }
}

export function PrPeekDrawer(props: PrPeekDrawerProps) {
  const key = createMemo(() => prCacheKey(props.pr));
  const info = createMemo(() => getCachedPr(key()));
  const [tab, setTab] = createSignal<PeekTab>("summary");
  const [actionTray, setActionTray] = createSignal<ActionTrayMode>("");
  const [metaExpanded, setMetaExpanded] = createSignal(false);
  const [guideOpen, setGuideOpen] = createSignal(false);
  let drawerRef: HTMLElement | undefined;
  const [loading, setLoading] = createSignal(false);
  const [fullLoading, setFullLoading] = createSignal(false);
  const [fullData, setFullData] = createSignal<PrFullResponse | null>(null);
  const [openedHeadSha, setOpenedHeadSha] = createSignal("");
  const [errMsg, setErrMsg] = createSignal("");
  const [logsLoading, setLogsLoading] = createSignal(false);
  const [logsExpanded, setLogsExpanded] = createSignal(false);
  const [diffLoading, setDiffLoading] = createSignal(false);
  // Scoped busy states: refreshing checks never locks out thread resolution or metadata edits
  const [refreshing, setRefreshing] = createSignal(false);
  const [mutatingAction, setMutatingAction] = createSignal<string | null>(null);
  const [busyThreads, setBusyThreads] = createSignal<Set<string>>(new Set());
  const isMutating = () => mutatingAction() !== null;
  const isMutatingKey = (name: string) => mutatingAction() === name;
  const isThreadBusy = (name: string) => busyThreads().has(name);
  const [actionFeedback, setActionFeedback] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [mergeMethod, setMergeMethod] = createSignal<"squash" | "merge" | "rebase">("squash");
  const [deleteBranch, setDeleteBranch] = createSignal(false);
  const [stripAgentCredits, setStripAgentCredits] = createSignal(
    Boolean(loadAppearance().stripAgentCreditsOnMerge),
  );
  createEffect(
    () => true,
    () => {
      if (typeof window === "undefined") return;
      const onAppChange = (e: Event) => {
        const val = (e as CustomEvent<{ stripAgentCreditsOnMerge?: boolean }>).detail
          ?.stripAgentCreditsOnMerge;
        if (typeof val === "boolean") setStripAgentCredits(val);
      };
      window.addEventListener("duet:appearance-change", onAppChange);
      onCleanup(() => window.removeEventListener("duet:appearance-change", onAppChange));
    },
  );
  const [confirmMerge, setConfirmMerge] = createSignal(false);
  const [confirmMergeStack, setConfirmMergeStack] = createSignal(false);
  const [confirmClosePr, setConfirmClosePr] = createSignal(false);
  const [checkoutUseWorktree, setCheckoutUseWorktree] = createSignal(true);

  // Review & Conversation state
  const [reviewEvent, setReviewEvent] = createSignal<"APPROVE" | "COMMENT" | "REQUEST_CHANGES">("COMMENT");
  const [reviewBody, setReviewBody] = createSignal("");
  const [showResolvedThreads, setShowResolvedThreads] = createSignal(false);
  const [replyOpenId, setReplyOpenId] = createSignal<string | null>(null);
  const [replyText, setReplyText] = createSignal("");
  const [reactPickerCommentId, setReactPickerCommentId] = createSignal<string | null>(null);
  const [toggledReactions, setToggledReactions] = createSignal<Set<string>>(new Set());

  // Inline PR title & body edit state
  const [editingMeta, setEditingMeta] = createSignal(false);
  const [editTitle, setEditTitle] = createSignal("");
  const [editBody, setEditBody] = createSignal("");

  // Files tab: per-file expand beyond preview limit + inline diff line commenting
  const [expandedDiffFiles, setExpandedDiffFiles] = createSignal<Set<string>>(new Set());
  const [inlineCommentTarget, setInlineCommentTarget] = createSignal<{
    path: string;
    line: number;
    side: "LEFT" | "RIGHT";
  } | null>(null);
  const [inlineCommentBody, setInlineCommentBody] = createSignal("");
  const [inlineCommentErr, setInlineCommentErr] = createSignal("");

  // Inline metadata edit state
  const [newLabelInput, setNewLabelInput] = createSignal("");
  const [newReviewerInput, setNewReviewerInput] = createSignal("");
  const [newAssigneeInput, setNewAssigneeInput] = createSignal("");
  const [manualLinkRunId, setManualLinkRunId] = createSignal("");
  const [linkPromptOpen, setLinkPromptOpen] = createSignal(false);

  // Viewed files local optimistic set
  const [viewedFilesSet, setViewedFilesSet] = createSignal<Set<string>>(new Set());

  // Guided PR Tour state
  const [guideStops, setGuideStops] = createSignal<PrGuideStop[]>([]);
  const [activeStopIdx, setActiveStopIdx] = createSignal(0);
  const [guideSaving, setGuideSaving] = createSignal(false);

  let fullLoadSeq = 0;
  let infoLoadSeq = 0;
  let rerunRefreshTimer: number | null = null;
  const clearRerunRefreshTimer = () => {
    if (rerunRefreshTimer !== null) {
      window.clearTimeout(rerunRefreshTimer);
      rerunRefreshTimer = null;
    }
  };
  onCleanup(clearRerunRefreshTimer);

  const loadFullPr = async (resetHeadSha = false, opts?: { skipStack?: boolean }) => {
    const targetNum = props.pr.number;
    const targetDir = props.dir;
    if (!targetNum) return;
    const seq = ++fullLoadSeq;
    setFullLoading(true);
    try {
      const res = await api.prFull(targetNum, targetDir, opts);
      if (seq !== fullLoadSeq || props.pr.number !== targetNum || props.dir !== targetDir) return;
      if (res && res.ok) {
        setFullData(res);
        setViewedFilesSet(new Set(res.viewed_files || []));
        const sha = String(res.pr?.headRefOid || "");
        if (resetHeadSha || !openedHeadSha()) {
          setOpenedHeadSha(sha);
        }
        const parsedGuide = parseGuideJson(res.guide_json);
        setGuideStops(parsedGuide);
      }
    } catch {
      // Keep inspect fallback
    } finally {
      if (seq === fullLoadSeq) setFullLoading(false);
    }
  };

  const loadInfo = async (
    force = false,
    opts?: { diff?: boolean; logs?: boolean; resetSha?: boolean; skipStack?: boolean },
  ) => {
    const targetPr = props.pr;
    const targetDir = props.dir;
    const seq = ++infoLoadSeq;
    setLoading(true);
    setErrMsg("");
    try {
      const [res] = await Promise.all([
        fetchPrInspectCached(targetPr, targetDir, {
          force,
          diff: opts?.diff,
          logs: opts?.logs,
        }),
        loadFullPr(Boolean(opts?.resetSha), { skipStack: opts?.skipStack }),
      ]);
      if (seq !== infoLoadSeq || props.pr.number !== targetPr.number || props.dir !== targetDir) return;
      if (!res) {
        setErrMsg("Could not reach server to inspect PR.");
      } else if (!res.ok) {
        setErrMsg(res.error || "Could not load PR details.");
      }
    } finally {
      if (seq === infoLoadSeq) setLoading(false);
    }
  };

  const sendToChat = (prompt: string) => {
    if (props.onAddToChat) {
      props.onAddToChat(prompt);
    } else if (props.onFixCi) {
      props.onFixCi(prompt);
    }
  };

  const canSendToChat = () => Boolean(props.onAddToChat || props.onFixCi);

  const staleHeadSha = createMemo(() => {
    const initial = openedHeadSha();
    const latest = String(fullData()?.pr?.headRefOid || "");
    return Boolean(initial && latest && initial !== latest);
  });

  const staleViewedSet = createMemo(() => new Set(fullData()?.stale_viewed_files || []));

  const kind = createMemo(() => {
    const f = fullData()?.pr;
    if (f) {
      const st = String(f.state || "").toUpperCase();
      if (st === "MERGED") return "merged" as const;
      if (st === "CLOSED") return "closed" as const;
      if (f.isDraft) return "draft" as const;
      return "open" as const;
    }
    return prStateKind(info(), props.pr.draftHint);
  });

  const sortedChecks = createMemo<PrCheckItem[]>(() => sortPrChecks(info()?.checks ?? []));

  const reviewThreads = createMemo<PrReviewThread[]>(() => fullData()?.review_threads ?? []);
  const unresolvedThreadCount = createMemo(() => reviewThreads().filter((t) => !t.is_resolved).length);
  const visibleReviewThreads = createMemo(() =>
    showResolvedThreads() ? reviewThreads() : reviewThreads().filter((t) => !t.is_resolved),
  );

  const prComments = createMemo<Array<{ author: string; body: string; createdAt: string }>>(() => {
    const raw = fullData()?.pr?.comments;
    if (!Array.isArray(raw)) return [];
    return raw.map((c: any) => ({
      author: c?.author?.login || c?.author || "ghost",
      body: String(c?.body || ""),
      createdAt: String(c?.createdAt || ""),
    }));
  });

  const prLabels = createMemo<string[]>(() => extractNamedStrings(fullData()?.pr?.labels, "name"));
  const prReviewers = createMemo<string[]>(() => extractNamedStrings(fullData()?.pr?.reviewRequests, "login", "name"));
  const prAssignees = createMemo<string[]>(() => extractNamedStrings(fullData()?.pr?.assignees, "login"));

  const stackLayers = createMemo(() => fullData()?.stack ?? []);
  const currentStackLayer = createMemo(() => stackLayers().find((s) => s.current) || null);

  const diffChunks = createMemo(() => splitDiffByFile(info()?.diff || ""));

  const guideReadCount = createMemo(() => guideStops().filter((s) => s.read).length);
  const currentStop = createMemo(() => {
    const list = guideStops();
    if (list.length === 0) return null;
    return list[Math.min(activeStopIdx(), list.length - 1)] || null;
  });

  // Load PR metadata + full state whenever target PR changes, and register with central live watch
  createEffect(
    () => [props.pr.url, props.pr.number, props.dir] as const,
    ([, , dir]) => {
      clearRerunRefreshTimer();
      setTab("summary");
      setActionTray("");
      setMetaExpanded(false);
      setGuideOpen(false);
      setConfirmMerge(false);
      setConfirmMergeStack(false);
      setConfirmClosePr(false);
      setActionFeedback(null);
      setLogsExpanded(false);
      setOpenedHeadSha("");
      setFullData(null);
      setViewedFilesSet(new Set<string>());
      setGuideStops([]);
      setActiveStopIdx(0);
      setReplyOpenId(null);
      setEditingMeta(false);
      setExpandedDiffFiles(new Set<string>());
      setInlineCommentTarget(null);
      setInlineCommentBody("");
      setInlineCommentErr("");
      setToggledReactions(new Set<string>());
      const unregister = registerPrLiveWatch(props.pr, dir);
      void loadInfo(false, { resetSha: true });
      return unregister;
    },
  );

  // Respond to parent refreshToken (e.g., PrPane header Refresh button)
  let lastRefreshToken = props.refreshToken ?? 0;
  createEffect(
    () => props.refreshToken ?? 0,
    (tok) => {
      if (tok <= 0 || tok === lastRefreshToken) return;
      lastRefreshToken = tok;
      void runRefreshAction(async () => {
        await loadInfo(true, { resetSha: true });
        return true;
      }, "Refresh failed");
    },
  );

  // React to central PrCard registerPrLiveWatch updates without spawning a duplicate 10s interval:
  // when check counts or PR state change in the shared cache, refresh full PR review/thread data.
  let watchedPrKey = "";
  let watchedPrSig = "";
  createEffect(
    () => {
      const inf = info();
      return {
        prKey: key(),
        sig: inf
          ? `${inf.state}|${inf.is_draft}|${inf.checks_pass}|${inf.checks_fail}|${inf.checks_pending}`
          : "",
      };
    },
    ({ prKey, sig }) => {
      if (!sig) return;
      if (prKey !== watchedPrKey) {
        watchedPrKey = prKey;
        watchedPrSig = sig;
        return;
      }
      if (watchedPrSig && sig !== watchedPrSig) {
        watchedPrSig = sig;
        void loadFullPr(false, { skipStack: true });
      } else {
        watchedPrSig = sig;
      }
    },
  );

  // Escape closes sub-trays/drawer & traps keyboard focus in drawer mode (not when embedded as a workspace column)
  createEffect(
    () => [props.pr.url, Boolean(props.embedded)] as const,
    ([, isEmbedded]) => {
      if (isEmbedded) return;
      const cleanupTrap = attachModalFocusTrap(drawerRef);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (inlineCommentTarget()) {
            setInlineCommentTarget(null);
            return;
          }
          if (replyOpenId()) {
            setReplyOpenId(null);
            return;
          }
          if (actionTray()) {
            setActionTray("");
            return;
          }
          props.onClose();
        }
      };
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("keydown", onKey, true);
        cleanupTrap();
      };
    },
  );

  // Lazy-fetch unified diff when switching to Files tab
  createEffect(
    () => [tab(), props.pr.url] as const,
    ([curTab]) => {
      if (curTab !== "files") return;
      if (info()?.diff) return;
      setDiffLoading(true);
      void fetchPrInspectCached(props.pr, props.dir, { force: true, diff: true }).finally(() =>
        setDiffLoading(false),
      );
    },
  );

  const handleLoadLogs = async () => {
    setLogsExpanded((v) => !v);
    if (!info()?.failed_logs) {
      setLogsLoading(true);
      try {
        await fetchPrInspectCached(props.pr, props.dir, { force: true, logs: true });
      } finally {
        setLogsLoading(false);
      }
    }
  };

  const runRefreshAction = async (
    fn: () => Promise<boolean>,
    fallbackErr: string,
  ): Promise<boolean> => {
    if (refreshing()) return false;
    setRefreshing(true);
    try {
      return await fn();
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : fallbackErr });
      return false;
    } finally {
      setRefreshing(false);
    }
  };

  const runMutateAction = async (
    actionKey: string,
    fn: () => Promise<boolean>,
    fallbackErr: string,
  ): Promise<boolean> => {
    if (mutatingAction() !== null) return false;
    setMutatingAction(actionKey);
    setActionFeedback(null);
    try {
      return await fn();
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : fallbackErr });
      return false;
    } finally {
      setMutatingAction(null);
    }
  };

  const runThreadAction = async (
    threadKey: string,
    fn: () => Promise<boolean>,
    fallbackErr: string,
  ): Promise<boolean> => {
    if (busyThreads().has(threadKey)) return false;
    setBusyThreads((prev) => {
      const next = new Set(prev);
      next.add(threadKey);
      return next;
    });
    try {
      return await fn();
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : fallbackErr });
      return false;
    } finally {
      setBusyThreads((prev) => {
        const next = new Set(prev);
        next.delete(threadKey);
        return next;
      });
    }
  };

  const handleManualRefresh = () =>
    void runRefreshAction(async () => {
      await loadInfo(true, { resetSha: true });
      return true;
    }, "Refresh failed");

  const handleRerunFailed = () =>
    runMutateAction(
      "rerun",
      async () => {
        const res = await api.prRerunByTarget({
          url: info()?.url || props.pr.url,
          number: props.pr.number,
          dir: props.dir,
        });
        if (!res.ok) {
          setActionFeedback({ ok: false, text: res.error || "Could not rerun failed checks." });
          return false;
        }
        const countSuffix =
          typeof res.rerun_count === "number" && res.rerun_count > 0
            ? ` (${res.rerun_count} job${res.rerun_count === 1 ? "" : "s"})`
            : "";
        const msg = res.message || `Re-triggered failed checks${countSuffix}.`;
        setActionFeedback({ ok: true, text: msg });
        props.onNotify?.(msg);
        clearRerunRefreshTimer();
        rerunRefreshTimer = window.setTimeout(() => {
          rerunRefreshTimer = null;
          void loadInfo(true, { skipStack: true });
        }, 1800);
        return true;
      },
      "Rerun failed",
    );

  const mutationBusyKey = (action: string, value?: string): string => {
    if (action === "merge_clean") return "merge";
    if (action === "update_branch") return "update-branch";
    if (action === "auto_merge" || action === "disable_auto_merge") return "automerge";
    if (action === "rebase_stack") return "rebase-stack";
    if (action === "merge_stack") return "merge-stack";
    if (action === "add_label") return "label";
    if (action === "remove_label") return `label:${value || ""}`;
    if (action === "add_reviewer") return "reviewer";
    if (action === "remove_reviewer") return `reviewer:${value || ""}`;
    if (action === "add_assignee") return "assignee";
    if (action === "remove_assignee") return `assignee:${value || ""}`;
    return action;
  };

  const runPrMutation = (
    action: string,
    opts?: {
      value?: string;
      title?: string;
      body?: string;
      base?: string;
      comment?: string;
      method?: string;
      strip_agent_credits?: boolean;
      delete_branch?: boolean;
      okMsg?: string;
    },
  ): Promise<boolean> =>
    runMutateAction(
      mutationBusyKey(action, opts?.value),
      async () => {
        const res = await api.prMutate(props.pr.number, {
          dir: props.dir,
          action,
          value: opts?.value || "",
          title: opts?.title || "",
          body: opts?.body || "",
          base: opts?.base || "",
          comment: opts?.comment || "",
          method: opts?.method || mergeMethod(),
          strip_agent_credits: opts?.strip_agent_credits ?? false,
          delete_branch: opts?.delete_branch ?? false,
        });
        if (!res.ok) {
          setActionFeedback({ ok: false, text: res.error || `PR ${action} failed` });
          return false;
        }
        const msg = opts?.okMsg || res.output || `PR ${action} succeeded`;
        setActionFeedback({ ok: true, text: msg });
        props.onNotify?.(msg);
        if (action === "merge_clean" || action === "merge_stack") {
          props.onMerged?.({
            prNumber: props.pr.number,
            headBranch: fullData()?.pr?.headRefName || info()?.head_ref || "",
            dir: props.dir,
            sourceRunId: props.activeRunId,
          });
        }
        await loadInfo(true, {
          resetSha: action === "update_branch" || action === "rebase_stack",
          skipStack: action !== "rebase_stack" && action !== "merge_stack",
        });
        return true;
      },
      `PR ${action} failed`,
    );

  const openEditMeta = () => {
    setEditTitle(String(fullData()?.pr?.title || info()?.title || props.pr.titleHint || ""));
    setEditBody(String(fullData()?.pr?.body ?? info()?.body ?? ""));
    setEditingMeta(true);
  };

  const handleSaveMeta = async () => {
    const nextTitle = editTitle().trim();
    if (!nextTitle) {
      setActionFeedback({ ok: false, text: "PR title cannot be empty." });
      return;
    }
    const ok = await runPrMutation("edit_meta", {
      title: nextTitle,
      body: editBody(),
      okMsg: `Updated PR #${props.pr.number} title & description`,
    });
    if (ok) setEditingMeta(false);
  };

  const handleSubmitInlineComment = async () => {
    const target = inlineCommentTarget();
    const body = inlineCommentBody().trim();
    if (!target || !body) return;
    setInlineCommentErr("");
    const busyKey = `inline:${target.path}:${target.side}:${target.line}`;
    await runThreadAction(
      busyKey,
      async () => {
        const res = await api.prReviewAction(props.pr.number, "comment", {
          dir: props.dir,
          body,
          path: target.path,
          line: target.line,
          side: target.side,
        });
        if (!res.ok) {
          setInlineCommentErr(res.error || "Failed to post inline comment");
          return false;
        }
        setInlineCommentBody("");
        setInlineCommentTarget(null);
        setActionFeedback({ ok: true, text: `Commented on ${target.path}:${target.line}` });
        props.onNotify?.(`Posted inline comment on ${target.path}:${target.line}`);
        await loadFullPr(false, { skipStack: true });
        return true;
      },
      "Failed to post inline comment",
    );
  };

  const handleMerge = async () => {
    if (!confirmMerge()) {
      setConfirmMerge(true);
      return;
    }
    setConfirmMerge(false);
    if (stripAgentCredits()) {
      await runPrMutation("merge_clean", {
        method: mergeMethod(),
        strip_agent_credits: true,
        delete_branch: deleteBranch(),
        okMsg: `Merged PR #${props.pr.number} (AI agent credits stripped)`,
      });
      return;
    }
    await runMutateAction(
      "merge",
      async () => {
        const res = await api.prMerge({
          url: info()?.url || props.pr.url,
          number: props.pr.number,
          dir: props.dir,
          method: mergeMethod(),
          delete_branch: deleteBranch(),
        });
        if (!res.ok) {
          setActionFeedback({ ok: false, text: res.error || "Merge failed." });
          return false;
        }
        setActionFeedback({ ok: true, text: res.message || "Pull request merged!" });
        props.onNotify?.(`Merged PR #${props.pr.number}`);
        props.onMerged?.({
          prNumber: props.pr.number,
          headBranch: fullData()?.pr?.headRefName || info()?.head_ref || "",
          dir: props.dir,
          sourceRunId: props.activeRunId,
        });
        await loadInfo(true, { skipStack: true });
        return true;
      },
      "Merge failed",
    );
  };

  const handleSubmitReview = async () => {
    const body = reviewBody().trim();
    if (reviewEvent() === "REQUEST_CHANGES" && !body) {
      setActionFeedback({ ok: false, text: "Please provide a summary when requesting changes." });
      return;
    }
    await runMutateAction(
      "review",
      async () => {
        const res = await api.prReviewAction(props.pr.number, "review", {
          dir: props.dir,
          event: reviewEvent(),
          body,
        });
        if (!res.ok) {
          setActionFeedback({ ok: false, text: res.error || "Failed to submit review." });
          return false;
        }
        setReviewBody("");
        setActionFeedback({ ok: true, text: `Submitted ${reviewEvent().toLowerCase().replace("_", " ")} review.` });
        props.onNotify?.(`Review submitted on PR #${props.pr.number}`);
        await loadInfo(true, { skipStack: true });
        return true;
      },
      "Failed to submit review",
    );
  };

  const handleReplyThread = async (threadId: string) => {
    const body = replyText().trim();
    if (!body) return;
    await runThreadAction(
      `reply:${threadId}`,
      async () => {
        const res = await api.prReviewAction(props.pr.number, "reply", {
          dir: props.dir,
          thread_id: threadId,
          body,
        });
        if (!res.ok) {
          setActionFeedback({ ok: false, text: res.error || "Reply failed" });
          return false;
        }
        setReplyText("");
        setReplyOpenId(null);
        await loadFullPr(false, { skipStack: true });
        return true;
      },
      "Reply failed",
    );
  };

  const handleToggleResolveThread = (thread: PrReviewThread) =>
    runThreadAction(
      `resolve:${thread.id}`,
      async () => {
        const res = await api.prReviewAction(props.pr.number, "resolve", {
          dir: props.dir,
          thread_id: thread.id,
          resolved: !thread.is_resolved,
        });
        if (!res.ok) {
          setActionFeedback({ ok: false, text: res.error || "Failed to update thread state" });
          return false;
        }
        await loadFullPr(false, { skipStack: true });
        return true;
      },
      "Failed to update thread state",
    );

  const handleReactComment = async (commentId: string, reaction: string, forceRemove?: boolean) => {
    if (!commentId) return;
    setReactPickerCommentId(null);
    const reactKey = `${commentId}:${reaction}`;
    const remove = forceRemove ?? toggledReactions().has(reactKey);
    await runThreadAction(
      `react:${commentId}`,
      async () => {
        const res = await api.prReviewAction(props.pr.number, "react", {
          dir: props.dir,
          comment_id: commentId,
          reaction,
          remove,
        });
        if (res.ok) {
          setToggledReactions((prev) => {
            const next = new Set(prev);
            if (remove) next.delete(reactKey);
            else next.add(reactKey);
            return next;
          });
          setActionFeedback({
            ok: true,
            text: remove
              ? `Removed ${emojiForReaction(reaction)} reaction`
              : `Added ${emojiForReaction(reaction)} reaction`,
          });
          await loadFullPr(false, { skipStack: true });
          return true;
        }
        setActionFeedback({ ok: false, text: res.error || "Reaction failed" });
        return false;
      },
      "Reaction failed",
    );
  };

  const handleCheckoutPr = () =>
    runMutateAction(
      "checkout",
      async () => {
        const res = await api.gitCheckoutPr(props.dir, props.pr.number, checkoutUseWorktree());
        if (!res.ok) {
          setActionFeedback({ ok: false, text: res.error || "PR checkout failed" });
          return false;
        }
        const msg = `Checked out PR #${props.pr.number} (${res.branch || ""}) at ${res.path || props.dir}`;
        setActionFeedback({ ok: true, text: msg });
        props.onNotify?.(msg);
        props.onCheckoutPr?.(props.pr.number, res.path || props.dir, res.branch || `pr-${props.pr.number}`);
        return true;
      },
      "PR checkout failed",
    );

  const handleLinkToThread = async (runIdOverride?: string) => {
    const runId = (runIdOverride || props.activeRunId || manualLinkRunId()).trim();
    if (!runId) {
      setLinkPromptOpen(true);
      return;
    }
    await runMutateAction(
      "link",
      async () => {
        const res = await api.prLinkThread(
          runId,
          props.pr.number,
          info()?.url || props.pr.url,
          props.dir,
          info()?.title || props.pr.titleHint || `PR #${props.pr.number}`,
        );
        if (!res.ok) {
          setActionFeedback({ ok: false, text: "Failed to link PR to thread" });
          return false;
        }
        setLinkPromptOpen(false);
        setManualLinkRunId("");
        setActionFeedback({ ok: true, text: `Linked PR #${props.pr.number} to thread ${runId}` });
        await loadFullPr(false, { skipStack: true });
        return true;
      },
      "Link failed",
    );
  };

  const toggleViewedFile = (filePath: string) =>
    togglePrFileViewedOptimistic(
      props.pr.number,
      props.dir,
      filePath,
      viewedFilesSet,
      setViewedFilesSet,
      String(fullData()?.pr?.headRefOid || openedHeadSha() || "") || undefined,
    );

  const saveGuideStops = async (stops: PrGuideStop[]): Promise<boolean> => {
    setGuideStops(stops);
    setGuideSaving(true);
    try {
      await api.prGuideSave(props.pr.number, props.dir, JSON.stringify(stops));
      return true;
    } catch (e) {
      setActionFeedback({
        ok: false,
        text: e instanceof Error ? e.message : "Failed to save guided tour",
      });
      return false;
    } finally {
      setGuideSaving(false);
    }
  };

  const generateGuideStops = async () => {
    const chunks = diffChunks();
    const prFiles = Array.isArray(fullData()?.pr?.files) ? (fullData()?.pr?.files as any[]) : [];
    const items: Array<{ file: string; add: number; del: number; excerpt: string }> =
      chunks.length > 0
        ? chunks.map((c) => ({
            file: c.file,
            add: c.additions,
            del: c.deletions,
            excerpt: c.diff.split("\n").slice(0, 28).join("\n"),
          }))
        : prFiles.map((f) => ({
            file: String(f.path || ""),
            add: Number(f.additions || 0),
            del: Number(f.deletions || 0),
            excerpt: "",
          }));

    if (items.length === 0) {
      setActionFeedback({ ok: false, text: "No PR files or diff available yet to build a tour." });
      return;
    }

    const sorted = [...items].sort((a, b) => {
      const pa = isLowPriorityFile(a.file) ? 1 : 0;
      const pb = isLowPriorityFile(b.file) ? 1 : 0;
      if (pa !== pb) return pa - pb;
      return b.add + b.del - (a.add + a.del);
    });

    const stops: PrGuideStop[] = sorted.map((it, i) => {
      const base = it.file.split("/").pop() || it.file;
      return {
        id: `stop-${i + 1}-${base}`,
        title: base,
        file: it.file,
        summary: `Changed ${it.file} (+${it.add} / -${it.del} lines). Inspect core logic, edge cases, and callers affected by this file.`,
        excerpt: it.excerpt,
        read: false,
      };
    });
    setActiveStopIdx(0);
    const saved = await saveGuideStops(stops);
    if (saved) {
      setActionFeedback({ ok: true, text: `Generated ${stops.length}-stop guided tour.` });
    }
  };

  const handleAskAgentFixCi = async () => {
    if (!props.onFixCi) return;
    let cur = info();
    if (!cur?.failed_logs) {
      setLogsLoading(true);
      try {
        cur = (await fetchPrInspectCached(props.pr, props.dir, { force: true, logs: true })) ?? cur;
      } finally {
        setLogsLoading(false);
      }
    }
    const failing = (cur?.checks ?? [])
      .filter((c) => c.bucket === "fail")
      .map((c) => `- ${c.name}${c.workflow ? ` (${c.workflow})` : ""}`)
      .join("\n");
    const logTail = cur?.failed_logs ? `\n\nFailed CI log tail:\n\`\`\`\n${cur.failed_logs.slice(-3200)}\n\`\`\`` : "";
    const prompt = `Fix the failing CI checks on PR #${props.pr.number} (${cur?.url || props.pr.url}):\n${failing || "- CI check failed"}${logTail}\n\nInvestigate the root cause, fix it, run local checks, and push the fix.`;
    props.onFixCi(prompt);
    props.onClose();
  };

  const handleAddThreadToChat = (th: PrReviewThread) => {
    const msgs = th.comments.map((c) => `- @${c.author}: ${c.body}`).join("\n");
    const loc = th.path ? `${th.path}${th.line ? `:${th.line}` : ""}` : `PR #${props.pr.number}`;
    sendToChat(
      `Address this PR #${props.pr.number} review thread on \`${loc}\`:\n\n${msgs}\n\nExplain the fix and apply the necessary changes.`,
    );
  };

  const handleAskAboutStop = (stop: PrGuideStop, idx: number, total: number) => {
    const excerptBlock = stop.excerpt ? `\n\n\`\`\`diff\n${stop.excerpt}\n\`\`\`` : "";
    sendToChat(
      `Walk me through Stop ${idx + 1} of ${total} in PR #${props.pr.number}: \`${stop.file}\`.\n${stop.summary}${excerptBlock}\n\nExplain what changed, why it matters, and flag any subtle bugs or edge cases.`,
    );
  };

  const handleSelectStackLayer = (num: number, title: string) => {
    const repo = fullData()?.owner_repo || info()?.repo || props.pr.repo;
    const ref: PrReference = {
      url: repo ? normalizePrUrl(repo, String(num)) : props.pr.url.replace(/\/pull\/\d+/, `/pull/${num}`),
      repo,
      number: String(num),
      titleHint: title,
    };
    if (props.onSelectPr) {
      props.onSelectPr(ref);
    } else {
      const safe = safeHttpUrl(ref.url);
      if (safe) openInExternalBrowser(safe);
    }
  };

  return (
    <aside
      ref={(el) => (drawerRef = el)}
      class={props.embedded ? "pr-peek-embedded" : "pr-peek-drawer"}
      role={props.embedded ? undefined : "dialog"}
      aria-modal={props.embedded ? undefined : "true"}
      aria-label={`Pull Request #${props.pr.number}`}
      data-duet-drawer={props.embedded ? undefined : "true"}
      onMouseDown={(e) => {
        if (!props.embedded) e.stopPropagation();
      }}
    >
      {/* Single Flattened Header: Identity + Title + Compact Meta */}
      <div class="pr-peek-head" style="flex-direction:column;align-items:stretch;gap:6px;padding:9px 12px;">
        <Show when={!props.embedded}>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div class="pr-peek-head-id">
              <Show when={props.onBackToInfo}>
                <button
                  type="button"
                  class="icon-btn pr-peek-back-btn"
                  title="Back to Thread Info"
                  onClick={() => props.onBackToInfo?.()}
                >
                  ←
                </button>
              </Show>
              <span class={`pr-inline-icon compact st-${kind()}`} aria-hidden="true">
                <IconGitPr size={13} />
              </span>
              <span class="pr-peek-repo">{fullData()?.owner_repo || info()?.repo || props.pr.repo}</span>
              <span class="pr-inline-num">#{props.pr.number}</span>
              <span class={`pr-state-pill st-${kind()}`}>{prStateLabel(kind())}</span>
            </div>

            <div class="pr-peek-head-actions">
              <button
                type="button"
                class="icon-btn"
                title={loading() || fullLoading() || refreshing() ? "Refreshing…" : "Refresh PR status, review threads & CI checks"}
                disabled={loading() || fullLoading() || refreshing()}
                onClick={() => handleManualRefresh()}
              >
                <Show when={loading() || fullLoading() || refreshing()} fallback="↻">
                  <Spinner size={12} />
                </Show>
              </button>
              <Show when={props.onOpenDiffColumn}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Open full Git / PR diff in an adjacent column"
                  onClick={() => props.onOpenDiffColumn?.(props.dir)}
                >
                  ±
                </button>
              </Show>
              <Show when={safeHttpUrl(info()?.url || props.pr.url)}>
                {(safeUrl) => (
                  <button
                    type="button"
                    class="pr-peek-open-btn"
                    title={`Open ${safeUrl()} in browser`}
                    onClick={() => openInExternalBrowser(safeUrl())}
                  >
                    Open ↗
                  </button>
                )}
              </Show>
              <button
                type="button"
                class="icon-btn"
                title="Close PR peek (Esc)"
                aria-label="Close Pull Request drawer"
                onClick={() => props.onClose()}
              >
                ×
              </button>
            </div>
          </div>
        </Show>

        <h3 class="pr-peek-title" style="font-size:13.5px;margin:0;">
          {fullData()?.pr?.title || info()?.title || props.pr.titleHint || `Pull Request #${props.pr.number}`}
        </h3>

        <div class="pr-peek-meta-row" style="gap:6px;">
          <Show when={info()?.author || prAuthorLogin(fullData()?.pr?.author)}>
            <span class="pr-peek-author">@{prAuthorLogin(fullData()?.pr?.author) || info()!.author}</span>
          </Show>
          <Show when={info()?.head_ref || fullData()?.pr?.headRefName}>
            <span
              class="pr-branch-pill"
              title={`${fullData()?.pr?.headRefName || info()?.head_ref} → ${fullData()?.pr?.baseRefName || info()?.base_ref}`}
            >
              <span class="pr-branch-head">{fullData()?.pr?.headRefName || info()?.head_ref}</span>
              <span class="pr-branch-arrow">→</span>
              <span class="pr-branch-base">{fullData()?.pr?.baseRefName || info()?.base_ref}</span>
            </span>
          </Show>
          <Show when={fullData()?.loc_breakdown}>
            {(loc) => (
              <span
                class="pr-diff-stat"
                title={`Code: +${loc().code_add}/-${loc().code_del} · Generated: +${loc().gen_add}/-${loc().gen_del}`}
              >
                <span class="add">+{loc().code_add}</span>
                <span class="del">-{loc().code_del}</span>
                <Show when={loc().gen_add > 0 || loc().gen_del > 0}>
                  <span class="files">· Gen +{loc().gen_add}/-{loc().gen_del}</span>
                </Show>
              </span>
            )}
          </Show>
          <Show when={!fullData()?.loc_breakdown && info() && (info()!.additions > 0 || info()!.deletions > 0 || info()!.changed_files > 0)}>
            <span class="pr-diff-stat">
              <span class="add">+{info()!.additions}</span>
              <span class="del">-{info()!.deletions}</span>
              <span class="files">{info()!.changed_files}f</span>
            </span>
          </Show>
          <Show when={info()?.review_decision === "APPROVED"}>
            <span class="pr-review-pill tone-pass">✓ Approved</span>
          </Show>
          <Show when={info()?.review_decision === "CHANGES_REQUESTED"}>
            <span class="pr-review-pill tone-fail">✕ Changes requested</span>
          </Show>
          <Show when={info()?.review_decision === "REVIEW_REQUIRED"}>
            <span class="pr-review-pill tone-muted">Review required</span>
          </Show>
          <Show when={info()?.mergeable === "CONFLICTING"}>
            <span class="pr-review-pill tone-fail">Conflicts</span>
          </Show>
          <Show when={fullData()?.pr?.autoMergeRequest}>
            <span class="pr-review-pill tone-pass">Auto-merge</span>
          </Show>
        </div>
      </div>

      {/* Crisp 2-Tab Strip: Summary & Files */}
      <div class="pr-peek-tabs" role="tablist">
        <For
          each={
            [
              {
                id: "summary",
                label: "Summary",
                badge: () => {
                  const inf = info();
                  if (inf?.checks?.length) {
                    if (inf.checks_fail > 0) {
                      return { tone: "fail", text: `${inf.checks_fail} ✕` };
                    }
                    if (inf.checks_pending > 0) {
                      return { tone: "pending", spinning: true, text: `${inf.checks_pending} CI` };
                    }
                    if (unresolvedThreadCount() > 0) {
                      return { tone: "pending", text: `${unresolvedThreadCount()} open` };
                    }
                    return { tone: "pass", text: `✓ ${inf.checks_pass}/${inf.checks.length}` };
                  }
                  if (unresolvedThreadCount() > 0) {
                    return { tone: "pending", text: `${unresolvedThreadCount()} open` };
                  }
                  return null;
                },
              },
              {
                id: "files",
                label: "Files",
                badge: () => ((info()?.changed_files ?? 0) > 0 ? { tone: "none", text: String(info()!.changed_files) } : null),
              },
            ] as Array<{ id: PeekTab; label: string; badge?: () => { tone: string; text: string; spinning?: boolean } | null }>
          }
        >
          {(t) => (
            <button
              type="button"
              role="tab"
              aria-selected={tab() === t.id ? "true" : "false"}
              class={`pr-peek-tab ${tab() === t.id ? "active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              <span>{t.label}</span>
              <Show when={t.badge?.()}>
                {(b) => (
                  <span class={`pr-peek-tab-badge tone-${b().tone}`} style="display:inline-flex;align-items:center;gap:4px;">
                    <Show when={b().spinning}>
                      <Spinner size={9} />
                    </Show>
                    <span>{b().text}</span>
                  </span>
                )}
              </Show>
            </button>
          )}
        </For>
        <span class="spacer" />
        <Show when={staleHeadSha()}>
          <button
            type="button"
            class="mini-btn active-pill pr-inline-spinner-btn"
            style="height:22px;font-size:10.5px;"
            title="New commits were pushed to this PR — click to reload"
            disabled={loading() || refreshing()}
            onClick={() =>
              void runRefreshAction(async () => {
                await loadInfo(true, { diff: true, resetSha: true });
                return true;
              }, "Reload failed")
            }
          >
            <Show when={loading() || refreshing()} fallback="↻">
              <Spinner size={10} />
            </Show>
            <span>New commits</span>
          </button>
        </Show>
      </div>

      {/* Error / Action Feedback */}
      <Show when={errMsg()}>
        <div class="pr-peek-banner err" role="alert">{errMsg()}</div>
      </Show>
      <Show when={actionFeedback()}>
        {(fb) => <div class={`pr-peek-banner ${fb().ok ? "ok" : "err"}`}>{fb().text}</div>}
      </Show>

      {/* Body */}
      <div class="pr-peek-body">
        {/* TAB 1: SUMMARY (Overview + CI Checks + Conversation & Review Threads) */}
        <Show when={tab() === "summary"}>
          <div style="display:flex;flex-direction:column;gap:14px;">
            {/* Stacked PRs Inline Strip (inside body, not a sticky header bar) */}
            <Show when={stackLayers().length > 1}>
              <div
                style="display:flex;flex-direction:column;gap:6px;padding:8px 10px;border-radius:8px;background:rgba(99,102,241,0.09);border:1px solid rgba(99,102,241,0.28);font-size:11.5px;"
              >
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <IconBranch size={12} />
                  <strong>
                    Stack layer {currentStackLayer()?.layer ?? 1} of {stackLayers().length}
                  </strong>
                  <span class="spacer" />
                  <button
                    type="button"
                    class="mini-btn pr-inline-spinner-btn"
                    disabled={isMutating()}
                    title="Rebase every PR in this stack"
                    onClick={() =>
                      void runPrMutation("rebase_stack", {
                        value: stackLayers()
                          .map((s) => s.number)
                          .join(","),
                        okMsg: "Rebased PR stack",
                      })
                    }
                  >
                    <Show when={isMutatingKey("rebase-stack")}>
                      <Spinner size={11} />
                    </Show>
                    <span>{isMutatingKey("rebase-stack") ? "Rebasing…" : "Rebase stack"}</span>
                  </button>
                  <PrConfirmAction
                    confirming={confirmMergeStack()}
                    disabled={isMutating()}
                    busy={isMutatingKey("merge-stack")}
                    busyLabel="Merging stack…"
                    triggerLabel="Merge stack"
                    triggerClass="primary-btn"
                    triggerStyle="height:22px;padding:0 8px;font-size:11px;"
                    triggerTitle="Enable auto-merge across the stack in layer order"
                    confirmLabel={`Confirm merge ${stackLayers().length} PRs?`}
                    confirmClass="primary-btn"
                    confirmStyle="height:22px;padding:0 8px;font-size:11px;background:var(--err);border-color:var(--err);"
                    onRequest={() => setConfirmMergeStack(true)}
                    onConfirm={() => {
                      setConfirmMergeStack(false);
                      void runPrMutation("merge_stack", {
                        value: stackLayers().map((s) => s.number).join(","),
                        method: mergeMethod(),
                        okMsg: "Queued auto-merge for PR stack",
                      });
                    }}
                    onCancel={() => setConfirmMergeStack(false)}
                  />
                </div>
                <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                  <For each={stackLayers()}>
                    {(layer) => (
                      <button
                        type="button"
                        class={`mini-btn ${layer.current ? "active-pill" : ""}`}
                        style="font-size:10.5px;padding:2px 7px;"
                        title={`${layer.head} → ${layer.base} · ${layer.title}`}
                        onClick={() => {
                          if (!layer.current) handleSelectStackLayer(layer.number, layer.title);
                        }}
                      >
                        L{layer.layer} #{layer.number}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>

            {/* Section A: CI Checks & Status */}
            <section style="display:flex;flex-direction:column;gap:6px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <strong style="font-size:12px;color:var(--text);">CI Checks</strong>
                <Show when={(info()?.checks_pending ?? 0) > 0}>
                  <span class="pr-live-poll-tag">
                    <span class="pr-live-poll-dot" aria-hidden="true" />
                    <span>Live</span>
                  </span>
                </Show>
              </div>
              <Show
                when={!loading() || info()}
                fallback={
                  <div class="pr-peek-empty" style="display:inline-flex;align-items:center;gap:8px;justify-content:center;width:100%;">
                    <Spinner size={13} />
                    <span class="shimmer-text">Fetching CI checks from GitHub…</span>
                  </div>
                }
              >
                <Show
                  when={sortedChecks().length > 0}
                  fallback={
                    <div class="pr-peek-empty" style="padding:10px;">
                      No CI checks reported on this pull request yet.
                    </div>
                  }
                >
                  <div class="pr-checks-summary-bar">
                    <div class="pr-checks-counts">
                      <Show when={(info()?.checks_pass ?? 0) > 0}>
                        <span class="pr-cnt tone-pass">✓ {info()!.checks_pass} passed</span>
                      </Show>
                      <Show when={(info()?.checks_pending ?? 0) > 0}>
                        <span class="pr-cnt tone-pending" style="display:inline-flex;align-items:center;gap:5px;">
                          <Spinner size={11} />
                          <span>{info()!.checks_pending} running</span>
                        </span>
                      </Show>
                      <Show when={(info()?.checks_fail ?? 0) > 0}>
                        <span class="pr-cnt tone-fail">✕ {info()!.checks_fail} failed</span>
                      </Show>
                    </div>
                  </div>

                  <div class="pr-checks-list">
                    <For each={sortedChecks()}>
                      {(chk) => (
                        <div class={`pr-check-row tone-${chk.bucket}`}>
                          <span class={`pr-check-glyph tone-${chk.bucket}`} aria-hidden="true">
                            <Show when={chk.bucket === "pending"} fallback={prCheckBucketGlyph(chk.bucket)}>
                              <Spinner size={11} />
                            </Show>
                          </span>
                          <div class="pr-check-info">
                            <div class="pr-check-name">{chk.name}</div>
                            <Show when={chk.workflow}>
                              <div class="pr-check-wf">{chk.workflow}</div>
                            </Show>
                          </div>
                          <span class={`pr-check-state tone-${chk.bucket}`}>
                            {(chk.state || chk.bucket || "pending").toLowerCase()}
                          </span>
                          <Show when={safeHttpUrl(chk.link)}>
                            {(safeLink) => (
                              <button
                                type="button"
                                class="pr-check-ext"
                                title="Open check details in browser"
                                onClick={() => openInExternalBrowser(safeLink())}
                              >
                                ↗
                              </button>
                            )}
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>

                  <Show when={(info()?.checks_fail ?? 0) > 0}>
                    <div class="pr-fail-actions">
                      <button
                        type="button"
                        class="mini-btn pr-inline-spinner-btn"
                        disabled={isMutating()}
                        onClick={() => void handleRerunFailed()}
                      >
                        <Show when={isMutatingKey("rerun")} fallback="↻">
                          <Spinner size={11} />
                        </Show>
                        <span>{isMutatingKey("rerun") ? "Rerunning…" : "Rerun Failed"}</span>
                      </button>
                      <button
                        type="button"
                        class="mini-btn pr-inline-spinner-btn"
                        disabled={logsLoading()}
                        onClick={() => void handleLoadLogs()}
                      >
                        <Show when={logsLoading()}>
                          <Spinner size={11} />
                        </Show>
                        <span>{logsLoading() ? "Loading logs…" : logsExpanded() ? "Hide Logs" : "View Failed Logs"}</span>
                      </button>
                      <Show when={props.onFixCi}>
                        <button
                          type="button"
                          class="primary-btn compact pr-inline-spinner-btn"
                          disabled={logsLoading()}
                          onClick={() => void handleAskAgentFixCi()}
                        >
                          <Show when={logsLoading()}>
                            <Spinner size={11} />
                          </Show>
                          <span>{logsLoading() ? "Loading logs…" : "Ask Agent to Fix CI"}</span>
                        </button>
                      </Show>
                    </div>

                    <Show when={logsExpanded()}>
                      <Show
                        when={!logsLoading()}
                        fallback={
                          <div class="pr-peek-empty" style="display:inline-flex;align-items:center;gap:8px;padding:10px;">
                            <Spinner size={12} />
                            <span class="shimmer-text">Fetching failed job logs…</span>
                          </div>
                        }
                      >
                        <pre class="pr-failed-logs">
                          {info()?.failed_logs || "No failed workflow logs returned by gh CLI."}
                        </pre>
                      </Show>
                    </Show>
                  </Show>
                </Show>
              </Show>
            </section>

            {/* Section B: PR Overview, Workspace Utilities & Collapsible Metadata */}
            <section class="pr-peek-overview" style="display:flex;flex-direction:column;gap:8px;padding-top:10px;border-top:1px solid var(--border);">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <strong style="font-size:12px;color:var(--text);">Overview</strong>
                <div style="display:flex;align-items:center;gap:6px;">
                  <button
                    type="button"
                    class={`mini-btn ${metaExpanded() ? "active-pill" : ""}`}
                    onClick={() => setMetaExpanded((v) => !v)}
                  >
                    Labels &amp; People ({prLabels().length + prReviewers().length + prAssignees().length})
                  </button>
                  <Show
                    when={!editingMeta()}
                    fallback={
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={isMutatingKey("edit_meta")}
                        onClick={() => setEditingMeta(false)}
                      >
                        Cancel
                      </button>
                    }
                  >
                    <button
                      type="button"
                      class="mini-btn"
                      title="Edit PR title & description"
                      onClick={() => openEditMeta()}
                    >
                      ✎ Edit
                    </button>
                  </Show>
                </div>
              </div>

              <Show
                when={editingMeta()}
                fallback={
                  <Show
                    when={((fullData()?.pr?.body ?? info()?.body) || "").trim().length > 0}
                    fallback={<div class="pr-peek-empty" style="padding:10px;">No description provided.</div>}
                  >
                    <div class="pr-peek-md">
                      <RichText text={fullData()?.pr?.body || info()!.body} allowHtmlRender={false} />
                    </div>
                  </Show>
                }
              >
                <form
                  class="pr-peek-merge-box"
                  style="margin-top:0;display:flex;flex-direction:column;gap:8px;"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveMeta();
                  }}
                >
                  <input
                    class="settings-path-input"
                    type="text"
                    placeholder="Pull Request title…"
                    value={editTitle()}
                    onInput={(e) => setEditTitle(e.currentTarget.value)}
                  />
                  <textarea
                    class="settings-path-input"
                    style="width:100%;min-height:100px;resize:vertical;padding:6px 8px;font-size:12px;"
                    placeholder="Pull Request description (Markdown)…"
                    value={editBody()}
                    onInput={(e) => setEditBody(e.currentTarget.value)}
                  />
                  <div style="display:flex;align-items:center;gap:6px;">
                    <button
                      type="submit"
                      class="primary-btn pr-inline-spinner-btn"
                      disabled={isMutating() || !editTitle().trim()}
                    >
                      <Show when={isMutatingKey("edit_meta")}>
                        <Spinner size={11} />
                      </Show>
                      <span>{isMutatingKey("edit_meta") ? "Saving…" : "Save changes"}</span>
                    </button>
                    <button
                      type="button"
                      class="mini-btn"
                      disabled={isMutatingKey("edit_meta")}
                      onClick={() => setEditingMeta(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </Show>

              {/* Workspace utilities: Checkout PR & Link to Thread */}
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <button
                  type="button"
                  class="mini-btn pr-inline-spinner-btn"
                  disabled={isMutating()}
                  title="Check out this PR locally (worktree or current repo)"
                  onClick={() => void handleCheckoutPr()}
                >
                  <Show when={isMutatingKey("checkout")}>
                    <Spinner size={11} />
                  </Show>
                  <span>{isMutatingKey("checkout") ? "Checking out…" : "Checkout PR"}</span>
                </button>
                <label class="settle-check-row compact" style="font-size:10.5px;">
                  <input
                    type="checkbox"
                    checked={checkoutUseWorktree()}
                    onChange={(e) => setCheckoutUseWorktree(e.currentTarget.checked)}
                  />
                  <span>Worktree</span>
                </label>
                <button
                  type="button"
                  class="mini-btn pr-inline-spinner-btn"
                  disabled={isMutating()}
                  title={props.activeRunId ? `Link PR #${props.pr.number} to active thread` : "Link PR to a thread"}
                  onClick={() => void handleLinkToThread()}
                >
                  <Show when={isMutatingKey("link")} fallback={<IconLink size={11} />}>
                    <Spinner size={11} />
                  </Show>
                  <span>{isMutatingKey("link") ? "Linking…" : "Link to thread"}</span>
                </button>
                <Show when={(fullData()?.linked_threads?.length ?? 0) > 0}>
                  <For each={fullData()!.linked_threads!}>
                    {(lt) => (
                      <Show
                        when={props.onOpenRun}
                        fallback={
                          <span class="tp-tag" title={`Linked thread ${lt.run_id}`}>
                            {lt.title || lt.run_id.slice(0, 8)}
                          </span>
                        }
                      >
                        <button
                          type="button"
                          class="tp-tag pr-linked-thread-btn"
                          style="cursor:pointer;border:1px solid var(--border);background:var(--surface-2, var(--surface));"
                          title={`Open linked thread ${lt.title || lt.run_id}`}
                          onClick={() => props.onOpenRun?.(lt.run_id)}
                        >
                          {lt.title || lt.run_id.slice(0, 8)} ↗
                        </button>
                      </Show>
                    )}
                  </For>
                </Show>
              </div>

              <Show when={linkPromptOpen()}>
                <form
                  style="display:flex;align-items:center;gap:5px;"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleLinkToThread(manualLinkRunId());
                  }}
                >
                  <input
                    class="settings-path-input slim"
                    type="text"
                    placeholder="Thread / Run ID to link…"
                    value={manualLinkRunId()}
                    onInput={(e) => setManualLinkRunId(e.currentTarget.value)}
                  />
                  <button
                    type="submit"
                    class="primary-btn pr-inline-spinner-btn"
                    style="height:24px;padding:0 9px;font-size:11px;"
                    disabled={isMutating()}
                  >
                    <Show when={isMutatingKey("link")}>
                      <Spinner size={11} />
                    </Show>
                    <span>{isMutatingKey("link") ? "Linking…" : "Link"}</span>
                  </button>
                  <button type="button" class="mini-btn" onClick={() => setLinkPromptOpen(false)}>
                    Cancel
                  </button>
                </form>
              </Show>

              {/* Collapsible Metadata Editors (Labels, Reviewers, Assignees) */}
              <Show when={metaExpanded()}>
                <div class="pr-peek-merge-box" style="margin-top:0;display:flex;flex-direction:column;gap:8px;">
                  <PrMetadataTagEditor
                    label="Labels"
                    items={prLabels()}
                    removeVerb="label"
                    placeholder="+ label…"
                    inputWidth="110px"
                    value={newLabelInput()}
                    busy={mutatingAction() === "label" || (mutatingAction()?.startsWith("label:") ?? false)}
                    removingItem={mutatingAction()?.startsWith("label:") ? mutatingAction()!.slice(6) : undefined}
                    onInput={setNewLabelInput}
                    onAdd={(v) =>
                      void runPrMutation("add_label", { value: v }).then((ok) => {
                        if (ok) setNewLabelInput("");
                      })
                    }
                    onRemove={(lbl) => void runPrMutation("remove_label", { value: lbl })}
                  />
                  <PrMetadataTagEditor
                    label="Reviewers"
                    items={prReviewers()}
                    prefix="@"
                    removeVerb="reviewer"
                    placeholder="+ @reviewer…"
                    value={newReviewerInput()}
                    busy={mutatingAction() === "reviewer" || (mutatingAction()?.startsWith("reviewer:") ?? false)}
                    removingItem={mutatingAction()?.startsWith("reviewer:") ? mutatingAction()!.slice(9) : undefined}
                    onInput={setNewReviewerInput}
                    onAdd={(v) =>
                      void runPrMutation("add_reviewer", { value: v }).then((ok) => {
                        if (ok) setNewReviewerInput("");
                      })
                    }
                    onRemove={(rev) => void runPrMutation("remove_reviewer", { value: rev })}
                  />
                  <PrMetadataTagEditor
                    label="Assignees"
                    items={prAssignees()}
                    prefix="@"
                    removeVerb="assignee"
                    placeholder="+ @assignee…"
                    value={newAssigneeInput()}
                    busy={mutatingAction() === "assignee" || (mutatingAction()?.startsWith("assignee:") ?? false)}
                    removingItem={mutatingAction()?.startsWith("assignee:") ? mutatingAction()!.slice(9) : undefined}
                    onInput={setNewAssigneeInput}
                    onAdd={(v) =>
                      void runPrMutation("add_assignee", { value: v }).then((ok) => {
                        if (ok) setNewAssigneeInput("");
                      })
                    }
                    onRemove={(asg) => void runPrMutation("remove_assignee", { value: asg })}
                  />
                </div>
              </Show>
            </section>

            {/* Section C: Inline Review Threads & Conversation Timeline */}
            <section style="display:flex;flex-direction:column;gap:10px;padding-top:10px;border-top:1px solid var(--border);">
              <div>
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                  <strong style="font-size:12px;">
                    Review Threads ({unresolvedThreadCount()} open / {reviewThreads().length} total)
                  </strong>
                  <span class="spacer" />
                  <label class="settle-check-row compact" style="font-size:11px;">
                    <input
                      type="checkbox"
                      checked={showResolvedThreads()}
                      onChange={(e) => setShowResolvedThreads(e.currentTarget.checked)}
                    />
                    <span>Show resolved</span>
                  </label>
                </div>

                <Show
                  when={visibleReviewThreads().length > 0}
                  fallback={
                    <div class="pr-peek-empty" style="padding:10px;">
                      <Show
                        when={fullLoading()}
                        fallback={
                          reviewThreads().length > 0
                            ? "All review threads are resolved."
                            : "No inline code review threads yet."
                        }
                      >
                        <span style="display:inline-flex;align-items:center;gap:7px;">
                          <Spinner size={12} />
                          <span class="shimmer-text">Loading review threads…</span>
                        </span>
                      </Show>
                    </div>
                  }
                >
                  <div style="display:flex;flex-direction:column;gap:8px;">
                    <For each={visibleReviewThreads()} keyed={(t) => t.id}>
                      {(th) => (
                        <div
                          style={`border:1px solid var(--border);border-radius:8px;overflow:hidden;background:var(--surface);opacity:${th().is_resolved ? 0.7 : 1};`}
                        >
                          <div style="display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--border);background:rgba(255,255,255,0.02);font-size:11px;flex-wrap:wrap;">
                            <span style="font-family:var(--mono);font-weight:600;color:var(--text);">
                              {th().path || "(general)"}
                              <Show when={th().line > 0}>:{th().line}</Show>
                            </span>
                            <Show when={th().is_outdated}>
                              <span class="conn-badge warn">Outdated</span>
                            </Show>
                            <Show when={th().is_resolved}>
                              <span class="conn-badge ok">Resolved</span>
                            </Show>
                            <span class="spacer" />
                            <Show when={canSendToChat()}>
                              <button
                                type="button"
                                class="mini-btn active-pill"
                                title="Send this review thread to chat so an agent can address it"
                                onClick={() => handleAddThreadToChat(th())}
                              >
                                Add to chat
                              </button>
                            </Show>
                            <button
                              type="button"
                              class="mini-btn pr-inline-spinner-btn"
                              disabled={isThreadBusy(`resolve:${th().id}`)}
                              onClick={() => void handleToggleResolveThread(th())}
                            >
                              <Show when={isThreadBusy(`resolve:${th().id}`)}>
                                <Spinner size={11} />
                              </Show>
                              <span>
                                {isThreadBusy(`resolve:${th().id}`)
                                  ? th().is_resolved
                                    ? "Unresolving…"
                                    : "Resolving…"
                                  : th().is_resolved
                                    ? "Unresolve"
                                    : "Resolve"}
                              </span>
                            </button>
                          </div>

                          <div style="display:flex;flex-direction:column;">
                            <For each={th().comments} keyed={(c) => c.id || String(c.database_id)}>
                              {(cm) => (
                                <div style="padding:8px 10px;border-bottom:1px solid var(--border);font-size:12px;">
                                  <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;font-size:11px;color:var(--text-dim);">
                                    <strong style="color:var(--text);">@{cm().author}</strong>
                                    <span>{cm().created_at ? cm().created_at.slice(0, 10) : ""}</span>
                                  </div>
                                  <div class="pr-peek-md" style="font-size:12px;">
                                    <RichText text={cm().body} allowHtmlRender={false} />
                                  </div>
                                  <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-top:6px;">
                                    <For each={Object.entries(cm().reactions || {})}>
                                      {([rKey, count]) => {
                                        const reacted = () => toggledReactions().has(`${cm().id}:${rKey}`);
                                        return (
                                          <button
                                            type="button"
                                            class={`mini-btn pr-inline-spinner-btn ${reacted() ? "active-pill" : ""}`}
                                            style="height:20px;padding:0 6px;font-size:11px;"
                                            title={reacted() ? "Click to remove your reaction" : "Click to toggle reaction"}
                                            disabled={isThreadBusy(`react:${cm().id}`)}
                                            onClick={() => void handleReactComment(cm().id, rKey)}
                                          >
                                            {emojiForReaction(rKey)} {count}
                                          </button>
                                        );
                                      }}
                                    </For>
                                    <button
                                      type="button"
                                      class="mini-btn pr-inline-spinner-btn"
                                      style="height:20px;padding:0 6px;font-size:10.5px;"
                                      title="Add or toggle reaction"
                                      disabled={isThreadBusy(`react:${cm().id}`)}
                                      onClick={() =>
                                        setReactPickerCommentId((cur) => (cur === cm().id ? null : cm().id))
                                      }
                                    >
                                      <Show when={isThreadBusy(`react:${cm().id}`)} fallback="+React">
                                        <Spinner size={10} />
                                      </Show>
                                    </button>
                                    <Show when={reactPickerCommentId() === cm().id}>
                                      <div style="display:inline-flex;gap:3px;">
                                        <For each={REACTION_GLYPHS.slice(0, 5)}>
                                          {(rg) => (
                                            <button
                                              type="button"
                                              class="mini-btn"
                                              style="height:20px;padding:0 5px;font-size:11px;"
                                              title={rg.label}
                                              onClick={() => void handleReactComment(cm().id, rg.key)}
                                            >
                                              {rg.emoji}
                                            </button>
                                          )}
                                        </For>
                                      </div>
                                    </Show>
                                  </div>
                                </div>
                              )}
                            </For>
                          </div>

                          <div style="padding:6px 10px;">
                            <Show
                              when={replyOpenId() === th().id}
                              fallback={
                                <button
                                  type="button"
                                  class="mini-btn"
                                  onClick={() => {
                                    setReplyOpenId(th().id);
                                    setReplyText("");
                                  }}
                                >
                                  Reply…
                                </button>
                              }
                            >
                              <form
                                style="display:flex;align-items:center;gap:5px;"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void handleReplyThread(th().id);
                                }}
                              >
                                <input
                                  class="settings-path-input slim"
                                  type="text"
                                  autofocus
                                  placeholder="Write a reply…"
                                  value={replyText()}
                                  onInput={(e) => setReplyText(e.currentTarget.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                      e.stopPropagation();
                                      setReplyOpenId(null);
                                    }
                                  }}
                                />
                                <button
                                  type="submit"
                                  class="primary-btn pr-inline-spinner-btn"
                                  style="height:24px;padding:0 9px;font-size:11px;"
                                  disabled={isThreadBusy(`reply:${th().id}`) || !replyText().trim()}
                                >
                                  <Show when={isThreadBusy(`reply:${th().id}`)}>
                                    <Spinner size={11} />
                                  </Show>
                                  <span>{isThreadBusy(`reply:${th().id}`) ? "Posting…" : "Reply"}</span>
                                </button>
                                <button type="button" class="mini-btn" onClick={() => setReplyOpenId(null)}>
                                  Cancel
                                </button>
                              </form>
                            </Show>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>

              <Show when={prComments().length > 0}>
                <div>
                  <strong style="font-size:12px;display:block;margin-bottom:6px;">
                    Conversation ({prComments().length})
                  </strong>
                  <div style="display:flex;flex-direction:column;gap:6px;">
                    <For each={prComments()}>
                      {(cm) => (
                        <div style="border:1px solid var(--border);border-radius:8px;padding:8px 10px;background:var(--surface);font-size:12px;">
                          <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;font-size:11px;color:var(--text-dim);">
                            <strong style="color:var(--text);">@{cm.author}</strong>
                            <span>{cm.createdAt ? cm.createdAt.slice(0, 10) : ""}</span>
                            <span class="spacer" />
                            <Show when={canSendToChat()}>
                              <button
                                type="button"
                                class="mini-btn"
                                onClick={() =>
                                  sendToChat(
                                    `Address this comment by @${cm.author} on PR #${props.pr.number}:\n\n${cm.body}`,
                                  )
                                }
                              >
                                Add to chat
                              </button>
                            </Show>
                          </div>
                          <div class="pr-peek-md">
                            <RichText text={cm.body} allowHtmlRender={false} />
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </section>
          </div>
        </Show>

        {/* TAB 2: FILES & DIFF (with inline comments, viewed checkboxes & optional Guided Tour disclosure) */}
        <Show when={tab() === "files"}>
          <div class="pr-peek-diff-wrap">
            <div class="pr-peek-diff-bar" style="flex-wrap:wrap;gap:6px;">
              <span>
                {diffChunks().length} {diffChunks().length === 1 ? "file" : "files"} ·{" "}
                {viewedFilesSet().size} viewed · Click any line to comment
              </span>
              <div style="display:flex;align-items:center;gap:5px;">
                <button
                  type="button"
                  class={`mini-btn ${guideOpen() ? "active-pill" : ""}`}
                  onClick={() => setGuideOpen((v) => !v)}
                >
                  {guideStops().length > 0
                    ? `Tour (${guideReadCount()}/${guideStops().length})`
                    : "Guided Tour"}
                </button>
                <Show when={props.onOpenDiffColumn}>
                  <button
                    type="button"
                    class="mini-btn"
                    onClick={() => props.onOpenDiffColumn?.(props.dir)}
                  >
                    Full Diff ↗
                  </button>
                </Show>
              </div>
            </div>

            {/* Optional Guided PR Tour Disclosure inside Files */}
            <Show when={guideOpen()}>
              <div style="border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface-2);display:flex;flex-direction:column;gap:8px;margin-bottom:8px;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:12px;">Guided PR Tour</strong>
                  <Show when={guideStops().length > 0}>
                    <span class="tp-tag">
                      {guideReadCount()} / {guideStops().length} read
                    </span>
                  </Show>
                  <Show when={guideSaving()}>
                    <span class="tp-tag" style="display:inline-flex;align-items:center;gap:5px;">
                      <Spinner size={10} />
                      <span>Saving…</span>
                    </span>
                  </Show>
                  <span class="spacer" />
                  <button
                    type="button"
                    class="mini-btn active-pill"
                    disabled={diffLoading() || guideSaving()}
                    onClick={() => void generateGuideStops()}
                  >
                    {guideStops().length > 0 ? "Regenerate" : "Generate Tour"}
                  </button>
                </div>

                <Show
                  when={guideStops().length > 0 && currentStop()}
                  fallback={
                    <div class="pr-peek-empty" style="padding:10px;">
                      Click <strong>Generate Tour</strong> to scaffold a prioritized reading order from the changed files.
                    </div>
                  }
                >
                  <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                    <For each={guideStops()}>
                      {(st, idx) => (
                        <button
                          type="button"
                          class={`mini-btn ${activeStopIdx() === idx() ? "active-pill" : ""}`}
                          style={`font-size:10.5px;padding:2px 7px;opacity:${st.read ? 0.72 : 1};`}
                          title={st.file}
                          onClick={() => setActiveStopIdx(idx())}
                        >
                          {st.read ? "✓ " : ""}
                          {idx() + 1}. {st.title}
                        </button>
                      )}
                    </For>
                  </div>

                  <Show when={currentStop()}>
                    {(stop) => {
                      const idx = () => Math.min(activeStopIdx(), Math.max(0, guideStops().length - 1));
                      return (
                        <div style="border:1px solid var(--border);border-radius:8px;background:var(--surface);padding:10px;display:flex;flex-direction:column;gap:8px;">
                          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                            <span class="status-pill st-ok">
                              Stop {idx() + 1} / {guideStops().length}
                            </span>
                            <span style="font-family:var(--mono);font-size:11.5px;font-weight:600;">
                              {stop().file}
                            </span>
                            <span class="spacer" />
                            <label class="pr-viewed-check">
                              <input
                                type="checkbox"
                                checked={stop().read}
                                onChange={(e) => {
                                  const checked = e.currentTarget.checked;
                                  const next = guideStops().map((s, i) =>
                                    i === idx() ? { ...s, read: checked } : s,
                                  );
                                  void saveGuideStops(next);
                                }}
                              />
                              <span>Read</span>
                            </label>
                          </div>

                          <div style="font-size:12px;color:var(--text-soft);line-height:1.5;">
                            {stop().summary}
                          </div>

                          <Show when={stop().excerpt}>
                            <PrDiffCodeLines
                              lines={stop().excerpt.split("\n")}
                              style="max-height:200px;overflow:auto;"
                            />
                          </Show>

                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                            <button
                              type="button"
                              class="mini-btn"
                              disabled={idx() <= 0}
                              onClick={() => setActiveStopIdx(Math.max(0, idx() - 1))}
                            >
                              ← Prev
                            </button>
                            <button
                              type="button"
                              class="primary-btn"
                              style="height:24px;padding:0 10px;font-size:11px;"
                              disabled={idx() >= guideStops().length - 1}
                              onClick={() => {
                                const cur = idx();
                                if (!stop().read) {
                                  const next = guideStops().map((s, i) =>
                                    i === cur ? { ...s, read: true } : s,
                                  );
                                  void saveGuideStops(next);
                                }
                                setActiveStopIdx(Math.min(guideStops().length - 1, cur + 1));
                              }}
                            >
                              Next →
                            </button>
                            <span class="spacer" />
                            <Show when={canSendToChat()}>
                              <button
                                type="button"
                                class="mini-btn active-pill"
                                onClick={() => handleAskAboutStop(stop(), idx(), guideStops().length)}
                              >
                                Ask about stop
                              </button>
                            </Show>
                          </div>
                        </div>
                      );
                    }}
                  </Show>
                </Show>
              </div>
            </Show>

            <Show when={info()?.diff_truncated}>
              <div
                style="display:flex;align-items:center;gap:6px;padding:6px 10px;margin-bottom:6px;border-radius:6px;background:rgba(251,191,36,0.1);border:1px solid rgba(251,191,36,0.3);font-size:11px;color:var(--text-soft);"
              >
                <IconAlertTriangle size={12} />
                <span>Large PR diff was truncated by the server. Open the full diff column or GitHub for remaining files.</span>
              </div>
            </Show>
            <Show
              when={!diffLoading()}
              fallback={
                <div class="pr-peek-empty" style="display:inline-flex;align-items:center;gap:8px;justify-content:center;width:100%;">
                  <Spinner size={13} />
                  <span class="shimmer-text">Loading pull request diff…</span>
                </div>
              }
            >
              <Show
                when={diffChunks().length > 0}
                fallback={<div class="pr-peek-empty">No diff available for this pull request.</div>}
              >
                <div style="display:flex;flex-direction:column;gap:8px;">
                  <For each={diffChunks()} keyed={(c) => c.file}>
                    {(chunk) => {
                      const isViewed = () => viewedFilesSet().has(chunk().file);
                      const isStale = () => staleViewedSet().has(chunk().file);
                      const isExpanded = () => expandedDiffFiles().has(chunk().file);
                      const allNumbered = createMemo(() => parseUnifiedDiffLineNumbers(chunk().diff));
                      const visibleLines = createMemo(() =>
                        isExpanded() ? allNumbered() : allNumbered().slice(0, DEFAULT_DIFF_PREVIEW_LINES),
                      );
                      const hasMoreLines = () => allNumbered().length > DEFAULT_DIFF_PREVIEW_LINES;
                      return (
                        <div class={`pr-file-card ${isViewed() && !isStale() ? "viewed" : ""}`}>
                          <div class="pr-file-head" style="display:flex;align-items:center;gap:6px;padding:6px 8px;">
                            <span class="pr-file-name" style="font-family:var(--mono);font-size:11.5px;">
                              {chunk().file}
                            </span>
                            <PrDiffStat additions={chunk().additions} deletions={chunk().deletions} />
                            <Show when={isStale()}>
                              <span
                                class="conn-badge warn"
                                title="This file was pushed to after you last marked it viewed"
                              >
                                Changed
                              </span>
                            </Show>
                            <span class="spacer" />
                            <label class="pr-viewed-check">
                              <input
                                type="checkbox"
                                checked={isViewed()}
                                onChange={() => void toggleViewedFile(chunk().file)}
                              />
                              <span>Viewed</span>
                            </label>
                          </div>
                          <Show when={!isViewed() || isStale()}>
                            <div class="pr-peek-diff-code">
                              <For each={visibleLines()}>
                                {(ln) => {
                                  const commentable = ln.commentLine !== null && ln.commentSide !== null;
                                  const isTargeted = () => {
                                    const t = inlineCommentTarget();
                                    return Boolean(
                                      t &&
                                        commentable &&
                                        t.path === chunk().file &&
                                        t.line === ln.commentLine &&
                                        t.side === ln.commentSide,
                                    );
                                  };
                                  const inlineBusyKey = () =>
                                    `inline:${chunk().file}:${ln.commentSide}:${ln.commentLine}`;
                                  return (
                                    <>
                                      <div
                                        class={`pr-diff-line ${ln.kind} ${commentable ? "commentable" : ""} ${isTargeted() ? "is-comment-target" : ""}`}
                                        style={
                                          commentable
                                            ? "display:flex;align-items:flex-start;gap:6px;cursor:pointer;"
                                            : "display:flex;align-items:flex-start;gap:6px;"
                                        }
                                        title={
                                          commentable
                                            ? `Click to comment on ${chunk().file}:${ln.commentLine} (${ln.commentSide === "LEFT" ? "old" : "new"})`
                                            : undefined
                                        }
                                        onClick={() => {
                                          if (!commentable) return;
                                          if (isTargeted()) {
                                            setInlineCommentTarget(null);
                                            return;
                                          }
                                          setInlineCommentTarget({
                                            path: chunk().file,
                                            line: ln.commentLine!,
                                            side: ln.commentSide!,
                                          });
                                          setInlineCommentBody("");
                                          setInlineCommentErr("");
                                        }}
                                      >
                                        <span
                                          style="width:30px;flex-shrink:0;text-align:right;opacity:0.45;user-select:none;font-size:10px;"
                                        >
                                          {ln.oldLine ?? ""}
                                        </span>
                                        <span
                                          style="width:30px;flex-shrink:0;text-align:right;opacity:0.45;user-select:none;font-size:10px;"
                                        >
                                          {ln.newLine ?? ""}
                                        </span>
                                        <span style="flex:1;white-space:pre;min-width:0;">{ln.raw || " "}</span>
                                      </div>
                                      <Show when={isTargeted()}>
                                        <form
                                          style="padding:8px 10px;background:var(--surface);border-top:1px solid var(--border);border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:6px;font-family:var(--sans);"
                                          onClick={(e) => e.stopPropagation()}
                                          onSubmit={(e) => {
                                            e.preventDefault();
                                            void handleSubmitInlineComment();
                                          }}
                                        >
                                          <div style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--text-dim);">
                                            <span style="font-family:var(--mono);color:var(--text);">
                                              {chunk().file}:{ln.commentLine}
                                            </span>
                                            <span class="tp-tag" style="font-size:10px;">
                                              {ln.commentSide === "LEFT" ? "Old (LEFT)" : "New (RIGHT)"}
                                            </span>
                                          </div>
                                          <textarea
                                            class="settings-path-input"
                                            autofocus
                                            style="width:100%;min-height:56px;resize:vertical;padding:6px 8px;font-size:12px;"
                                            placeholder={`Add inline review comment on line ${ln.commentLine}…`}
                                            value={inlineCommentBody()}
                                            onInput={(e) => setInlineCommentBody(e.currentTarget.value)}
                                            onKeyDown={(e) => {
                                              if (e.key === "Escape") {
                                                e.stopPropagation();
                                                setInlineCommentTarget(null);
                                              } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                                                e.preventDefault();
                                                void handleSubmitInlineComment();
                                              }
                                            }}
                                          />
                                          <Show when={inlineCommentErr()}>
                                            <div style="font-size:11px;color:var(--err);">{inlineCommentErr()}</div>
                                          </Show>
                                          <div style="display:flex;align-items:center;gap:6px;">
                                            <button
                                              type="submit"
                                              class="primary-btn pr-inline-spinner-btn"
                                              style="height:24px;padding:0 10px;font-size:11px;"
                                              disabled={isThreadBusy(inlineBusyKey()) || !inlineCommentBody().trim()}
                                            >
                                              <Show when={isThreadBusy(inlineBusyKey())}>
                                                <Spinner size={10} />
                                              </Show>
                                              <span>{isThreadBusy(inlineBusyKey()) ? "Posting…" : "Post comment"}</span>
                                            </button>
                                            <button
                                              type="button"
                                              class="mini-btn"
                                              disabled={isThreadBusy(inlineBusyKey())}
                                              onClick={() => setInlineCommentTarget(null)}
                                            >
                                              Cancel
                                            </button>
                                          </div>
                                        </form>
                                      </Show>
                                    </>
                                  );
                                }}
                              </For>
                            </div>
                            <Show when={hasMoreLines()}>
                              <div style="padding:6px 10px;border-top:1px solid var(--border);background:var(--surface);display:flex;align-items:center;justify-content:space-between;font-size:11px;">
                                <span style="color:var(--text-dim);">
                                  {isExpanded()
                                    ? `Showing all ${allNumbered().length} lines`
                                    : `Showing first ${DEFAULT_DIFF_PREVIEW_LINES} of ${allNumbered().length} lines`}
                                </span>
                                <button
                                  type="button"
                                  class="mini-btn"
                                  onClick={() =>
                                    setExpandedDiffFiles((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(chunk().file)) next.delete(chunk().file);
                                      else next.add(chunk().file);
                                      return next;
                                    })
                                  }
                                >
                                  {isExpanded()
                                    ? `Collapse to ${DEFAULT_DIFF_PREVIEW_LINES} lines`
                                    : `Show all ${allNumbered().length} lines`}
                                </button>
                              </div>
                            </Show>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </Show>
          </div>
        </Show>
      </div>

      {/* Sticky Bottom Review & Merge Action Bar (accessible from both Summary and Files) */}
      <div
        class="pr-peek-sticky-bar"
        style="flex-shrink:0;border-top:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;"
      >
        {/* Expandable Review Verdict Composer Tray */}
        <Show when={actionTray() === "review"}>
          <div style="padding:10px 12px;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:8px;background:var(--surface);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <strong style="font-size:12px;">Submit Review</strong>
              <button type="button" class="mini-btn" onClick={() => setActionTray("")}>
                Close
              </button>
            </div>
            <div class="pr-merge-seg">
              {(
                [
                  { id: "APPROVE", label: "✓ Approve" },
                  { id: "COMMENT", label: "Comment" },
                  { id: "REQUEST_CHANGES", label: "✕ Request changes" },
                ] as const
              ).map((ev) => (
                <button
                  type="button"
                  class={`seg-btn ${reviewEvent() === ev.id ? "active" : ""}`}
                  onClick={() => setReviewEvent(ev.id)}
                >
                  {ev.label}
                </button>
              ))}
            </div>
            <textarea
              class="settings-path-input"
              style="width:100%;min-height:60px;resize:vertical;padding:6px 8px;font-size:12px;"
              placeholder="Write a review summary or comment…"
              value={reviewBody()}
              onInput={(e) => setReviewBody(e.currentTarget.value)}
            />
            <div style="display:flex;align-items:center;gap:6px;">
              <button
                type="button"
                class="primary-btn pr-inline-spinner-btn"
                disabled={isMutating()}
                onClick={() => void handleSubmitReview()}
              >
                <Show when={isMutatingKey("review")}>
                  <Spinner size={11} />
                </Show>
                <span>{isMutatingKey("review") ? "Submitting…" : "Submit review"}</span>
              </button>
              <button
                type="button"
                class="mini-btn pr-inline-spinner-btn"
                disabled={isMutating() || !reviewBody().trim()}
                onClick={() =>
                  void runMutateAction(
                    "comment",
                    async () => {
                      const res = await api.prReviewAction(props.pr.number, "comment", {
                        dir: props.dir,
                        body: reviewBody().trim(),
                      });
                      if (!res.ok) {
                        setActionFeedback({ ok: false, text: res.error || "Comment failed" });
                        return false;
                      }
                      setReviewBody("");
                      setActionFeedback({ ok: true, text: "Posted PR comment." });
                      await loadFullPr(false, { skipStack: true });
                      return true;
                    },
                    "Comment failed",
                  )
                }
              >
                <Show when={isMutatingKey("comment")}>
                  <Spinner size={11} />
                </Show>
                <span>{isMutatingKey("comment") ? "Posting…" : "Post comment only"}</span>
              </button>
            </div>
          </div>
        </Show>

        {/* Expandable Merge & Lifecycle Options Tray */}
        <Show when={actionTray() === "merge"}>
          <div style="padding:10px 12px;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:8px;background:var(--surface);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <strong style="font-size:12px;">Merge &amp; PR Lifecycle</strong>
              <button type="button" class="mini-btn" onClick={() => setActionTray("")}>
                Close
              </button>
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              <Show when={kind() === "open" || kind() === "draft"}>
                <button
                  type="button"
                  class="mini-btn pr-inline-spinner-btn"
                  disabled={isMutating()}
                  onClick={() => void runPrMutation("update_branch", { okMsg: "Updated PR branch" })}
                >
                  <Show when={isMutatingKey("update-branch")} fallback="↻">
                    <Spinner size={11} />
                  </Show>
                  <span>{isMutatingKey("update-branch") ? "Updating…" : "Update Branch"}</span>
                </button>
              </Show>
              <Show when={kind() === "draft"}>
                <button
                  type="button"
                  class="primary-btn pr-inline-spinner-btn"
                  disabled={isMutating()}
                  onClick={() => void runPrMutation("ready", { okMsg: "Marked ready for review" })}
                >
                  <Show when={isMutatingKey("ready")}>
                    <Spinner size={11} />
                  </Show>
                  <span>{isMutatingKey("ready") ? "Marking ready…" : "Mark Ready for Review"}</span>
                </button>
              </Show>
              <Show when={kind() === "open"}>
                <button
                  type="button"
                  class="mini-btn pr-inline-spinner-btn"
                  disabled={isMutating()}
                  onClick={() => void runPrMutation("draft", { okMsg: "Converted PR to draft" })}
                >
                  <Show when={isMutatingKey("draft")}>
                    <Spinner size={11} />
                  </Show>
                  <span>{isMutatingKey("draft") ? "Converting…" : "Convert to Draft"}</span>
                </button>
                <button
                  type="button"
                  class={`mini-btn pr-inline-spinner-btn ${fullData()?.pr?.autoMergeRequest ? "active-pill" : ""}`}
                  disabled={isMutating()}
                  onClick={() =>
                    void runPrMutation(
                      fullData()?.pr?.autoMergeRequest ? "disable_auto_merge" : "auto_merge",
                      {
                        method: mergeMethod(),
                        okMsg: fullData()?.pr?.autoMergeRequest ? "Disabled auto-merge" : "Enabled auto-merge",
                      },
                    )
                  }
                >
                  <Show when={isMutatingKey("automerge")}>
                    <Spinner size={11} />
                  </Show>
                  <span>
                    {isMutatingKey("automerge")
                      ? "Updating…"
                      : fullData()?.pr?.autoMergeRequest
                        ? "Auto-merge: ON"
                        : "Enable Auto-merge"}
                  </span>
                </button>
              </Show>
              <Show when={kind() === "open" || kind() === "draft"}>
                <PrConfirmAction
                  confirming={confirmClosePr()}
                  disabled={isMutating()}
                  busy={isMutatingKey("close")}
                  busyLabel="Closing…"
                  triggerLabel="Close PR"
                  confirmLabel="Confirm Close PR?"
                  onRequest={() => setConfirmClosePr(true)}
                  onConfirm={() => {
                    setConfirmClosePr(false);
                    void runPrMutation("close", { okMsg: `Closed PR #${props.pr.number}` });
                  }}
                  onCancel={() => setConfirmClosePr(false)}
                />
              </Show>
              <Show when={kind() === "closed"}>
                <button
                  type="button"
                  class="primary-btn pr-inline-spinner-btn"
                  disabled={isMutating()}
                  onClick={() => void runPrMutation("reopen", { okMsg: `Reopened PR #${props.pr.number}` })}
                >
                  <Show when={isMutatingKey("reopen")}>
                    <Spinner size={11} />
                  </Show>
                  <span>{isMutatingKey("reopen") ? "Reopening…" : "Reopen PR"}</span>
                </button>
              </Show>
            </div>

            <Show when={kind() === "open"}>
              <div class="pr-merge-controls">
                <div class="pr-merge-seg">
                  {(["squash", "merge", "rebase"] as const).map((m) => (
                    <button
                      type="button"
                      class={`seg-btn ${mergeMethod() === m ? "active" : ""}`}
                      onClick={() => {
                        setMergeMethod(m);
                        setConfirmMerge(false);
                      }}
                    >
                      {m[0].toUpperCase() + m.slice(1)}
                    </button>
                  ))}
                </div>
                <label class="settle-check-row compact">
                  <input
                    type="checkbox"
                    checked={deleteBranch()}
                    onChange={(e) => setDeleteBranch(e.currentTarget.checked)}
                  />
                  <span>Delete branch</span>
                </label>
                <label
                  class="settle-check-row compact"
                  title="Strip AI agent co-author trailers from merge commit body"
                >
                  <input
                    type="checkbox"
                    checked={stripAgentCredits()}
                    onChange={(e) => setStripAgentCredits(e.currentTarget.checked)}
                  />
                  <span>Strip AI credits</span>
                </label>
              </div>
              <div class="pr-merge-submit-row">
                <button
                  type="button"
                  class={`primary-btn pr-inline-spinner-btn ${confirmMerge() ? "danger-confirm" : ""}`}
                  disabled={isMutating()}
                  onClick={() => void handleMerge()}
                >
                  <Show when={isMutatingKey("merge")}>
                    <Spinner size={11} />
                  </Show>
                  <span>
                    {isMutatingKey("merge")
                      ? "Merging…"
                      : confirmMerge()
                        ? `Confirm ${mergeMethod()} merge`
                        : `Merge (${mergeMethod()})`}
                  </span>
                </button>
                <Show when={confirmMerge()}>
                  <button type="button" class="mini-btn" disabled={isMutating()} onClick={() => setConfirmMerge(false)}>
                    Cancel
                  </button>
                </Show>
              </div>
            </Show>
          </div>
        </Show>

        {/* Compact Always-Visible Sticky Footer Actions */}
        <div style="display:flex;align-items:center;gap:8px;padding:8px 12px;">
          <button
            type="button"
            class={`mini-btn ${actionTray() === "review" ? "active-pill" : ""}`}
            style="height:28px;padding:0 10px;font-size:12px;"
            onClick={() => setActionTray((cur) => (cur === "review" ? "" : "review"))}
          >
            Review {actionTray() === "review" ? "▾" : "▸"}
          </button>

          <span class="spacer" />

          <Show
            when={kind() === "open"}
            fallback={
              <Show
                when={kind() === "draft"}
                fallback={
                  <Show
                    when={kind() === "closed"}
                    fallback={
                      <span class="pr-state-pill st-merged">Merged</span>
                    }
                  >
                    <button
                      type="button"
                      class="primary-btn pr-inline-spinner-btn"
                      style="height:28px;padding:0 12px;font-size:12px;"
                      disabled={isMutating()}
                      onClick={() => void runPrMutation("reopen", { okMsg: `Reopened PR #${props.pr.number}` })}
                    >
                      <Show when={isMutatingKey("reopen")}>
                        <Spinner size={11} />
                      </Show>
                      <span>{isMutatingKey("reopen") ? "Reopening…" : "Reopen PR"}</span>
                    </button>
                  </Show>
                }
              >
                <button
                  type="button"
                  class="primary-btn pr-inline-spinner-btn"
                  style="height:28px;padding:0 12px;font-size:12px;"
                  disabled={isMutating()}
                  onClick={() => void runPrMutation("ready", { okMsg: "Marked ready for review" })}
                >
                  <Show when={isMutatingKey("ready")}>
                    <Spinner size={11} />
                  </Show>
                  <span>{isMutatingKey("ready") ? "Marking ready…" : "Mark Ready"}</span>
                </button>
                <button
                  type="button"
                  class={`mini-btn ${actionTray() === "merge" ? "active-pill" : ""}`}
                  style="height:28px;padding:0 10px;font-size:12px;"
                  onClick={() => setActionTray((cur) => (cur === "merge" ? "" : "merge"))}
                >
                  Actions {actionTray() === "merge" ? "▾" : "▸"}
                </button>
              </Show>
            }
          >
            <button
              type="button"
              class={`primary-btn ${actionTray() === "merge" ? "active-pill" : ""}`}
              style="height:28px;padding:0 12px;font-size:12px;"
              onClick={() => setActionTray((cur) => (cur === "merge" ? "" : "merge"))}
            >
              Merge ({mergeMethod()}) {actionTray() === "merge" ? "▾" : "▸"}
            </button>
          </Show>
        </div>
      </div>
    </aside>
  );
}
