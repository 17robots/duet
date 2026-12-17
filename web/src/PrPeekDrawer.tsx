import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconGitPr } from "./icons";
import { RichText } from "./markdown";
import {
  type PrReference,
  fetchPrInspectCached,
  getCachedPr,
  openInExternalBrowser,
  prCacheKey,
  prChecksSummary,
  prStateKind,
  prStateLabel,
} from "./PrCard";
import type { PrCheckItem } from "./types";

export interface PrPeekDrawerProps {
  pr: PrReference;
  dir: string;
  embedded?: boolean;
  onClose: () => void;
  onBackToInfo?: () => void;
  onOpenDiffColumn?: (dir: string) => void;
  onFixCi?: (prompt: string) => void;
  onNotify?: (msg: string) => void;
}

type PeekTab = "checks" | "overview" | "diff";

export function PrPeekDrawer(props: PrPeekDrawerProps) {
  const key = createMemo(() => prCacheKey(props.pr));
  const info = createMemo(() => getCachedPr(key()));
  const [tab, setTab] = createSignal<PeekTab>("checks");
  const [loading, setLoading] = createSignal(false);
  const [errMsg, setErrMsg] = createSignal("");
  const [logsLoading, setLogsLoading] = createSignal(false);
  const [logsExpanded, setLogsExpanded] = createSignal(false);
  const [diffLoading, setDiffLoading] = createSignal(false);
  const [actionBusy, setActionBusy] = createSignal(false);
  const [actionFeedback, setActionFeedback] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [mergeMethod, setMergeMethod] = createSignal<"squash" | "merge" | "rebase">("squash");
  const [deleteBranch, setDeleteBranch] = createSignal(false);
  const [confirmMerge, setConfirmMerge] = createSignal(false);

  const loadInfo = async (force = false, opts?: { diff?: boolean; logs?: boolean }) => {
    setLoading(true);
    setErrMsg("");
    try {
      const res = await fetchPrInspectCached(props.pr, props.dir, {
        force,
        diff: opts?.diff,
        logs: opts?.logs,
      });
      if (!res) {
        setErrMsg("Could not reach server to inspect PR.");
      } else if (!res.ok) {
        setErrMsg(res.error || "Could not load PR details.");
      }
    } finally {
      setLoading(false);
    }
  };

  // Load PR metadata + checks whenever target PR changes
  createEffect(
    () => [props.pr.url, props.dir] as const,
    () => {
      setTab("checks");
      setConfirmMerge(false);
      setActionFeedback(null);
      setLogsExpanded(false);
      void loadInfo(false);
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

  // Escape closes the side peek drawer (not when embedded as a full Niri column)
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

  // Lazy-fetch unified diff when switching to Diff tab
  createEffect(
    () => [tab(), props.pr.url] as const,
    ([curTab]) => {
      if (curTab !== "diff") return;
      if (info()?.diff) return;
      setDiffLoading(true);
      void fetchPrInspectCached(props.pr, props.dir, { force: true, diff: true }).finally(() =>
        setDiffLoading(false),
      );
    },
  );

  const kind = createMemo(() => prStateKind(info(), props.pr.draftHint));
  const checksSummary = createMemo(() => prChecksSummary(info()));

  const sortedChecks = createMemo<PrCheckItem[]>(() => {
    const list = info()?.checks ?? [];
    const rank = (b: string) => (b === "fail" ? 0 : b === "pending" ? 1 : b === "pass" ? 2 : 3);
    return [...list].sort((a, b) => rank(a.bucket) - rank(b.bucket) || a.name.localeCompare(b.name));
  });

  const diffLines = createMemo(() => {
    const raw = info()?.diff || "";
    if (!raw) return [] as string[];
    const lines = raw.split("\n");
    return lines.length > 900 ? lines.slice(0, 900) : lines;
  });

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
        window.setTimeout(() => void loadInfo(true), 1800);
      } else {
        setActionFeedback({ ok: false, text: res.error || "Could not rerun failed checks." });
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : "Rerun failed" });
    } finally {
      setActionBusy(false);
    }
  };

  const handleMarkReady = async () => {
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await api.prReady({
        url: info()?.url || props.pr.url,
        number: props.pr.number,
        dir: props.dir,
      });
      if (res.ok) {
        setActionFeedback({ ok: true, text: res.message || "Marked ready for review." });
        props.onNotify?.("Marked PR ready for review");
        await loadInfo(true);
      } else {
        setActionFeedback({ ok: false, text: res.error || "Failed marking ready." });
      }
    } catch (e) {
      setActionFeedback({ ok: false, text: e instanceof Error ? e.message : "Failed marking ready" });
    } finally {
      setActionBusy(false);
    }
  };

  const handleMerge = async () => {
    if (!confirmMerge()) {
      setConfirmMerge(true);
      return;
    }
    setActionBusy(true);
    setConfirmMerge(false);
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

  return (
    <aside
      class={props.embedded ? "pr-peek-embedded" : "pr-peek-drawer"}
      aria-label={`Pull Request #${props.pr.number}`}
      onMouseDown={(e) => {
        if (!props.embedded) e.stopPropagation();
      }}
    >
      {/* Top Bar (drawer mode only — Niri PrPane renders its own tp-header) */}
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
          <span class="pr-peek-repo">{info()?.repo || props.pr.repo}</span>
          <span class="pr-inline-num">#{props.pr.number}</span>
          <span class={`pr-state-pill st-${kind()}`}>{prStateLabel(kind())}</span>
        </div>

        <div class="pr-peek-head-actions">
          <button
            type="button"
            class="icon-btn"
            title="Refresh PR status & CI checks"
            disabled={loading()}
            onClick={() => void loadInfo(true)}
          >
            {loading() ? "…" : "↻"}
          </button>
          <Show when={props.onOpenDiffColumn}>
            <button
              type="button"
              class="icon-btn"
              title="Open full Git / PR diff in an adjacent Niri column"
              onClick={() => props.onOpenDiffColumn?.(props.dir)}
            >
              ±
            </button>
          </Show>
          <button
            type="button"
            class="pr-peek-open-btn"
            title={`Open ${info()?.url || props.pr.url} in browser`}
            onClick={() => openInExternalBrowser(info()?.url || props.pr.url)}
          >
            Open ↗
          </button>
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

      {/* PR Hero Metadata */}
      <div class="pr-peek-hero">
        <h3 class="pr-peek-title">
          {info()?.title || props.pr.titleHint || `Pull Request #${props.pr.number}`}
        </h3>
        <div class="pr-peek-meta-row">
          <Show when={info()?.author}>
            <span class="pr-peek-author">@{info()!.author}</span>
          </Show>
          <Show when={info()?.head_ref}>
            <span class="pr-branch-pill" title={`${info()!.head_ref} → ${info()!.base_ref}`}>
              <span class="pr-branch-head">{info()!.head_ref}</span>
              <span class="pr-branch-arrow">→</span>
              <span class="pr-branch-base">{info()!.base_ref}</span>
            </span>
          </Show>
          <Show when={info() && (info()!.additions > 0 || info()!.deletions > 0 || info()!.changed_files > 0)}>
            <span class="pr-diff-stat">
              <span class="add">+{info()!.additions}</span>
              <span class="del">-{info()!.deletions}</span>
              <span class="files">{info()!.changed_files} files</span>
            </span>
          </Show>
        </div>

        <Show when={info()?.review_decision || info()?.mergeable}>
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
          <span>Files &amp; Diff</span>
          <Show when={(info()?.changed_files ?? 0) > 0}>
            <span class="pr-peek-tab-badge tone-none">{info()!.changed_files}</span>
          </Show>
        </button>
      </div>

      {/* Error / Action Feedback */}
      <Show when={errMsg()}>
        <div class="pr-peek-banner err">{errMsg()}</div>
      </Show>
      <Show when={actionFeedback()}>
        {(fb) => (
          <div class={`pr-peek-banner ${fb().ok ? "ok" : "err"}`}>{fb().text}</div>
        )}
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
                <div class="pr-peek-empty">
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
                        <Show when={chk.link}>
                          <button
                            type="button"
                            class="pr-check-ext"
                            title="Open check details in browser"
                            onClick={() => openInExternalBrowser(chk.link)}
                          >
                            ↗
                          </button>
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

        {/* TAB 2: OVERVIEW & MERGE */}
        <Show when={tab() === "overview"}>
          <div class="pr-peek-overview">
            <Show
              when={(info()?.body || "").trim().length > 0}
              fallback={<div class="pr-peek-empty">No description provided on this pull request.</div>}
            >
              <div class="pr-peek-md">
                <RichText text={info()!.body} />
              </div>
            </Show>

            <Show when={kind() === "open" || kind() === "draft"}>
              <div class="pr-peek-merge-box">
                <div class="pr-peek-merge-title">Pull Request Actions</div>
                <Show when={kind() === "draft"}>
                  <button
                    type="button"
                    class="primary-btn"
                    disabled={actionBusy()}
                    onClick={() => void handleMarkReady()}
                  >
                    {actionBusy() ? "Updating…" : "Mark Ready for Review"}
                  </button>
                </Show>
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
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() => setConfirmMerge(false)}
                      >
                        Cancel
                      </button>
                    </Show>
                  </div>
                </Show>
              </div>
            </Show>
          </div>
        </Show>

        {/* TAB 3: FILES & DIFF */}
        <Show when={tab() === "diff"}>
          <div class="pr-peek-diff-wrap">
            <Show when={props.onOpenDiffColumn}>
              <div class="pr-peek-diff-bar">
                <span>Quick patch preview</span>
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
                when={diffLines().length > 0}
                fallback={<div class="pr-peek-empty">No diff available for this pull request.</div>}
              >
                <div class="pr-peek-diff-code">
                  <For each={diffLines()}>
                    {(line) => {
                      const cls = line.startsWith("diff --git") || line.startsWith("+++") || line.startsWith("---")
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
            </Show>
          </div>
        </Show>
      </div>
    </aside>
  );
}
