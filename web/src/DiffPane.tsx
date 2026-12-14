import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { RichText } from "./markdown";
import type {
  ColumnWidthPreset,
  GitOverviewResponse,
  JjStatusResponse,
  PrChecksResponse,
  PrDetailResponse,
  PrListResponse,
  VcsShipStatusResponse,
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

function UnifiedDiffView(props: {
  diff: string;
  onCommentLine?: (file: string, lineText: string, note: string) => void;
}) {
  const [activeIdx, setActiveIdx] = createSignal<number | null>(null);
  const [commentText, setCommentText] = createSignal("");

  const parsedLines = createMemo(() => {
    const raw = props.diff ? props.diff.replace(/\r\n/g, "\n").split("\n") : [];
    let currentFile = "";
    return raw.map((text, idx) => {
      if (text.startsWith("+++ b/")) currentFile = text.slice(6).trim();
      else if (text.startsWith("+++ ")) currentFile = text.slice(4).trim();
      const cls = classifyDiffLine(text);
      const commentable = cls === "dl-add" || cls === "dl-del" || cls === "dl-ctx";
      return { idx, text, cls, file: currentFile, commentable };
    });
  });

  const submitComment = (file: string, lineText: string) => {
    const note = commentText().trim();
    if (!note || !props.onCommentLine) return;
    props.onCommentLine(file, lineText, note);
    setCommentText("");
    setActiveIdx(null);
  };

  return (
    <Show
      when={parsedLines().length > 0 && props.diff.trim().length > 0}
      fallback={<div class="files-empty">No diff changes to display.</div>}
    >
      <div class="diff-scroll">
        <For each={parsedLines()}>
          {(row) => (
            <>
              <div class={`diff-line ${row.cls} ${row.commentable && props.onCommentLine ? "commentable" : ""}`}>
                <Show when={row.commentable && props.onCommentLine}>
                  <button
                    type="button"
                    class="diff-comment-btn"
                    title="Comment on this line & send to agent"
                    onClick={() => {
                      if (activeIdx() === row.idx) {
                        setActiveIdx(null);
                      } else {
                        setActiveIdx(row.idx);
                        setCommentText("");
                      }
                    }}
                  >
                    +
                  </button>
                </Show>
                <span class="diff-line-text">{row.text || " "}</span>
              </div>
              <Show when={activeIdx() === row.idx}>
                <form
                  class="diff-inline-comment"
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitComment(row.file, row.text);
                  }}
                >
                  <input
                    class="settings-path-input slim"
                    type="text"
                    autofocus
                    placeholder={`Review note${row.file ? ` on ${row.file}` : ""}…`}
                    value={commentText()}
                    onInput={(e) => setCommentText(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setActiveIdx(null);
                    }}
                  />
                  <button type="button" class="mini-btn" onClick={() => setActiveIdx(null)}>
                    Cancel
                  </button>
                  <button type="submit" class="primary-btn" disabled={!commentText().trim()}>
                    Send to Agent
                  </button>
                </form>
              </Show>
            </>
          )}
        </For>
      </div>
    </Show>
  );
}

function splitDiffByFile(rawDiff: string): Array<{ file: string; diff: string }> {
  if (!rawDiff.trim()) return [];
  const lines = rawDiff.split("\n");
  const out: Array<{ file: string; diff: string }> = [];
  let curFile = "";
  let buf: string[] = [];
  const flush = () => {
    if (buf.length > 0) {
      out.push({ file: curFile || "diff", diff: buf.join("\n") });
      buf = [];
    }
  };
  for (const ln of lines) {
    if (ln.startsWith("diff --git ")) {
      flush();
      const m = ln.match(/b\/(.+)$/);
      curFile = m ? m[1] : ln;
      buf.push(ln);
    } else {
      buf.push(ln);
    }
  }
  flush();
  return out;
}

export interface TurnCheckpointItem {
  runId: string;
  runTitle: string;
  stepId: string;
  label: string;
  diff: string;
  opId?: string;
}

export interface DiffPaneProps {
  dir: string;
  checkpoints?: TurnCheckpointItem[];
  onRewindCheckpoint?: (runId: string, opId?: string) => void;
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
  const [tab, setTab] = createSignal<"jj" | "diff" | "prs" | "checkpoints">("diff");
  const [selectedCheckpointIdx, setSelectedCheckpointIdx] = createSignal(0);
  const [jj, setJj] = createSignal<JjStatusResponse | null>(null);
  const [selectedRev, setSelectedRev] = createSignal("@");
  const [describeOpen, setDescribeOpen] = createSignal(false);
  const [describeMsg, setDescribeMsg] = createSignal("");
  const [jjFeedback, setJjFeedback] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [git, setGit] = createSignal<GitOverviewResponse | null>(null);
  const [selectedFile, setSelectedFile] = createSignal("");
  const [fileDiff, setFileDiff] = createSignal("");
  const [prs, setPrs] = createSignal<PrListResponse | null>(null);
  const [selectedPr, setSelectedPr] = createSignal<PrDetailResponse | null>(null);
  const [prViewed, setPrViewed] = createSignal<Set<string>>(new Set());
  const [prChecks, setPrChecks] = createSignal<PrChecksResponse | null>(null);
  const [showFailedLogs, setShowFailedLogs] = createSignal(false);
  const [rerunningCi, setRerunningCi] = createSignal(false);
  const [ciMsg, setCiMsg] = createSignal("");
  const [loading, setLoading] = createSignal(false);
  const [shipOpen, setShipOpen] = createSignal(false);
  const [shipStatus, setShipStatus] = createSignal<VcsShipStatusResponse | null>(null);
  const [shipCommitMsg, setShipCommitMsg] = createSignal("");
  const [shipPrTitle, setShipPrTitle] = createSignal("");
  const [shipPrDraft, setShipPrDraft] = createSignal(false);
  const [shipBusy, setShipBusy] = createSignal(false);
  const [shipFeedback, setShipFeedback] = createSignal<{ ok: boolean; text: string; url?: string } | null>(null);

  const loadShip = async () => {
    try {
      setShipStatus(await api.vcsShipStatus(props.dir));
    } catch {
      setShipStatus(null);
    }
  };

  const handleLineComment = (file: string, lineText: string, note: string) => {
    const loc = file || selectedFile() || git()?.branch || "diff";
    props.onSpawnChatWithPrompt(
      `Review comment on \`${loc}\`:\n\`\`\`diff\n${lineText}\n\`\`\`\n\n${note}`,
    );
  };

  const loadJj = async (rev = selectedRev(), autoSwitch = false) => {
    setLoading(true);
    try {
      const st = await api.jjStatus(props.dir, rev);
      setJj(st);
      if (autoSwitch && st.is_jj) {
        setTab("jj");
      }
    } catch {
      setJj(null);
    } finally {
      setLoading(false);
    }
  };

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
    setCiMsg("");
    setShowFailedLogs(false);
    try {
      const [detail, viewedRes, checksRes] = await Promise.all([
        api.prDetail(num, props.dir),
        api.prViewedGet(num, props.dir).catch(() => ({ pr_number: num, files: [] as string[] })),
        api.prChecks(num, props.dir).catch(() => null),
      ]);
      setSelectedPr(detail);
      setPrViewed(new Set(viewedRes.files));
      setPrChecks(checksRes);
    } catch {
      setSelectedPr(null);
    } finally {
      setLoading(false);
    }
  };

  const togglePrFileViewed = async (prNum: string, filePath: string) => {
    const nextViewed = !prViewed().has(filePath);
    const optimistic = new Set(prViewed());
    if (nextViewed) optimistic.add(filePath);
    else optimistic.delete(filePath);
    setPrViewed(optimistic);
    try {
      const res = await api.prViewedSet(prNum, props.dir, filePath, nextViewed);
      setPrViewed(new Set(res.files));
    } catch {
      // keep optimistic
    }
  };

  const handleRerunFailedCi = async (prNum: string) => {
    if (rerunningCi()) return;
    setRerunningCi(true);
    setCiMsg("");
    try {
      const res = await api.prRerunFailed(prNum, props.dir);
      setCiMsg(res.ok ? res.message || "Re-triggered failed CI jobs" : res.error || "Rerun failed");
      const fresh = await api.prChecks(prNum, props.dir).catch(() => null);
      if (fresh) setPrChecks(fresh);
    } catch (err) {
      setCiMsg(err instanceof Error ? err.message : "CI rerun failed");
    } finally {
      setRerunningCi(false);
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

  const runJjQuickAction = async (action: string, message = "") => {
    setJjFeedback(null);
    try {
      const res = await api.jjAction({
        cwd: props.dir,
        action,
        rev: selectedRev(),
        message,
      });
      setJjFeedback({
        ok: res.ok,
        text: res.ok ? res.output || `jj ${action} completed` : res.error || `jj ${action} failed`,
      });
      if (res.ok) {
        setDescribeOpen(false);
        setDescribeMsg("");
        await loadJj("@", false);
        setSelectedRev("@");
      }
    } catch (err) {
      setJjFeedback({
        ok: false,
        text: err instanceof Error ? err.message : `jj ${action} failed`,
      });
    }
  };

  createEffect(
    () => props.dir,
    () => {
      setSelectedRev("@");
      setJjFeedback(null);
      void loadJj("@", true);
      void loadGit();
    },
  );

  const activeDiffText = () => {
    if (tab() === "jj") return jj()?.diff ?? "";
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
    if (tab() === "jj") {
      props.onSpawnChatWithPrompt(
        `Review jj change \`${selectedRev()}\` (op \`${jj()?.op_id || ""}\`) for bugs, edge cases, and improvements:\n\n\`\`\`diff\n${diff}\n\`\`\``,
      );
      return;
    }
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
          <span class={`status-pill ${tab() === "jj" ? "st-running" : "st-ok"}`}>
            {tab() === "jj" ? "jj" : "Git / PR"}
          </span>
          <span class="tp-title">
            {tab() === "jj"
              ? jj()?.current_change_id
                ? `Change · ${jj()!.current_change_id}`
                : "Jujutsu Changes"
              : tab() === "prs" && selectedPr()
                ? `#${selectedPr()!.number} ${selectedPr()!.title}`
                : git()?.branch
                  ? `Branch · ${git()!.branch}`
                  : "Repository Diff"}
          </span>
          <Show when={tab() === "jj" && jj()?.op_id}>
            <span class="tp-tag wt-tag">op {jj()!.op_id}</span>
          </Show>
          <Show when={tab() === "diff" && git()?.changed.length}>
            <span class="tp-tag">{git()!.changed.length} changed</span>
          </Show>
        </div>

        <Show when={!props.overviewMode}>
          <div class="tp-actions">
            <button
              type="button"
              class={`icon-btn ${shipOpen() ? "active" : ""}`}
              title="Commit changes or open a Pull Request"
              onClick={(e) => {
                e.stopPropagation();
                const next = !shipOpen();
                setShipOpen(next);
                if (next) void loadShip();
              }}
            >
              Ship ↗
            </button>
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
                if (tab() === "jj") void loadJj(selectedRev(), false);
                else if (tab() === "diff") void loadGit();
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

      {/* Sub-tabs: jj Changes | Git Diff | Pull Requests */}
      <div class="diff-tabs">
        <Show when={jj()?.is_jj}>
          <button
            type="button"
            class={`diff-tab ${tab() === "jj" ? "active" : ""}`}
            onClick={() => {
              setTab("jj");
              void loadJj(selectedRev(), false);
            }}
          >
            jj Changes
          </button>
        </Show>
        <button
          type="button"
          class={`diff-tab ${tab() === "diff" ? "active" : ""}`}
          onClick={() => {
            setTab("diff");
            if (!git()) void loadGit();
          }}
        >
          Git Diff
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
        <Show when={(props.checkpoints?.length ?? 0) > 0}>
          <button
            type="button"
            class={`diff-tab ${tab() === "checkpoints" ? "active" : ""}`}
            onClick={() => setTab("checkpoints")}
          >
            Checkpoints ({props.checkpoints!.length})
          </button>
        </Show>
        <div class="spacer" />
        <Show when={tab() === "jj"}>
          <span class="tp-tag">rev {selectedRev()}</span>
        </Show>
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

      {/* Inline Ship Bar (Commit / Describe / Open PR + Live CI Checks) */}
      <Show when={shipOpen() && !props.overviewMode}>
        <div class="ship-drawer">
          <div class="ship-drawer-head">
            <div class="ship-head-left">
              <strong>Ship</strong>
              <Show when={shipStatus()?.branch}>
                <span class="tp-tag">{shipStatus()!.branch}</span>
              </Show>
              <Show when={shipStatus()?.has_changes}>
                <span class="conn-badge warn">{shipStatus()!.changed_count} changed</span>
              </Show>
              <Show when={shipStatus()?.pr_number}>
                <a
                  class="conn-badge ok ship-pr-link"
                  href={shipStatus()!.pr_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  PR #{shipStatus()!.pr_number} ↗
                </a>
              </Show>
            </div>
            <button type="button" class="icon-btn" onClick={() => setShipOpen(false)}>
              ×
            </button>
          </div>
          <Show when={(shipStatus()?.checks?.length ?? 0) > 0}>
            <div class="ship-checks-row">
              <For each={shipStatus()!.checks.slice(0, 6)}>
                {(chk) => {
                  const ok = () => chk.conclusion === "SUCCESS" || chk.status === "SUCCESS";
                  const bad = () =>
                    chk.conclusion === "FAILURE" ||
                    chk.conclusion === "ERROR" ||
                    chk.status === "FAILURE";
                  return (
                    <span class={`conn-badge ${ok() ? "ok" : bad() ? "err" : "warn"}`}>
                      {ok() ? "✓" : bad() ? "✕" : "⋯"} {chk.name || "check"}
                    </span>
                  );
                }}
              </For>
            </div>
          </Show>
          <Show when={shipStatus()?.has_changes}>
            <div class="ship-row">
              <input
                class="settings-path-input slim"
                type="text"
                placeholder={
                  shipStatus()?.vcs_kind === "jj"
                    ? "Describe jj change…"
                    : "Commit message…"
                }
                value={shipCommitMsg()}
                onInput={(e) => setShipCommitMsg(e.currentTarget.value)}
              />
              <button
                type="button"
                class="primary-btn"
                disabled={shipBusy() || !shipCommitMsg().trim()}
                onClick={async () => {
                  setShipBusy(true);
                  setShipFeedback(null);
                  try {
                    const res = await api.vcsCommit(props.dir, shipCommitMsg().trim());
                    setShipFeedback({ ok: res.ok, text: res.ok ? res.output : res.error });
                    if (res.ok) {
                      setShipCommitMsg("");
                      void loadShip();
                      void loadGit();
                      void loadJj(selectedRev(), false);
                    }
                  } catch (err) {
                    setShipFeedback({
                      ok: false,
                      text: err instanceof Error ? err.message : "Commit failed",
                    });
                  } finally {
                    setShipBusy(false);
                  }
                }}
              >
                {shipStatus()?.vcs_kind === "jj" ? "Describe" : "Commit"}
              </button>
            </div>
          </Show>
          <Show when={!shipStatus()?.pr_number}>
            <div class="ship-row">
              <input
                class="settings-path-input slim"
                type="text"
                placeholder="Open Pull Request title…"
                value={shipPrTitle()}
                onInput={(e) => setShipPrTitle(e.currentTarget.value)}
              />
              <label class="settle-check-row compact">
                <input
                  type="checkbox"
                  checked={shipPrDraft()}
                  onChange={(e) => setShipPrDraft(e.currentTarget.checked)}
                />
                <span>Draft</span>
              </label>
              <button
                type="button"
                class="mini-btn"
                disabled={shipBusy() || !shipPrTitle().trim()}
                onClick={async () => {
                  setShipBusy(true);
                  setShipFeedback(null);
                  try {
                    const res = await api.vcsPrCreate({
                      cwd: props.dir,
                      title: shipPrTitle().trim(),
                      draft: shipPrDraft(),
                    });
                    setShipFeedback({
                      ok: res.ok,
                      text: res.ok ? "Pull Request created" : res.error,
                      url: res.url,
                    });
                    if (res.ok) {
                      setShipPrTitle("");
                      void loadShip();
                      void loadPrs();
                    }
                  } catch (err) {
                    setShipFeedback({
                      ok: false,
                      text: err instanceof Error ? err.message : "PR creation failed",
                    });
                  } finally {
                    setShipBusy(false);
                  }
                }}
              >
                Open PR ↗
              </button>
            </div>
          </Show>
          <Show when={shipFeedback()}>
            {(f) => (
              <div class={`ship-feedback ${f().ok ? "ok" : "err"}`}>
                <span>{f().text}</span>
                <Show when={f().url}>
                  <a href={f().url} target="_blank" rel="noreferrer">
                    {f().url} ↗
                  </a>
                </Show>
              </div>
            )}
          </Show>
        </div>
      </Show>

      {/* Tab 0: Jujutsu (jj) Change Graph, Workspaces & Actions */}
      <Show when={tab() === "jj"}>
        <Show
          when={jj()?.is_jj}
          fallback={
            <div class="files-empty">
              {loading() ? "Loading jj status…" : "Not a Jujutsu (.jj) repository."}
            </div>
          }
        >
          <div class="diff-body">
            {/* Quick jj action bar */}
            <div class="jj-action-bar">
              <button
                type="button"
                class="mini-btn"
                title="Create a new empty change on top of @"
                onClick={() => void runJjQuickAction("new")}
              >
                + jj new
              </button>
              <button
                type="button"
                class={`mini-btn ${describeOpen() ? "active-pill" : ""}`}
                title="Describe the selected change"
                onClick={() => setDescribeOpen((v) => !v)}
              >
                Describe
              </button>
              <button
                type="button"
                class="mini-btn"
                title="Squash @ into parent change"
                onClick={() => void runJjQuickAction("squash")}
              >
                Squash
              </button>
              <button
                type="button"
                class="mini-btn"
                title="Undo last jj operation"
                onClick={() => void runJjQuickAction("undo")}
              >
                ↺ Undo
              </button>
              <Show when={jj()?.is_git}>
                <button
                  type="button"
                  class="mini-btn"
                  title="Push bookmarks via jj git push"
                  onClick={() => void runJjQuickAction("git_push")}
                >
                  Push
                </button>
              </Show>
              <span class="spacer" />
              <Show when={(jj()?.workspaces.length ?? 0) > 1}>
                <span class="tp-tag">{jj()!.workspaces.length} workspaces</span>
              </Show>
            </div>

            <Show when={describeOpen()}>
              <form
                class="jj-describe-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!describeMsg().trim()) return;
                  void runJjQuickAction("describe", describeMsg().trim());
                }}
              >
                <input
                  class="settings-path-input"
                  type="text"
                  placeholder={`Describe ${selectedRev()}…`}
                  value={describeMsg()}
                  onInput={(e) => setDescribeMsg(e.currentTarget.value)}
                />
                <button type="submit" class="primary-btn">
                  Save
                </button>
              </form>
            </Show>

            <Show when={jjFeedback()}>
              {(fb) => (
                <div class={fb().ok ? "dcf-ok-box" : "turn-error"} style="margin: 0 12px;">
                  {fb().text}
                </div>
              )}
            </Show>

            {/* Change Graph */}
            <div class="jj-graph-list">
              <For each={jj()?.changes ?? []} keyed={(c) => c.change_id + c.commit_id}>
                {(ch) => {
                  const isSel = () =>
                    selectedRev() === ch().change_id ||
                    (selectedRev() === "@" && ch().working_copy);
                  return (
                    <button
                      type="button"
                      class={`jj-change-row ${isSel() ? "active" : ""} ${ch().working_copy ? "wc" : ""}`}
                      onClick={() => {
                        const rev = ch().working_copy ? "@" : ch().change_id;
                        setSelectedRev(rev);
                        void loadJj(rev, false);
                      }}
                    >
                      <span class={`jj-node ${ch().working_copy ? "wc" : ch().conflict ? "err" : ""}`}>
                        {ch().working_copy ? "@" : ch().conflict ? "×" : "○"}
                      </span>
                      <span class="jj-cid">{ch().change_id}</span>
                      <Show when={ch().bookmarks}>
                        <span class="jj-bm">{ch().bookmarks}</span>
                      </Show>
                      <span class={`jj-desc ${!ch().description ? "empty" : ""}`}>
                        {ch().description || "(no description set)"}
                      </span>
                      <Show when={ch().empty}>
                        <span class="tp-tag">empty</span>
                      </Show>
                      <Show when={ch().conflict}>
                        <span class="status-pill st-err">conflict</span>
                      </Show>
                      <span class="commit-when">{ch().when}</span>
                    </button>
                  );
                }}
              </For>
            </div>

            <UnifiedDiffView diff={jj()?.diff ?? ""} onCommentLine={handleLineComment} />

            <Show when={(jj()?.workspaces.length ?? 0) > 0}>
              <div class="commits-strip">
                <div class="commits-label">jj Workspaces ({jj()!.workspaces.length})</div>
                <For each={jj()!.workspaces} keyed={(w) => w.name}>
                  {(w) => (
                    <div class="commit-row">
                      <span class="commit-hash">{w().name}</span>
                      <span class="jj-cid">{w().change_id}</span>
                      <span class="commit-subj">{w().description || "(working copy)"}</span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </Show>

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

            <UnifiedDiffView diff={activeDiffText()} onCommentLine={handleLineComment} />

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

                    {/* PR CI Checks, Failed Logs & AI Review Guide */}
                    <div class="pr-review-bar">
                      <button
                        type="button"
                        class="mini-btn active"
                        onClick={() =>
                          props.onSpawnChatWithPrompt(
                            `Review PR #${pr().number} (${pr().title}) from \`${pr().head_ref}\` into \`${pr().base_ref}\`. Summarize the architecture, highlight bugs/regressions/security risks, and group files by priority.\n\n\`\`\`diff\n${pr().diff.slice(0, 14000)}\n\`\`\``,
                          )
                        }
                      >
                        ✦ AI Review Guide
                      </button>
                      <Show when={(prChecks()?.checks.length ?? 0) > 0}>
                        <div class="pr-checks-pills">
                          <For each={prChecks()!.checks} keyed={(c) => c.name}>
                            {(chk) => {
                              const cls = () =>
                                chk().bucket === "pass"
                                  ? "ok"
                                  : chk().bucket === "fail"
                                    ? "err"
                                    : "warn";
                              return (
                                <a
                                  class={`pr-check-pill ${cls()}`}
                                  href={chk().link || undefined}
                                  target="_blank"
                                  rel="noreferrer"
                                  title={`${chk().name}: ${chk().state}`}
                                >
                                  <span>
                                    {cls() === "ok" ? "✓" : cls() === "err" ? "✕" : "•"}
                                  </span>
                                  <span>{chk().name}</span>
                                </a>
                              );
                            }}
                          </For>
                        </div>
                      </Show>
                      <Show when={prChecks()?.failed_logs}>
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() => setShowFailedLogs((v) => !v)}
                        >
                          {showFailedLogs() ? "Hide CI Logs" : "Failed Logs"}
                        </button>
                        <button
                          type="button"
                          class="mini-btn"
                          disabled={rerunningCi()}
                          onClick={() => void handleRerunFailedCi(pr().number)}
                        >
                          {rerunningCi() ? "Rerunning…" : "↻ Rerun Failed"}
                        </button>
                      </Show>
                    </div>
                    <Show when={ciMsg()}>
                      <div class="pr-ci-msg">{ciMsg()}</div>
                    </Show>
                    <Show when={showFailedLogs() && prChecks()?.failed_logs}>
                      <pre class="pr-failed-logs">{prChecks()!.failed_logs}</pre>
                    </Show>

                    {/* Per-File Viewed Progress & Collapsible File Diffs */}
                    {(() => {
                      const chunks = createMemo(() => splitDiffByFile(pr().diff));
                      const viewedCnt = createMemo(() =>
                        chunks().filter((c) => prViewed().has(c.file)).length,
                      );
                      return (
                        <Show
                          when={chunks().length > 0}
                          fallback={<UnifiedDiffView diff={pr().diff} onCommentLine={handleLineComment} />}
                        >
                          <div class="pr-viewed-bar">
                            <span class="tp-tag">
                              {viewedCnt()} / {chunks().length} files viewed
                            </span>
                            <div class="pr-viewed-track">
                              <div
                                class="pr-viewed-fill"
                                style={{
                                  width: `${Math.round((viewedCnt() / Math.max(1, chunks().length)) * 100)}%`,
                                }}
                              />
                            </div>
                          </div>
                          <div class="pr-file-cards">
                            <For each={chunks()} keyed={(c) => c.file}>
                              {(chunk) => {
                                const isViewed = () => prViewed().has(chunk().file);
                                return (
                                  <div class={`pr-file-card ${isViewed() ? "viewed" : ""}`}>
                                    <div class="pr-file-head">
                                      <span class="pr-file-name">{chunk().file}</span>
                                      <span class="spacer" />
                                      <label class="pr-viewed-check">
                                        <input
                                          type="checkbox"
                                          checked={isViewed()}
                                          onChange={() =>
                                            void togglePrFileViewed(pr().number, chunk().file)
                                          }
                                        />
                                        <span>Viewed</span>
                                      </label>
                                    </div>
                                    <Show when={!isViewed()}>
                                      <UnifiedDiffView
                                        diff={chunk().diff}
                                        onCommentLine={handleLineComment}
                                      />
                                    </Show>
                                  </div>
                                );
                              }}
                            </For>
                          </div>
                        </Show>
                      );
                    })()}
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
                      <span>Local diffs and commits work in the jj / Git Diff tabs.</span>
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

      {/* Tab 3: Turn Checkpoint Diff Scrubber */}
      <Show when={tab() === "checkpoints"}>
        <div class="diff-body">
          {(() => {
            const list = () => props.checkpoints ?? [];
            const cur = () =>
              list()[Math.min(selectedCheckpointIdx(), Math.max(0, list().length - 1))] ?? null;
            return (
              <Show
                when={list().length > 0 && cur()}
                fallback={<div class="files-empty">No turn diff checkpoints recorded yet.</div>}
              >
                <div class="cp-scrubber">
                  <div class="cp-scrubber-head">
                    <span class="tp-tag">
                      Checkpoint {Math.min(selectedCheckpointIdx() + 1, list().length)} / {list().length}
                    </span>
                    <span class="cp-label">{cur()!.label}</span>
                    <span class="spacer" />
                    <Show when={cur()!.opId && props.onRewindCheckpoint}>
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() => props.onRewindCheckpoint?.(cur()!.runId, cur()!.opId)}
                      >
                        ↶ Rewind to checkpoint
                      </button>
                    </Show>
                  </div>
                  <input
                    type="range"
                    class="prompt-range"
                    min={0}
                    max={Math.max(0, list().length - 1)}
                    value={Math.min(selectedCheckpointIdx(), Math.max(0, list().length - 1))}
                    onInput={(e) => setSelectedCheckpointIdx(Number(e.currentTarget.value))}
                  />
                  <div class="cp-pills">
                    <For each={list()} keyed={(c) => `${c.runId}:${c.stepId}`}>
                      {(cp, idx) => (
                        <button
                          type="button"
                          class={`cp-pill ${selectedCheckpointIdx() === idx() ? "active" : ""}`}
                          onClick={() => setSelectedCheckpointIdx(idx())}
                        >
                          #{idx() + 1} {cp().label}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
                <UnifiedDiffView diff={cur()!.diff} onCommentLine={handleLineComment} />
              </Show>
            );
          })()}
        </div>
      </Show>
    </article>
  );
}
