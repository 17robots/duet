import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconAlertTriangle, IconBranch } from "./icons";
import { RichText } from "./markdown";
import type {
  ColumnWidthPreset,
  ConflictRadarResponse,
  DiffAuditFinding,
  DiffAuditResponse,
  GitBranchesResponse,
  GitOverviewResponse,
  JjStatusResponse,
  MergeWorktreeResponse,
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

interface QueuedReviewComment {
  id: string;
  file: string;
  lineText: string;
  note: string;
}

interface SplitDiffRow {
  idx: number;
  kind: "meta" | "hunk" | "pair";
  file: string;
  metaText?: string;
  metaCls?: string;
  left?: { text: string; cls: string; num: number };
  right?: { text: string; cls: string; num: number };
}

function buildSplitRows(diff: string): SplitDiffRow[] {
  const raw = diff ? diff.replace(/\r\n/g, "\n").split("\n") : [];
  const rows: SplitDiffRow[] = [];
  let currentFile = "";
  let oldLn = 0;
  let newLn = 0;
  let i = 0;
  let seq = 0;

  while (i < raw.length) {
    const line = raw[i];
    if (line.startsWith("+++ b/")) currentFile = line.slice(6).trim();
    else if (line.startsWith("+++ ")) currentFile = line.slice(4).trim();
    const cls = classifyDiffLine(line);

    if (cls === "dl-hunk") {
      const m = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) {
        oldLn = Number(m[1]);
        newLn = Number(m[2]);
      }
      rows.push({ idx: seq++, kind: "hunk", file: currentFile, metaText: line, metaCls: cls });
      i += 1;
      continue;
    }

    if (cls === "dl-meta" || cls === "dl-file") {
      rows.push({ idx: seq++, kind: "meta", file: currentFile, metaText: line, metaCls: cls });
      i += 1;
      continue;
    }

    if (cls === "dl-del" || cls === "dl-add") {
      const dels: Array<{ text: string; num: number }> = [];
      const adds: Array<{ text: string; num: number }> = [];
      while (i < raw.length && classifyDiffLine(raw[i]) === "dl-del") {
        dels.push({ text: raw[i], num: oldLn++ });
        i += 1;
      }
      while (i < raw.length && classifyDiffLine(raw[i]) === "dl-add") {
        adds.push({ text: raw[i], num: newLn++ });
        i += 1;
      }
      const pairs = Math.max(dels.length, adds.length);
      for (let p = 0; p < pairs; p++) {
        rows.push({
          idx: seq++,
          kind: "pair",
          file: currentFile,
          left: dels[p] ? { text: dels[p].text, cls: "dl-del", num: dels[p].num } : undefined,
          right: adds[p] ? { text: adds[p].text, cls: "dl-add", num: adds[p].num } : undefined,
        });
      }
      continue;
    }

    // Context line
    rows.push({
      idx: seq++,
      kind: "pair",
      file: currentFile,
      left: { text: line, cls: "dl-ctx", num: oldLn++ },
      right: { text: line, cls: "dl-ctx", num: newLn++ },
    });
    i += 1;
  }
  return rows;
}

function extractSingleHunkPatch(rawLines: string[], hunkIdx: number): string {
  if (hunkIdx < 0 || hunkIdx >= rawLines.length) return "";
  let minusLine = "";
  let plusLine = "";
  for (let i = hunkIdx - 1; i >= 0; i--) {
    const l = rawLines[i];
    if (l.startsWith("+++ ") && !plusLine) plusLine = l;
    else if (l.startsWith("--- ") && !minusLine) {
      minusLine = l;
      break;
    } else if (l.startsWith("diff --git ")) {
      break;
    }
  }
  if (!minusLine || !plusLine) return "";
  const out: string[] = [minusLine, plusLine, rawLines[hunkIdx]];
  for (let i = hunkIdx + 1; i < rawLines.length; i++) {
    const l = rawLines[i];
    if (l.startsWith("@@") || l.startsWith("diff --git ") || l.startsWith("--- ") || l.startsWith("+++ ")) {
      break;
    }
    out.push(l);
  }
  return `${out.join("\n")}\n`;
}

function UnifiedDiffView(props: {
  diff: string;
  mode?: "unified" | "split";
  auditFindings?: DiffAuditFinding[];
  onCommentLine?: (file: string, lineText: string, note: string) => void;
  onQueueComment?: (file: string, lineText: string, note: string) => void;
  onHunkAction?: (patch: string, action: "stage" | "discard") => void;
}) {
  const [activeKey, setActiveKey] = createSignal<string | null>(null);
  const [commentText, setCommentText] = createSignal("");

  const rawLines = createMemo(() => (props.diff ? props.diff.replace(/\r\n/g, "\n").split("\n") : []));
  const parsedLines = createMemo(() => {
    const raw = rawLines();
    let currentFile = "";
    let newLn = 0;
    return raw.map((text, idx) => {
      if (text.startsWith("+++ b/")) currentFile = text.slice(6).trim();
      else if (text.startsWith("+++ ")) currentFile = text.slice(4).trim();
      const cls = classifyDiffLine(text);
      let lineNum = 0;
      if (cls === "dl-hunk") {
        const m = text.match(/@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
        if (m) newLn = Number(m[1]);
      } else if (cls === "dl-add" || cls === "dl-ctx") {
        lineNum = newLn++;
      }
      const commentable = cls === "dl-add" || cls === "dl-del" || cls === "dl-ctx";
      return { idx, text, cls, file: currentFile, lineNum, commentable };
    });
  });

  const findingsByFileLine = createMemo(() => {
    const map = new Map<string, DiffAuditFinding[]>();
    for (const f of props.auditFindings ?? []) {
      const normFile = (f.file || "").replace(/^\.?\//, "");
      if (!normFile || !f.line) continue;
      const key = `${normFile}:${f.line}`;
      const list = map.get(key);
      if (list) list.push(f);
      else map.set(key, [f]);
    }
    return map;
  });

  const splitRows = createMemo(() => (props.mode === "split" ? buildSplitRows(props.diff) : []));

  const submitComment = (file: string, lineText: string, sendNow = false) => {
    const note = commentText().trim();
    if (!note) return;
    if (!sendNow && props.onQueueComment) {
      props.onQueueComment(file, lineText, note);
    } else if (props.onCommentLine) {
      props.onCommentLine(file, lineText, note);
    }
    setCommentText("");
    setActiveKey(null);
  };

  const canComment = () => Boolean(props.onCommentLine || props.onQueueComment);

  return (
    <Show
      when={props.diff.trim().length > 0}
      fallback={<div class="files-empty">No diff changes to display.</div>}
    >
      <Show
        when={props.mode === "split"}
        fallback={
          <div class="diff-scroll">
            <For each={parsedLines()}>
              {(row) => {
                const key = `u-${row.idx}`;
                return (
                  <>
                    <div class={`diff-line ${row.cls} ${row.commentable && canComment() ? "commentable" : ""}`}>
                      <Show when={row.commentable && canComment()}>
                        <button
                          type="button"
                          class="diff-comment-btn"
                          title="Add review comment on this line"
                          onClick={() => {
                            if (activeKey() === key) {
                              setActiveKey(null);
                            } else {
                              setActiveKey(key);
                              setCommentText("");
                            }
                          }}
                        >
                          +
                        </button>
                      </Show>
                      <span class="diff-line-text">{row.text || " "}</span>
                      <Show when={row.cls === "dl-hunk" && props.onHunkAction}>
                        <span class="diff-hunk-acts">
                          <button
                            type="button"
                            class="diff-hunk-btn"
                            title="Stage just this hunk (git apply --cached)"
                            onClick={(e) => {
                              e.stopPropagation();
                              const p = extractSingleHunkPatch(rawLines(), row.idx);
                              if (p) props.onHunkAction?.(p, "stage");
                            }}
                          >
                            + Stage hunk
                          </button>
                          <button
                            type="button"
                            class="diff-hunk-btn danger"
                            title="Discard just this hunk (git apply -R)"
                            onClick={(e) => {
                              e.stopPropagation();
                              const p = extractSingleHunkPatch(rawLines(), row.idx);
                              if (p) props.onHunkAction?.(p, "discard");
                            }}
                          >
                            ↺ Discard
                          </button>
                        </span>
                      </Show>
                    </div>
                    <Show
                      when={
                        row.lineNum > 0 &&
                        findingsByFileLine().get(`${row.file.replace(/^\.?\//, "")}:${row.lineNum}`)
                      }
                    >
                      {(matches) => (
                        <For each={matches()}>
                          {(f) => (
                            <div class={`diff-inline-audit sev-${f.severity || "nit"}`}>
                              <span class={`audit-sev sev-${f.severity || "nit"}`}>
                                {(f.severity || "nit").toUpperCase()}
                              </span>
                              <strong>{f.title}</strong>
                              <span class="diff-inline-audit-msg">{f.comment}</span>
                              <Show when={props.onQueueComment}>
                                <button
                                  type="button"
                                  class="mini-btn"
                                  onClick={() =>
                                    props.onQueueComment?.(
                                      f.file || row.file,
                                      row.text,
                                      `[${(f.severity || "nit").toUpperCase()}] ${f.title}: ${f.comment}`,
                                    )
                                  }
                                >
                                  + Queue
                                </button>
                              </Show>
                            </div>
                          )}
                        </For>
                      )}
                    </Show>
                    <Show when={activeKey() === key}>
                      <form
                        class="diff-inline-comment"
                        onSubmit={(e) => {
                          e.preventDefault();
                          submitComment(row.file, row.text, false);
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
                            if (e.key === "Escape") setActiveKey(null);
                          }}
                        />
                        <button type="button" class="mini-btn" onClick={() => setActiveKey(null)}>
                          Cancel
                        </button>
                        <Show when={props.onQueueComment}>
                          <button type="submit" class="primary-btn" disabled={!commentText().trim()}>
                            + Queue
                          </button>
                        </Show>
                        <Show when={props.onCommentLine}>
                          <button
                            type="button"
                            class={props.onQueueComment ? "mini-btn" : "primary-btn"}
                            disabled={!commentText().trim()}
                            onClick={() => submitComment(row.file, row.text, true)}
                          >
                            Send now
                          </button>
                        </Show>
                      </form>
                    </Show>
                  </>
                );
              }}
            </For>
          </div>
        }
      >
        <div class="diff-scroll diff-split-scroll">
          <For each={splitRows()}>
            {(row) => {
              const key = `s-${row.idx}`;
              const commentLineText = () => row.right?.text ?? row.left?.text ?? "";
              return (
                <>
                  <Show
                    when={row.kind === "pair"}
                    fallback={
                      <div class={`diff-line ${row.metaCls || "dl-meta"}`}>
                        <span class="diff-line-text">{row.metaText || " "}</span>
                      </div>
                    }
                  >
                    <div class="diff-split-row">
                      <div class={`diff-split-cell ${row.left?.cls || "dl-empty"}`}>
                        <span class="diff-ln">{row.left?.num ? row.left.num : ""}</span>
                        <span class="diff-line-text">{row.left?.text ?? ""}</span>
                      </div>
                      <div class={`diff-split-cell right ${row.right?.cls || "dl-empty"} ${canComment() ? "commentable" : ""}`}>
                        <Show when={canComment()}>
                          <button
                            type="button"
                            class="diff-comment-btn"
                            title="Add review comment on this line"
                            onClick={() => {
                              if (activeKey() === key) setActiveKey(null);
                              else {
                                setActiveKey(key);
                                setCommentText("");
                              }
                            }}
                          >
                            +
                          </button>
                        </Show>
                        <span class="diff-ln">{row.right?.num ? row.right.num : ""}</span>
                        <span class="diff-line-text">{row.right?.text ?? ""}</span>
                      </div>
                    </div>
                    <Show when={activeKey() === key}>
                      <form
                        class="diff-inline-comment"
                        onSubmit={(e) => {
                          e.preventDefault();
                          submitComment(row.file, commentLineText(), false);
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
                            if (e.key === "Escape") setActiveKey(null);
                          }}
                        />
                        <button type="button" class="mini-btn" onClick={() => setActiveKey(null)}>
                          Cancel
                        </button>
                        <Show when={props.onQueueComment}>
                          <button type="submit" class="primary-btn" disabled={!commentText().trim()}>
                            + Queue
                          </button>
                        </Show>
                        <Show when={props.onCommentLine}>
                          <button
                            type="button"
                            class={props.onQueueComment ? "mini-btn" : "primary-btn"}
                            disabled={!commentText().trim()}
                            onClick={() => submitComment(row.file, commentLineText(), true)}
                          >
                            Send now
                          </button>
                        </Show>
                      </form>
                    </Show>
                  </Show>
                </>
              );
            }}
          </For>
        </div>
      </Show>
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
  workspace?: string;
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
  const [tab, setTab] = createSignal<"jj" | "diff" | "prs" | "checkpoints" | "radar">("diff");
  const [radar, setRadar] = createSignal<ConflictRadarResponse | null>(null);
  const [radarLoading, setRadarLoading] = createSignal(false);
  const [mergingRunId, setMergingRunId] = createSignal("");
  const [mergeFeedback, setMergeFeedback] = createSignal<Record<string, MergeWorktreeResponse>>({});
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
  const [fileActBusy, setFileActBusy] = createSignal(false);
  const [confirmDiscardFile, setConfirmDiscardFile] = createSignal("");
  const [fileActMsg, setFileActMsg] = createSignal("");
  const [branchesOpen, setBranchesOpen] = createSignal(false);
  const [branchesData, setBranchesData] = createSignal<GitBranchesResponse | null>(null);
  const [branchBusy, setBranchBusy] = createSignal(false);
  const [branchMsg, setBranchMsg] = createSignal("");
  const [newBranchName, setNewBranchName] = createSignal("");
  const [stashMsg, setStashMsg] = createSignal("");
  const [suggestingMsg, setSuggestingMsg] = createSignal(false);

  const loadBranches = async () => {
    try {
      const res = await api.gitBranches(props.dir);
      setBranchesData(res);
    } catch {
      setBranchesData(null);
    }
  };

  const runBranchAction = async (action: "switch" | "create", branch: string) => {
    const b = branch.trim();
    if (!b || branchBusy()) return;
    setBranchBusy(true);
    setBranchMsg("");
    try {
      const res = await api.gitBranchAction(props.dir, action, b);
      if (!res.ok) {
        setBranchMsg(res.error || "Branch action failed");
      } else {
        setBranchMsg(action === "create" ? `Created & switched to ${b}` : `Switched to ${b}`);
        if (action === "create") setNewBranchName("");
        await Promise.all([loadBranches(), loadGit(), loadShip()]);
      }
    } catch (e) {
      setBranchMsg(e instanceof Error ? e.message : "Branch action failed");
    } finally {
      setBranchBusy(false);
    }
  };

  const runStashAction = async (action: "push" | "pop", refName = "") => {
    if (branchBusy()) return;
    setBranchBusy(true);
    setBranchMsg("");
    try {
      const res = await api.gitStashAction(props.dir, action, stashMsg().trim(), refName);
      if (!res.ok) {
        setBranchMsg(res.error || "Stash action failed");
      } else {
        setBranchMsg(action === "push" ? "Stashed working tree" : `Popped ${refName || "latest stash"}`);
        if (action === "push") setStashMsg("");
        await Promise.all([loadBranches(), loadGit(), loadShip()]);
      }
    } catch (e) {
      setBranchMsg(e instanceof Error ? e.message : "Stash action failed");
    } finally {
      setBranchBusy(false);
    }
  };

  const runHunkAction = async (patch: string, action: "stage" | "discard") => {
    if (fileActBusy()) return;
    setFileActBusy(true);
    setFileActMsg("");
    try {
      const res = await api.gitHunkAction(props.dir, patch, action);
      if (!res.ok) {
        setFileActMsg(res.error || `Hunk ${action} failed`);
      } else {
        setFileActMsg(action === "stage" ? "Hunk staged" : "Hunk discarded");
        await loadGit();
        const sf = selectedFile();
        if (sf) {
          const fresh = await api.gitFileDiff(sf, props.dir).catch(() => ({ diff: "" }));
          setFileDiff(fresh.diff);
        }
      }
    } catch (e) {
      setFileActMsg(e instanceof Error ? e.message : `Hunk ${action} failed`);
    } finally {
      setFileActBusy(false);
    }
  };

  const suggestCommitMsg = async () => {
    if (suggestingMsg()) return;
    setSuggestingMsg(true);
    try {
      const res = await api.gitCommitMessage(props.dir);
      if (res.ok && res.message) {
        setShipCommitMsg(res.message);
      } else if (res.error) {
        setShipFeedback({ ok: false, text: res.error });
      }
    } catch (e) {
      setShipFeedback({ ok: false, text: e instanceof Error ? e.message : "Failed to suggest message" });
    } finally {
      setSuggestingMsg(false);
    }
  };

  const runGitFileAction = async (fpath: string, action: "stage" | "unstage" | "discard") => {
    if (!fpath || fileActBusy()) return;
    if (action === "discard" && confirmDiscardFile() !== fpath) {
      setConfirmDiscardFile(fpath);
      window.setTimeout(() => {
        if (confirmDiscardFile() === fpath) setConfirmDiscardFile("");
      }, 3500);
      return;
    }
    setConfirmDiscardFile("");
    setFileActBusy(true);
    setFileActMsg("");
    try {
      const res = await api.gitFileAction(props.dir, fpath, action);
      if (!res.ok) {
        setFileActMsg(res.error || "Git action failed");
      } else {
        setFileActMsg(
          action === "stage"
            ? `Staged ${fpath}`
            : action === "unstage"
              ? `Unstaged ${fpath}`
              : `Discarded ${fpath}`,
        );
        window.setTimeout(() => setFileActMsg(""), 2000);
        await loadGit();
      }
    } catch (err) {
      setFileActMsg(err instanceof Error ? err.message : "Git action failed");
    } finally {
      setFileActBusy(false);
    }
  };
  const [shipOpen, setShipOpen] = createSignal(false);
  const [shipStatus, setShipStatus] = createSignal<VcsShipStatusResponse | null>(null);
  const [shipCommitMsg, setShipCommitMsg] = createSignal("");
  const [shipPrTitle, setShipPrTitle] = createSignal("");
  const [shipPrDraft, setShipPrDraft] = createSignal(false);
  const [shipBusy, setShipBusy] = createSignal(false);
  const [shipFeedback, setShipFeedback] = createSignal<{ ok: boolean; text: string; url?: string } | null>(null);
  const [diffMode, setDiffMode] = createSignal<"unified" | "split">(
    localStorage.getItem("duet.diff.mode") === "split" ? "split" : "unified",
  );
  const [reviewQueue, setReviewQueue] = createSignal<QueuedReviewComment[]>([]);
  const [reviewedFiles, setReviewedFiles] = createSignal<Record<string, boolean>>({});
  const [auditBusy, setAuditBusy] = createSignal(false);
  const [auditRes, setAuditRes] = createSignal<DiffAuditResponse | null>(null);
  const [auditChecked, setAuditChecked] = createSignal<Record<number, boolean>>({});

  const runAiAudit = async () => {
    if (auditBusy()) return;
    setAuditBusy(true);
    try {
      const diffText =
        tab() === "prs" && selectedPr() ? selectedPr()!.diff : activeDiffText();
      const res = await api.diffAudit({ dir: props.dir, diff: diffText });
      setAuditRes(res);
      const initChecked: Record<number, boolean> = {};
      (res.findings || []).forEach((f, idx) => {
        if (f.severity !== "nit") initChecked[idx] = true;
      });
      setAuditChecked(initChecked);
    } catch (err) {
      setAuditRes({
        ok: false,
        reviewer_provider: "",
        reviewer_model: "",
        summary: "",
        findings: [],
        error: err instanceof Error ? err.message : "AI audit failed",
      });
    } finally {
      setAuditBusy(false);
    }
  };

  const selectedAuditCount = createMemo(() => {
    const res = auditRes();
    if (!res?.findings?.length) return 0;
    const chk = auditChecked();
    return res.findings.filter((_, i) => Boolean(chk[i])).length;
  });

  const queueSelectedAuditFindings = () => {
    const res = auditRes();
    if (!res?.findings?.length) return;
    const chk = auditChecked();
    res.findings.forEach((f, idx) => {
      if (!chk[idx]) return;
      handleQueueComment(
        f.file || selectedFile() || "diff",
        f.line ? `L${f.line}` : f.title,
        `[${(f.severity || "bug").toUpperCase()}] ${f.title}: ${f.comment}`,
      );
    });
  };

  const reviewedStorageKey = () =>
    `duet.diff.reviewed.${props.dir}::${git()?.branch || "HEAD"}`;

  createEffect(
    () => reviewedStorageKey(),
    (k) => {
      try {
        const raw = localStorage.getItem(k);
        setReviewedFiles(raw ? (JSON.parse(raw) as Record<string, boolean>) : {});
      } catch {
        setReviewedFiles({});
      }
    },
  );

  const toggleReviewedFile = (filePath: string) => {
    setReviewedFiles((prev) => {
      const next = { ...prev, [filePath]: !prev[filePath] };
      if (!next[filePath]) delete next[filePath];
      try {
        localStorage.setItem(reviewedStorageKey(), JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const reviewedCount = createMemo(() => {
    const map = reviewedFiles();
    return (git()?.changed ?? []).filter((c) => Boolean(map[c.path])).length;
  });

  const toggleDiffMode = (m: "unified" | "split") => {
    setDiffMode(m);
    try {
      localStorage.setItem("duet.diff.mode", m);
    } catch {}
  };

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

  const handleQueueComment = (file: string, lineText: string, note: string) => {
    const loc = file || selectedFile() || git()?.branch || "diff";
    setReviewQueue((prev) => [
      ...prev,
      {
        id: `rc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        file: loc,
        lineText,
        note,
      },
    ]);
  };

  const sendQueuedReviewBatch = () => {
    const items = reviewQueue();
    if (items.length === 0) return;
    const sections = items.map(
      (item, i) =>
        `${i + 1}. **\`${item.file}\`**\n\`\`\`diff\n${item.lineText}\n\`\`\`\n${item.note}`,
    );
    const branchLabel = git()?.branch ? ` on \`${git()!.branch}\`` : "";
    props.onSpawnChatWithPrompt(
      `Please address these ${items.length} code review ${items.length === 1 ? "comment" : "comments"}${branchLabel}:\n\n${sections.join("\n\n")}`,
    );
    setReviewQueue([]);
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

  const loadRadar = async () => {
    setRadarLoading(true);
    try {
      setRadar(await api.vcsConflicts(props.dir, props.workspace ?? ""));
    } catch {
      setRadar(null);
    } finally {
      setRadarLoading(false);
    }
  };

  const mergeWorktreeThread = async (runId: string) => {
    if (mergingRunId()) return;
    setMergingRunId(runId);
    try {
      const res = await api.vcsMergeWorktree({
        run_id: runId,
        base_dir: props.dir,
        run_verify: true,
        cleanup: true,
      });
      setMergeFeedback((prev) => ({ ...prev, [runId]: res }));
      if (res.ok) {
        await Promise.all([loadRadar(), loadGit()]);
      }
    } catch (err) {
      setMergeFeedback((prev) => ({
        ...prev,
        [runId]: {
          ok: false,
          merged: false,
          verified: false,
          cleaned: false,
          conflict_files: [],
          detail: "",
          error: err instanceof Error ? err.message : "Merge failed",
        },
      }));
    } finally {
      setMergingRunId("");
    }
  };

  createEffect(
    () => props.dir,
    () => {
      setSelectedRev("@");
      setJjFeedback(null);
      void loadJj("@", true);
      void loadGit();
      void loadRadar();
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
              class={`icon-btn ${branchesOpen() ? "active" : ""}`}
              title="Switch/create Git branch or stash changes"
              onClick={(e) => {
                e.stopPropagation();
                const next = !branchesOpen();
                setBranchesOpen(next);
                if (next) void loadBranches();
              }}
            >
              Branch
            </button>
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
              class={`icon-btn ${auditBusy() ? "active" : ""}`}
              disabled={auditBusy()}
              title="Run a cross-model AI code audit (BugBot) on this diff"
              onClick={(e) => {
                e.stopPropagation();
                void runAiAudit();
              }}
            >
              {auditBusy() ? "Auditing…" : "Audit"}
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
        <button
          type="button"
          class={`diff-tab ${tab() === "radar" ? "active" : ""}`}
          title="Multi-agent file conflict radar & worktree merge queue"
          onClick={() => {
            setTab("radar");
            void loadRadar();
          }}
        >
          Radar / Merge
          <Show when={(radar()?.overlaps.length ?? 0) > 0}>
            <span class="radar-warn-pill">
              <IconAlertTriangle size={11} />
              <span>{radar()!.overlaps.length}</span>
            </span>
          </Show>
          <Show when={(radar()?.overlaps.length ?? 0) === 0 && (radar()?.worktrees.length ?? 0) > 0}>
            <span class="radar-ok-pill">{radar()!.worktrees.length}</span>
          </Show>
        </button>
        <div class="spacer" />
        <div class="diff-mode-toggle" title="Toggle Unified / Split side-by-side diff">
          <button
            type="button"
            class={`diff-mode-btn ${diffMode() === "unified" ? "active" : ""}`}
            onClick={() => toggleDiffMode("unified")}
          >
            Unified
          </button>
          <button
            type="button"
            class={`diff-mode-btn ${diffMode() === "split" ? "active" : ""}`}
            onClick={() => toggleDiffMode("split")}
          >
            Split
          </button>
        </div>
        <Show when={tab() === "jj"}>
          <span class="tp-tag">rev {selectedRev()}</span>
        </Show>
        <Show when={tab() === "diff" && (git()?.changed.length ?? 0) > 0}>
          <span class="tp-tag" title="Files marked reviewed">
            ✓ {reviewedCount()}/{git()!.changed.length}
          </span>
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

      {/* Inline Branch Switcher & Stash Drawer */}
      <Show when={branchesOpen() && !props.overviewMode}>
        <div class="ship-drawer branch-drawer">
          <div class="ship-drawer-head">
            <div class="ship-head-left">
              <strong>Branches &amp; Stash</strong>
              <Show when={branchesData()?.current}>
                <span class="tp-tag">{branchesData()!.current}</span>
              </Show>
              <Show when={branchMsg()}>
                <span class="tp-tag">{branchMsg()}</span>
              </Show>
            </div>
            <button type="button" class="icon-btn" onClick={() => setBranchesOpen(false)}>
              ×
            </button>
          </div>
          <div class="ship-row">
            <input
              class="settings-path-input slim"
              type="text"
              placeholder="New branch name (git switch -c)…"
              value={newBranchName()}
              onInput={(e) => setNewBranchName(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newBranchName().trim()) {
                  void runBranchAction("create", newBranchName());
                }
              }}
            />
            <button
              type="button"
              class="mini-btn"
              disabled={branchBusy() || !newBranchName().trim()}
              onClick={() => void runBranchAction("create", newBranchName())}
            >
              + Create
            </button>
          </div>
          <Show when={(branchesData()?.branches.length ?? 0) > 0}>
            <div class="branch-chips-row">
              <For each={branchesData()!.branches.slice(0, 14)} keyed={(b) => b.name}>
                {(b) => (
                  <button
                    type="button"
                    class={`mini-btn branch-chip ${b().current ? "active" : ""}`}
                    disabled={branchBusy() || b().current}
                    title={b().subject || b().name}
                    onClick={() => void runBranchAction("switch", b().name)}
                  >
                    {b().current ? "● " : ""}
                    {b().name}
                  </button>
                )}
              </For>
            </div>
          </Show>
          <div class="ship-row">
            <input
              class="settings-path-input slim"
              type="text"
              placeholder="Optional stash message…"
              value={stashMsg()}
              onInput={(e) => setStashMsg(e.currentTarget.value)}
            />
            <button
              type="button"
              class="mini-btn"
              disabled={branchBusy()}
              onClick={() => void runStashAction("push")}
            >
              Stash Push
            </button>
            <Show when={(branchesData()?.stashes.length ?? 0) > 0}>
              <button
                type="button"
                class="mini-btn"
                disabled={branchBusy()}
                onClick={() => void runStashAction("pop", branchesData()!.stashes[0].ref_name)}
              >
                Pop ({branchesData()!.stashes.length})
              </button>
            </Show>
          </div>
        </div>
      </Show>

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
                class="mini-btn"
                disabled={suggestingMsg() || shipBusy()}
                title="Generate commit message from current diff"
                onClick={() => void suggestCommitMsg()}
              >
                {suggestingMsg() ? "…" : "Suggest"}
              </button>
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

            <UnifiedDiffView
              diff={jj()?.diff ?? ""}
              mode={diffMode()}
              onCommentLine={handleLineComment}
              onQueueComment={handleQueueComment}
            />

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

      {/* Cross-Model AI Diff Audit (BugBot) Panel */}
      <Show when={auditRes()}>
        {(res) => (
          <div class={`audit-panel ${res().ok ? "" : "err"}`}>
            <div class="audit-panel-head">
              <span class="audit-badge">AI Audit</span>
              <Show when={res().reviewer_provider}>
                <span class="tp-tag">
                  {res().reviewer_provider}
                  {res().reviewer_model ? ` · ${res().reviewer_model}` : ""}
                </span>
              </Show>
              <span class="audit-summary">
                {res().ok ? res().summary || "Audit complete." : res().error || "Audit failed."}
              </span>
              <span class="spacer" />
              <Show when={selectedAuditCount() > 0}>
                <button
                  type="button"
                  class="primary-btn"
                  style="height:24px;padding:0 9px;font-size:11px;"
                  onClick={queueSelectedAuditFindings}
                >
                  + Queue selected ({selectedAuditCount()})
                </button>
              </Show>
              <button
                type="button"
                class="icon-btn"
                title="Dismiss audit"
                onClick={() => setAuditRes(null)}
              >
                ×
              </button>
            </div>
            <Show when={res().findings && res().findings.length > 0}>
              <div class="audit-findings-list">
                <For each={res().findings}>
                  {(f, idx) => (
                    <div class={`audit-finding sev-${f.severity || "nit"}`}>
                      <input
                        type="checkbox"
                        checked={Boolean(auditChecked()[idx()])}
                        onChange={(e) =>
                          setAuditChecked((prev) => ({
                            ...prev,
                            [idx()]: e.currentTarget.checked,
                          }))
                        }
                      />
                      <span class={`audit-sev sev-${f.severity || "nit"}`}>
                        {(f.severity || "nit").toUpperCase()}
                      </span>
                      <div class="audit-finding-body">
                        <div class="audit-finding-top">
                          <strong>{f.title}</strong>
                          <Show when={f.file}>
                            <span class="tp-tag mono">
                              {f.file}
                              {f.line ? `:${f.line}` : ""}
                            </span>
                          </Show>
                        </div>
                        <div class="audit-finding-msg">{f.comment}</div>
                      </div>
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() =>
                          handleQueueComment(
                            f.file || selectedFile() || "diff",
                            f.line ? `L${f.line}` : f.title,
                            `[${(f.severity || "bug").toUpperCase()}] ${f.title}: ${f.comment}`,
                          )
                        }
                      >
                        + Queue
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        )}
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
                  {(ch) => {
                    const isRev = () => Boolean(reviewedFiles()[ch().path]);
                    return (
                      <div class={`diff-file-chip-wrap ${isRev() ? "reviewed" : ""}`}>
                        <button
                          type="button"
                          class={`diff-rev-check ${isRev() ? "checked" : ""}`}
                          title={isRev() ? "Unmark file as reviewed" : "Mark file as reviewed"}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleReviewedFile(ch().path);
                          }}
                        >
                          {isRev() ? "✓" : ""}
                        </button>
                        <button
                          type="button"
                          class={`diff-file-chip ${selectedFile() === ch().path ? "active" : ""}`}
                          onClick={() => void selectChangedFile(ch().path)}
                        >
                          <span class="diff-stat-code">{ch().status || "M"}</span>
                          <span>{ch().path}</span>
                        </button>
                      </div>
                    );
                  }}
                </For>
              </div>
              <Show when={selectedFile()}>
                {(sf) => (
                  <div class="diff-file-act-bar">
                    <span class="diff-file-act-name">{sf()}</span>
                    <span class="spacer" />
                    <Show when={fileActMsg()}>
                      <span class="tp-tag">{fileActMsg()}</span>
                    </Show>
                    <button
                      type="button"
                      class="mini-btn"
                      disabled={fileActBusy()}
                      title={`git add -- ${sf()}`}
                      onClick={() => void runGitFileAction(sf(), "stage")}
                    >
                      + Stage
                    </button>
                    <button
                      type="button"
                      class="mini-btn"
                      disabled={fileActBusy()}
                      title={`git restore --staged -- ${sf()}`}
                      onClick={() => void runGitFileAction(sf(), "unstage")}
                    >
                      − Unstage
                    </button>
                    <button
                      type="button"
                      class={`mini-btn ${confirmDiscardFile() === sf() ? "danger" : ""}`}
                      disabled={fileActBusy()}
                      title={`git checkout -- ${sf()} (reverts unstaged changes)`}
                      onClick={() => void runGitFileAction(sf(), "discard")}
                    >
                      {confirmDiscardFile() === sf() ? "Confirm discard?" : "↺ Discard"}
                    </button>
                  </div>
                )}
              </Show>
            </Show>

            <UnifiedDiffView
              diff={activeDiffText()}
              mode={diffMode()}
              auditFindings={auditRes()?.findings}
              onCommentLine={handleLineComment}
              onQueueComment={handleQueueComment}
              onHunkAction={(patch, action) => void runHunkAction(patch, action)}
            />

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
                        AI Review Guide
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
                          fallback={
                            <UnifiedDiffView
                              diff={pr().diff}
                              mode={diffMode()}
                              onCommentLine={handleLineComment}
                              onQueueComment={handleQueueComment}
                            />
                          }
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
                                        mode={diffMode()}
                                        onCommentLine={handleLineComment}
                                        onQueueComment={handleQueueComment}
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
                <UnifiedDiffView
                  diff={cur()!.diff}
                  mode={diffMode()}
                  onCommentLine={handleLineComment}
                  onQueueComment={handleQueueComment}
                />
              </Show>
            );
          })()}
        </div>
      </Show>

      {/* Multi-Agent File Conflict Radar & Merge Queue */}
      <Show when={tab() === "radar"}>
        <div class="diff-body radar-body">
          <div class="radar-head-bar">
            <span class="radar-head-title">
              File Conflict Radar & Worktree Merge Queue
            </span>
            <button
              type="button"
              class="mini-btn"
              disabled={radarLoading()}
              onClick={() => void loadRadar()}
            >
              {radarLoading() ? "Scanning…" : "↻ Rescan"}
            </button>
          </div>

          <Show when={(radar()?.overlaps.length ?? 0) > 0}>
            <div class="radar-section">
              <div class="radar-section-title warn" style="display:flex;align-items:center;gap:6px;">
                <IconAlertTriangle size={13} />
                <span>
                  {radar()!.overlaps.length} Overlapping {radar()!.overlaps.length === 1 ? "File" : "Files"} Across Active Worktrees
                </span>
              </div>
              <div class="radar-overlap-list">
                <For each={radar()!.overlaps} keyed={(o) => o.file}>
                  {(ov) => (
                    <div class="radar-overlap-card">
                      <div class="radar-overlap-file">{ov().file}</div>
                      <div class="radar-overlap-tags">
                        <For each={ov().run_ids} keyed={(id) => id}>
                          {(rid, idx) => (
                            <span class="radar-branch-chip">
                              <IconBranch size={10} />
                              <span>{ov().branches[idx()] || rid()} · {ov().titles[idx()] || "thread"}</span>
                            </span>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <div class="radar-section">
            <div class="radar-section-title">
              Active Worktrees ({radar()?.worktrees.length ?? 0})
            </div>
            <Show
              when={(radar()?.worktrees.length ?? 0) > 0}
              fallback={
                <div class="radar-empty">
                  No isolated worktree threads active in this workspace. Launch a Race Arena run or delegate with worktree isolation to see live overlap detection and 1-click Verify & Merge here.
                </div>
              }
            >
              <div class="radar-wt-list">
                <For each={radar()!.worktrees} keyed={(w) => w.run_id}>
                  {(wt) => {
                    const fb = () => mergeFeedback()[wt().run_id];
                    const busy = () => mergingRunId() === wt().run_id;
                    return (
                      <div class={`radar-wt-card ${wt().overlapping ? "has-overlap" : ""}`}>
                        <div class="radar-wt-top">
                          <div class="radar-wt-meta">
                            <span class="radar-wt-title">{wt().title}</span>
                            <span class="tp-tag">
                              <IconBranch size={10} />
                              <span>{wt().branch || wt().run_id.slice(0, 8)}</span>
                            </span>
                            <Show when={wt().overlapping}>
                              <span class="radar-warn-pill">
                                <IconAlertTriangle size={10} />
                                <span>overlap</span>
                              </span>
                            </Show>
                            <span class="race-diff-stat">
                              <span class="add">+{wt().additions}</span>{" "}
                              <span class="del">-{wt().deletions}</span>
                            </span>
                          </div>
                          <button
                            type="button"
                            class="primary-btn radar-merge-btn"
                            disabled={Boolean(mergingRunId())}
                            onClick={() => void mergeWorktreeThread(wt().run_id)}
                          >
                            {busy() ? "Merging…" : "Verify & Merge →"}
                          </button>
                        </div>
                        <Show when={wt().files.length > 0}>
                          <div class="radar-wt-files">
                            <For each={wt().files.slice(0, 12)} keyed={(f) => f}>
                              {(f) => <span class="radar-file-pill">{f()}</span>}
                            </For>
                            <Show when={wt().files.length > 12}>
                              <span class="radar-file-pill">+{wt().files.length - 12} more</span>
                            </Show>
                          </div>
                        </Show>
                        <Show when={fb()}>
                          {(res) => (
                            <div class={`radar-merge-fb ${res().ok ? "ok" : "err"}`}>
                              <div>
                                {res().ok
                                  ? `✓ ${res().detail || "Merged & verified"}`
                                  : `✗ ${res().error || "Merge conflict detected"}`}
                              </div>
                              <Show when={!res().ok && res().conflict_files.length > 0}>
                                <div class="radar-conflict-files">
                                  Conflicting files: {res().conflict_files.join(", ")}
                                </div>
                                <button
                                  type="button"
                                  class="mini-btn"
                                  onClick={() =>
                                    props.onSpawnChatWithPrompt(
                                      `Merge branch \`${wt().branch}\` (from worktree \`${wt().worktree_path}\`) into the base branch in \`${props.dir}\` and resolve the merge conflicts cleanly in: ${res().conflict_files.join(", ")}. Then run the project verification command and confirm everything passes.`,
                                    )
                                  }
                                >
                                  Resolve conflicts with AI
                                </button>
                              </Show>
                            </div>
                          )}
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </div>
      </Show>

      {/* Batched Code Review Queue Dock */}
      <Show when={reviewQueue().length > 0 && !props.overviewMode}>
        <div class="diff-batch-dock">
          <div class="diff-batch-head">
            <span class="diff-batch-title">
              Review Queue · <strong>{reviewQueue().length}</strong>{" "}
              {reviewQueue().length === 1 ? "comment" : "comments"}
            </span>
            <div class="diff-batch-actions">
              <button type="button" class="mini-btn" onClick={() => setReviewQueue([])}>
                Clear
              </button>
              <button type="button" class="primary-btn" onClick={sendQueuedReviewBatch}>
                Send all to agent →
              </button>
            </div>
          </div>
          <div class="diff-batch-list">
            <For each={reviewQueue()} keyed={(c) => c.id}>
              {(item) => (
                <div class="diff-batch-item">
                  <span class="diff-batch-file">{item().file}</span>
                  <span class="diff-batch-note">{item().note}</span>
                  <button
                    type="button"
                    class="icon-btn"
                    title="Remove comment"
                    onClick={() =>
                      setReviewQueue((prev) => prev.filter((x) => x.id !== item().id))
                    }
                  >
                    ×
                  </button>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
    </article>
  );
}
