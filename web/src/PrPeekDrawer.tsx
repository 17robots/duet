import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { IconAlertTriangle, IconBranch, IconGitPr, IconLink } from "./icons";
import { RichText } from "./markdown";
import {
  type PrReference,
  fetchPrInspectCached,
  getCachedPr,
  normalizePrUrl,
  openInExternalBrowser,
  prAuthorLogin,
  prCacheKey,
  prChecksSummary,
  prStateKind,
  prStateLabel,
} from "./PrCard";
import type { PrCheckItem, PrFullResponse, PrReviewThread } from "./types";
import { safeHttpUrl } from "./urlSafety";

export interface PrPeekDrawerProps {
  pr: PrReference;
  dir: string;
  embedded?: boolean;
  activeRunId?: string;
  onClose: () => void;
  onBackToInfo?: () => void;
  onOpenDiffColumn?: (dir: string) => void;
  onFixCi?: (prompt: string) => void;
  onAddToChat?: (prompt: string) => void;
  onSelectPr?: (pr: PrReference) => void;
  onCheckoutPr?: (prNumber: string, path: string, branch: string) => void;
  onNotify?: (msg: string) => void;
}

type PeekTab = "checks" | "review" | "overview" | "diff" | "guide";

interface PrGuideStop {
  id: string;
  title: string;
  file: string;
  summary: string;
  excerpt: string;
  read: boolean;
}

const REACTION_GLYPHS: Array<{ key: string; emoji: string; label: string }> = [
  { key: "THUMBS_UP", emoji: "👍", label: "+1" },
  { key: "HEART", emoji: "❤️", label: "Heart" },
  { key: "ROCKET", emoji: "🚀", label: "Rocket" },
  { key: "EYES", emoji: "👀", label: "Eyes" },
  { key: "LAUGH", emoji: "😄", label: "Laugh" },
  { key: "HOORAY", emoji: "🎉", label: "Hooray" },
  { key: "THUMBS_DOWN", emoji: "👎", label: "-1" },
];

function emojiForReaction(key: string): string {
  return REACTION_GLYPHS.find((r) => r.key === key)?.emoji || key;
}

function splitDiffChunksSimple(raw: string): Array<{ file: string; diff: string; add: number; del: number }> {
  if (!raw.trim()) return [];
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const out: Array<{ file: string; diff: string; add: number; del: number }> = [];
  let file = "";
  let buf: string[] = [];
  let add = 0;
  let del = 0;
  const flush = () => {
    if (buf.length > 0) {
      out.push({ file: file || "diff", diff: buf.join("\n"), add, del });
      buf = [];
      add = 0;
      del = 0;
    }
  };
  for (const ln of lines) {
    if (ln.startsWith("diff --git ")) {
      flush();
      const m = ln.match(/b\/(.+)$/);
      file = m ? m[1] : ln;
      buf.push(ln);
    } else {
      if (ln.startsWith("+++ b/")) file = ln.slice(6).trim();
      else if (ln.startsWith("+") && !ln.startsWith("+++")) add++;
      else if (ln.startsWith("-") && !ln.startsWith("---")) del++;
      buf.push(ln);
    }
  }
  flush();
  return out;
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

function isLowPriorityFile(path: string): boolean {
  const p = path.toLowerCase();
  return (
    p.endsWith(".lock") ||
    p.includes(".test.") ||
    p.includes(".spec.") ||
    p.includes("_test.") ||
    p.includes("/tests/") ||
    p.endsWith(".md") ||
    p.endsWith(".json")
  );
}

export function PrPeekDrawer(props: PrPeekDrawerProps) {
  const key = createMemo(() => prCacheKey(props.pr));
  const info = createMemo(() => getCachedPr(key()));
  const [tab, setTab] = createSignal<PeekTab>("checks");
  const [loading, setLoading] = createSignal(false);
  const [fullLoading, setFullLoading] = createSignal(false);
  const [fullData, setFullData] = createSignal<PrFullResponse | null>(null);
  const [openedHeadSha, setOpenedHeadSha] = createSignal("");
  const [errMsg, setErrMsg] = createSignal("");
  const [logsLoading, setLogsLoading] = createSignal(false);
  const [logsExpanded, setLogsExpanded] = createSignal(false);
  const [diffLoading, setDiffLoading] = createSignal(false);
  const [actionBusy, setActionBusy] = createSignal(false);
  const [actionFeedback, setActionFeedback] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [mergeMethod, setMergeMethod] = createSignal<"squash" | "merge" | "rebase">("squash");
  const [deleteBranch, setDeleteBranch] = createSignal(false);
  const [stripAgentCredits, setStripAgentCredits] = createSignal(true);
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

  const loadFullPr = async (resetHeadSha = false) => {
    const targetNum = props.pr.number;
    const targetDir = props.dir;
    if (!targetNum) return;
    const seq = ++fullLoadSeq;
    setFullLoading(true);
    try {
      const res = await api.prFull(targetNum, targetDir);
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

  const loadInfo = async (force = false, opts?: { diff?: boolean; logs?: boolean; resetSha?: boolean }) => {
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
        loadFullPr(Boolean(opts?.resetSha)),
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

  const checksSummary = createMemo(() => prChecksSummary(info()));

  const sortedChecks = createMemo<PrCheckItem[]>(() => {
    const list = info()?.checks ?? [];
    const rank = (b: string) => (b === "fail" ? 0 : b === "pending" ? 1 : b === "pass" ? 2 : 3);
    return [...list].sort((a, b) => rank(a.bucket) - rank(b.bucket) || a.name.localeCompare(b.name));
  });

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

  const prLabels = createMemo<string[]>(() => {
    const raw = fullData()?.pr?.labels;
    if (!Array.isArray(raw)) return [];
    return raw.map((l: any) => String(l?.name || l || "")).filter(Boolean);
  });

  const prReviewers = createMemo<string[]>(() => {
    const raw = fullData()?.pr?.reviewRequests;
    if (!Array.isArray(raw)) return [];
    return raw.map((r: any) => String(r?.login || r?.name || r || "")).filter(Boolean);
  });

  const prAssignees = createMemo<string[]>(() => {
    const raw = fullData()?.pr?.assignees;
    if (!Array.isArray(raw)) return [];
    return raw.map((a: any) => String(a?.login || a || "")).filter(Boolean);
  });

  const stackLayers = createMemo(() => fullData()?.stack ?? []);
  const currentStackLayer = createMemo(() => stackLayers().find((s) => s.current) || null);

  const diffChunks = createMemo(() => splitDiffChunksSimple(info()?.diff || ""));

  const guideReadCount = createMemo(() => guideStops().filter((s) => s.read).length);
  const currentStop = createMemo(() => {
    const list = guideStops();
    if (list.length === 0) return null;
    return list[Math.min(activeStopIdx(), list.length - 1)] || null;
  });

  // Load PR metadata + full state whenever target PR changes
  createEffect(
    () => [props.pr.url, props.pr.number, props.dir] as const,
    () => {
      clearRerunRefreshTimer();
      setTab("checks");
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
      void loadInfo(false, { resetSha: true });
    },
  );

  // Live auto-poll every 12s while checks are still pending
  createEffect(
    () => [props.pr.url, info()?.checks_pending ?? 0] as const,
    ([, pending]) => {
      if (pending <= 0) return;
      const timer = window.setInterval(() => {
        if (!document.hidden) void loadInfo(true);
      }, 12_000);
      return () => window.clearInterval(timer);
    },
  );

  // Escape closes the side peek drawer (not when embedded as a full workspace column)
  createEffect(
    () => [props.pr.url, Boolean(props.embedded)] as const,
    ([, isEmbedded]) => {
      if (isEmbedded) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        }
      };
      window.addEventListener("keydown", onKey, true);
      return () => window.removeEventListener("keydown", onKey, true);
    },
  );

  // Lazy-fetch unified diff when switching to Diff or Guide tab
  createEffect(
    () => [tab(), props.pr.url] as const,
    ([curTab]) => {
      if (curTab !== "diff" && curTab !== "guide") return;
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

  const handleRerunFailed = async () => {
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await api.prRerunByTarget({
        url: info()?.url || props.pr.url,
        number: props.pr.number,
        dir: props.dir,
      });
      if (res.ok) {
        setActionFeedback({ ok: true, text: res.message || "Re-triggered failed checks." });
        props.onNotify?.(res.message || "Re-triggered failed CI checks");
        clearRerunRefreshTimer();
        rerunRefreshTimer = window.setTimeout(() => {
          rerunRefreshTimer = null;
          void loadInfo(true);
        }, 1800);
      } else {
        setActionFeedback({ ok: false, text: res.error || "Could not rerun failed checks." });
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : "Rerun failed" });
    } finally {
      setActionBusy(false);
    }
  };

  const runPrMutation = async (
    action: string,
    opts?: {
      value?: string;
      comment?: string;
      method?: string;
      strip_agent_credits?: boolean;
      delete_branch?: boolean;
      okMsg?: string;
    },
  ): Promise<boolean> => {
    if (actionBusy()) return false;
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await api.prMutate(props.pr.number, {
        dir: props.dir,
        action,
        value: opts?.value || "",
        comment: opts?.comment || "",
        method: opts?.method || mergeMethod(),
        strip_agent_credits: opts?.strip_agent_credits ?? false,
        delete_branch: opts?.delete_branch ?? false,
      });
      if (res.ok) {
        const msg = opts?.okMsg || res.output || `PR ${action} succeeded`;
        setActionFeedback({ ok: true, text: msg });
        props.onNotify?.(msg);
        await loadInfo(true, { resetSha: action === "update_branch" || action === "rebase_stack" });
        return true;
      } else {
        setActionFeedback({ ok: false, text: res.error || `PR ${action} failed` });
        return false;
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : `PR ${action} failed` });
      return false;
    } finally {
      setActionBusy(false);
    }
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
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await api.prMerge({
        url: info()?.url || props.pr.url,
        number: props.pr.number,
        dir: props.dir,
        method: mergeMethod(),
        delete_branch: deleteBranch(),
      });
      if (res.ok) {
        setActionFeedback({ ok: true, text: res.message || "Pull request merged!" });
        props.onNotify?.(`Merged PR #${props.pr.number}`);
        await loadInfo(true);
      } else {
        setActionFeedback({ ok: false, text: res.error || "Merge failed." });
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : "Merge failed" });
    } finally {
      setActionBusy(false);
    }
  };

  const handleSubmitReview = async () => {
    const body = reviewBody().trim();
    if (reviewEvent() === "REQUEST_CHANGES" && !body) {
      setActionFeedback({ ok: false, text: "Please provide a summary when requesting changes." });
      return;
    }
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await api.prReviewAction(props.pr.number, "review", {
        dir: props.dir,
        event: reviewEvent(),
        body,
      });
      if (res.ok) {
        setReviewBody("");
        setActionFeedback({ ok: true, text: `Submitted ${reviewEvent().toLowerCase().replace("_", " ")} review.` });
        props.onNotify?.(`Review submitted on PR #${props.pr.number}`);
        await loadInfo(true);
      } else {
        setActionFeedback({ ok: false, text: res.error || "Failed to submit review." });
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : "Failed to submit review" });
    } finally {
      setActionBusy(false);
    }
  };

  const handleReplyThread = async (threadId: string) => {
    const body = replyText().trim();
    if (!body || actionBusy()) return;
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await api.prReviewAction(props.pr.number, "reply", {
        dir: props.dir,
        thread_id: threadId,
        body,
      });
      if (res.ok) {
        setReplyText("");
        setReplyOpenId(null);
        await loadFullPr(false);
      } else {
        setActionFeedback({ ok: false, text: res.error || "Reply failed" });
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : "Reply failed" });
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleResolveThread = async (thread: PrReviewThread) => {
    if (actionBusy()) return;
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await api.prReviewAction(props.pr.number, "resolve", {
        dir: props.dir,
        thread_id: thread.id,
        resolved: !thread.is_resolved,
      });
      if (res.ok) {
        await loadFullPr(false);
      } else {
        setActionFeedback({ ok: false, text: res.error || "Failed to update thread state" });
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : "Failed to update thread state" });
    } finally {
      setActionBusy(false);
    }
  };

  const handleReactComment = async (commentId: string, reaction: string) => {
    if (!commentId || actionBusy()) return;
    setReactPickerCommentId(null);
    try {
      const res = await api.prReviewAction(props.pr.number, "react", {
        dir: props.dir,
        comment_id: commentId,
        reaction,
      });
      if (res.ok) {
        await loadFullPr(false);
      } else {
        setActionFeedback({ ok: false, text: res.error || "Reaction failed" });
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : "Reaction failed" });
    }
  };

  const handleCheckoutPr = async () => {
    if (actionBusy()) return;
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await api.gitCheckoutPr(props.dir, props.pr.number, checkoutUseWorktree());
      if (res.ok) {
        const msg = `Checked out PR #${props.pr.number} (${res.branch || ""}) at ${res.path || props.dir}`;
        setActionFeedback({ ok: true, text: msg });
        props.onNotify?.(msg);
        props.onCheckoutPr?.(props.pr.number, res.path || props.dir, res.branch || `pr-${props.pr.number}`);
      } else {
        setActionFeedback({ ok: false, text: res.error || "PR checkout failed" });
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : "PR checkout failed" });
    } finally {
      setActionBusy(false);
    }
  };

  const handleLinkToThread = async (runIdOverride?: string) => {
    const runId = (runIdOverride || props.activeRunId || manualLinkRunId()).trim();
    if (!runId) {
      setLinkPromptOpen(true);
      return;
    }
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await api.prLinkThread(
        runId,
        props.pr.number,
        info()?.url || props.pr.url,
        props.dir,
        info()?.title || props.pr.titleHint || `PR #${props.pr.number}`,
      );
      if (res.ok) {
        setLinkPromptOpen(false);
        setManualLinkRunId("");
        setActionFeedback({ ok: true, text: `Linked PR #${props.pr.number} to thread ${runId}` });
        await loadFullPr(false);
      } else {
        setActionFeedback({ ok: false, text: "Failed to link PR to thread" });
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : "Link failed" });
    } finally {
      setActionBusy(false);
    }
  };

  const toggleViewedFile = async (filePath: string) => {
    const next = !viewedFilesSet().has(filePath);
    setViewedFilesSet((prev) => {
      const s = new Set(prev);
      if (next) s.add(filePath);
      else s.delete(filePath);
      return s;
    });
    try {
      const res = await api.prViewedSet(props.pr.number, props.dir, filePath, next);
      setViewedFilesSet(new Set(res.files));
    } catch {
      // Keep optimistic state
    }
  };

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
            add: c.add,
            del: c.del,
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
      class={props.embedded ? "pr-peek-embedded" : "pr-peek-drawer"}
      aria-label={`Pull Request #${props.pr.number}`}
      onMouseDown={(e) => {
        if (!props.embedded) e.stopPropagation();
      }}
    >
      {/* Top Bar (drawer mode only — PrPane renders its own tp-header) */}
      <Show when={!props.embedded}>
        <div class="pr-peek-head">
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
              title="Refresh PR status, review threads & CI checks"
              disabled={loading() || fullLoading()}
              onClick={() => void loadInfo(true, { resetSha: true })}
            >
              {loading() || fullLoading() ? "…" : "↻"}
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
              onClick={() => props.onClose()}
            >
              ×
            </button>
          </div>
        </div>
      </Show>

      {/* Stale Head SHA Banner */}
      <Show when={staleHeadSha()}>
        <div
          style="display:flex;align-items:center;gap:8px;padding:6px 12px;background:rgba(251,191,36,0.12);border-bottom:1px solid rgba(251,191,36,0.35);font-size:11.5px;"
        >
          <IconAlertTriangle size={13} />
          <span style="flex:1;">
            New commits were pushed to this PR (head SHA changed). Refresh to reload diff &amp; threads.
          </span>
          <button
            type="button"
            class="mini-btn active-pill"
            onClick={() => void loadInfo(true, { diff: true, resetSha: true })}
          >
            ↻ Reload PR
          </button>
        </div>
      </Show>

      {/* Stacked PRs Banner */}
      <Show when={stackLayers().length > 1}>
        <div
          style="display:flex;flex-direction:column;gap:6px;padding:7px 12px;background:rgba(99,102,241,0.09);border-bottom:1px solid rgba(99,102,241,0.28);font-size:11.5px;"
        >
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <IconBranch size={12} />
            <strong>
              Stack layer {currentStackLayer()?.layer ?? 1} of {stackLayers().length}
            </strong>
            <span class="spacer" />
            <button
              type="button"
              class="mini-btn"
              disabled={actionBusy()}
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
              Rebase stack
            </button>
            <Show
              when={confirmMergeStack()}
              fallback={
                <button
                  type="button"
                  class="primary-btn"
                  style="height:22px;padding:0 8px;font-size:11px;"
                  disabled={actionBusy()}
                  title="Enable auto-merge across the stack in layer order"
                  onClick={() => setConfirmMergeStack(true)}
                >
                  Merge stack
                </button>
              }
            >
              <span style="display:inline-flex;align-items:center;gap:4px;">
                <button
                  type="button"
                  class="primary-btn"
                  style="height:22px;padding:0 8px;font-size:11px;background:var(--err);border-color:var(--err);"
                  disabled={actionBusy()}
                  onClick={() => {
                    setConfirmMergeStack(false);
                    void runPrMutation("merge_stack", {
                      value: stackLayers()
                        .map((s) => s.number)
                        .join(","),
                      method: mergeMethod(),
                      okMsg: "Queued auto-merge for PR stack",
                    });
                  }}
                >
                  Confirm merge {stackLayers().length} PRs?
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  disabled={actionBusy()}
                  onClick={() => setConfirmMergeStack(false)}
                >
                  Cancel
                </button>
              </span>
            </Show>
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

      {/* PR Hero Metadata */}
      <div class="pr-peek-hero">
        <h3 class="pr-peek-title">
          {fullData()?.pr?.title || info()?.title || props.pr.titleHint || `Pull Request #${props.pr.number}`}
        </h3>
        <div class="pr-peek-meta-row">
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
                <span>Code</span>
                <span class="add">+{loc().code_add}</span>
                <span class="del">-{loc().code_del}</span>
                <Show when={loc().gen_add > 0 || loc().gen_del > 0}>
                  <span class="files">
                    · Gen +{loc().gen_add}/-{loc().gen_del}
                  </span>
                </Show>
              </span>
            )}
          </Show>
          <Show when={!fullData()?.loc_breakdown && info() && (info()!.additions > 0 || info()!.deletions > 0 || info()!.changed_files > 0)}>
            <span class="pr-diff-stat">
              <span class="add">+{info()!.additions}</span>
              <span class="del">-{info()!.deletions}</span>
              <span class="files">{info()!.changed_files} files</span>
            </span>
          </Show>
        </div>

        {/* Quick Action Row: Checkout PR & Link to Thread */}
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:6px;">
          <button
            type="button"
            class="mini-btn"
            disabled={actionBusy()}
            title="Check out this PR locally (worktree or current repo)"
            onClick={() => void handleCheckoutPr()}
          >
            Checkout PR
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
            class="mini-btn"
            style="display:inline-flex;align-items:center;gap:4px;"
            disabled={actionBusy()}
            title={props.activeRunId ? `Link PR #${props.pr.number} to active thread` : "Link PR to a thread"}
            onClick={() => void handleLinkToThread()}
          >
            <IconLink size={11} />
            <span>Link to thread</span>
          </button>
          <Show when={(fullData()?.linked_threads?.length ?? 0) > 0}>
            <For each={fullData()!.linked_threads!}>
              {(lt) => (
                <span class="tp-tag" title={`Linked thread ${lt.run_id}`}>
                  🔗 {lt.title || lt.run_id.slice(0, 8)}
                </span>
              )}
            </For>
          </Show>
        </div>

        <Show when={linkPromptOpen()}>
          <form
            style="display:flex;align-items:center;gap:5px;margin-top:6px;"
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
            <button type="submit" class="primary-btn" style="height:24px;padding:0 9px;font-size:11px;">
              Link
            </button>
            <button type="button" class="mini-btn" onClick={() => setLinkPromptOpen(false)}>
              Cancel
            </button>
          </form>
        </Show>

        <Show when={info()?.review_decision || info()?.mergeable || fullData()?.pr?.autoMergeRequest}>
          <div class="pr-peek-badges">
            <Show when={info()?.review_decision === "APPROVED"}>
              <span class="pr-review-pill tone-pass">✓ Approved</span>
            </Show>
            <Show when={info()?.review_decision === "CHANGES_REQUESTED"}>
              <span class="pr-review-pill tone-fail">✕ Changes requested</span>
            </Show>
            <Show when={info()?.review_decision === "REVIEW_REQUIRED"}>
              <span class="pr-review-pill tone-muted">Review required</span>
            </Show>
            <Show when={info()?.mergeable === "MERGEABLE" && kind() === "open"}>
              <span class="pr-review-pill tone-pass">Mergeable</span>
            </Show>
            <Show when={info()?.mergeable === "CONFLICTING"}>
              <span class="pr-review-pill tone-fail">Merge conflicts</span>
            </Show>
            <Show when={fullData()?.pr?.autoMergeRequest}>
              <span class="pr-review-pill tone-pass">Auto-merge ON</span>
            </Show>
          </div>
        </Show>
      </div>

      {/* Segmented Tabs */}
      <div class="pr-peek-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab() === "checks" ? "true" : "false"}
          class={`pr-peek-tab ${tab() === "checks" ? "active" : ""}`}
          onClick={() => setTab("checks")}
        >
          <span>Checks</span>
          <Show when={(info()?.checks?.length ?? 0) > 0}>
            <span class={`pr-peek-tab-badge tone-${checksSummary().tone}`}>
              {info()!.checks_fail > 0
                ? `${info()!.checks_fail} ✕`
                : info()!.checks_pending > 0
                  ? `${info()!.checks_pending} ⋯`
                  : `${info()!.checks_pass}/${info()!.checks.length}`}
            </span>
          </Show>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab() === "review" ? "true" : "false"}
          class={`pr-peek-tab ${tab() === "review" ? "active" : ""}`}
          onClick={() => setTab("review")}
        >
          <span>Review</span>
          <Show when={unresolvedThreadCount() > 0}>
            <span class="pr-peek-tab-badge tone-pending">{unresolvedThreadCount()}</span>
          </Show>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab() === "overview" ? "true" : "false"}
          class={`pr-peek-tab ${tab() === "overview" ? "active" : ""}`}
          onClick={() => setTab("overview")}
        >
          Overview
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab() === "diff" ? "true" : "false"}
          class={`pr-peek-tab ${tab() === "diff" ? "active" : ""}`}
          onClick={() => setTab("diff")}
        >
          <span>Files</span>
          <Show when={(info()?.changed_files ?? 0) > 0}>
            <span class="pr-peek-tab-badge tone-none">{info()!.changed_files}</span>
          </Show>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab() === "guide" ? "true" : "false"}
          class={`pr-peek-tab ${tab() === "guide" ? "active" : ""}`}
          onClick={() => setTab("guide")}
        >
          <span>Guide</span>
          <Show when={guideStops().length > 0}>
            <span class="pr-peek-tab-badge tone-pass">
              {guideReadCount()}/{guideStops().length}
            </span>
          </Show>
        </button>
      </div>

      {/* Error / Action Feedback */}
      <Show when={errMsg()}>
        <div class="pr-peek-banner err">{errMsg()}</div>
      </Show>
      <Show when={actionFeedback()}>
        {(fb) => <div class={`pr-peek-banner ${fb().ok ? "ok" : "err"}`}>{fb().text}</div>}
      </Show>

      {/* Body */}
      <div class="pr-peek-body">
        {/* TAB 1: CHECKS */}
        <Show when={tab() === "checks"}>
          <Show
            when={!loading() || info()}
            fallback={<div class="pr-peek-empty">Fetching CI checks from GitHub…</div>}
          >
            <Show
              when={sortedChecks().length > 0}
              fallback={
                <div class="pr-peek-empty">No CI checks reported on this pull request yet.</div>
              }
            >
              <div class="pr-checks-summary-bar">
                <div class="pr-checks-counts">
                  <Show when={(info()?.checks_pass ?? 0) > 0}>
                    <span class="pr-cnt tone-pass">✓ {info()!.checks_pass} passed</span>
                  </Show>
                  <Show when={(info()?.checks_pending ?? 0) > 0}>
                    <span class="pr-cnt tone-pending">⋯ {info()!.checks_pending} running</span>
                  </Show>
                  <Show when={(info()?.checks_fail ?? 0) > 0}>
                    <span class="pr-cnt tone-fail">✕ {info()!.checks_fail} failed</span>
                  </Show>
                </div>
                <Show when={(info()?.checks_pending ?? 0) > 0}>
                  <span class="pr-live-poll-tag">Live</span>
                </Show>
              </div>

              <div class="pr-checks-list">
                <For each={sortedChecks()}>
                  {(chk) => {
                    const glyph = () =>
                      chk.bucket === "pass"
                        ? "✓"
                        : chk.bucket === "fail"
                          ? "✕"
                          : chk.bucket === "skipping"
                            ? "○"
                            : "⋯";
                    return (
                      <div class={`pr-check-row tone-${chk.bucket}`}>
                        <span class={`pr-check-glyph tone-${chk.bucket}`} aria-hidden="true">
                          {glyph()}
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
                    );
                  }}
                </For>
              </div>

              <Show when={(info()?.checks_fail ?? 0) > 0}>
                <div class="pr-fail-actions">
                  <button
                    type="button"
                    class="mini-btn"
                    disabled={actionBusy()}
                    onClick={() => void handleRerunFailed()}
                  >
                    ↻ Rerun Failed
                  </button>
                  <button
                    type="button"
                    class="mini-btn"
                    disabled={logsLoading()}
                    onClick={() => void handleLoadLogs()}
                  >
                    {logsLoading() ? "Loading logs…" : logsExpanded() ? "Hide Logs" : "View Failed Logs"}
                  </button>
                  <Show when={props.onFixCi}>
                    <button
                      type="button"
                      class="primary-btn compact"
                      disabled={logsLoading()}
                      onClick={() => void handleAskAgentFixCi()}
                    >
                      Ask Agent to Fix CI
                    </button>
                  </Show>
                </div>

                <Show when={logsExpanded()}>
                  <pre class="pr-failed-logs">
                    {logsLoading()
                      ? "Fetching failed job logs…"
                      : info()?.failed_logs || "No failed workflow logs returned by gh CLI."}
                  </pre>
                </Show>
              </Show>
            </Show>
          </Show>
        </Show>

        {/* TAB 2: FULL REVIEW & CONVERSATION */}
        <Show when={tab() === "review"}>
          <div style="display:flex;flex-direction:column;gap:12px;">
            {/* Formal Host Review Composer */}
            <div class="pr-peek-merge-box" style="margin-top:0;">
              <div class="pr-peek-merge-title">Submit Formal Review</div>
              <div class="pr-merge-seg" style="margin-bottom:6px;">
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
                style="width:100%;min-height:66px;resize:vertical;padding:6px 8px;font-size:12px;"
                placeholder="Write a review summary or comment…"
                value={reviewBody()}
                onInput={(e) => setReviewBody(e.currentTarget.value)}
              />
              <div style="display:flex;align-items:center;gap:6px;margin-top:6px;">
                <button
                  type="button"
                  class="primary-btn"
                  disabled={actionBusy()}
                  onClick={() => void handleSubmitReview()}
                >
                  {actionBusy() ? "Submitting…" : "Submit review"}
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  disabled={actionBusy() || !reviewBody().trim()}
                  onClick={async () => {
                    setActionBusy(true);
                    setActionFeedback(null);
                    try {
                      const res = await api.prReviewAction(props.pr.number, "comment", {
                        dir: props.dir,
                        body: reviewBody().trim(),
                      });
                      if (res.ok) {
                        setReviewBody("");
                        setActionFeedback({ ok: true, text: "Posted PR comment." });
                        await loadFullPr(false);
                      } else {
                        setActionFeedback({ ok: false, text: res.error || "Comment failed" });
                      }
                    } catch (e) {
                      setActionFeedback({
                        ok: false,
                        text: e instanceof Error ? e.message : "Comment failed",
                      });
                    } finally {
                      setActionBusy(false);
                    }
                  }}
                >
                  Post comment only
                </button>
              </div>
            </div>

            {/* Inline Review Threads */}
            <div>
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                <strong style="font-size:12px;">
                  Inline Review Threads ({unresolvedThreadCount()} open / {reviewThreads().length} total)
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
                  <div class="pr-peek-empty" style="padding:14px;">
                    {fullLoading()
                      ? "Loading review threads…"
                      : reviewThreads().length > 0
                        ? "All review threads are resolved."
                        : "No inline code review threads yet."}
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
                            class="mini-btn"
                            disabled={actionBusy()}
                            onClick={() => void handleToggleResolveThread(th())}
                          >
                            {th().is_resolved ? "Unresolve" : "Resolve"}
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
                                {/* Reactions + Quick React */}
                                <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-top:6px;">
                                  <For each={Object.entries(cm().reactions || {})}>
                                    {([rKey, count]) => (
                                      <button
                                        type="button"
                                        class="mini-btn"
                                        style="height:20px;padding:0 6px;font-size:11px;"
                                        onClick={() => void handleReactComment(cm().id, rKey)}
                                      >
                                        {emojiForReaction(rKey)} {count}
                                      </button>
                                    )}
                                  </For>
                                  <button
                                    type="button"
                                    class="mini-btn"
                                    style="height:20px;padding:0 6px;font-size:10.5px;"
                                    title="Add reaction"
                                    onClick={() =>
                                      setReactPickerCommentId((cur) => (cur === cm().id ? null : cm().id))
                                    }
                                  >
                                    ☺+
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

                        {/* Inline Reply Box */}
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
                                  if (e.key === "Escape") setReplyOpenId(null);
                                }}
                              />
                              <button
                                type="submit"
                                class="primary-btn"
                                style="height:24px;padding:0 9px;font-size:11px;"
                                disabled={actionBusy() || !replyText().trim()}
                              >
                                Reply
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

            {/* General PR Conversation Comments */}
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
          </div>
        </Show>

        {/* TAB 3: OVERVIEW, METADATA EDITORS & LIFECYCLE / MERGE */}
        <Show when={tab() === "overview"}>
          <div class="pr-peek-overview">
            <Show
              when={((fullData()?.pr?.body ?? info()?.body) || "").trim().length > 0}
              fallback={<div class="pr-peek-empty">No description provided on this pull request.</div>}
            >
              <div class="pr-peek-md">
                <RichText text={fullData()?.pr?.body || info()!.body} allowHtmlRender={false} />
              </div>
            </Show>

            {/* Inline Labels, Reviewers, Assignees Editors */}
            <div class="pr-peek-merge-box" style="display:flex;flex-direction:column;gap:8px;">
              <div class="pr-peek-merge-title">Metadata</div>

              {/* Labels */}
              <div style="display:flex;flex-direction:column;gap:4px;">
                <span style="font-size:11px;color:var(--text-dim);">Labels</span>
                <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                  <For each={prLabels()}>
                    {(lbl) => (
                      <span class="tp-tag" style="display:inline-flex;align-items:center;gap:4px;">
                        <span>{lbl}</span>
                        <button
                          type="button"
                          style="background:none;border:none;color:inherit;cursor:pointer;padding:0 2px;"
                          title={`Remove label ${lbl}`}
                          onClick={() => void runPrMutation("remove_label", { value: lbl })}
                        >
                          ×
                        </button>
                      </span>
                    )}
                  </For>
                  <form
                    style="display:inline-flex;gap:4px;"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const v = newLabelInput().trim();
                      if (!v) return;
                      void runPrMutation("add_label", { value: v }).then((ok) => {
                        if (ok) setNewLabelInput("");
                      });
                    }}
                  >
                    <input
                      class="settings-path-input slim"
                      style="width:110px;height:22px;font-size:11px;"
                      placeholder="+ label…"
                      value={newLabelInput()}
                      onInput={(e) => setNewLabelInput(e.currentTarget.value)}
                    />
                  </form>
                </div>
              </div>

              {/* Reviewers */}
              <div style="display:flex;flex-direction:column;gap:4px;">
                <span style="font-size:11px;color:var(--text-dim);">Reviewers</span>
                <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                  <For each={prReviewers()}>
                    {(rev) => (
                      <span class="tp-tag" style="display:inline-flex;align-items:center;gap:4px;">
                        <span>@{rev}</span>
                        <button
                          type="button"
                          style="background:none;border:none;color:inherit;cursor:pointer;padding:0 2px;"
                          title={`Remove reviewer ${rev}`}
                          onClick={() => void runPrMutation("remove_reviewer", { value: rev })}
                        >
                          ×
                        </button>
                      </span>
                    )}
                  </For>
                  <form
                    style="display:inline-flex;gap:4px;"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const v = newReviewerInput().trim().replace(/^@/, "");
                      if (!v) return;
                      void runPrMutation("add_reviewer", { value: v }).then((ok) => {
                        if (ok) setNewReviewerInput("");
                      });
                    }}
                  >
                    <input
                      class="settings-path-input slim"
                      style="width:120px;height:22px;font-size:11px;"
                      placeholder="+ @reviewer…"
                      value={newReviewerInput()}
                      onInput={(e) => setNewReviewerInput(e.currentTarget.value)}
                    />
                  </form>
                </div>
              </div>

              {/* Assignees */}
              <div style="display:flex;flex-direction:column;gap:4px;">
                <span style="font-size:11px;color:var(--text-dim);">Assignees</span>
                <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                  <For each={prAssignees()}>
                    {(asg) => (
                      <span class="tp-tag" style="display:inline-flex;align-items:center;gap:4px;">
                        <span>@{asg}</span>
                        <button
                          type="button"
                          style="background:none;border:none;color:inherit;cursor:pointer;padding:0 2px;"
                          title={`Remove assignee ${asg}`}
                          onClick={() => void runPrMutation("remove_assignee", { value: asg })}
                        >
                          ×
                        </button>
                      </span>
                    )}
                  </For>
                  <form
                    style="display:inline-flex;gap:4px;"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const v = newAssigneeInput().trim().replace(/^@/, "");
                      if (!v) return;
                      void runPrMutation("add_assignee", { value: v }).then((ok) => {
                        if (ok) setNewAssigneeInput("");
                      });
                    }}
                  >
                    <input
                      class="settings-path-input slim"
                      style="width:120px;height:22px;font-size:11px;"
                      placeholder="+ @assignee…"
                      value={newAssigneeInput()}
                      onInput={(e) => setNewAssigneeInput(e.currentTarget.value)}
                    />
                  </form>
                </div>
              </div>
            </div>

            {/* Pull Request Lifecycle & Merge Controls */}
            <div class="pr-peek-merge-box">
              <div class="pr-peek-merge-title">Pull Request Actions</div>

              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
                <Show when={kind() === "open" || kind() === "draft"}>
                  <button
                    type="button"
                    class="mini-btn"
                    disabled={actionBusy()}
                    onClick={() => void runPrMutation("update_branch", { okMsg: "Updated PR branch" })}
                  >
                    ↻ Update Branch
                  </button>
                </Show>
                <Show when={kind() === "draft"}>
                  <button
                    type="button"
                    class="primary-btn"
                    disabled={actionBusy()}
                    onClick={() => void runPrMutation("ready", { okMsg: "Marked ready for review" })}
                  >
                    Mark Ready for Review
                  </button>
                </Show>
                <Show when={kind() === "open"}>
                  <button
                    type="button"
                    class="mini-btn"
                    disabled={actionBusy()}
                    onClick={() => void runPrMutation("draft", { okMsg: "Converted PR to draft" })}
                  >
                    Convert to Draft
                  </button>
                  <button
                    type="button"
                    class={`mini-btn ${fullData()?.pr?.autoMergeRequest ? "active-pill" : ""}`}
                    disabled={actionBusy()}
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
                    {fullData()?.pr?.autoMergeRequest ? "Auto-merge: ON" : "Enable Auto-merge"}
                  </button>
                </Show>
                <Show when={kind() === "open" || kind() === "draft"}>
                  <Show
                    when={confirmClosePr()}
                    fallback={
                      <button
                        type="button"
                        class="mini-btn danger-text"
                        disabled={actionBusy()}
                        onClick={() => setConfirmClosePr(true)}
                      >
                        Close PR
                      </button>
                    }
                  >
                    <span style="display:inline-flex;align-items:center;gap:4px;">
                      <button
                        type="button"
                        class="mini-btn"
                        style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                        disabled={actionBusy()}
                        onClick={() => {
                          setConfirmClosePr(false);
                          void runPrMutation("close", { okMsg: `Closed PR #${props.pr.number}` });
                        }}
                      >
                        Confirm Close PR?
                      </button>
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={actionBusy()}
                        onClick={() => setConfirmClosePr(false)}
                      >
                        Cancel
                      </button>
                    </span>
                  </Show>
                </Show>
                <Show when={kind() === "closed"}>
                  <button
                    type="button"
                    class="primary-btn"
                    disabled={actionBusy()}
                    onClick={() => void runPrMutation("reopen", { okMsg: `Reopened PR #${props.pr.number}` })}
                  >
                    Reopen PR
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
                    <span>Strip AI agent credits</span>
                  </label>
                </div>
                <div class="pr-merge-submit-row">
                  <button
                    type="button"
                    class={`primary-btn ${confirmMerge() ? "danger-confirm" : ""}`}
                    disabled={actionBusy()}
                    onClick={() => void handleMerge()}
                  >
                    {actionBusy()
                      ? "Merging…"
                      : confirmMerge()
                        ? `Confirm ${mergeMethod()} merge`
                        : `Merge (${mergeMethod()})`}
                  </button>
                  <Show when={confirmMerge()}>
                    <button type="button" class="mini-btn" onClick={() => setConfirmMerge(false)}>
                      Cancel
                    </button>
                  </Show>
                </div>
              </Show>
            </div>
          </div>
        </Show>

        {/* TAB 4: FILES & DIFF (with Viewed check + Stale "Changed" badge) */}
        <Show when={tab() === "diff"}>
          <div class="pr-peek-diff-wrap">
            <Show when={props.onOpenDiffColumn}>
              <div class="pr-peek-diff-bar">
                <span>
                  {diffChunks().length} changed {diffChunks().length === 1 ? "file" : "files"} ·{" "}
                  {viewedFilesSet().size} viewed
                </span>
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => props.onOpenDiffColumn?.(props.dir)}
                >
                  Open Full Diff Column ↗
                </button>
              </div>
            </Show>
            <Show
              when={!diffLoading()}
              fallback={<div class="pr-peek-empty">Loading pull request diff…</div>}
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
                      const lines = () => chunk().diff.split("\n").slice(0, 260);
                      return (
                        <div class={`pr-file-card ${isViewed() && !isStale() ? "viewed" : ""}`}>
                          <div class="pr-file-head" style="display:flex;align-items:center;gap:6px;padding:6px 8px;">
                            <span class="pr-file-name" style="font-family:var(--mono);font-size:11.5px;">
                              {chunk().file}
                            </span>
                            <span style="font-family:var(--mono);font-size:10.5px;">
                              <span style="color:#86efac;">+{chunk().add}</span>{" "}
                              <span style="color:#fda4af;">-{chunk().del}</span>
                            </span>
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
                              <For each={lines()}>
                                {(line) => {
                                  const cls =
                                    line.startsWith("diff --git") ||
                                    line.startsWith("+++") ||
                                    line.startsWith("---")
                                      ? "file"
                                      : line.startsWith("@@")
                                        ? "hunk"
                                        : line.startsWith("+")
                                          ? "add"
                                          : line.startsWith("-")
                                            ? "del"
                                            : "ctx";
                                  return <div class={`pr-diff-line ${cls}`}>{line || " "}</div>;
                                }}
                              </For>
                            </div>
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

        {/* TAB 5: INTERACTIVE GUIDED PR TOUR */}
        <Show when={tab() === "guide"}>
          <div style="display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:12.5px;">Guided PR Tour</strong>
              <Show when={guideStops().length > 0}>
                <span class="tp-tag">
                  {guideReadCount()} / {guideStops().length} read
                </span>
              </Show>
              <Show when={guideSaving()}>
                <span class="tp-tag">Saving…</span>
              </Show>
              <span class="spacer" />
              <button
                type="button"
                class="mini-btn active-pill"
                disabled={diffLoading() || guideSaving()}
                onClick={() => void generateGuideStops()}
              >
                {guideStops().length > 0 ? "Regenerate Guide" : "Generate Guide"}
              </button>
            </div>

            <Show
              when={guideStops().length > 0 && currentStop()}
              fallback={
                <div class="pr-peek-empty" style="padding:20px;">
                  No guided tour saved for PR #{props.pr.number} yet. Click{" "}
                  <strong>Generate Guide</strong> to scaffold a prioritized reading-order walkthrough
                  from the changed files.
                </div>
              }
            >
              {/* Clickable numbered stop pills */}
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

              {/* Active Stop Card */}
              <Show when={currentStop()}>
                {(stop) => {
                  const idx = () => Math.min(activeStopIdx(), Math.max(0, guideStops().length - 1));
                  return (
                    <div style="border:1px solid var(--border);border-radius:10px;background:var(--surface);padding:12px;display:flex;flex-direction:column;gap:8px;">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span class="status-pill st-ok">
                          Stop {idx() + 1} of {guideStops().length}
                        </span>
                        <span style="font-family:var(--mono);font-size:12px;font-weight:600;">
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
                        <div class="pr-peek-diff-code" style="max-height:240px;overflow:auto;">
                          <For each={stop().excerpt.split("\n")}>
                            {(line) => {
                              const cls =
                                line.startsWith("diff --git") ||
                                line.startsWith("+++") ||
                                line.startsWith("---")
                                  ? "file"
                                  : line.startsWith("@@")
                                    ? "hunk"
                                    : line.startsWith("+")
                                      ? "add"
                                      : line.startsWith("-")
                                        ? "del"
                                        : "ctx";
                              return <div class={`pr-diff-line ${cls}`}>{line || " "}</div>;
                            }}
                          </For>
                        </div>
                      </Show>

                      <div style="display:flex;align-items:center;gap:6px;margin-top:4px;flex-wrap:wrap;">
                        <button
                          type="button"
                          class="mini-btn"
                          disabled={idx() <= 0}
                          onClick={() => setActiveStopIdx(Math.max(0, idx() - 1))}
                        >
                          ← Prev stop
                        </button>
                        <button
                          type="button"
                          class="primary-btn"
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
                          Next stop →
                        </button>
                        <span class="spacer" />
                        <Show when={canSendToChat()}>
                          <button
                            type="button"
                            class="mini-btn active-pill"
                            onClick={() => handleAskAboutStop(stop(), idx(), guideStops().length)}
                          >
                            Ask about this stop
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
      </div>
    </aside>
  );
}
