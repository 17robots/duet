import { For, Show, createEffect, createMemo, createProjection, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { WIDTH_LABELS } from "./paneWidths";
import {
  IconAlertTriangle,
  IconBranch,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconFileCode,
  IconFolder,
  IconSearch,
  IconWrapText,
} from "./icons";
import {
  AutoCollapsedDiffNotice,
  type DiffFileChunk,
  DiffInlineCommentForm,
  PrDiffStat,
  computeLocBreakdown,
  isAutoCollapsedChunk,
  splitDiffByFile,
  windowDiffRows,
} from "./PrShared";
import { safeHttpUrl } from "./urlSafety";
import {
  diffHighlightWorkerVersion,
  isDiffWorkerPoolAvailable,
  lookupOrQueueDiffHighlight,
} from "./diffHighlightPool";
import {
  buildSplitRows,
  buildUnifiedRows,
  getSplitRowWordSegs,
  getUnifiedRowWordSegs,
  type ParsedUnifiedRow,
  type WordDiffSeg,
} from "./diffRows";
import {
  buildVirtualOffsets,
  computeScrollTopForIndex,
  computeVirtualRange,
  estimateDiffFileCardHeight,
  type VirtualRange,
} from "./virtualList";
import type {
  ColumnWidthPreset,
  ConflictRadarResponse,
  DiffAuditFinding,
  DiffAuditResponse,
  GitBranchesResponse,
  GitCommitItem,
  GitOverviewResponse,
  GitSyncStatusResponse,
  JjStatusResponse,
  MergeWorktreeResponse,
  VcsShipStatusResponse,
} from "./types";

// Lazy shared highlight.js loader (matches markdown.tsx)
let hlLoader: Promise<typeof import("./highlighter")> | null = null;
let cachedHl: typeof import("./highlighter") | null = null;
function loadHighlighter() {
  if (!hlLoader) {
    hlLoader = import("./highlighter")
      .then((mod) => {
        cachedHl = mod;
        return mod;
      })
      .catch((err) => {
        hlLoader = null;
        throw err;
      });
  }
  return hlLoader;
}

const EXT_LANG_MAP: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  py: "python",
  rs: "rust",
  go: "go",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  css: "css",
  scss: "css",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "xml",
  yaml: "yaml",
  yml: "yaml",
  md: "markdown",
  markdown: "markdown",
  sql: "sql",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  lua: "lua",
  diff: "diff",
  patch: "diff",
  dyn: "rust",
  dcf: "yaml",
};

function langFromFilePath(filePath: string): string {
  const clean = (filePath || "").split("?")[0].split("#")[0];
  const base = clean.split("/").pop() || "";
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "";
  const ext = base.slice(dot + 1).toLowerCase();
  return EXT_LANG_MAP[ext] || "";
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function highlightTextHtml(text: string, lang: string, hlReady: boolean): string {
  if (!text) return "";
  if (lang && text.length <= 2000) {
    // Prefer off-main-thread Web Worker syntax-highlighting pool for jank-free scrolling on large diffs
    if (isDiffWorkerPoolAvailable()) {
      void diffHighlightWorkerVersion();
      const workerHtml = lookupOrQueueDiffHighlight(text, lang);
      return workerHtml !== null ? workerHtml : escapeHtml(text);
    }
    if (hlReady && cachedHl) {
      void cachedHl.highlighterGrammarVersion();
      const out = cachedHl.highlightLine(text, lang);
      if (out) return out;
    }
  }
  return escapeHtml(text);
}

function renderDiffCodeHtml(
  rawLine: string,
  cls: string,
  lang: string,
  hlReady: boolean,
  wordSegs?: WordDiffSeg[],
): string {
  if (!rawLine) return " ";
  const hasSign = (cls === "dl-add" || cls === "dl-del" || cls === "dl-ctx") && rawLine.length > 0;
  const sign = hasSign ? rawLine[0] : "";
  const body = hasSign ? rawLine.slice(1) : rawLine;
  const signHtml = sign
    ? `<span style="opacity:0.6;user-select:none;">${escapeHtml(sign)}</span>`
    : "";

  if (wordSegs && wordSegs.length > 0) {
    const markStyle =
      cls === "dl-add"
        ? "background:rgba(52,211,153,0.34);border-radius:2px;color:inherit;padding:0 1px;"
        : "background:rgba(251,113,133,0.34);border-radius:2px;color:inherit;padding:0 1px;";
    const inner = wordSegs
      .map((seg) => {
        const html = highlightTextHtml(seg.text, lang, hlReady);
        return seg.changed ? `<mark style="${markStyle}">${html}</mark>` : html;
      })
      .join("");
    return `${signHtml}${inner}`;
  }

  return `${signHtml}${highlightTextHtml(body, lang, hlReady)}`;
}

function joinWorkspacePath(dir: string, rel: string): string {
  const cleanRel = (rel || "").replace(/^\/+/, "");
  if (!dir || dir === ".") return cleanRel;
  return `${dir.replace(/\/+$/, "")}/${cleanRel}`;
}

interface QueuedReviewComment {
  id: string;
  file: string;
  lineText: string;
  note: string;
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

const DIFF_ROW_PX = 20;
const DIFF_WINDOW_THRESHOLD = 80;
const DIFF_WINDOW_OVERSCAN = 20;
const DIFF_WRAP_INITIAL_LIMIT = 150;
const DIFF_WRAP_PAGE_STEP = 200;
const DIFF_CARD_VIRTUAL_THRESHOLD = 4;
const DIFF_CARD_OVERSCAN_PX = 360;
const DIFF_CARD_OVERSCAN_ITEMS = 1;

function UnifiedDiffView(props: {
  diff: string;
  fileHint?: string;
  mode?: "unified" | "split";
  wrapLines?: boolean;
  auditFindings?: DiffAuditFinding[];
  onCommentLine?: (file: string, lineText: string, note: string) => void;
  onQueueComment?: (file: string, lineText: string, note: string) => void;
  onHunkAction?: (patch: string, action: "stage" | "discard") => void;
}) {
  const [activeKey, setActiveKey] = createSignal<string | null>(null);
  const activeKeyMap = createProjection<Record<string, boolean>>(
    (draft) => {
      const cur = activeKey();
      for (const k of Object.keys(draft)) {
        if (k !== cur) delete draft[k];
      }
      if (cur) draft[cur] = true;
    },
    {},
  );
  const isActiveKey = (k: string) => Boolean(activeKeyMap[k]);
  const [commentText, setCommentText] = createSignal("");
  const [confirmDiscardHunkIdx, setConfirmDiscardHunkIdx] = createSignal<number | null>(null);
  const [hlReady, setHlReady] = createSignal(Boolean(cachedHl));
  const [rangeStartIdx, setRangeStartIdx] = createSignal<number | null>(null);
  const [rangeEndIdx, setRangeEndIdx] = createSignal<number | null>(null);
  const [scrollTop, setScrollTop] = createSignal(0);
  const [viewportH, setViewportH] = createSignal(540);
  let scrollRaf = 0;
  let scrollEl: HTMLDivElement | undefined;
  let scrollResizeObs: ResizeObserver | null = null;

  onCleanup(() => {
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    scrollResizeObs?.disconnect();
    scrollResizeObs = null;
  });

  const attachScrollEl = (el: HTMLDivElement) => {
    scrollEl = el;
    if (el.clientHeight > 0) setViewportH(el.clientHeight);
    scrollResizeObs?.disconnect();
    if (typeof ResizeObserver !== "undefined") {
      scrollResizeObs = new ResizeObserver(() => {
        if (scrollEl && scrollEl.clientHeight > 0 && Math.abs(scrollEl.clientHeight - viewportH()) > 24) {
          setViewportH(scrollEl.clientHeight);
        }
      });
      scrollResizeObs.observe(el);
    }
  };

  const handleDiffScroll = (el: HTMLDivElement) => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      setScrollTop(el.scrollTop);
      if (el.clientHeight > 0 && Math.abs(el.clientHeight - viewportH()) > 40) {
        setViewportH(el.clientHeight);
      }
    });
  };

  createEffect(
    () => [props.diff, props.mode] as const,
    () => {
      if (scrollRaf) {
        cancelAnimationFrame(scrollRaf);
        scrollRaf = 0;
      }
      setScrollTop(0);
      if (scrollEl) scrollEl.scrollTop = 0;
      setConfirmDiscardHunkIdx(null);
      setActiveKey(null);
      setRangeStartIdx(null);
      setRangeEndIdx(null);
    },
  );

  const [wrapRenderLimit, setWrapRenderLimit] = createSignal(DIFF_WRAP_INITIAL_LIMIT);

  createEffect(
    () => [props.diff, props.wrapLines] as const,
    () => {
      setWrapRenderLimit(DIFF_WRAP_INITIAL_LIMIT);
    },
  );

  createEffect(
    () => hlReady(),
    (ready) => {
      if (ready) return;
      void loadHighlighter()
        .then(() => setHlReady(true))
        .catch(() => {});
    },
  );

  const rawLines = createMemo(() =>
    props.mode !== "split" && props.diff ? props.diff.replace(/\r\n/g, "\n").split("\n") : [],
  );
  const parsedLines = createMemo(() => (props.mode !== "split" ? buildUnifiedRows(rawLines()) : []));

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

  const windowedUnified = createMemo(() =>
    windowDiffRows(
      parsedLines(),
      Boolean(props.wrapLines),
      wrapRenderLimit(),
      scrollTop(),
      viewportH(),
      DIFF_ROW_PX,
      DIFF_WINDOW_THRESHOLD,
      DIFF_WINDOW_OVERSCAN,
    ),
  );

  const windowedSplit = createMemo(() =>
    windowDiffRows(
      splitRows(),
      Boolean(props.wrapLines),
      wrapRenderLimit(),
      scrollTop(),
      viewportH(),
      DIFF_ROW_PX,
      DIFF_WINDOW_THRESHOLD,
      DIFF_WINDOW_OVERSCAN,
    ),
  );

  const selectedRangeBounds = createMemo(() => {
    const s = rangeStartIdx();
    const e = rangeEndIdx();
    if (s === null) return null;
    const hi = e !== null ? Math.max(s, e) : s;
    const lo = e !== null ? Math.min(s, e) : s;
    return { lo, hi };
  });

  const clearCommentState = () => {
    setCommentText("");
    setActiveKey(null);
    setRangeStartIdx(null);
    setRangeEndIdx(null);
  };

  const submitComment = (file: string, lineText: string, sendNow = false) => {
    const note = commentText().trim();
    if (!note) return;
    if (!sendNow && props.onQueueComment) {
      props.onQueueComment(file, lineText, note);
    } else if (props.onCommentLine) {
      props.onCommentLine(file, lineText, note);
    }
    clearCommentState();
  };

  const handleUnifiedLineSelect = (row: ParsedUnifiedRow, shiftKey: boolean) => {
    const key = `u-${row.idx}`;
    if (shiftKey && rangeStartIdx() !== null) {
      const rows = parsedLines();
      const anchor = rows[rangeStartIdx()!];
      if (anchor && anchor.file === row.file) {
        const hi = Math.max(rangeStartIdx()!, row.idx);
        setRangeEndIdx(row.idx);
        setActiveKey(`u-${hi}`);
        return;
      }
    }
    if (activeKey() === key && rangeEndIdx() === null) {
      clearCommentState();
    } else {
      setRangeStartIdx(row.idx);
      setRangeEndIdx(null);
      setActiveKey(key);
      setCommentText("");
    }
  };

  const buildRangeContext = (fallbackRow: ParsedUnifiedRow): { loc: string; snippet: string; count: number } => {
    const bounds = selectedRangeBounds();
    const rows = parsedLines();
    if (!bounds || bounds.lo === bounds.hi) {
      const f = fallbackRow.file || props.fileHint || "";
      const ln = fallbackRow.newNum || fallbackRow.oldNum;
      return {
        loc: ln ? `${f}:L${ln}` : f,
        snippet: fallbackRow.text,
        count: 1,
      };
    }
    const slice = rows.slice(bounds.lo, bounds.hi + 1).filter((r) => r.commentable);
    if (slice.length === 0) {
      return { loc: fallbackRow.file || props.fileHint || "", snippet: fallbackRow.text, count: 1 };
    }
    const f = slice[0].file || fallbackRow.file || props.fileHint || "";
    const firstLn = slice[0].newNum || slice[0].oldNum;
    const lastLn = slice[slice.length - 1].newNum || slice[slice.length - 1].oldNum;
    const loc = firstLn && lastLn && lastLn !== firstLn ? `${f}:L${firstLn}-L${lastLn}` : firstLn ? `${f}:L${firstLn}` : f;
    return {
      loc,
      snippet: slice.map((r) => r.text).join("\n"),
      count: slice.length,
    };
  };

  const canComment = () => Boolean(props.onCommentLine || props.onQueueComment);
  const lineWrapStyle = () =>
    props.wrapLines
      ? "white-space:pre-wrap;word-break:break-word;min-width:0;flex:1;"
      : "white-space:pre;flex:1;";

  const renderCodeSpan = (html: string, text: string) => (
    <Show
      when={html}
      fallback={<span class="diff-line-text" style={lineWrapStyle()}>{text}</span>}
    >
      <span class="diff-line-text hljs" style={lineWrapStyle()} innerHTML={html} />
    </Show>
  );

  const renderLineNumSpan = (
    row: ParsedUnifiedRow,
    cls: string,
    num: number,
    ariaPrefix: string,
    style: string,
  ) => (
    <span
      class={cls}
      role={canComment() ? "button" : undefined}
      tabindex={canComment() ? 0 : undefined}
      aria-label={canComment() && num ? `${ariaPrefix} ${num}` : undefined}
      title={canComment() ? "Click or Shift+click for range comment" : undefined}
      style={style}
      onClick={(e) => {
        if (canComment()) handleUnifiedLineSelect(row, e.shiftKey);
      }}
      onKeyDown={(e) => {
        if (canComment() && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          handleUnifiedLineSelect(row, e.shiftKey);
        }
      }}
    >
      {num || ""}
    </span>
  );

  const renderWindowFooter = (bottomPad: number, truncatedCount: number) => (
    <>
      <Show when={bottomPad > 0}>
        <div style={{ height: `${bottomPad}px` }} aria-hidden="true" />
      </Show>
      <Show when={truncatedCount > 0}>
        <div style="display:flex;align-items:center;justify-content:center;gap:8px;padding:10px;">
          <button
            type="button"
            class="mini-btn"
            onClick={() => setWrapRenderLimit((n) => n + DIFF_WRAP_PAGE_STEP)}
          >
            Show {DIFF_WRAP_PAGE_STEP} more lines ({truncatedCount} remaining)
          </button>
        </div>
      </Show>
    </>
  );

  return (
    <Show
      when={props.diff.trim().length > 0}
      fallback={<div class="files-empty">No diff changes to display.</div>}
    >
      <Show
        when={props.mode === "split"}
        fallback={
          <div
            ref={attachScrollEl}
            class="diff-scroll"
            style={`${props.wrapLines ? "overflow-x:hidden;" : ""}${parsedLines().length > DIFF_WINDOW_THRESHOLD ? "max-height:70vh;overflow-y:auto;" : ""}`}
            onScroll={(e) => handleDiffScroll(e.currentTarget)}
          >
            <Show when={windowedUnified().topPad > 0}>
              <div style={{ height: `${windowedUnified().topPad}px` }} aria-hidden="true" />
            </Show>
            <For each={windowedUnified().items}>
              {(row) => {
                const key = `u-${row.idx}`;
                const filePath = () => row.file || props.fileHint || "";
                const lang = () => langFromFilePath(filePath());
                const inRange = () => {
                  const b = selectedRangeBounds();
                  return Boolean(b && row.idx >= b.lo && row.idx <= b.hi && row.commentable);
                };
                const html = createMemo(() => {
                  if (row.cls === "dl-meta" || row.cls === "dl-file" || row.cls === "dl-hunk") return "";
                  return renderDiffCodeHtml(row.text, row.cls, lang(), hlReady(), getUnifiedRowWordSegs(row));
                });
                return (
                  <>
                    <div
                      class={`diff-line ${row.cls} ${row.commentable && canComment() ? "commentable" : ""}`}
                      style={
                        inRange()
                          ? "background:rgba(125,211,252,0.16);outline:1px solid rgba(125,211,252,0.32);"
                          : props.wrapLines
                            ? "white-space:pre-wrap;min-width:0;content-visibility:auto;contain-intrinsic-size:auto 22px;"
                            : undefined
                      }
                    >
                      <Show when={row.commentable && canComment()}>
                        <button
                          type="button"
                          class="diff-comment-btn"
                          title="Click to comment · Shift+click another line for a multi-line range"
                          aria-label="Add review comment on this line"
                          onClick={(e) => handleUnifiedLineSelect(row, e.shiftKey)}
                        >
                          +
                        </button>
                      </Show>
                      <Show when={row.commentable}>
                        {renderLineNumSpan(
                          row,
                          "diff-ln diff-ln-old",
                          row.oldNum,
                          "Comment on old line",
                          "display:inline-block;width:36px;flex-shrink:0;text-align:right;padding-right:6px;color:var(--text-dim);opacity:0.62;user-select:none;cursor:pointer;font-size:10.5px;",
                        )}
                        {renderLineNumSpan(
                          row,
                          "diff-ln diff-ln-new",
                          row.newNum,
                          "Comment on line",
                          "display:inline-block;width:36px;flex-shrink:0;text-align:right;padding-right:8px;margin-right:6px;border-right:1px solid var(--border);color:var(--text-dim);opacity:0.72;user-select:none;cursor:pointer;font-size:10.5px;",
                        )}
                      </Show>
                      {renderCodeSpan(html(), row.text || " ")}
                      <Show when={row.cls === "dl-hunk" && props.onHunkAction}>
                        <span class="diff-hunk-acts">
                          <button
                            type="button"
                            class="diff-hunk-btn"
                            title="Stage just this hunk (git apply --cached)"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDiscardHunkIdx(null);
                              const p = extractSingleHunkPatch(rawLines(), row.idx);
                              if (p) props.onHunkAction?.(p, "stage");
                            }}
                          >
                            + Stage hunk
                          </button>
                          <Show
                            when={confirmDiscardHunkIdx() === row.idx}
                            fallback={
                              <button
                                type="button"
                                class="diff-hunk-btn danger"
                                title="Discard just this hunk (git apply -R)"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDiscardHunkIdx(row.idx);
                                }}
                              >
                                ↺ Discard
                              </button>
                            }
                          >
                            <button
                              type="button"
                              class="diff-hunk-btn danger"
                              style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDiscardHunkIdx(null);
                                const p = extractSingleHunkPatch(rawLines(), row.idx);
                                if (p) props.onHunkAction?.(p, "discard");
                              }}
                            >
                              Confirm discard?
                            </button>
                            <button
                              type="button"
                              class="diff-hunk-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDiscardHunkIdx(null);
                              }}
                            >
                              Cancel
                            </button>
                          </Show>
                        </span>
                      </Show>
                    </div>
                    <Show
                      when={
                        row.newNum > 0 &&
                        findingsByFileLine().get(`${filePath().replace(/^\.?\//, "")}:${row.newNum}`)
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
                                      f.file || filePath(),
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
                    <Show when={isActiveKey(key)}>
                      {(() => {
                        const ctx = () => buildRangeContext(row);
                        return (
                          <DiffInlineCommentForm
                            value={commentText()}
                            placeholder={`Review note on ${ctx().loc || "line"}… (Shift+click another line for range)`}
                            rangeBadge={ctx().count > 1 ? `${ctx().loc} (${ctx().count}L)` : undefined}
                            showQueue={Boolean(props.onQueueComment)}
                            showSendNow={Boolean(props.onCommentLine)}
                            onInput={setCommentText}
                            onCancel={clearCommentState}
                            onQueue={() => {
                              const c = ctx();
                              submitComment(c.loc, c.snippet, false);
                            }}
                            onSendNow={() => {
                              const c = ctx();
                              submitComment(c.loc, c.snippet, true);
                            }}
                          />
                        );
                      })()}
                    </Show>
                  </>
                );
              }}
            </For>
            {renderWindowFooter(windowedUnified().bottomPad, windowedUnified().truncatedCount)}
          </div>
        }
      >
        <div
          ref={attachScrollEl}
          class="diff-scroll diff-split-scroll"
          style={splitRows().length > DIFF_WINDOW_THRESHOLD ? "max-height:70vh;overflow-y:auto;" : undefined}
          onScroll={(e) => handleDiffScroll(e.currentTarget)}
        >
          <Show when={windowedSplit().topPad > 0}>
            <div style={{ height: `${windowedSplit().topPad}px` }} aria-hidden="true" />
          </Show>
          <For each={windowedSplit().items}>
            {(row) => {
              const key = `s-${row.idx}`;
              const filePath = () => row.file || props.fileHint || "";
              const lang = () => langFromFilePath(filePath());
              const commentLineText = () => row.right?.text ?? row.left?.text ?? "";
              const leftHtml = createMemo(() =>
                row.left
                  ? renderDiffCodeHtml(
                      row.left.text,
                      row.left.cls,
                      lang(),
                      hlReady(),
                      getSplitRowWordSegs(row, "left"),
                    )
                  : "",
              );
              const rightHtml = createMemo(() =>
                row.right
                  ? renderDiffCodeHtml(
                      row.right.text,
                      row.right.cls,
                      lang(),
                      hlReady(),
                      getSplitRowWordSegs(row, "right"),
                    )
                  : "",
              );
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
                    <div
                      class="diff-split-row"
                      style={
                        props.wrapLines
                          ? "content-visibility:auto;contain-intrinsic-size:auto 22px;"
                          : undefined
                      }
                    >
                      <div class={`diff-split-cell ${row.left?.cls || "dl-empty"}`}>
                        <span class="diff-ln">{row.left?.num ? row.left.num : ""}</span>
                        {renderCodeSpan(leftHtml(), row.left?.text ?? "")}
                      </div>
                      <div
                        class={`diff-split-cell right ${row.right?.cls || "dl-empty"} ${canComment() ? "commentable" : ""}`}
                      >
                        <Show when={canComment()}>
                          <button
                            type="button"
                            class="diff-comment-btn"
                            title="Add review comment on this line"
                            aria-label="Add review comment on this line"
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
                        {renderCodeSpan(rightHtml(), row.right?.text ?? "")}
                      </div>
                    </div>
                    <Show when={isActiveKey(key)}>
                      <DiffInlineCommentForm
                        value={commentText()}
                        placeholder={`Review note${filePath() ? ` on ${filePath()}` : ""}…`}
                        showQueue={Boolean(props.onQueueComment)}
                        showSendNow={Boolean(props.onCommentLine)}
                        onInput={setCommentText}
                        onCancel={() => setActiveKey(null)}
                        onQueue={() => {
                          const ln = row.right?.num || row.left?.num;
                          submitComment(ln ? `${filePath()}:L${ln}` : filePath(), commentLineText(), false);
                        }}
                        onSendNow={() => {
                          const ln = row.right?.num || row.left?.num;
                          submitComment(ln ? `${filePath()}:L${ln}` : filePath(), commentLineText(), true);
                        }}
                      />
                    </Show>
                  </Show>
                </>
              );
            }}
          </For>
          {renderWindowFooter(windowedSplit().bottomPad, windowedSplit().truncatedCount)}
        </div>
      </Show>
    </Show>
  );
}

let diffPaneUidCounter = 0;

interface FileTreeGroup {
  dir: string;
  files: DiffFileChunk[];
}

function groupChunksByDir(chunks: DiffFileChunk[]): FileTreeGroup[] {
  const map = new Map<string, DiffFileChunk[]>();
  for (const ch of chunks) {
    const slash = ch.file.lastIndexOf("/");
    const dir = slash >= 0 ? ch.file.slice(0, slash) : ".";
    const list = map.get(dir);
    if (list) list.push(ch);
    else map.set(dir, [ch]);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dir, files]) => ({ dir, files }));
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
  onWorktreeMerged?: (runId: string) => void;
}

type DiffScope = "uncommitted" | "commits" | "base_vs_head";

export function DiffPane(props: DiffPaneProps) {
  const paneUid = `dp-${++diffPaneUidCounter}`;
  const cardDomId = (file: string) => `${paneUid}-diff-card-${encodeURIComponent(file)}`;
  const [tab, setTab] = createSignal<"jj" | "diff" | "checkpoints" | "radar">("diff");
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
  const [gitLoading, setGitLoading] = createSignal(false);
  const [jjLoading, setJjLoading] = createSignal(false);
  const [fileActBusy, setFileActBusy] = createSignal(false);
  const [confirmDiscardFile, setConfirmDiscardFile] = createSignal("");
  const [fileActMsg, setFileActMsg] = createSignal("");
  const [branchesOpen, setBranchesOpen] = createSignal(false);
  const [branchesData, setBranchesData] = createSignal<GitBranchesResponse | null>(null);
  const [branchSearch, setBranchSearch] = createSignal("");
  const [branchBusy, setBranchBusy] = createSignal(false);
  const [branchMsg, setBranchMsg] = createSignal("");
  const [newBranchName, setNewBranchName] = createSignal("");
  const [stashMsg, setStashMsg] = createSignal("");
  const [suggestingMsg, setSuggestingMsg] = createSignal(false);

  // Git Sync state & guardrails
  const [syncStatus, setSyncStatus] = createSignal<GitSyncStatusResponse | null>(null);
  const [syncBusy, setSyncBusy] = createSignal<"" | "fetch" | "pull" | "push" | "rebase">("");
  const [syncFeedback, setSyncFeedback] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [pushDefaultGuardOpen, setPushDefaultGuardOpen] = createSignal(false);
  const [pushFeatureBranch, setPushFeatureBranch] = createSignal("");
  const [pushHookGuardOpen, setPushHookGuardOpen] = createSignal(false);
  const [pendingPushNewBranch, setPendingPushNewBranch] = createSignal("");

  // Upgraded Diff Viewer toolbar state
  const [diffScope, setDiffScope] = createSignal<DiffScope>("uncommitted");
  const [commitsList, setCommitsList] = createSignal<GitCommitItem[]>([]);
  const [selectedCommitSha, setSelectedCommitSha] = createSignal("");
  const [scopedDiff, setScopedDiff] = createSignal("");
  const [scopedDiffLoading, setScopedDiffLoading] = createSignal(false);
  const [ignoreWs, setIgnoreWs] = createSignal(false);
  const [wrapLines, setWrapLines] = createSignal(false);
  const [hideTests, setHideTests] = createSignal(false);
  const [showFileTree, setShowFileTree] = createSignal(true);
  const [fileFilterQuery, setFileFilterQuery] = createSignal("");
  const [syncMenuOpen, setSyncMenuOpen] = createSignal(false);
  const [reviewMenuOpen, setReviewMenuOpen] = createSignal(false);
  const [viewMenuOpen, setViewMenuOpen] = createSignal(false);
  const [collapsedFiles, setCollapsedFiles] = createSignal<Set<string>>(new Set());
  const [expandedFiles, setExpandedFiles] = createSignal<Set<string>>(new Set());
  const [fileCommentOpen, setFileCommentOpen] = createSignal<string | null>(null);
  const [fileCommentNote, setFileCommentNote] = createSignal("");
  const [copiedPath, setCopiedPath] = createSignal("");

  // Ship / review / audit state
  const [shipOpen, setShipOpen] = createSignal(false);
  const [shipStatus, setShipStatus] = createSignal<VcsShipStatusResponse | null>(null);
  const [shipCommitMsg, setShipCommitMsg] = createSignal("");
  const [shipPrTitle, setShipPrTitle] = createSignal("");
  const [shipPrDraft, setShipPrDraft] = createSignal(false);
  const [shipBusy, setShipBusy] = createSignal(false);
  const [shipFeedback, setShipFeedback] = createSignal<{ ok: boolean; text: string; url?: string } | null>(null);
  const [diffMode, setDiffMode] = createSignal<"unified" | "split">((() => {
    try {
      return typeof localStorage !== "undefined" && localStorage.getItem("duet.diff.mode") === "split"
        ? "split"
        : "unified";
    } catch {
      return "unified";
    }
  })());
  const [reviewQueue, setReviewQueue] = createSignal<QueuedReviewComment[]>([]);
  const [reviewedFiles, setReviewedFiles] = createSignal<Record<string, boolean>>({});
  const [auditBusy, setAuditBusy] = createSignal(false);
  const [auditRes, setAuditRes] = createSignal<DiffAuditResponse | null>(null);
  const [auditChecked, setAuditChecked] = createSignal<Record<number, boolean>>({});
  const [paneError, setPaneError] = createSignal("");
  const [diffCardsScrollTop, setDiffCardsScrollTop] = createSignal(0);
  const [diffCardsViewportH, setDiffCardsViewportH] = createSignal(680);

  let diffCardsScrollEl: HTMLDivElement | undefined;
  let diffCardsScrollRaf = 0;
  let diffJumpRaf = 0;
  let diffCardsResizeObs: ResizeObserver | null = null;

  onCleanup(() => {
    if (diffCardsScrollRaf) {
      cancelAnimationFrame(diffCardsScrollRaf);
      diffCardsScrollRaf = 0;
    }
    if (diffJumpRaf) {
      cancelAnimationFrame(diffJumpRaf);
      diffJumpRaf = 0;
    }
    diffCardsResizeObs?.disconnect();
    diffCardsResizeObs = null;
  });

  const attachDiffCardsScrollEl = (el: HTMLDivElement) => {
    diffCardsScrollEl = el;
    if (el.clientHeight > 0) setDiffCardsViewportH(el.clientHeight);
    diffCardsResizeObs?.disconnect();
    if (typeof ResizeObserver !== "undefined") {
      diffCardsResizeObs = new ResizeObserver(() => {
        if (
          diffCardsScrollEl &&
          diffCardsScrollEl.clientHeight > 0 &&
          Math.abs(diffCardsScrollEl.clientHeight - diffCardsViewportH()) > 24
        ) {
          setDiffCardsViewportH(diffCardsScrollEl.clientHeight);
        }
      });
      diffCardsResizeObs.observe(el);
    }
  };

  const handleDiffCardsScroll = (el: HTMLDivElement) => {
    if (diffCardsScrollRaf) return;
    diffCardsScrollRaf = requestAnimationFrame(() => {
      diffCardsScrollRaf = 0;
      setDiffCardsScrollTop(el.scrollTop);
      if (el.clientHeight > 0 && Math.abs(el.clientHeight - diffCardsViewportH()) > 24) {
        setDiffCardsViewportH(el.clientHeight);
      }
    });
  };

  let syncStatusSeq = 0;
  let commitsListSeq = 0;
  let scopedDiffSeq = 0;
  let shipLoadSeq = 0;
  let gitLoadSeq = 0;
  let branchesLoadSeq = 0;
  let jjLoadSeq = 0;
  let radarLoadSeq = 0;
  let auditSeq = 0;

  const loadSyncStatus = async () => {
    const seq = ++syncStatusSeq;
    const dir = props.dir;
    try {
      const st = await api.gitSyncStatus(dir);
      if (seq !== syncStatusSeq || props.dir !== dir) return;
      setSyncStatus(st);
    } catch {
      if (seq !== syncStatusSeq || props.dir !== dir) return;
      setSyncStatus(null);
    }
  };

  const loadCommitsList = async () => {
    const seq = ++commitsListSeq;
    const dir = props.dir;
    try {
      const res = await api.gitCommits(dir);
      if (seq !== commitsListSeq || props.dir !== dir) return [] as GitCommitItem[];
      const list = res.commits || [];
      setCommitsList(list);
      if (list.length > 0 && !selectedCommitSha()) {
        setSelectedCommitSha(list[0].sha);
      }
      return list;
    } catch {
      if (seq !== commitsListSeq || props.dir !== dir) return [] as GitCommitItem[];
      setCommitsList([]);
      return [] as GitCommitItem[];
    }
  };

  const loadScopedDiff = async (scope = diffScope(), sha = selectedCommitSha(), ws = ignoreWs()) => {
    const seq = ++scopedDiffSeq;
    const dir = props.dir;
    if (scope === "uncommitted" && !ws) {
      setScopedDiff("");
      return;
    }
    setScopedDiffLoading(true);
    try {
      if (scope === "commits") {
        let targetSha = sha;
        if (!targetSha) {
          const list = await loadCommitsList();
          if (seq !== scopedDiffSeq || props.dir !== dir) return;
          targetSha = list[0]?.sha || "";
        }
        if (!targetSha) {
          setScopedDiff("");
          return;
        }
        const res = await api.gitCommitDiff({ dir, sha: targetSha, ignoreWs: ws });
        if (seq !== scopedDiffSeq || props.dir !== dir) return;
        setScopedDiff(res.ok ? res.diff : "");
      } else if (scope === "base_vs_head") {
        const base = syncStatus()?.default_branch || "main";
        const res = await api.gitCommitDiff({ dir, base, ignoreWs: ws });
        if (seq !== scopedDiffSeq || props.dir !== dir) return;
        setScopedDiff(res.ok ? res.diff : "");
      } else {
        const res = await api.gitCommitDiff({ dir, ignoreWs: ws });
        if (seq !== scopedDiffSeq || props.dir !== dir) return;
        setScopedDiff(res.ok ? res.diff : "");
      }
    } catch (err) {
      if (seq !== scopedDiffSeq || props.dir !== dir) return;
      setScopedDiff("");
      setPaneError(err instanceof Error ? err.message : "Failed to load diff");
    } finally {
      if (seq === scopedDiffSeq) setScopedDiffLoading(false);
    }
  };

  const loadShip = async () => {
    const seq = ++shipLoadSeq;
    const dir = props.dir;
    try {
      const res = await api.vcsShipStatus(dir);
      if (seq !== shipLoadSeq || props.dir !== dir) return;
      setShipStatus(res);
    } catch {
      if (seq !== shipLoadSeq || props.dir !== dir) return;
      setShipStatus(null);
    }
  };

  const loadGit = async (opts?: { preserveSelection?: boolean }) => {
    const seq = ++gitLoadSeq;
    const dir = props.dir;
    setGitLoading(true);
    setPaneError("");
    try {
      const ov = await api.gitOverview(dir);
      if (seq !== gitLoadSeq || props.dir !== dir) return;
      setGit(ov);
      if (opts?.preserveSelection) {
        const curSel = selectedFile();
        if (curSel && !(ov.changed || []).some((c) => c.path === curSel)) {
          setSelectedFile("");
          setFileDiff("");
        }
      } else {
        setSelectedFile("");
        setFileDiff("");
      }
    } catch (err) {
      if (seq !== gitLoadSeq || props.dir !== dir) return;
      setGit(null);
      setPaneError(err instanceof Error ? err.message : "Failed to load git status");
    } finally {
      if (seq === gitLoadSeq) setGitLoading(false);
    }
    void loadSyncStatus();
    if (diffScope() !== "uncommitted" || ignoreWs()) {
      void loadScopedDiff(diffScope(), selectedCommitSha(), ignoreWs());
    }
  };

  const loadBranches = async () => {
    const seq = ++branchesLoadSeq;
    const dir = props.dir;
    try {
      const [br, sync] = await Promise.all([
        api.gitBranches(dir).catch(() => null),
        api.gitSyncStatus(dir).catch(() => null),
      ]);
      if (seq !== branchesLoadSeq || props.dir !== dir) return;
      setBranchesData(br);
      if (sync) setSyncStatus(sync);
    } catch (err) {
      if (seq !== branchesLoadSeq || props.dir !== dir) return;
      setBranchesData(null);
      setBranchMsg(err instanceof Error ? err.message : "Failed to load branches");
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

  const executeSyncAction = async (
    action: "fetch" | "pull" | "push" | "rebase",
    opts?: { new_branch?: string; approve_hooks?: boolean; onto?: string },
  ) => {
    if (syncBusy()) return;
    setSyncBusy(action);
    setSyncFeedback(null);
    setPushDefaultGuardOpen(false);
    setPushHookGuardOpen(false);
    try {
      const res = await api.gitSyncAction(action, {
        dir: props.dir,
        new_branch: opts?.new_branch || "",
        approve_hooks: opts?.approve_hooks ?? true,
        onto: opts?.onto || `origin/${syncStatus()?.default_branch || "main"}`,
      });
      setSyncFeedback({
        ok: res.ok,
        text: res.ok ? res.output || `git ${action} succeeded` : res.error || `git ${action} failed`,
      });
      await Promise.all([loadSyncStatus(), loadGit(), loadShip()]);
    } catch (err) {
      setSyncFeedback({
        ok: false,
        text: err instanceof Error ? err.message : `git ${action} failed`,
      });
    } finally {
      setSyncBusy("");
    }
  };

  const triggerPushWithGuardrails = () => {
    const st = syncStatus();
    if (st?.is_default_branch) {
      setPushFeatureBranch(`feat/${Date.now().toString(36).slice(-4)}`);
      setPushDefaultGuardOpen(true);
      setPushHookGuardOpen(false);
      return;
    }
    if (st?.has_pre_push_hook) {
      setPendingPushNewBranch("");
      setPushHookGuardOpen(true);
      return;
    }
    void executeSyncAction("push", { approve_hooks: true });
  };

  const proceedPushAfterDefaultGuard = (newBranch = "") => {
    const st = syncStatus();
    setPushDefaultGuardOpen(false);
    if (st?.has_pre_push_hook) {
      setPendingPushNewBranch(newBranch);
      setPushHookGuardOpen(true);
      return;
    }
    void executeSyncAction("push", { new_branch: newBranch, approve_hooks: true });
  };

  const runHunkAction = async (patch: string, action: "stage" | "discard") => {
    if (fileActBusy()) return;
    const dir = props.dir;
    const sfBefore = selectedFile();
    setFileActBusy(true);
    setFileActMsg("");
    try {
      const res = await api.gitHunkAction(dir, patch, action);
      if (!res.ok) {
        setFileActMsg(res.error || `Hunk ${action} failed`);
      } else {
        setFileActMsg(action === "stage" ? "Hunk staged" : "Hunk discarded");
        await loadGit({ preserveSelection: true });
        if (sfBefore && selectedFile() === sfBefore && props.dir === dir) {
          const fresh = await api.gitFileDiff(sfBefore, dir).catch(() => ({ diff: "" }));
          if (props.dir === dir && selectedFile() === sfBefore) {
            setFileDiff(fresh.diff);
          }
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

  const activeDiffText = createMemo(() => {
    if (tab() === "jj") return jj()?.diff ?? "";
    if (diffScope() !== "uncommitted") return scopedDiff();
    if (selectedFile()) return fileDiff();
    if (ignoreWs()) return scopedDiff();
    return git()?.diff ?? "";
  });

  const closeHeaderMenus = () => {
    setSyncMenuOpen(false);
    setReviewMenuOpen(false);
    setViewMenuOpen(false);
  };

  const stageAllFiles = async () => {
    const changed = git()?.changed ?? [];
    if (changed.length === 0 || fileActBusy()) return;
    setFileActBusy(true);
    setFileActMsg("");
    try {
      let staged = 0;
      for (const ch of changed) {
        const res = await api.gitFileAction(props.dir, ch.path, "stage");
        if (res.ok) staged += 1;
      }
      setSyncFeedback({
        ok: true,
        text: `Staged ${staged} of ${changed.length} changed file${changed.length === 1 ? "" : "s"}`,
      });
      await loadGit();
    } catch (err) {
      setSyncFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Stage all failed",
      });
    } finally {
      setFileActBusy(false);
    }
  };

  const allDiffChunks = createMemo(() => splitDiffByFile(activeDiffText()));
  const hiddenTestCount = createMemo(() => allDiffChunks().filter((c) => c.isTest).length);
  const visibleDiffChunks = createMemo(() => {
    const q = fileFilterQuery().trim().toLowerCase();
    return allDiffChunks().filter((c) => {
      if (hideTests() && c.isTest) return false;
      if (q && !c.file.toLowerCase().includes(q)) return false;
      return true;
    });
  });
  const fileTreeGroups = createMemo(() => groupChunksByDir(visibleDiffChunks()));

  const locBreakdown = createMemo(() => computeLocBreakdown(allDiffChunks()));

  const filteredLocalBranches = createMemo(() => {
    const q = branchSearch().trim().toLowerCase();
    const rich = branchesData()?.branches ?? [];
    if (rich.length > 0) {
      return q ? rich.filter((b) => b.name.toLowerCase().includes(q) || b.subject.toLowerCase().includes(q)) : rich;
    }
    const fallback = (syncStatus()?.local_branches ?? []).map((name) => ({
      name,
      current: name === syncStatus()?.branch,
      upstream: "",
      subject: "",
    }));
    return q ? fallback.filter((b) => b.name.toLowerCase().includes(q)) : fallback;
  });

  const filteredRemoteBranches = createMemo(() => {
    const q = branchSearch().trim().toLowerCase();
    const list = syncStatus()?.remote_branches ?? [];
    return q ? list.filter((b) => b.toLowerCase().includes(q)) : list;
  });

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

  const submitFileComment = (file: string, sendNow = false) => {
    const note = fileCommentNote().trim();
    if (!note) return;
    if (sendNow) {
      props.onSpawnChatWithPrompt(`File-level review comment on \`${file}\`:\n\n${note}`);
    } else {
      handleQueueComment(file, "(file-level comment)", note);
    }
    setFileCommentNote("");
    setFileCommentOpen(null);
  };

  const copyFilePath = (file: string) => {
    void navigator.clipboard?.writeText(file).then(() => {
      setCopiedPath(file);
      window.setTimeout(() => {
        if (copiedPath() === file) setCopiedPath("");
      }, 1500);
    });
  };

  const openFileInEditor = (file: string) => {
    void api.editorsOpen(joinWorkspacePath(props.dir, file), "auto", 0, 0).catch(() => {});
  };

  const isChunkCollapsed = (c: DiffFileChunk) =>
    collapsedFiles().has(c.file) || (isAutoCollapsedChunk(c) && !expandedFiles().has(c.file));

  const diffCardsLayout = createMemo(() => {
    const chunks = visibleDiffChunks();
    const collapsed = collapsedFiles();
    const expanded = expandedFiles();
    const commentFile = fileCommentOpen();
    const vh = diffCardsViewportH();
    const wrap = wrapLines();
    const heights = new Array<number>(chunks.length);
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const isManuallyCollapsed = collapsed.has(c.file);
      const autoCollapsed = isAutoCollapsedChunk(c);
      const isCol = isManuallyCollapsed || (autoCollapsed && !expanded.has(c.file));
      heights[i] = estimateDiffFileCardHeight(c, {
        collapsed: isCol,
        showAutoCollapsedNotice: autoCollapsed && !isManuallyCollapsed,
        hasFileComment: commentFile === c.file,
        viewportH: vh,
        rowPx: DIFF_ROW_PX,
        innerWindowThreshold: DIFF_WINDOW_THRESHOLD,
        wrapLines: wrap,
        wrapInitialLimit: DIFF_WRAP_INITIAL_LIMIT,
      });
    }
    return buildVirtualOffsets(heights, 0);
  });

  const diffCardsRange = createMemo<VirtualRange>((prev) => {
    const next = computeVirtualRange(diffCardsLayout(), {
      scrollTop: diffCardsScrollTop(),
      viewportH: diffCardsViewportH(),
      overscanPx: DIFF_CARD_OVERSCAN_PX,
      overscanItems: DIFF_CARD_OVERSCAN_ITEMS,
      threshold: DIFF_CARD_VIRTUAL_THRESHOLD,
    });
    if (
      prev &&
      prev.startIdx === next.startIdx &&
      prev.endIdx === next.endIdx &&
      prev.topPad === next.topPad &&
      prev.bottomPad === next.bottomPad &&
      prev.virtualized === next.virtualized
    ) {
      return prev;
    }
    return next;
  });

  const windowedDiffChunks = createMemo(() => {
    const r = diffCardsRange();
    return r.virtualized ? visibleDiffChunks().slice(r.startIdx, r.endIdx) : visibleDiffChunks();
  });

  const jumpToDiffFile = (file: string) => {
    const idx = visibleDiffChunks().findIndex((c) => c.file === file);
    if (idx < 0) return;
    if (diffCardsScrollEl) {
      const nextTop = computeScrollTopForIndex(
        diffCardsLayout(),
        idx,
        diffCardsScrollEl.scrollTop,
        diffCardsScrollEl.clientHeight || diffCardsViewportH(),
        "start",
        6,
      );
      if (nextTop !== null) {
        diffCardsScrollEl.scrollTop = nextTop;
        setDiffCardsScrollTop(nextTop);
      }
    }
    if (diffJumpRaf) cancelAnimationFrame(diffJumpRaf);
    diffJumpRaf = requestAnimationFrame(() => {
      diffJumpRaf = 0;
      const el = document.getElementById(cardDomId(file));
      el?.scrollIntoView({ behavior: "auto", block: "start" });
    });
  };

  createEffect(
    () => [props.dir, diffScope(), selectedFile(), fileFilterQuery(), hideTests(), selectedCommitSha()] as const,
    () => {
      if (diffCardsScrollRaf) {
        cancelAnimationFrame(diffCardsScrollRaf);
        diffCardsScrollRaf = 0;
      }
      setDiffCardsScrollTop(0);
      if (diffCardsScrollEl) diffCardsScrollEl.scrollTop = 0;
    },
  );

  const toggleCollapseFile = (c: DiffFileChunk) => {
    const expand = isChunkCollapsed(c);
    const updateSet = (setter: typeof setCollapsedFiles, add: boolean) =>
      setter((prev) => {
        const next = new Set(prev);
        if (add) next.add(c.file);
        else next.delete(c.file);
        return next;
      });
    updateSet(setCollapsedFiles, !expand);
    updateSet(setExpandedFiles, expand);
  };

  const collapseAllFiles = () => {
    setCollapsedFiles(new Set(visibleDiffChunks().map((c) => c.file)));
    setExpandedFiles(new Set<string>());
  };

  const expandAllFiles = () => {
    setCollapsedFiles(new Set<string>());
    setExpandedFiles(new Set(visibleDiffChunks().map((c) => c.file)));
  };

  const runAiAudit = async () => {
    if (auditBusy()) return;
    const reqSeq = ++auditSeq;
    const reqDir = props.dir;
    setAuditBusy(true);
    try {
      const diffText = activeDiffText();
      const res = await api.diffAudit({ dir: reqDir, diff: diffText });
      if (reqSeq !== auditSeq || props.dir !== reqDir) return;
      setAuditRes(res);
      const initChecked: Record<number, boolean> = {};
      (res.findings || []).forEach((f, idx) => {
        if (f.severity !== "nit") initChecked[idx] = true;
      });
      setAuditChecked(initChecked);
    } catch (err) {
      if (reqSeq !== auditSeq || props.dir !== reqDir) return;
      setAuditRes({
        ok: false,
        reviewer_provider: "",
        reviewer_model: "",
        summary: "",
        findings: [],
        error: err instanceof Error ? err.message : "AI audit failed",
      });
    } finally {
      if (reqSeq === auditSeq) setAuditBusy(false);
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

  const reviewedStorageKey = () => `duet.diff.reviewed.${props.dir}::${git()?.branch || "HEAD"}`;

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
    const seq = ++jjLoadSeq;
    const dir = props.dir;
    setJjLoading(true);
    try {
      const st = await api.jjStatus(dir, rev);
      if (seq !== jjLoadSeq || props.dir !== dir) return;
      setJj(st);
      if (autoSwitch && st.is_jj) {
        setTab("jj");
      }
    } catch {
      if (seq !== jjLoadSeq || props.dir !== dir) return;
      setJj(null);
    } finally {
      if (seq === jjLoadSeq) setJjLoading(false);
    }
  };

  let fileDiffSeq = 0;

  const selectChangedFile = async (path: string) => {
    const seq = ++fileDiffSeq;
    if (selectedFile() === path) {
      setSelectedFile("");
      setFileDiff("");
      return;
    }
    const dir = props.dir;
    setSelectedFile(path);
    setDiffScope("uncommitted");
    try {
      const res = await api.gitFileDiff(path, dir);
      if (seq !== fileDiffSeq || props.dir !== dir || selectedFile() !== path) return;
      setFileDiff(res.diff);
    } catch {
      if (seq !== fileDiffSeq || props.dir !== dir) return;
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
    const seq = ++radarLoadSeq;
    const dir = props.dir;
    setRadarLoading(true);
    try {
      const res = await api.vcsConflicts(dir, props.workspace ?? "");
      if (seq !== radarLoadSeq || props.dir !== dir) return;
      setRadar(res);
    } catch {
      if (seq !== radarLoadSeq || props.dir !== dir) return;
      setRadar(null);
    } finally {
      if (seq === radarLoadSeq) setRadarLoading(false);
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
        props.onWorktreeMerged?.(runId);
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
      // Invalidate any in-flight requests from the previous directory and clear stale state
      fileDiffSeq++;
      syncStatusSeq++;
      commitsListSeq++;
      scopedDiffSeq++;
      shipLoadSeq++;
      branchesLoadSeq++;
      auditSeq++;
      setAuditBusy(false);
      setAuditChecked({});
      setSelectedRev("@");
      setJjFeedback(null);
      setSyncFeedback(null);
      setSyncStatus(null);
      setBranchesData(null);
      setBranchMsg("");
      setShipStatus(null);
      setShipFeedback(null);
      setCommitsList([]);
      setAuditRes(null);
      setSelectedFile("");
      setFileDiff("");
      setCollapsedFiles(new Set<string>());
      setExpandedFiles(new Set<string>());
      setDiffScope("uncommitted");
      setSelectedCommitSha("");
      setScopedDiff("");
      void loadJj("@", true);
      void loadGit();
      void loadRadar();
    },
  );

  const reviewInChat = () => {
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

  const handleScopeChange = (next: DiffScope) => {
    setDiffScope(next);
    setSelectedFile("");
    setFileDiff("");
    setCollapsedFiles(new Set<string>());
    setExpandedFiles(new Set<string>());
    if (next === "commits") {
      void loadCommitsList().then((list) => {
        const sha = selectedCommitSha() || list[0]?.sha || "";
        if (sha) {
          setSelectedCommitSha(sha);
          void loadScopedDiff("commits", sha, ignoreWs());
        }
      });
    } else if (next === "base_vs_head") {
      void loadScopedDiff("base_vs_head", "", ignoreWs());
    } else if (ignoreWs()) {
      void loadScopedDiff("uncommitted", "", true);
    } else {
      setScopedDiff("");
    }
  };

  const handleToggleIgnoreWs = () => {
    const next = !ignoreWs();
    setIgnoreWs(next);
    if (next || diffScope() !== "uncommitted") {
      void loadScopedDiff(diffScope(), selectedCommitSha(), next);
    } else {
      setScopedDiff("");
    }
  };

  return (
    <article
      class={`thread-pane diff-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => {
        props.onFocus();
        closeHeaderMenus();
      }}
    >
      {/* Row 1: Single deduplicated Branch selector + change count + Sync ▾ + Review ▾ + Ship CTA */}
      <header class="tp-header">
        <div class="tp-header-left">
          <Show
            when={tab() !== "jj"}
            fallback={
              <>
                <span class="status-pill st-running">jj</span>
                <span class="tp-title">
                  {jj()?.current_change_id ? jj()!.current_change_id : "Jujutsu"}
                </span>
                <Show when={jj()?.op_id}>
                  <span class="tp-tag wt-tag">op {jj()!.op_id}</span>
                </Show>
              </>
            }
          >
            <button
              type="button"
              class={`icon-btn ${branchesOpen() ? "active" : ""}`}
              style="display:inline-flex;align-items:center;gap:4px;max-width:190px;"
              title="Switch/create Git branch or manage stashes"
              onClick={(e) => {
                e.stopPropagation();
                closeHeaderMenus();
                const next = !branchesOpen();
                setBranchesOpen(next);
                if (next) void loadBranches();
              }}
            >
              <IconBranch size={11} />
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                {syncStatus()?.branch || git()?.branch || "HEAD"}
              </span>
              <IconChevronDown size={10} />
            </button>
            <Show when={syncStatus()?.detached_head}>
              <span class="conn-badge warn" title="HEAD is detached from any branch">
                Detached
              </span>
            </Show>
            <Show when={syncStatus()?.diverged}>
              <span
                class="conn-badge err"
                title={`Ahead ${syncStatus()!.ahead}, behind ${syncStatus()!.behind}`}
              >
                ⇅ ↑{syncStatus()!.ahead} ↓{syncStatus()!.behind}
              </span>
            </Show>
            <Show when={!syncStatus()?.diverged && (syncStatus()?.ahead ?? 0) > 0}>
              <span
                class="conn-badge ok"
                title={`${syncStatus()!.ahead} commit(s) ahead of ${syncStatus()!.upstream}`}
              >
                ↑{syncStatus()!.ahead}
              </span>
            </Show>
            <Show when={!syncStatus()?.diverged && (syncStatus()?.behind ?? 0) > 0}>
              <span
                class="conn-badge warn"
                title={`${syncStatus()!.behind} commit(s) behind ${syncStatus()!.upstream}`}
              >
                ↓{syncStatus()!.behind}
              </span>
            </Show>
            <Show when={(git()?.changed.length ?? 0) > 0}>
              <span class="tp-tag">{git()!.changed.length} changed</span>
            </Show>
          </Show>
        </div>

        <Show when={!props.overviewMode}>
          <div class="tp-actions">
            {/* Sync ▾ popover: Fetch, Pull, Push, Rebase, Stash, Stage All */}
            <Show when={tab() !== "jj"}>
              <div class="menu-anchor" onMouseDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  class={`icon-btn ${syncMenuOpen() || Boolean(syncBusy()) ? "active" : ""}`}
                  style="display:inline-flex;align-items:center;gap:3px;"
                  title="Git sync, stash, and staging actions"
                  aria-haspopup="menu"
                  aria-expanded={syncMenuOpen() ? "true" : "false"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setReviewMenuOpen(false);
                    setViewMenuOpen(false);
                    setSyncMenuOpen((v) => !v);
                  }}
                >
                  <span>
                    {syncBusy()
                      ? `${syncBusy()[0].toUpperCase()}${syncBusy().slice(1)}…`
                      : "Sync"}
                  </span>
                  <IconChevronDown size={10} />
                </button>
                <Show when={syncMenuOpen()}>
                  <div
                    class="glass-menu"
                    role="menu"
                    style="right:0;left:auto;top:calc(100% + 5px);width:225px;z-index:45;"
                  >
                    <div class="menu-section-label">Remote Sync</div>
                    <div class="menu-list">
                      <button
                        type="button"
                        role="menuitem"
                        class="menu-row"
                        disabled={Boolean(syncBusy())}
                        title="git fetch --all --prune"
                        onClick={() => {
                          setSyncMenuOpen(false);
                          void executeSyncAction("fetch");
                        }}
                      >
                        <span class="menu-row-label">Fetch</span>
                        <span class="spacer" />
                        <span class="tp-tag">prune</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        class="menu-row"
                        disabled={Boolean(syncBusy())}
                        title="git pull --rebase --autostash"
                        onClick={() => {
                          setSyncMenuOpen(false);
                          void executeSyncAction("pull");
                        }}
                      >
                        <span class="menu-row-label">Pull (rebase)</span>
                        <span class="spacer" />
                        <Show when={(syncStatus()?.behind ?? 0) > 0}>
                          <span class="tp-tag">↓{syncStatus()!.behind}</span>
                        </Show>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        class="menu-row"
                        disabled={Boolean(syncBusy())}
                        title={
                          syncStatus()?.is_default_branch
                            ? `Push (guardrail active for default branch ${syncStatus()?.default_branch})`
                            : "git push -u origin HEAD"
                        }
                        onClick={() => {
                          setSyncMenuOpen(false);
                          triggerPushWithGuardrails();
                        }}
                      >
                        <span class="menu-row-label">Push</span>
                        <span class="spacer" />
                        <Show when={(syncStatus()?.ahead ?? 0) > 0}>
                          <span class="tp-tag">↑{syncStatus()!.ahead}</span>
                        </Show>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        class="menu-row"
                        disabled={Boolean(syncBusy())}
                        title={`git rebase origin/${syncStatus()?.default_branch || "main"}`}
                        onClick={() => {
                          setSyncMenuOpen(false);
                          void executeSyncAction("rebase", {
                            onto: `origin/${syncStatus()?.default_branch || "main"}`,
                          });
                        }}
                      >
                        <span class="menu-row-label">
                          Rebase onto {syncStatus()?.default_branch || "main"}
                        </span>
                      </button>
                    </div>
                    <div class="menu-sep" />
                    <div class="menu-section-label">Working Tree</div>
                    <div class="menu-list">
                      <button
                        type="button"
                        role="menuitem"
                        class="menu-row"
                        disabled={fileActBusy() || (git()?.changed.length ?? 0) === 0}
                        onClick={() => {
                          setSyncMenuOpen(false);
                          void stageAllFiles();
                        }}
                      >
                        <span class="menu-row-label">Stage All</span>
                        <span class="spacer" />
                        <Show when={(git()?.changed.length ?? 0) > 0}>
                          <span class="tp-tag">{git()!.changed.length}</span>
                        </Show>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        class="menu-row"
                        disabled={branchBusy()}
                        onClick={() => {
                          setSyncMenuOpen(false);
                          void runStashAction("push");
                        }}
                      >
                        <span class="menu-row-label">Stash Changes</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        class="menu-row"
                        onClick={() => {
                          setSyncMenuOpen(false);
                          setBranchesOpen(true);
                          void loadBranches();
                        }}
                      >
                        <span class="menu-row-label">Branches &amp; Stashes…</span>
                      </button>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>

            {/* Unified Review ▾ menu: combines AI Code Audit + Agent Review */}
            <div class="menu-anchor" onMouseDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                class={`icon-btn ${reviewMenuOpen() || auditBusy() ? "active" : ""}`}
                style="display:inline-flex;align-items:center;gap:3px;"
                title="Run AI Code Audit or send diff to agent for review"
                aria-haspopup="menu"
                aria-expanded={reviewMenuOpen() ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  setSyncMenuOpen(false);
                  setViewMenuOpen(false);
                  setReviewMenuOpen((v) => !v);
                }}
              >
                <span>{auditBusy() ? "Auditing…" : "Review"}</span>
                <IconChevronDown size={10} />
              </button>
              <Show when={reviewMenuOpen()}>
                <div
                  class="glass-menu"
                  role="menu"
                  style="right:0;left:auto;top:calc(100% + 5px);width:230px;z-index:45;"
                >
                  <div class="menu-section-label">Code Review</div>
                  <div class="menu-list">
                    <button
                      type="button"
                      role="menuitem"
                      class="menu-row"
                      disabled={auditBusy()}
                      onClick={() => {
                        setReviewMenuOpen(false);
                        void runAiAudit();
                      }}
                    >
                      <span class="menu-row-label">
                        {auditBusy() ? "Running AI Audit…" : "AI Code Audit (BugBot)"}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      class="menu-row"
                      onClick={() => {
                        setReviewMenuOpen(false);
                        reviewInChat();
                      }}
                    >
                      <span class="menu-row-label">Review in Agent Chat</span>
                    </button>
                  </div>
                </div>
              </Show>
            </div>

            {/* Primary Ship CTA */}
            <button
              type="button"
              class={`icon-btn ${shipOpen() ? "active" : ""}`}
              style="border-color:var(--focus-border);background:var(--accent-soft);color:var(--accent);font-weight:600;"
              title="Commit changes or open a Pull Request"
              onClick={(e) => {
                e.stopPropagation();
                closeHeaderMenus();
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
              title="Refresh"
              aria-label="Refresh diff"
              onClick={(e) => {
                e.stopPropagation();
                if (tab() === "jj") void loadJj(selectedRev(), false);
                else if (tab() === "radar") void loadRadar();
                else void loadGit();
              }}
            >
              ↻
            </button>
            <button
              type="button"
              class={`icon-btn ${props.zenFocused ? "active" : ""}`}
              title="Focus diff / PR view (Alt+F)"
              aria-label={props.zenFocused ? "Unfocus diff pane" : "Focus diff pane"}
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
                aria-label="Cycle column width"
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
                  aria-label="Expel pane"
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
                  aria-label="Stack right column"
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
                aria-label="Close diff pane"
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

      {/* Row 2: Tab bar (Diff / Radar / Checkpoints / jj) + compact View ▾ popover */}
      <div class="diff-tabs">
        <button
          type="button"
          class={`diff-tab ${tab() === "diff" ? "active" : ""}`}
          onClick={() => {
            setTab("diff");
            if (!git()) void loadGit();
          }}
        >
          Diff
        </button>
        <button
          type="button"
          class={`diff-tab ${tab() === "radar" ? "active" : ""}`}
          title="Multi-agent file conflict radar & worktree merge queue"
          onClick={() => {
            setTab("radar");
            void loadRadar();
          }}
        >
          Radar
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
        <Show when={(props.checkpoints?.length ?? 0) > 0}>
          <button
            type="button"
            class={`diff-tab ${tab() === "checkpoints" ? "active" : ""}`}
            onClick={() => setTab("checkpoints")}
          >
            Checkpoints ({props.checkpoints!.length})
          </button>
        </Show>
        <Show when={jj()?.is_jj}>
          <button
            type="button"
            class={`diff-tab ${tab() === "jj" ? "active" : ""}`}
            onClick={() => {
              setTab("jj");
              void loadJj(selectedRev(), false);
            }}
          >
            jj
          </button>
        </Show>

        <div class="spacer" />

        <Show when={tab() === "diff" && diffScope() === "commits" && commitsList().length > 0}>
          <select
            class="settings-path-input slim"
            style="max-width:210px;height:22px;font-size:11px;padding:0 6px;"
            value={selectedCommitSha()}
            onChange={(e) => {
              const sha = e.currentTarget.value;
              setSelectedCommitSha(sha);
              void loadScopedDiff("commits", sha, ignoreWs());
            }}
          >
            <For each={commitsList()}>
              {(c) => (
                <option value={c.sha}>
                  {c.short} · {c.subject.slice(0, 38)} ({c.ago})
                </option>
              )}
            </For>
          </select>
        </Show>

        <Show when={tab() === "jj"}>
          <span class="tp-tag">rev {selectedRev()}</span>
        </Show>

        <Show when={tab() === "diff" && allDiffChunks().length > 0}>
          <span
            class="tp-tag"
            title="Code vs Generated lines of code"
            style="display:inline-flex;align-items:center;gap:4px;font-family:var(--mono);font-size:10.5px;"
          >
            <span style="color:#86efac;">+{locBreakdown().codeAdd}</span>
            <span style="color:#fda4af;">-{locBreakdown().codeDel}</span>
            <Show when={locBreakdown().genAdd > 0 || locBreakdown().genDel > 0}>
              <span style="opacity:0.6;">
                · gen +{locBreakdown().genAdd}/-{locBreakdown().genDel}
              </span>
            </Show>
          </span>
        </Show>

        <Show when={tab() === "diff" && (git()?.changed.length ?? 0) > 0}>
          <span class="tp-tag" title="Files marked reviewed">
            ✓ {reviewedCount()}/{git()!.changed.length}
          </span>
        </Show>

        {/* Compact View ▾ popover: Layout, Scope, Wrap, Whitespace, Expand/Collapse, Filter */}
        <Show when={!props.overviewMode && (tab() === "diff" || tab() === "jj")}>
          <div class="menu-anchor" onMouseDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              class={`mini-btn ${
                viewMenuOpen() ||
                diffScope() !== "uncommitted" ||
                ignoreWs() ||
                wrapLines() ||
                hideTests() ||
                Boolean(fileFilterQuery().trim()) ||
                Boolean(selectedFile())
                  ? "active-pill"
                  : ""
              }`}
              style="display:inline-flex;align-items:center;gap:3px;height:22px;padding:0 8px;font-size:11px;"
              title="Diff layout, scope, display options, and file filter"
              aria-haspopup="menu"
              aria-expanded={viewMenuOpen() ? "true" : "false"}
              onClick={(e) => {
                e.stopPropagation();
                setSyncMenuOpen(false);
                setReviewMenuOpen(false);
                setViewMenuOpen((v) => !v);
              }}
            >
              <span>View</span>
              <IconChevronDown size={10} />
            </button>
            <Show when={viewMenuOpen()}>
              <div
                class="glass-menu"
                role="menu"
                style="right:0;left:auto;top:calc(100% + 5px);width:265px;max-height:420px;overflow-y:auto;z-index:45;"
              >
                <div class="menu-section-label">Layout</div>
                <div class="menu-list">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={diffMode() === "unified" ? "true" : "false"}
                    class={`menu-row ${diffMode() === "unified" ? "active" : ""}`}
                    onClick={() => toggleDiffMode("unified")}
                  >
                    <span class="menu-row-label">Unified</span>
                    <span class="spacer" />
                    <Show when={diffMode() === "unified"}>
                      <IconCheck size={12} />
                    </Show>
                  </button>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={diffMode() === "split" ? "true" : "false"}
                    class={`menu-row ${diffMode() === "split" ? "active" : ""}`}
                    onClick={() => toggleDiffMode("split")}
                  >
                    <span class="menu-row-label">Split (side-by-side)</span>
                    <span class="spacer" />
                    <Show when={diffMode() === "split"}>
                      <IconCheck size={12} />
                    </Show>
                  </button>
                </div>

                <Show when={tab() === "diff"}>
                  <div class="menu-sep" />
                  <div class="menu-section-label">Diff Scope</div>
                  <div class="menu-list">
                    {(
                      [
                        { id: "uncommitted", label: "Uncommitted changes" },
                        { id: "commits", label: "Recent commits" },
                        { id: "base_vs_head", label: "Base vs Head" },
                      ] as const
                    ).map((sc) => (
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={diffScope() === sc.id ? "true" : "false"}
                        class={`menu-row ${diffScope() === sc.id ? "active" : ""}`}
                        onClick={() => handleScopeChange(sc.id)}
                      >
                        <span class="menu-row-label">{sc.label}</span>
                        <span class="spacer" />
                        <Show when={diffScope() === sc.id}>
                          <IconCheck size={12} />
                        </Show>
                      </button>
                    ))}
                  </div>
                </Show>

                <div class="menu-sep" />
                <div class="menu-section-label">Display</div>
                <div class="menu-list">
                  <Show when={tab() === "diff"}>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={showFileTree() ? "true" : "false"}
                      class={`menu-row ${showFileTree() ? "active" : ""}`}
                      onClick={() => setShowFileTree((v) => !v)}
                    >
                      <span class="menu-row-label">File tree sidebar</span>
                      <span class="spacer" />
                      <Show when={showFileTree()}>
                        <IconCheck size={12} />
                      </Show>
                    </button>
                  </Show>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={wrapLines() ? "true" : "false"}
                    class={`menu-row ${wrapLines() ? "active" : ""}`}
                    onClick={() => setWrapLines((v) => !v)}
                  >
                    <IconWrapText size={12} />
                    <span class="menu-row-label">Wrap long lines</span>
                    <span class="spacer" />
                    <Show when={wrapLines()}>
                      <IconCheck size={12} />
                    </Show>
                  </button>
                  <Show when={tab() === "diff"}>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={ignoreWs() ? "true" : "false"}
                      class={`menu-row ${ignoreWs() ? "active" : ""}`}
                      onClick={handleToggleIgnoreWs}
                    >
                      <span class="menu-row-label">Hide whitespace</span>
                      <span class="spacer" />
                      <Show when={ignoreWs()}>
                        <IconCheck size={12} />
                      </Show>
                    </button>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={hideTests() ? "true" : "false"}
                      class={`menu-row ${hideTests() ? "active" : ""}`}
                      onClick={() => setHideTests((v) => !v)}
                    >
                      <span class="menu-row-label">Hide test files ({hiddenTestCount()})</span>
                      <span class="spacer" />
                      <Show when={hideTests()}>
                        <IconCheck size={12} />
                      </Show>
                    </button>
                  </Show>
                </div>

                <Show when={tab() === "diff"}>
                  <div class="menu-sep" />
                  <div class="menu-section-label">Files</div>
                  <div class="menu-list">
                    <button
                      type="button"
                      role="menuitem"
                      class="menu-row"
                      onClick={() => {
                        expandAllFiles();
                        setViewMenuOpen(false);
                      }}
                    >
                      <span class="menu-row-label">Expand all files</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      class="menu-row"
                      onClick={() => {
                        collapseAllFiles();
                        setViewMenuOpen(false);
                      }}
                    >
                      <span class="menu-row-label">Collapse all files</span>
                    </button>
                  </div>

                  <div class="menu-sep" />
                  <div style="padding:4px 6px 6px;">
                    <input
                      type="text"
                      class="settings-path-input slim"
                      style="width:100%;height:24px;font-size:11px;padding:0 7px;"
                      placeholder="Filter diff files…"
                      value={fileFilterQuery()}
                      onInput={(e) => setFileFilterQuery(e.currentTarget.value)}
                    />
                  </div>
                  <Show when={diffScope() === "uncommitted" && (git()?.changed.length ?? 0) > 0}>
                    <div class="menu-list" style="max-height:150px;overflow-y:auto;">
                      <Show when={selectedFile() || fileFilterQuery()}>
                        <button
                          type="button"
                          role="menuitem"
                          class="menu-row"
                          onClick={() => {
                            setFileFilterQuery("");
                            if (selectedFile()) void selectChangedFile(selectedFile());
                          }}
                        >
                          <span class="menu-row-label">Show all changed files</span>
                        </button>
                      </Show>
                      <For each={git()!.changed} keyed={(c) => c.path}>
                        {(ch) => {
                          const isRev = () => Boolean(reviewedFiles()[ch().path]);
                          return (
                            <div style="display:flex;align-items:center;gap:4px;padding:0 4px;">
                              <button
                                type="button"
                                class={`diff-rev-check ${isRev() ? "checked" : ""}`}
                                title={isRev() ? "Unmark reviewed" : "Mark reviewed"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleReviewedFile(ch().path);
                                }}
                              >
                                {isRev() ? "✓" : ""}
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                class={`menu-row ${selectedFile() === ch().path ? "active" : ""}`}
                                style="flex:1;min-width:0;"
                                onClick={() => {
                                  void selectChangedFile(ch().path);
                                  setViewMenuOpen(false);
                                }}
                              >
                                <span class="diff-stat-code">{ch().status || "M"}</span>
                                <span class="menu-row-label" title={ch().path}>
                                  {ch().path}
                                </span>
                              </button>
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
        </Show>
      </div>

      {/* Inline error banner (FS-3) */}
      <Show when={paneError()}>
        <div
          role="alert"
          style="display:flex;align-items:center;gap:8px;padding:6px 12px;border-bottom:1px solid rgba(251,113,133,0.35);background:rgba(251,113,133,0.1);color:var(--err);font-size:12px;"
        >
          <span style="flex:1;">{paneError()}</span>
          <button
            type="button"
            class="mini-btn"
            aria-label="Dismiss error"
            onClick={() => setPaneError("")}
          >
            Dismiss
          </button>
        </div>
      </Show>

      {/* Inline Searchable Branch Switcher (Local + Remote) & Stash Drawer */}
      <Show when={branchesOpen() && !props.overviewMode}>
        <div class="ship-drawer branch-drawer">
          <div class="ship-drawer-head">
            <div class="ship-head-left">
              <strong>Branches &amp; Stash</strong>
              <Show when={syncStatus()?.branch || branchesData()?.current}>
                <span class="tp-tag">{syncStatus()?.branch || branchesData()!.current}</span>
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
            <div style="position:relative;flex:1;display:flex;align-items:center;">
              <span style="position:absolute;left:8px;opacity:0.55;pointer-events:none;display:inline-flex;">
                <IconSearch size={12} />
              </span>
              <input
                class="settings-path-input slim"
                style="padding-left:26px;width:100%;"
                type="text"
                placeholder="Search local & remote branches…"
                value={branchSearch()}
                onInput={(e) => setBranchSearch(e.currentTarget.value)}
              />
            </div>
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
          <Show when={filteredLocalBranches().length > 0}>
            <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-dim);margin-top:2px;">
              Local ({filteredLocalBranches().length})
            </div>
            <div class="branch-chips-row">
              <For each={filteredLocalBranches().slice(0, 24)} keyed={(b) => b.name}>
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
          <Show when={filteredRemoteBranches().length > 0}>
            <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-dim);margin-top:4px;">
              Remote ({filteredRemoteBranches().length})
            </div>
            <div class="branch-chips-row">
              <For each={filteredRemoteBranches().slice(0, 20)} keyed={(rb) => rb}>
                {(rb) => (
                  <button
                    type="button"
                    class="mini-btn branch-chip"
                    style="opacity:0.85;"
                    disabled={branchBusy()}
                    title={`Switch / track remote branch ${rb()}`}
                    onClick={() => {
                      const localName = rb().replace(/^origin\//, "");
                      void runBranchAction("switch", localName);
                    }}
                  >
                    {rb()}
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
              <Show when={shipStatus()?.pr_number && safeHttpUrl(shipStatus()!.pr_url)}>
                <a
                  class="conn-badge ok ship-pr-link"
                  href={safeHttpUrl(shipStatus()!.pr_url)!}
                  target="_blank"
                  rel="noopener noreferrer"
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
                  shipStatus()?.vcs_kind === "jj" ? "Describe jj change…" : "Commit message…"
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
                <Show when={safeHttpUrl(f().url)}>
                  <a href={safeHttpUrl(f().url)!} target="_blank" rel="noopener noreferrer">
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
              {jjLoading() ? "Loading jj status…" : "Not a Jujutsu (.jj) repository."}
            </div>
          }
        >
          <div class="diff-body">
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
              wrapLines={wrapLines()}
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

      {/* Tab 1: Local Git Diff + Sync Bar + Diff Toolbar + File Tree + Syntax-Highlighted Diff */}
      <Show when={tab() === "diff"}>
        <Show
          when={git()?.is_repo}
          fallback={
            <div class="files-empty">
              {gitLoading() ? "Loading git status…" : "Not a Git repository."}
            </div>
          }
        >
          <div class="diff-body">
            {/* Default Branch Push Guardrail */}
            <Show when={pushDefaultGuardOpen()}>
              <div
                style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:7px 10px;border-bottom:1px solid rgba(251,191,36,0.35);background:rgba(251,191,36,0.08);font-size:11.5px;"
              >
                <IconAlertTriangle size={13} />
                <strong>
                  Commit &amp; push to default branch ({syncStatus()?.branch || "main"})?
                </strong>
                <input
                  class="settings-path-input slim"
                  style="width:170px;"
                  type="text"
                  placeholder="New feature branch…"
                  value={pushFeatureBranch()}
                  onInput={(e) => setPushFeatureBranch(e.currentTarget.value)}
                />
                <button
                  type="button"
                  class="primary-btn"
                  style="height:24px;padding:0 9px;font-size:11px;"
                  disabled={!pushFeatureBranch().trim()}
                  onClick={() => proceedPushAfterDefaultGuard(pushFeatureBranch().trim())}
                >
                  Create branch &amp; Push
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => proceedPushAfterDefaultGuard("")}
                >
                  Push to {syncStatus()?.branch || "main"} anyway
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => setPushDefaultGuardOpen(false)}
                >
                  Cancel
                </button>
              </div>
            </Show>

            {/* Pre-push Hook Trust Confirmation */}
            <Show when={pushHookGuardOpen()}>
              <div
                style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:7px 10px;border-bottom:1px solid rgba(125,211,252,0.35);background:rgba(125,211,252,0.08);font-size:11.5px;"
              >
                <IconAlertTriangle size={13} />
                <span>
                  Executable <code>pre-push</code> git hook detected in this repo. Trust &amp; run it?
                </span>
                <button
                  type="button"
                  class="primary-btn"
                  style="height:24px;padding:0 9px;font-size:11px;"
                  onClick={() =>
                    void executeSyncAction("push", {
                      new_branch: pendingPushNewBranch(),
                      approve_hooks: true,
                    })
                  }
                >
                  Run hook &amp; Push
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() =>
                    void executeSyncAction("push", {
                      new_branch: pendingPushNewBranch(),
                      approve_hooks: false,
                    })
                  }
                >
                  Skip hook (--no-verify)
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => setPushHookGuardOpen(false)}
                >
                  Cancel
                </button>
              </div>
            </Show>

            <Show when={syncFeedback()}>
              {(fb) => (
                <div
                  class={`ship-feedback ${fb().ok ? "ok" : "err"}`}
                  style="margin:0;border-radius:0;padding:5px 10px;display:flex;align-items:center;gap:8px;"
                >
                  <span style="flex:1;white-space:pre-wrap;font-size:11px;">{fb().text}</span>
                  <button type="button" class="icon-btn" onClick={() => setSyncFeedback(null)}>
                    ×
                  </button>
                </div>
              )}
            </Show>

            {/* Single-file focus action bar (only shown when filtered to a specific changed file) */}
            <Show when={diffScope() === "uncommitted" && selectedFile()}>
              {(sf) => (
                <div class="diff-file-act-bar">
                  <span class="diff-file-act-name">{sf()}</span>
                  <button
                    type="button"
                    class="mini-btn"
                    title="Show all changed files"
                    onClick={() => void selectChangedFile(sf())}
                  >
                    All files
                  </button>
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

            {/* Main Diff Split: Collapsible File Tree + Per-File Collapsible Syntax-Highlighted Cards */}
            <Show
              when={!scopedDiffLoading()}
              fallback={<div class="files-empty">Loading diff…</div>}
            >
              <div style="display:flex;flex:1;min-height:0;overflow:hidden;">
                {/* Collapsible File Tree Sidebar */}
                <Show when={showFileTree() && visibleDiffChunks().length > 1}>
                  <aside
                    class="diff-file-tree"
                    style="width:210px;flex-shrink:0;border-right:1px solid var(--border);overflow:auto;padding:6px;background:var(--surface);font-size:11.5px;display:flex;flex-direction:column;gap:6px;"
                  >
                    <For each={fileTreeGroups()}>
                      {(grp) => (
                        <div>
                          <div
                            style="display:flex;align-items:center;gap:4px;font-size:10.5px;color:var(--text-dim);padding:2px 4px;font-family:var(--mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                            title={grp.dir}
                          >
                            <IconFolder size={11} />
                            <span>{grp.dir}</span>
                          </div>
                          <For each={grp.files}>
                            {(f) => {
                              const base = () => f.file.split("/").pop() || f.file;
                              const isRev = () => Boolean(reviewedFiles()[f.file]);
                              const isCollapsed = () => isChunkCollapsed(f);
                              return (
                                <button
                                  type="button"
                                  class={`mini-btn ${selectedFile() === f.file ? "active-pill" : ""}`}
                                  style={`width:100%;justify-content:space-between;text-align:left;padding:3px 6px;margin-top:2px;font-family:var(--mono);font-size:11px;opacity:${isRev() ? 0.6 : 1};`}
                                  title={f.file}
                                  onClick={() => {
                                    if (isCollapsed()) toggleCollapseFile(f);
                                    jumpToDiffFile(f.file);
                                  }}
                                >
                                  <span style="display:inline-flex;align-items:center;gap:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                    <IconFileCode size={11} />
                                    <span style="overflow:hidden;text-overflow:ellipsis;">{base()}</span>
                                  </span>
                                  <span style="flex-shrink:0;font-size:10px;display:inline-flex;gap:3px;">
                                    <span style="color:#86efac;">+{f.additions}</span>
                                    <span style="color:#fda4af;">-{f.deletions}</span>
                                  </span>
                                </button>
                              );
                            }}
                          </For>
                        </div>
                      )}
                    </For>
                  </aside>
                </Show>

                {/* File Diff Cards Container */}
                <div
                  ref={attachDiffCardsScrollEl}
                  style="flex:1;min-width:0;overflow:auto;display:flex;flex-direction:column;"
                  onScroll={(e) => handleDiffCardsScroll(e.currentTarget)}
                >
                  <Show
                    when={visibleDiffChunks().length > 0}
                    fallback={
                      <UnifiedDiffView
                        diff={activeDiffText()}
                        fileHint={selectedFile()}
                        mode={diffMode()}
                        wrapLines={wrapLines()}
                        auditFindings={auditRes()?.findings}
                        onCommentLine={handleLineComment}
                        onQueueComment={handleQueueComment}
                        onHunkAction={
                          diffScope() === "uncommitted"
                            ? (patch, action) => void runHunkAction(patch, action)
                            : undefined
                        }
                      />
                    }
                  >
                    <Show when={diffCardsRange().topPad > 0}>
                      <div
                        style={{
                          height: `${diffCardsRange().topPad}px`,
                          "flex-shrink": "0",
                          "pointer-events": "none",
                        }}
                        aria-hidden="true"
                      />
                    </Show>
                    <For each={windowedDiffChunks()} keyed={(c) => c.file}>
                      {(chunk) => {
                        const isCollapsed = () => isChunkCollapsed(chunk());
                        const isRev = () => Boolean(reviewedFiles()[chunk().file]);
                        return (
                          <div
                            id={cardDomId(chunk().file)}
                            class="pr-file-card"
                            style="margin:6px 8px;border:1px solid var(--border);border-radius:8px;overflow:hidden;flex-shrink:0;content-visibility:auto;contain-intrinsic-size:auto 240px;"
                          >
                            <div
                              class="pr-file-head"
                              style="display:flex;align-items:center;gap:6px;padding:6px 10px;background:var(--surface);border-bottom:1px solid var(--border);font-size:11.5px;flex-wrap:wrap;"
                            >
                              <button
                                type="button"
                                class="icon-btn"
                                style="width:20px;height:20px;font-size:10px;"
                                title={isCollapsed() ? "Expand file" : "Collapse file"}
                                aria-label={isCollapsed() ? `Expand ${chunk().file}` : `Collapse ${chunk().file}`}
                                onClick={() => toggleCollapseFile(chunk())}
                              >
                                {isCollapsed() ? "▸" : "▾"}
                              </button>
                              <span
                                class="pr-file-name"
                                role="button"
                                tabindex={0}
                                style="font-family:var(--mono);font-size:11.5px;font-weight:500;cursor:pointer;"
                                onClick={() => toggleCollapseFile(chunk())}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    toggleCollapseFile(chunk());
                                  }
                                }}
                              >
                                {chunk().file}
                              </span>
                              <PrDiffStat additions={chunk().additions} deletions={chunk().deletions} />
                              <Show when={chunk().isTest}>
                                <span class="tp-tag">test</span>
                              </Show>
                              <Show when={chunk().isGenerated}>
                                <span class="tp-tag">generated</span>
                              </Show>
                              <span class="spacer" />
                              <button
                                type="button"
                                class={`mini-btn ${fileCommentOpen() === chunk().file ? "active-pill" : ""}`}
                                title="Add file-level review comment"
                                onClick={() => {
                                  if (fileCommentOpen() === chunk().file) {
                                    setFileCommentOpen(null);
                                  } else {
                                    setFileCommentOpen(chunk().file);
                                    setFileCommentNote("");
                                  }
                                }}
                              >
                                File comment
                              </button>
                              <button
                                type="button"
                                class="mini-btn"
                                style="display:inline-flex;align-items:center;gap:3px;"
                                title="Copy relative file path"
                                onClick={() => copyFilePath(chunk().file)}
                              >
                                <Show when={copiedPath() === chunk().file} fallback={<IconCopy size={11} />}>
                                  <IconCheck size={11} />
                                </Show>
                                <span>{copiedPath() === chunk().file ? "Copied" : "Copy path"}</span>
                              </button>
                              <button
                                type="button"
                                class="mini-btn"
                                title={`Open ${chunk().file} in external editor`}
                                onClick={() => openFileInEditor(chunk().file)}
                              >
                                Open in Editor ↗
                              </button>
                              <label class="pr-viewed-check" style="margin-left:2px;">
                                <input
                                  type="checkbox"
                                  checked={isRev()}
                                  onChange={() => toggleReviewedFile(chunk().file)}
                                />
                                <span>Reviewed</span>
                              </label>
                            </div>

                            {/* Inline File-Level Comment Form */}
                            <Show when={fileCommentOpen() === chunk().file}>
                              <DiffInlineCommentForm
                                value={fileCommentNote()}
                                placeholder={`File-level review note for ${chunk().file}…`}
                                onInput={setFileCommentNote}
                                onCancel={() => setFileCommentOpen(null)}
                                onQueue={() => submitFileComment(chunk().file, false)}
                                onSendNow={() => submitFileComment(chunk().file, true)}
                              />
                            </Show>

                            <Show
                              when={!isCollapsed()}
                              fallback={
                                <Show when={isAutoCollapsedChunk(chunk()) && !collapsedFiles().has(chunk().file)}>
                                  <AutoCollapsedDiffNotice
                                    chunk={chunk()}
                                    onExpand={() => toggleCollapseFile(chunk())}
                                  />
                                </Show>
                              }
                            >
                              <UnifiedDiffView
                                diff={chunk().diff}
                                fileHint={chunk().file}
                                mode={diffMode()}
                                wrapLines={wrapLines()}
                                auditFindings={auditRes()?.findings}
                                onCommentLine={handleLineComment}
                                onQueueComment={handleQueueComment}
                                onHunkAction={
                                  diffScope() === "uncommitted"
                                    ? (patch, action) => void runHunkAction(patch, action)
                                    : undefined
                                }
                              />
                            </Show>
                          </div>
                        );
                      }}
                    </For>
                    <Show when={diffCardsRange().bottomPad > 0}>
                      <div
                        style={{
                          height: `${diffCardsRange().bottomPad}px`,
                          "flex-shrink": "0",
                          "pointer-events": "none",
                        }}
                        aria-hidden="true"
                      />
                    </Show>
                  </Show>
                </div>
              </div>
            </Show>

            <Show when={(git()?.commits.length ?? 0) > 0}>
              <div class="commits-strip">
                <div class="commits-label">Recent Commits</div>
                <For each={git()!.commits.slice(0, 5)} keyed={(c) => c.hash}>
                  {(c) => (
                    <div
                      class="commit-row"
                      role="button"
                      tabindex={0}
                      style="cursor:pointer;"
                      title="Click to inspect this commit's diff"
                      onClick={() => {
                        setDiffScope("commits");
                        setSelectedCommitSha(c().hash);
                        void loadCommitsList();
                        void loadScopedDiff("commits", c().hash, ignoreWs());
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setDiffScope("commits");
                          setSelectedCommitSha(c().hash);
                          void loadCommitsList();
                          void loadScopedDiff("commits", c().hash, ignoreWs());
                        }
                      }}
                    >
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

      {/* Tab 2: Turn Checkpoint Diff Scrubber */}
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
                  wrapLines={wrapLines()}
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
            <span class="radar-head-title">File Conflict Radar &amp; Worktree Merge Queue</span>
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
                  {radar()!.overlaps.length} Overlapping{" "}
                  {radar()!.overlaps.length === 1 ? "File" : "Files"} Across Active Worktrees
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
                              <span>
                                {ov().branches[idx()] || rid()} · {ov().titles[idx()] || "thread"}
                              </span>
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
                  No isolated worktree threads active in this workspace. Launch a Race Arena run or
                  delegate with worktree isolation to see live overlap detection and 1-click Verify
                  &amp; Merge here.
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
