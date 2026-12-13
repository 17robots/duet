import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { RichText } from "./markdown";
import type {
  ColumnWidthPreset,
  GitOverviewResponse,
  PrDetailResponse,
  PrListResponse,
} from "./types";

const WIDTH_LABELS: Record<ColumnWidthPreset, string> = {
  narrow: "⅓",
  half: "½",
  wide: "⅔",
  full: "1",
};

function classifyDiffLine(line: string): string {
  if (line.startsWith("diff --git") || line.startsWith("index ") || line.startsWith("commit ")) {
    return "dl-meta";
  }
  if (line.startsWith("+++") || line.startsWith("---")) return "dl-file";
  if (line.startsWith("@@")) return "dl-hunk";
  if (line.startsWith("+")) return "dl-add";
  if (line.startsWith("-")) return "dl-del";
  return "dl-ctx";
}

function UnifiedDiffView(props: { diff: string }) {
  const lines = createMemo(() => (props.diff ? props.diff.replace(/\r\n/g, "\n").split("\n") : []));
  return (
    <Show
      when={lines().length > 0 && props.diff.trim().length > 0}
      fallback={<div class="files-empty">No diff changes to display.</div>}
    >
      <div class="diff-scroll">
        <For each={lines()}>
          {(line) => <div class={`diff-line ${classifyDiffLine(line)}`}>{line || " "}</div>}
        </For>
      </div>
    </Show>
  );
}

export interface DiffPaneProps {
  dir: string;
  focused: boolean;
  zenFocused: boolean;
  overviewMode: boolean;
  columnWidth: ColumnWidthPreset;
  isStacked: boolean;
  canConsumeRight: boolean;
  onFocus: () => void;
  onToggleZenFocus: () => void;
  onCycleWidth: () => void;
  onConsumeRight: () => void;
  onExpel: () => void;
  onSpawnChatWithPrompt: (prompt: string) => void;
  onClosePane: () => void;
}

export function DiffPane(props: DiffPaneProps) {
  const [tab, setTab] = createSignal<"diff" | "prs">("diff");
  const [git, setGit] = createSignal<GitOverviewResponse | null>(null);
  const [selectedFile, setSelectedFile] = createSignal("");
  const [fileDiff, setFileDiff] = createSignal("");
  const [prs, setPrs] = createSignal<PrListResponse | null>(null);
  const [selectedPr, setSelectedPr] = createSignal<PrDetailResponse | null>(null);
  const [loading, setLoading] = createSignal(false);

  const loadGit = async () => {
    setLoading(true);
    try {
      const ov = await api.gitOverview(props.dir);
      setGit(ov);
      setSelectedFile("");
      setFileDiff("");
    } catch {
      setGit(null);
    } finally {
      setLoading(false);
    }
  };

  const loadPrs = async () => {
    setLoading(true);
    try {
      const res = await api.prsList(props.dir);
      setPrs(res);
    } catch {
      setPrs({ available: false, error: "Failed to query pull requests", prs: [] });
    } finally {
      setLoading(false);
    }
  };

  const openPr = async (num: string) => {
    setLoading(true);
    try {
      const detail = await api.prDetail(num, props.dir);
      setSelectedPr(detail);
    } catch {
      setSelectedPr(null);
    } finally {
      setLoading(false);
    }
  };

  const selectChangedFile = async (path: string) => {
    if (selectedFile() === path) {
      setSelectedFile("");
      setFileDiff("");
      return;
    }
    setSelectedFile(path);
    try {
      const res = await api.gitFileDiff(path, props.dir);
      setFileDiff(res.diff);
    } catch {
      setFileDiff("");
    }
  };

  createEffect(
    () => props.dir,
    () => {
      void loadGit();
    },
  );

  const activeDiffText = () => {
    if (selectedFile()) return fileDiff();
    return git()?.diff ?? "";
  };

  const reviewInChat = () => {
    if (tab() === "prs" && selectedPr()) {
      const pr = selectedPr()!;
      props.onSpawnChatWithPrompt(
        `Review PR #${pr.number}: "${pr.title}" (${pr.head_ref} -> ${pr.base_ref}):\n\n\`\`\`diff\n${pr.diff.slice(0, 8000)}\n\`\`\``,
      );
      return;
    }
    const diff = activeDiffText().slice(0, 8000);
    props.onSpawnChatWithPrompt(
      `Review these git changes on branch \`${git()?.branch || "HEAD"}\` for bugs, edge cases, and improvements:\n\n\`\`\`diff\n${diff}\n\`\`\``,
    );
  };

  return (
    <article
      class={`thread-pane diff-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => props.onFocus()}
    >
      <header class="tp-header">
        <div class="tp-header-left">
          <span class="status-pill st-ok">Git / PR</span>
          <span class="tp-title">
            {tab() === "prs" && selectedPr()
              ? `#${selectedPr()!.number} ${selectedPr()!.title}`
              : git()?.branch
                ? `Branch · ${git()!.branch}`
                : "Repository Diff"}
          </span>
          <Show when={git()?.changed.length}>
            <span class="tp-tag">{git()!.changed.length} changed</span>
          </Show>
        </div>

        <Show when={!props.overviewMode}>
          <div class="tp-actions">
            <button
              type="button"
              class="icon-btn"
              title="Send diff to a coding agent for review"
              onClick={(e) => {
                e.stopPropagation();
                reviewInChat();
              }}
            >
              Review
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Refresh"
              onClick={(e) => {
                e.stopPropagation();
                if (tab() === "diff") void loadGit();
                else void loadPrs();
              }}
            >
              ↻
            </button>
            <button
              type="button"
              class={`icon-btn ${props.zenFocused ? "active" : ""}`}
              title="Focus diff / PR view (Alt+F)"
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleZenFocus();
              }}
            >
              {props.zenFocused ? "⤡" : "⤢"}
            </button>
            <Show when={!props.zenFocused}>
              <button
                type="button"
                class="icon-btn"
                title="Cycle column width (Alt+R)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCycleWidth();
                }}
              >
                {WIDTH_LABELS[props.columnWidth]}
              </button>
              <Show when={props.isStacked}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Expel pane (Alt+E)"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onExpel();
                  }}
                >
                  ↗
                </button>
              </Show>
              <Show when={!props.isStacked && props.canConsumeRight}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Stack right column (Alt+C)"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onConsumeRight();
                  }}
                >
                  ⇳
                </button>
              </Show>
              <button
                type="button"
                class="icon-btn"
                title="Close pane (Alt+W)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onClosePane();
                }}
              >
                ×
              </button>
            </Show>
          </div>
        </Show>
      </header>

      {/* Sub-tabs: Diff & Commits | Pull Requests */}
      <div class="diff-tabs">
        <button
          type="button"
          class={`diff-tab ${tab() === "diff" ? "active" : ""}`}
          onClick={() => {
            setTab("diff");
            if (!git()) void loadGit();
          }}
        >
          Changes &amp; Commits
        </button>
        <button
          type="button"
          class={`diff-tab ${tab() === "prs" ? "active" : ""}`}
          onClick={() => {
            setTab("prs");
            if (!prs()) void loadPrs();
          }}
        >
          Pull Requests
        </button>
        <div class="spacer" />
        <Show when={tab() === "diff" && git()?.diff_label}>
          <span class="tp-tag">{selectedFile() || git()!.diff_label}</span>
        </Show>
        <Show when={tab() === "prs" && selectedPr()}>
          <button
            type="button"
            class="mini-btn"
            onClick={() => setSelectedPr(null)}
          >
            ← All PRs
          </button>
        </Show>
      </div>

      {/* Tab 1: Local Git Diff + Changed Files + Recent Commits */}
      <Show when={tab() === "diff"}>
        <Show
          when={git()?.is_repo}
          fallback={
            <div class="files-empty">
              {loading() ? "Loading git status…" : "Not a Git repository."}
            </div>
          }
        >
          <div class="diff-body">
            <Show when={(git()?.changed.length ?? 0) > 0}>
              <div class="diff-chip-strip">
                <For each={git()!.changed} keyed={(c) => c.path}>
                  {(ch) => (
                    <button
                      type="button"
                      class={`diff-file-chip ${selectedFile() === ch().path ? "active" : ""}`}
                      onClick={() => void selectChangedFile(ch().path)}
                    >
                      <span class="diff-stat-code">{ch().status || "M"}</span>
                      <span>{ch().path}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>

            <UnifiedDiffView diff={activeDiffText()} />

            <Show when={(git()?.commits.length ?? 0) > 0}>
              <div class="commits-strip">
                <div class="commits-label">Recent Commits</div>
                <For each={git()!.commits.slice(0, 5)} keyed={(c) => c.hash}>
                  {(c) => (
                    <div class="commit-row">
                      <span class="commit-hash">{c().hash}</span>
                      <span class="commit-subj">{c().subject}</span>
                      <span class="commit-when">{c().when}</span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </Show>

      {/* Tab 2: GitHub Pull Requests */}
      <Show when={tab() === "prs"}>
        <div class="diff-body">
          <Show
            when={!selectedPr()}
            fallback={
              <Show when={selectedPr()}>
                {(pr) => (
                  <div class="pr-detail-wrap">
                    <div class="pr-detail-head">
                      <div class="pr-detail-title">
                        #{pr().number} {pr().title}
                      </div>
                      <div class="pr-detail-meta">
                        <span class="status-pill st-ok">{pr().state}</span>
                        <span class="tp-tag">
                          {pr().head_ref} → {pr().base_ref}
                        </span>
                        <span class="tp-tag">@{pr().author}</span>
                        <Show when={pr().url}>
                          <a
                            class="pr-ext-link"
                            href={pr().url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            GitHub ↗
                          </a>
                        </Show>
                      </div>
                    </div>
                    <Show when={pr().body}>
                      <div class="pr-desc-box">
                        <RichText text={pr().body} />
                      </div>
                    </Show>
                    <UnifiedDiffView diff={pr().diff} />
                  </div>
                )}
              </Show>
            }
          >
            <Show
              when={prs()}
              fallback={
                <div class="files-empty">
                  <span class="mini-spinner" />
                </div>
              }
            >
              {(res) => (
                <Show
                  when={!res().error}
                  fallback={
                    <div class="pr-empty-note">
                      <strong>Pull Requests unavailable in this directory</strong>
                      <p>{res().error}</p>
                      <span>Local git diffs and commits work in the Changes &amp; Commits tab.</span>
                    </div>
                  }
                >
                  <Show
                    when={res().prs.length > 0}
                    fallback={<div class="files-empty">No open pull requests in this repo.</div>}
                  >
                    <div class="pr-list">
                      <For each={res().prs} keyed={(p) => p.number}>
                        {(pr) => (
                          <button
                            type="button"
                            class="pr-card"
                            onClick={() => void openPr(pr().number)}
                          >
                            <div class="pr-card-top">
                              <span class="pr-num">#{pr().number}</span>
                              <span class="pr-title">{pr().title}</span>
                              <Show when={pr().is_draft}>
                                <span class="tp-tag">Draft</span>
                              </Show>
                            </div>
                            <div class="pr-card-sub">
                              <span>
                                {pr().head_ref} → {pr().base_ref}
                              </span>
                              <span>@{pr().author}</span>
                            </div>
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>
              )}
            </Show>
          </Show>
        </div>
      </Show>
    </article>
  );
}
