import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconBranch, IconGitPr, IconSparkles } from "./icons";
import { cleanPromptText } from "./MentionMenu";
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
import type { GitDiffStatResponse, SubagentSummary } from "./types";

export interface ThreadInfoPrItem {
  pr: PrReference;
  sourceLabel?: string; // e.g. side chat title if sourced from a side chat
}

export interface ThreadInfoSideChatItem {
  id: string;
  title: string;
  status: string;
  minimized: boolean;
  prCount?: number;
  subagentCount?: number;
  liveSubagents?: number;
}

export interface ThreadInfoPendingItem {
  id: string;
  kind: "danger" | "approval" | "input";
  title: string;
  detail?: string;
}

export interface ThreadInfoDrawerProps {
  threadTitle: string;
  isSideChat?: boolean;
  parentTitle?: string;
  onJumpToParent?: () => void;
  dir: string;
  branch?: string;
  diffStat?: GitDiffStatResponse | null;
  turnCount: number;
  costLabel?: string;
  tokensLabel?: string;
  pendingActions?: ThreadInfoPendingItem[];
  prs: ThreadInfoPrItem[];
  sideChats: ThreadInfoSideChatItem[];
  subagents: SubagentSummary[];
  nowMs: number;
  projectFree?: boolean;
  hotkeyLabel?: string;
  onClose: () => void;
  onPeekPr: (pr: PrReference) => void;
  onCreatePr?: () => void;
  onOpenSideChat: (id: string) => void;
  onMinimizeSideChat?: (id: string) => void;
  onNewSideChat?: () => void;
  onOpenSubagent: (id: string) => void;
  onCancelSubagent?: (id: string) => void;
  onOpenDiff?: (dir: string) => void;
}

function formatDurShort(startMs: number, endMs: number, nowMs: number): string {
  if (!startMs) return "";
  const end = endMs > 0 ? endMs : nowMs;
  if (!end) return "";
  const sec = Math.max(0, (end - startMs) / 1000);
  if (sec < 60) return `${sec.toFixed(0)}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ${Math.floor(sec % 60)}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function statusDotCls(status: string): string {
  if (status === "running") return "t-dot running";
  if (status === "completed") return "t-dot ok";
  if (status === "waiting_approval" || status === "waiting_input" || status === "rate_limited") {
    return "t-dot warn";
  }
  if (status === "failed" || status === "rejected" || status === "cancelled") return "t-dot err";
  return "t-dot";
}

function subagentLivePreview(sub: SubagentSummary): string {
  const evs = sub.events ?? [];
  for (let i = evs.length - 1; i >= 0; i--) {
    const e = evs[i];
    if (e.kind === "command" || e.kind === "tool" || e.kind === "thought" || e.kind === "info") {
      const txt = (e.text || "").replace(/\s+/g, " ").trim();
      if (txt) {
        const pre = e.kind === "command" ? "$ " : "";
        return `${pre}${txt.slice(0, 72)}`;
      }
    }
  }
  const out = (sub.steps ?? []).map((s) => s.output).find((o) => Boolean(o?.trim())) || "";
  if (out) {
    for (const line of out.split("\n")) {
      const clean = line.replace(/^[#>*\-\s`]+/, "").trim();
      if (clean) return clean.slice(0, 72);
    }
  }
  return cleanPromptText(sub.run.prompt || "", "").slice(0, 72);
}

export function ThreadInfoDrawer(props: ThreadInfoDrawerProps) {
  const [showAllFinishedSubs, setShowAllFinishedSubs] = createSignal(false);

  // Escape closes the Thread Info drawer
  createEffect(
    () => props.threadTitle,
    () => {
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

  // Warm PR cache quietly for any PRs visible in Thread Info
  createEffect(
    () => [props.prs.map((p) => p.pr.url).join("|"), props.dir] as const,
    () => {
      for (const item of props.prs) {
        if (!getCachedPr(prCacheKey(item.pr))) {
          void fetchPrInspectCached(item.pr, props.dir);
        }
      }
    },
  );

  const liveSubagents = createMemo(() =>
    props.subagents
      .filter((s) => {
        const st = s.run.status;
        return st === "running" || st === "pending" || st === "waiting_approval" || st === "waiting_input";
      })
      .sort((a, b) => (b.run.created_at || 0) - (a.run.created_at || 0)),
  );

  const finishedSubagents = createMemo(() =>
    props.subagents
      .filter((s) => {
        const st = s.run.status;
        return st !== "running" && st !== "pending" && st !== "waiting_approval" && st !== "waiting_input";
      })
      .sort((a, b) => (b.run.updated_at || b.run.created_at || 0) - (a.run.updated_at || a.run.created_at || 0)),
  );

  const visibleFinishedSubagents = createMemo(() => {
    const list = finishedSubagents();
    if (showAllFinishedSubs() || list.length <= 6) return list;
    return list.slice(0, 6);
  });

  const subagentLabel = (sub: SubagentSummary): string => {
    const role = (sub.run.role || "").trim();
    const title = (sub.run.title || "").trim();
    if (role && title && title.toLowerCase() !== role.toLowerCase()) return `${role} — ${title}`;
    return role || title || cleanPromptText(sub.run.prompt || "", "Subagent").slice(0, 44);
  };

  return (
    <aside
      class="thread-info-drawer"
      aria-label="Thread Info"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div class="tinfo-head">
        <div class="tinfo-head-copy">
          <div class="tinfo-head-top">
            <span class="tinfo-kicker">Thread Info</span>
            <Show when={props.hotkeyLabel}>
              <kbd class="tinfo-kbd" title="Toggle Thread Info shortcut">
                {props.hotkeyLabel}
              </kbd>
            </Show>
            <Show when={props.isSideChat}>
              <span class="tinfo-side-tag">Side chat</span>
            </Show>
          </div>
          <div class="tinfo-thread-title" title={props.threadTitle}>
            {props.threadTitle}
          </div>
          <Show when={props.isSideChat && props.parentTitle && props.onJumpToParent}>
            <button
              type="button"
              class="tinfo-parent-link"
              onClick={() => props.onJumpToParent?.()}
            >
              ← Parent: {props.parentTitle}
            </button>
          </Show>
        </div>
        <button
          type="button"
          class="icon-btn"
          title="Close Thread Info (Esc)"
          onClick={() => props.onClose()}
        >
          ×
        </button>
      </div>

      <div class="tinfo-scroll">
        {/* 0. Pending Actions (Dangerous Commands, Tool Approvals, Input Requests) */}
        <Show when={(props.pendingActions?.length ?? 0) > 0}>
          <section class="tinfo-section">
            <div class="tinfo-sec-head">
              <span class="tinfo-sec-title">
                <span>Needs Action</span>
                <span class="tinfo-sec-count is-warn">{props.pendingActions!.length}</span>
              </span>
            </div>
            <div class="tinfo-list">
              <For each={props.pendingActions!} keyed={(p) => p.id}>
                {(item) => (
                  <div
                    class={`tinfo-row ${item().kind === "danger" ? "is-danger" : "is-warn"}`}
                    role="button"
                    tabindex={0}
                    title="Jump to action dock above composer"
                    onClick={() => props.onClose()}
                  >
                    <span class={`t-dot ${item().kind === "danger" ? "err" : "warn"}`} />
                    <div class="tinfo-row-main">
                      <div class="tinfo-row-top">
                        <span class="tinfo-row-label">{item().title}</span>
                      </div>
                      <Show when={item().detail}>
                        <div class="tinfo-row-sub">
                          <span class="tinfo-row-preview">{item().detail}</span>
                        </div>
                      </Show>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </section>
        </Show>

        {/* 1. Pull Requests */}
        <section class="tinfo-section">
          <div class="tinfo-sec-head">
            <span class="tinfo-sec-title">
              <span>Pull Requests</span>
              <Show when={props.prs.length > 0}>
                <span class="tinfo-sec-count">{props.prs.length}</span>
              </Show>
            </span>
            <Show when={!props.projectFree && props.onCreatePr}>
              <button
                type="button"
                class="tinfo-sec-act"
                title="Commit or create a GitHub Pull Request (/ship)"
                onClick={() => props.onCreatePr?.()}
              >
                <span>+ PR</span>
              </button>
            </Show>
          </div>

          <Show
            when={props.prs.length > 0}
            fallback={<div class="tinfo-empty">No pull requests linked yet.</div>}
          >
            <div class="tinfo-list">
              <For each={props.prs} keyed={(item) => prCacheKey(item.pr)}>
                {(item) => {
                  const info = () => getCachedPr(prCacheKey(item().pr));
                  const kind = () => prStateKind(info(), item().pr.draftHint);
                  const chk = () => prChecksSummary(info());
                  const title = () =>
                    info()?.title || item().pr.titleHint || `Pull Request #${item().pr.number}`;
                  return (
                    <div
                      class={`tinfo-row pr-row st-${kind()}`}
                      role="button"
                      tabindex={0}
                      title={`Open PR #${item().pr.number} in a new window to the right`}
                      onClick={() => props.onPeekPr(item().pr)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          props.onPeekPr(item().pr);
                        }
                      }}
                    >
                      <span class={`pr-inline-glyph st-${kind()}`} aria-hidden="true">
                        <IconGitPr size={13} />
                      </span>
                      <div class="tinfo-row-main">
                        <div class="tinfo-row-top">
                          <span class="pr-inline-num">#{item().pr.number}</span>
                          <span class="tinfo-row-label">{title()}</span>
                        </div>
                        <div class="tinfo-row-sub">
                          <span class={`pr-inline-state st-${kind()}`}>{prStateLabel(kind())}</span>
                          <Show when={chk().tone !== "none"}>
                            <span class={`pr-inline-chk tone-${chk().tone}`}>
                              <span class={`pr-chk-dot tone-${chk().tone}`} />
                              <span>{chk().label}</span>
                            </span>
                          </Show>
                          <Show when={item().sourceLabel}>
                            <span class="tinfo-source-chip" title={`From side chat: ${item().sourceLabel}`}>
                              <IconBranch size={9} />
                              {item().sourceLabel}
                            </span>
                          </Show>
                        </div>
                      </div>
                      <button
                        type="button"
                        class="tinfo-row-ext"
                        title={`Open ${item().pr.url} in browser`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openInExternalBrowser(info()?.url || item().pr.url);
                        }}
                      >
                        ↗
                      </button>
                      <span class="tinfo-row-arrow" aria-hidden="true" title="Open to the right">→</span>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </section>

        {/* 2. Side Chats (only non-empty side chats with content) */}
        <section class="tinfo-section">
          <div class="tinfo-sec-head">
            <span class="tinfo-sec-title">
              <span>Side Chats</span>
              <Show when={props.sideChats.length > 0}>
                <span class="tinfo-sec-count">{props.sideChats.length}</span>
              </Show>
            </span>
            <Show when={props.onNewSideChat}>
              <button
                type="button"
                class="tinfo-sec-act"
                title="Open a new side chat from this thread"
                onClick={() => props.onNewSideChat?.()}
              >
                <span>+ New</span>
              </button>
            </Show>
          </div>

          <Show
            when={props.sideChats.length > 0}
            fallback={<div class="tinfo-empty">No side chats with messages yet.</div>}
          >
            <div class="tinfo-list">
              <For each={props.sideChats} keyed={(sc) => sc.id}>
                {(sc) => (
                  <div
                    class="tinfo-row"
                    role="button"
                    tabindex={0}
                    title={sc().minimized ? "Open side chat in a new window to the right" : "Focus side chat window"}
                    onClick={() => props.onOpenSideChat(sc().id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        props.onOpenSideChat(sc().id);
                      }
                    }}
                  >
                    <span class={statusDotCls(sc().status)} />
                    <div class="tinfo-row-main">
                      <div class="tinfo-row-top">
                        <span class="tinfo-row-label">{sc().title}</span>
                      </div>
                      <div class="tinfo-row-sub">
                        <span>{sc().minimized ? "Open to right →" : "Open beside thread"}</span>
                        <Show when={(sc().prCount ?? 0) > 0}>
                          <span class="tinfo-mini-badge">
                            <IconGitPr size={9} />
                            {sc().prCount}
                          </span>
                        </Show>
                        <Show when={(sc().subagentCount ?? 0) > 0}>
                          <span class={`tinfo-mini-badge ${(sc().liveSubagents ?? 0) > 0 ? "is-live" : ""}`}>
                            <IconSparkles size={9} />
                            {(sc().liveSubagents ?? 0) > 0
                              ? `${sc().liveSubagents}/${sc().subagentCount}`
                              : sc().subagentCount}
                          </span>
                        </Show>
                      </div>
                    </div>
                    <Show when={!sc().minimized && props.onMinimizeSideChat}>
                      <button
                        type="button"
                        class="tinfo-row-ext"
                        title="Minimize side chat"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onMinimizeSideChat?.(sc().id);
                        }}
                      >
                        —
                      </button>
                    </Show>
                    <span class="tinfo-row-arrow" aria-hidden="true">→</span>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </section>

        {/* 3. Subagents (active pinned at top, finished neatly below) */}
        <section class="tinfo-section">
          <div class="tinfo-sec-head">
            <span class="tinfo-sec-title">
              <span>Subagents</span>
              <Show when={props.subagents.length > 0}>
                <span class={`tinfo-sec-count ${liveSubagents().length > 0 ? "is-live" : ""}`}>
                  {liveSubagents().length > 0
                    ? `${liveSubagents().length} live · ${props.subagents.length}`
                    : props.subagents.length}
                </span>
              </Show>
            </span>
          </div>

          <Show
            when={props.subagents.length > 0}
            fallback={<div class="tinfo-empty">No subagents spawned in this thread.</div>}
          >
            <div class="tinfo-list">
              <For each={liveSubagents()} keyed={(s) => s.run.id}>
                {(sub) => {
                  const preview = () => subagentLivePreview(sub());
                  const prov = () => sub().steps[0]?.provider || "agent";
                  const isExternal = () =>
                    (sub().run.external_ref || "").startsWith("antigravity:") ||
                    (sub().run.external_ref || "").startsWith("t3code:");
                  return (
                    <div
                      class="tinfo-row is-live"
                      role="button"
                      tabindex={0}
                      title="Open subagent in a new window to the right"
                      onClick={() => props.onOpenSubagent(sub().run.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          props.onOpenSubagent(sub().run.id);
                        }
                      }}
                    >
                      <span class="mini-spinner" />
                      <div class="tinfo-row-main">
                        <div class="tinfo-row-top">
                          <span class="tinfo-row-label">{subagentLabel(sub())}</span>
                          <span class="tinfo-row-dur">
                            {formatDurShort(sub().run.created_at, 0, props.nowMs)}
                          </span>
                        </div>
                        <div class="tinfo-row-sub">
                          <span class="tinfo-row-preview">{preview() || `${prov()} · running`}</span>
                        </div>
                      </div>
                      <Show when={!isExternal() && props.onCancelSubagent}>
                        <button
                          type="button"
                          class="tinfo-row-ext danger"
                          title="Stop subagent"
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onCancelSubagent?.(sub().run.id);
                          }}
                        >
                          ■
                        </button>
                      </Show>
                    </div>
                  );
                }}
              </For>

              <For each={visibleFinishedSubagents()} keyed={(s) => s.run.id}>
                {(sub) => {
                  const prov = () => sub().steps[0]?.provider || "agent";
                  const preview = () => subagentLivePreview(sub());
                  return (
                    <div
                      class="tinfo-row"
                      role="button"
                      tabindex={0}
                      title="Open subagent in a new window to the right"
                      onClick={() => props.onOpenSubagent(sub().run.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          props.onOpenSubagent(sub().run.id);
                        }
                      }}
                    >
                      <span class={statusDotCls(sub().run.status)} />
                      <div class="tinfo-row-main">
                        <div class="tinfo-row-top">
                          <span class="tinfo-row-label">{subagentLabel(sub())}</span>
                          <span class="tinfo-row-dur">
                            {formatDurShort(sub().run.created_at, sub().run.finished_at, 0) ||
                              sub().run.status}
                          </span>
                        </div>
                        <div class="tinfo-row-sub">
                          <span class="tinfo-row-preview">
                            {preview() ? `${prov()} · ${preview()}` : `${prov()} · ${sub().run.status}`}
                          </span>
                        </div>
                      </div>
                      <span class="tinfo-row-arrow" aria-hidden="true">→</span>
                    </div>
                  );
                }}
              </For>

              <Show when={finishedSubagents().length > 6}>
                <button
                  type="button"
                  class="tinfo-more-btn"
                  onClick={() => setShowAllFinishedSubs((v) => !v)}
                >
                  {showAllFinishedSubs()
                    ? "Show fewer"
                    : `Show all ${finishedSubagents().length} finished subagents`}
                </button>
              </Show>
            </div>
          </Show>
        </section>
      </div>

      {/* Compact Context Footer */}
      <div class="tinfo-footer">
        <Show when={props.branch}>
          <span class="tinfo-foot-pill" title={`Branch: ${props.branch}`}>
            <IconBranch size={11} />
            <span>{props.branch}</span>
          </span>
        </Show>
        <Show when={props.diffStat && props.diffStat.files > 0}>
          <button
            type="button"
            class="tinfo-foot-pill clickable"
            title="Open Git Diff beside this thread"
            onClick={() => props.onOpenDiff?.(props.dir)}
          >
            <span class="ds-add">+{props.diffStat!.insertions}</span>
            <span class="ds-del">-{props.diffStat!.deletions}</span>
            <span>{props.diffStat!.files}f</span>
          </button>
        </Show>
        <span class="tinfo-foot-pill">
          {props.turnCount} {props.turnCount === 1 ? "turn" : "turns"}
        </span>
        <Show when={props.costLabel}>
          <span class="tinfo-foot-pill">{props.costLabel}</span>
        </Show>
        <Show when={props.tokensLabel}>
          <span class="tinfo-foot-pill">{props.tokensLabel}</span>
        </Show>
      </div>
    </aside>
  );
}
