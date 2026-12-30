import { For, Loading, Show, createEffect, createMemo, createSignal, lazy, onCleanup } from "solid-js";
import { Portal } from "@solidjs/web";
import { marked } from "marked";
import DOMPurify from "dompurify";
import {
  api,
  fetchAuthorizedBlobUrl,
  getApiTarget,
  needsAuthorizedFetch,
  onApiTargetChange,
  resolveAssetUrl,
} from "./api";
import { safeExternalOpenUrl, safeHttpUrl, safeImageUrl } from "./urlSafety";
import {
  IconCheck,
  IconChevronsDownUp,
  IconChevronsUpDown,
  IconCode,
  IconCopy,
  IconEye,
  IconFocus,
  IconPlay,
  IconTerminal,
  IconWrapText,
} from "./icons";
import { InlinePrCard, type PrReference, openInExternalBrowser, parsePrUrl, prCacheKey } from "./PrCard";
import { patchStreamingDom, proseRawNeedsDomPass, stabilizeStreamingMarkdown } from "./streamingMarkdown";
import type { LabRunResponse } from "./types";

const HtmlRenderCard = lazy(() => import("./HtmlRenderCard"), { export: "HtmlRenderCard" });
const PromptInputCard = lazy(() => import("./PromptInputCard"), { export: "PromptInputCard" });

function looksLikePromptSpec(raw: string): boolean {
  try {
    const p = JSON.parse(raw) as Record<string, unknown>;
    if (!p || typeof p !== "object") return false;
    return (Array.isArray(p.questions) && p.questions.length > 0) || typeof p.question === "string";
  } catch {
    return false;
  }
}

function hasMathSyntax(md: string): boolean {
  return md.includes("$") || md.includes("\\(") || md.includes("\\[");
}

function decodeHtmlEntities(raw: string): string {
  if (!raw || !raw.includes("&")) return raw;
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
}

type KatexApi = typeof import("katex").default;
let katexLoader: Promise<KatexApi> | null = null;
let cachedKatex: KatexApi | null = null;
const [katexReady, setKatexReady] = createSignal(false);
function ensureKatexLoaded(): void {
  if (cachedKatex || katexLoader) return;
  katexLoader = Promise.all([
    import("katex"),
    import("katex/dist/katex.min.css"),
  ])
    .then(([mod]) => {
      cachedKatex = mod.default;
      proseHtmlCache.clear();
      setKatexReady(true);
      return mod.default;
    })
    .catch((err) => {
      katexLoader = null;
      throw err;
    });
}

let hlLoader: Promise<typeof import("./highlighter")> | null = null;
let cachedHl: (typeof import("./highlighter")) | null = null;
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

const SHELL_LANGS = new Set(["sh", "bash", "zsh", "shell", "fish", "console"]);

const RUNNABLE_LANG_MAP: Record<string, string> = {
  dyn: "dyn",
  dcf: "dcf",
  ts: "ts",
  typescript: "ts",
  js: "ts",
  javascript: "ts",
  py: "python",
  python: "python",
  rs: "rust",
  rust: "rust",
  go: "go",
  golang: "go",
  c: "c",
  zig: "zig",
  lua: "lua",
  sh: "bash",
  bash: "bash",
  shell: "bash",
};

marked.setOptions({
  gfm: true,
  breaks: true,
});

type Segment =
  | { kind: "markdown"; text: string }
  | { kind: "code"; lang: string; text: string; closed: boolean };

const MAX_SEGMENTS_CACHE = 400;
const segmentsCache = new Map<string, Segment[]>();

/**
 * Splits text into markdown prose segments and fenced code/diagram blocks so
 * Mermaid diagrams, SVG previews, and syntax-highlighted code blocks can mount
 * as reactive Solid components without clobbering state during live streaming.
 */
function splitSegments(source: string, skipCache = false): Segment[] {
  const cached = segmentsCache.get(source);
  if (cached) {
    segmentsCache.delete(source);
    segmentsCache.set(source, cached);
    return cached;
  }
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const out: Segment[] = [];
  let prose: string[] = [];
  let i = 0;

  const flushProse = () => {
    if (prose.length === 0) return;
    // Split completed top-level paragraphs on blank lines so during live streaming
    // every finished paragraph hits proseHtmlCache in O(1) while only the final
    // growing paragraph re-parses (eliminates O(N^2) marked + DOMPurify work).
    let chunk: string[] = [];
    let inMathBlock = false;
    const emitChunk = () => {
      const joined = chunk.join("\n").trim();
      if (joined.length > 0) {
        out.push({ kind: "markdown", text: joined });
      }
      chunk = [];
    };
    for (let j = 0; j < prose.length; j++) {
      const line = prose[j];
      const trimmed = line.trim();
      if (trimmed.startsWith("$$")) {
        // Toggle math block if $$ opens/closes on its own line (not single-line $$...$$)
        const endsWithDouble = trimmed.length > 2 && trimmed.endsWith("$$");
        if (!endsWithDouble) {
          inMathBlock = !inMathBlock;
        }
      }
      if (!inMathBlock && trimmed.length === 0) {
        // Keep loose lists/indented continuations inside the same markdown block
        let k = j + 1;
        while (k < prose.length && prose[k].trim().length === 0) k++;
        const nextLine = k < prose.length ? prose[k] : "";
        const continuesList = /^(\s*(?:[-*+]|\d+\.)\s|\s{2,})/.test(nextLine);
        if (!continuesList && chunk.length > 0) {
          emitChunk();
          j = k - 1;
          continue;
        }
      }
      chunk.push(line);
    }
    emitChunk();
    prose = [];
  };

  while (i < lines.length) {
    const openMatch = lines[i].match(/^(\s*)(`{3,}|~{3,})\s*([^\s`]*)\s*$/);
    if (openMatch) {
      flushProse();
      const fenceChar = openMatch[2][0];
      const fenceLen = openMatch[2].length;
      const lang = (openMatch[3] || "").toLowerCase();
      const codeLines: string[] = [];
      let closed = false;
      i += 1;
      while (i < lines.length) {
        const closeMatch = lines[i].match(/^\s*(`{3,}|~{3,})\s*$/);
        if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      out.push({ kind: "code", lang, text: codeLines.join("\n"), closed });
      continue;
    }
    prose.push(lines[i]);
    i += 1;
  }
  flushProse();
  // Only cache reasonably sized completed/reusable sources so fast streaming doesn't churn the LRU
  if (!skipCache && source.length <= 24576) {
    if (segmentsCache.size >= MAX_SEGMENTS_CACHE) {
      const oldest = segmentsCache.keys().next().value;
      if (oldest !== undefined) segmentsCache.delete(oldest);
    }
    segmentsCache.set(source, out);
  }
  return out;
}

const FILE_REF_RE =
  /^([A-Za-z0-9_./-]+\.(?:dyn|dcf|tsx?|jsx?|css|scss|html|json|md|py|rs|go|c|cc|cpp|h|hpp|zig|lua|sh|bash|sql|toml|ya?ml|txt|env|lock))(?::(\d+)(?:-\d+)?)?$/;

const VIDEO_EXT_RE = /\.(?:mp4|webm|mov)(?:[?#][^\s"<>]*)?$/i;
const AUDIO_EXT_RE = /\.(?:mp3|wav|ogg|m4a)(?:[?#][^\s"<>]*)?$/i;

function isAllowedMediaHref(href: string): boolean {
  const h = href.trim();
  return (
    /^https?:\/\//i.test(h) ||
    h.startsWith("/api/uploads/") ||
    h.startsWith("/api/files/raw")
  );
}

/** Parses a markdown link href pointing to a subagent/thread (t3://thread/..., duet://thread/..., conversation://..., thread:..., or Duet /?run=<id>&turn=<stepId>). */
function parseThreadRefHref(rawHref: string): string | null {
  const href = rawHref.trim();
  if (!href) return null;
  const m = href.match(
    /^(?:t3(?:code)?:\/\/thread\/|duet:\/\/(?:thread|run)\/|conversation:\/\/|thread:|subagent:)([^\s?#]+)/i,
  );
  if (m && m[1]) {
    try {
      return decodeURIComponent(m[1]).trim() || null;
    } catch {
      return m[1].trim() || null;
    }
  }
  // Recognize copied Duet deep-links like http://127.0.0.1:4321/?run=run-...&turn=steer_... or /?run=...
  if (href.includes("run=")) {
    try {
      const origin = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:4321";
      const u = new URL(href, origin);
      const isLocalOrigin =
        u.origin === origin ||
        u.hostname === "127.0.0.1" ||
        u.hostname === "localhost" ||
        u.hostname === "[::1]";
      const runId = (u.searchParams.get("run") || "").trim();
      const turnId = (u.searchParams.get("turn") || "").trim();
      if (isLocalOrigin && runId) {
        return turnId ? `${runId}#${turnId}` : runId;
      }
    } catch {
      // ignore malformed URL
    }
  }
  return null;
}

/** Parses a markdown link href pointing to a local file (file://, /abs/path, or rel/file.ext) into { path, line }. */
function parseLocalFileHref(rawHref: string): { path: string; line: string } | null {
  const href = rawHref.trim();
  if (!href) return null;
  if (/^(?:https?|mailto|tel|data|javascript|blob):/i.test(href)) return null;
  if (href.startsWith("#") || /^\/[\\/]/.test(href) || href.startsWith("/api/")) return null;

  let decoded = href;
  try {
    decoded = decodeURIComponent(href);
  } catch {
    // Keep raw href if malformed percent-encoding
  }

  let isFileScheme = false;
  if (/^file:\/\//i.test(decoded)) {
    isFileScheme = true;
    decoded = decoded.replace(/^file:\/\//i, "");
    // Handle file://localhost/path
    if (decoded.startsWith("localhost/")) decoded = decoded.slice("localhost".length);
  }

  let line = "";
  const hashLine = decoded.match(/#L(\d+)(?:-L?\d+)?$/i);
  if (hashLine) {
    line = hashLine[1];
    decoded = decoded.slice(0, -hashLine[0].length);
  } else {
    const hashIdx = decoded.indexOf("#");
    if (hashIdx >= 0) decoded = decoded.slice(0, hashIdx);
  }

  const colonLine = decoded.match(/:(\d+)(?:-\d+)?(?::\d+)?$/);
  if (colonLine) {
    if (!line) line = colonLine[1];
    decoded = decoded.slice(0, -colonLine[0].length);
  }

  if (!decoded) return null;
  if (isFileScheme || decoded.startsWith("/")) {
    return { path: decoded, line };
  }
  if (FILE_REF_RE.test(decoded)) {
    return { path: decoded, line };
  }
  return null;
}

function readMarkdownPrefs(): { renderMath: boolean; codeWrapDefault: boolean; codeFoldLines: number } {
  try {
    if (typeof localStorage === "undefined") {
      return { renderMath: true, codeWrapDefault: false, codeFoldLines: 44 };
    }
    const rawApp = localStorage.getItem("duet.appearance.v1");
    if (rawApp) {
      const parsed = JSON.parse(rawApp) as {
        renderMath?: unknown;
        codeWrapDefault?: unknown;
        codeFoldLines?: unknown;
      };
      const renderMath =
        typeof parsed.renderMath === "boolean"
          ? parsed.renderMath
          : localStorage.getItem("duet.renderMath") !== "false";
      const codeWrapDefault = typeof parsed.codeWrapDefault === "boolean" ? parsed.codeWrapDefault : false;
      const codeFoldLines =
        typeof parsed.codeFoldLines === "number" && Number.isFinite(parsed.codeFoldLines)
          ? Math.max(0, Math.min(500, Math.round(parsed.codeFoldLines)))
          : 44;
      return { renderMath, codeWrapDefault, codeFoldLines };
    }
    return {
      renderMath: localStorage.getItem("duet.renderMath") !== "false",
      codeWrapDefault: false,
      codeFoldLines: 44,
    };
  } catch {
    return { renderMath: true, codeWrapDefault: false, codeFoldLines: 44 };
  }
}

const initialMdPrefs = readMarkdownPrefs();
const [mathEnabledSignal, setMathEnabledSignal] = createSignal<boolean>(initialMdPrefs.renderMath);
const [codeWrapDefaultSignal, setCodeWrapDefaultSignal] = createSignal<boolean>(
  initialMdPrefs.codeWrapDefault,
);
const [codeFoldLinesSignal, setCodeFoldLinesSignal] = createSignal<number>(
  initialMdPrefs.codeFoldLines,
);
let mathPrefListenerAttached = false;

function ensureMathPrefListener(): void {
  if (mathPrefListenerAttached || typeof window === "undefined") return;
  mathPrefListenerAttached = true;
  const syncAll = (detail?: {
    renderMath?: boolean;
    codeWrapDefault?: boolean;
    codeFoldLines?: number;
  }) => {
    const fallback = readMarkdownPrefs();
    setMathEnabledSignal(
      detail && typeof detail.renderMath === "boolean" ? detail.renderMath : fallback.renderMath,
    );
    setCodeWrapDefaultSignal(
      detail && typeof detail.codeWrapDefault === "boolean"
        ? detail.codeWrapDefault
        : fallback.codeWrapDefault,
    );
    setCodeFoldLinesSignal(
      detail && typeof detail.codeFoldLines === "number" && Number.isFinite(detail.codeFoldLines)
        ? Math.max(0, Math.min(500, Math.round(detail.codeFoldLines)))
        : fallback.codeFoldLines,
    );
  };
  window.addEventListener("duet:appearance-change", (e: Event) => {
    syncAll(
      (e as CustomEvent<{ renderMath?: boolean; codeWrapDefault?: boolean; codeFoldLines?: number }>)
        .detail,
    );
  });
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === "duet.appearance.v1" || e.key === "duet.renderMath") {
      syncAll();
    }
  });
}

function isMathEnabled(): boolean {
  ensureMathPrefListener();
  return mathEnabledSignal();
}

function shieldInlineCodeSpans(md: string): { text: string; codeSpans: string[] } {
  const codeSpans: string[] = [];
  if (!md.includes("`")) return { text: md, codeSpans };
  let out = "";
  let i = 0;
  const len = md.length;
  while (i < len) {
    if (md[i] !== "`") {
      const next = md.indexOf("`", i);
      if (next === -1) {
        out += md.slice(i);
        break;
      }
      out += md.slice(i, next);
      i = next;
      continue;
    }
    let tickEnd = i;
    while (tickEnd < len && md[tickEnd] === "`") tickEnd++;
    const ticks = md.slice(i, tickEnd);
    let searchFrom = tickEnd;
    let foundClose = -1;
    while (searchFrom < len) {
      const cand = md.indexOf(ticks, searchFrom);
      if (cand === -1) break;
      const beforeOk = cand === tickEnd || md[cand - 1] !== "`";
      const afterPos = cand + ticks.length;
      const afterOk = afterPos >= len || md[afterPos] !== "`";
      if (beforeOk && afterOk) {
        foundClose = afterPos;
        break;
      }
      searchFrom = cand + 1;
    }
    if (foundClose !== -1) {
      const idx = codeSpans.length;
      codeSpans.push(md.slice(i, foundClose));
      out += `DUETCODESPAN${idx}END`;
      i = foundClose;
    } else {
      out += ticks;
      i = tickEnd;
    }
  }
  return { text: out, codeSpans };
}

/**
 * Extracts $$...$$ display math and $...$ inline math outside of inline code spans,
 * returning tokenized markdown plus a map of placeholder -> KaTeX-rendered HTML.
 */
function extractMathTokens(md: string): { text: string; tokens: Map<string, string>; pending: boolean } {
  const tokens = new Map<string, string>();
  if (!hasMathSyntax(md) || !isMathEnabled()) {
    return { text: md, tokens, pending: false };
  }
  if (!cachedKatex) {
    ensureKatexLoaded();
    return { text: md, tokens, pending: true };
  }
  const katex = cachedKatex;

  // First protect inline code spans (`...`, ``...``, etc.) in linear time so $ inside code is never touched
  const { text: shielded, codeSpans } = shieldInlineCodeSpans(md);

  let seq = 0;
  const putMath = (expr: string, displayMode: boolean, fallbackRaw: string): string => {
    const cleaned = expr.trim();
    if (!cleaned) return fallbackRaw;
    try {
      const rendered = katex.renderToString(cleaned, {
        displayMode,
        throwOnError: false,
        strict: "ignore",
        trust: false,
        maxExpand: 200,
      });
      const key = `DUETMATHTOKEN${seq++}END`;
      const wrapped = displayMode
        ? `<div class="md-math-block" style="overflow-x:auto;margin:10px 0;text-align:center;">${rendered}</div>`
        : `<span class="md-math-inline">${rendered}</span>`;
      tokens.set(key, wrapped);
      return key;
    } catch {
      return fallbackRaw;
    }
  };

  // 1. Display math: $$...$$ and \[...\] (allows newlines)
  let out = shielded.replace(/(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g, (full, expr: string) =>
    putMath(expr, true, full),
  );
  out = out.replace(/(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]/g, (full, expr: string) =>
    putMath(expr, true, full),
  );

  // 2. Inline math: $...$ and \(...\) (single line, avoids plain currency like $5 and $10)
  out = out.replace(
    /(?<![\\$])\$(?!\s)([^$\n]+?)(?<!\s)(?<!\\)\$(?!\d)/g,
    (full, expr: string) => {
      // Avoid accidental matches like "$5 to $10" where the inside starts with digits and has plain prose
      if (/^\d[\d,.\s]*(?:to|and|or|-|–)\s*$/i.test(expr)) return full;
      return putMath(expr, false, full);
    },
  );
  out = out.replace(/(?<!\\)\\\(([^\n]+?)(?<!\\)\\\)/g, (full, expr: string) =>
    putMath(expr, false, full),
  );

  // Restore inline code spans before marked parses them
  if (codeSpans.length > 0) {
    out = out.replace(/DUETCODESPAN(\d+)END/g, (_m, i: string) => codeSpans[Number(i)] ?? "");
  }
  return { text: out, tokens, pending: false };
}

export function compareTableCells(a: string, b: string): number {
  const sa = a.trim();
  const sb = b.trim();
  if (sa === sb) return 0;
  const numRe = /^[+-]?[$€£¥]?\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:%|ms|s|kb|mb|gb|tb|px|k|m|b))?$/i;
  if (numRe.test(sa) && numRe.test(sb)) {
    const na = Number(sa.replace(/[^0-9.+-]/g, ""));
    const nb = Number(sb.replace(/[^0-9.+-]/g, ""));
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) {
      return na - nb;
    }
  }
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: "base" });
}

function buildTableToolbarHtml(colCount: number, rowCount: number): string {
  const filterHtml =
    rowCount >= 6
      ? `<input type="search" class="md-table-filter" placeholder="Filter ${rowCount} rows…" aria-label="Filter table rows" />`
      : "";
  return (
    `<div class="md-table-toolbar">` +
    `<span class="md-table-label" data-total-rows="${rowCount}" data-total-cols="${colCount}">Table · ${colCount}×${rowCount}</span>` +
    `<div class="md-table-acts">` +
    filterHtml +
    `<button type="button" class="md-table-btn md-table-expand-btn" data-table-fmt="expand" data-orig="⤢" title="Open fullscreen table viewer">⤢</button>` +
    `<button type="button" class="md-table-btn" data-table-fmt="md" data-orig="MD" title="Copy table as Markdown">MD</button>` +
    `<button type="button" class="md-table-btn" data-table-fmt="csv" data-orig="CSV" title="Copy table as CSV">CSV</button>` +
    `<button type="button" class="md-table-btn" data-table-fmt="html" data-orig="HTML" title="Copy table as HTML">HTML</button>` +
    `<button type="button" class="md-table-btn" data-table-fmt="chat" data-orig="Chat" title="Copy table as aligned plain text / Slack">Chat</button>` +
    `<button type="button" class="md-table-btn" data-table-fmt="png" data-orig="PNG" title="Copy table as PNG image">PNG</button>` +
    `</div></div>`
  );
}

function extractTableMatrix(table: HTMLTableElement): { headers: string[]; rows: string[][] } {
  const headers: string[] = [];
  const rows: string[][] = [];
  const theadRow = table.querySelector("thead tr");
  if (theadRow) {
    for (const cell of Array.from(theadRow.children)) {
      headers.push((cell.textContent || "").replace(/\s+/g, " ").trim());
    }
  }
  const bodyRows = Array.from(table.querySelectorAll("tbody tr"));
  const sourceRows = bodyRows.length > 0 ? bodyRows : Array.from(table.querySelectorAll("tr"));
  for (let i = 0; i < sourceRows.length; i++) {
    const tr = sourceRows[i];
    if (theadRow && tr === theadRow) continue;
    const cells = Array.from(tr.children).map((c) => (c.textContent || "").replace(/\s+/g, " ").trim());
    if (headers.length === 0 && i === 0) {
      headers.push(...cells);
    } else {
      rows.push(cells);
    }
  }
  return { headers, rows };
}

function tableToMarkdown(table: HTMLTableElement): string {
  const { headers, rows } = extractTableMatrix(table);
  const cols = Math.max(headers.length, ...rows.map((r) => r.length), 0);
  if (cols === 0) return "";
  const esc = (s: string) => s.replace(/\|/g, "\\|");
  const padRow = (r: string[]) =>
    `| ${Array.from({ length: cols }, (_, i) => esc(r[i] ?? "")).join(" | ")} |`;
  const lines = [
    padRow(headers),
    `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`,
    ...rows.map(padRow),
  ];
  return lines.join("\n");
}

function tableToCsv(table: HTMLTableElement): string {
  const { headers, rows } = extractTableMatrix(table);
  const esc = (s: string) =>
    /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  const all = headers.length > 0 ? [headers, ...rows] : rows;
  return all.map((r) => r.map(esc).join(",")).join("\n");
}

function tableToChat(table: HTMLTableElement): string {
  const { headers, rows } = extractTableMatrix(table);
  const all = headers.length > 0 ? [headers, ...rows] : rows;
  const cols = Math.max(...all.map((r) => r.length), 0);
  if (cols === 0) return "";
  const widths = Array.from({ length: cols }, (_, c) =>
    Math.max(3, ...all.map((r) => (r[c] ?? "").length)),
  );
  const fmtRow = (r: string[]) =>
    widths.map((w, i) => (r[i] ?? "").padEnd(w, " ")).join(" | ");
  const lines: string[] = [];
  if (headers.length > 0) {
    lines.push(fmtRow(headers));
    lines.push(widths.map((w) => "-".repeat(w)).join("-+-"));
  }
  for (const r of rows) lines.push(fmtRow(r));
  return lines.join("\n");
}

async function copyTableAsPng(table: HTMLTableElement): Promise<void> {
  const { headers, rows } = extractTableMatrix(table);
  const all = headers.length > 0 ? [headers, ...rows] : rows;
  const cols = Math.max(...all.map((r) => r.length), 0);
  if (cols === 0) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const padX = 14;
  const padY = 10;
  const rowH = 34;
  const outerPad = 16;
  const font = '13px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
  const boldFont = '600 13px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';

  const measureCanvas = document.createElement("canvas");
  const mctx = measureCanvas.getContext("2d");
  if (!mctx) return;

  const colWidths = Array.from({ length: cols }, () => 72);
  all.forEach((row, rIdx) => {
    mctx.font = rIdx === 0 && headers.length > 0 ? boldFont : font;
    for (let c = 0; c < cols; c++) {
      const txt = row[c] ?? "";
      const w = Math.ceil(mctx.measureText(txt).width) + padX * 2;
      colWidths[c] = Math.min(360, Math.max(colWidths[c], w));
    }
  });

  const totalW = colWidths.reduce((a, b) => a + b, 0) + outerPad * 2;
  const totalH = all.length * rowH + outerPad * 2;

  const canvas = document.createElement("canvas");
  canvas.width = totalW * dpr;
  canvas.height = totalH * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(dpr, dpr);

  // Dark canvas background matching Duet
  ctx.fillStyle = "#0f1012";
  ctx.fillRect(0, 0, totalW, totalH);

  let y = outerPad;
  all.forEach((row, rIdx) => {
    const isHead = rIdx === 0 && headers.length > 0;
    ctx.fillStyle = isHead ? "#1a1d24" : rIdx % 2 === 0 ? "#13151a" : "#0f1012";
    ctx.fillRect(outerPad, y, totalW - outerPad * 2, rowH);

    let x = outerPad;
    ctx.font = isHead ? boldFont : font;
    ctx.textBaseline = "middle";
    for (let c = 0; c < cols; c++) {
      const cw = colWidths[c];
      ctx.strokeStyle = "rgba(255,255,255,0.1)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, cw, rowH);

      ctx.fillStyle = isHead ? "#f0f1f4" : "#d0d4dd";
      const rawText = row[c] ?? "";
      let clipped = rawText;
      while (clipped.length > 1 && ctx.measureText(clipped).width > cw - padX * 2) {
        clipped = `${clipped.slice(0, -2)}…`;
      }
      ctx.fillText(clipped, x + padX, y + rowH / 2 + (padY - 10));
      x += cw;
    }
    y += rowH;
  });

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return;

  const ClipboardItemCtor = (window as unknown as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
  if (navigator.clipboard?.write && ClipboardItemCtor) {
    try {
      await navigator.clipboard.write([new ClipboardItemCtor({ "image/png": blob })]);
      return;
    } catch {
      // Fall through to PNG download
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "table.png";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const MAX_PROSE_CACHE = 800;
const proseHtmlCache = new Map<string, string>();
onApiTargetChange(() => {
  proseHtmlCache.clear();
});

const BARE_UPLOAD_MEDIA_RE =
  /(^|\s)(\/api\/uploads\/[A-Za-z0-9._-]+\.(?:mp4|webm|mov|mp3|wav|ogg|m4a)(?:\?[A-Za-z0-9_=&.%+-]*)?)/gi;
const UPLOAD_THUMB_IMG_RE = /^(\/api\/uploads\/[^"?]+\.(?:png|jpe?g|webp))$/i;
const SKIP_MATH_TRANSFORM_TAGS = new Set(["CODE", "PRE", "SCRIPT", "STYLE", "TEXTAREA"]);
const SKIP_TEXT_TRANSFORM_TAGS = new Set([
  "CODE",
  "PRE",
  "A",
  "VIDEO",
  "AUDIO",
  "BUTTON",
  "SCRIPT",
  "STYLE",
  "TEXTAREA",
]);

function hasSkippedAncestor(node: Node, tags: Set<string>): boolean {
  let cur: Node | null = node.parentNode;
  while (cur) {
    if (cur.nodeType === 1 && tags.has((cur as Element).tagName)) {
      return true;
    }
    cur = cur.parentNode;
  }
  return false;
}

function createMediaEmbedEl(url: string, label?: string): HTMLElement | null {
  const resolvedUrl = resolveAssetUrl(url);
  const useAuthFetch = needsAuthorizedFetch(resolvedUrl);
  if (VIDEO_EXT_RE.test(url)) {
    const wrap = document.createElement("div");
    wrap.className = "md-media-wrap";
    wrap.setAttribute("style", "margin:8px 0;");
    const video = document.createElement("video");
    video.controls = true;
    video.preload = "none";
    video.setAttribute("playsinline", "");
    if (useAuthFetch) {
      video.setAttribute("data-auth-src", resolvedUrl);
    } else {
      video.src = resolvedUrl;
    }
    video.setAttribute(
      "style",
      "max-width:100%;max-height:420px;border-radius:8px;border:1px solid var(--border);background:#000;display:block;",
    );
    wrap.appendChild(video);
    return wrap;
  }
  if (AUDIO_EXT_RE.test(url)) {
    const wrap = document.createElement("div");
    wrap.className = "md-media-wrap";
    wrap.setAttribute(
      "style",
      label && label !== url
        ? "margin:6px 0;display:flex;flex-direction:column;gap:4px;"
        : "margin:6px 0;",
    );
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.preload = "none";
    if (useAuthFetch) {
      audio.setAttribute("data-auth-src", resolvedUrl);
    } else {
      audio.src = resolvedUrl;
    }
    audio.setAttribute("style", "max-width:100%;height:34px;");
    wrap.appendChild(audio);
    if (label && label !== url) {
      const caption = document.createElement("span");
      caption.setAttribute("style", "font-size:11px;color:var(--text-muted);");
      caption.textContent = label;
      wrap.appendChild(caption);
    }
    return wrap;
  }
  return null;
}

const LOCAL_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|avif|bmp|ico)(?:[?#][^\s"<>]*)?$/i;
const DUET_UPLOAD_PATH_RE =
  /(?:^|\/)\.duet\/uploads\/([A-Za-z0-9._-]+\.(?:png|jpe?g|webp|gif|svg|avif|bmp|ico))$/i;

function rewriteLocalImageSrc(rawSrc: string, baseDir?: string): string | null {
  const s = (rawSrc || "").trim();
  if (!s) return null;
  if (/^(?:https?|data|blob|javascript|mailto):/i.test(s)) return null;
  if (s.startsWith("/api/") || /^\/[\\/]/.test(s)) return null;

  let decoded = s;
  try {
    decoded = decodeURIComponent(s);
  } catch {
    // Keep raw src if malformed percent-encoding
  }
  if (/^file:\/\//i.test(decoded)) {
    decoded = decoded.replace(/^file:\/\//i, "");
    if (decoded.startsWith("localhost/")) decoded = decoded.slice("localhost".length);
  }
  const cleanPath = decoded.split(/[?#]/)[0];
  if (!cleanPath || !LOCAL_IMAGE_EXT_RE.test(cleanPath)) return null;

  const uploadMatch = cleanPath.match(DUET_UPLOAD_PATH_RE);
  if (uploadMatch && uploadMatch[1]) {
    return `/api/uploads/${uploadMatch[1]}`;
  }
  const dir = (baseDir || "").trim();
  if (!dir) return null;
  return api.fileRawUrl(dir, cleanPath);
}

const CALLOUT_META: Record<string, { label: string; icon: string }> = {
  NOTE: { label: "Note", icon: "i" },
  TIP: { label: "Tip", icon: "✦" },
  IMPORTANT: { label: "Important", icon: "!" },
  WARNING: { label: "Warning", icon: "!" },
  CAUTION: { label: "Caution", icon: "!" },
};

function countLines(text: string): number {
  if (!text) return 0;
  let count = 1;
  let pos = 0;
  while ((pos = text.indexOf("\n", pos)) !== -1) {
    count += 1;
    pos += 1;
  }
  return count;
}

function sliceFirstLines(text: string, maxLines: number): string {
  if (maxLines <= 0 || !text) return "";
  let seen = 0;
  let pos = 0;
  while ((pos = text.indexOf("\n", pos)) !== -1) {
    seen += 1;
    if (seen >= maxLines) return text.slice(0, pos);
    pos += 1;
  }
  return text;
}

const FOLDED_CODE_PREVIEW_LINES = 44;

function renderProseHtml(
  md: string,
  linkifyFiles: boolean,
  linkifyThreads = false,
  skipCache = false,
  imageBaseDir = "",
): string {
  const mathOn = isMathEnabled();
  const hasImageSyntax = md.includes("![") || /<img\b/i.test(md);
  const dirKey = hasImageSyntax ? imageBaseDir : "";
  const key =
    (linkifyFiles ? "1" : "0") +
    (linkifyThreads ? "1" : "0") +
    (mathOn ? "1:" : "0:") +
    dirKey +
    ":" +
    md;
  const cached = proseHtmlCache.get(key);
  if (cached !== undefined) {
    proseHtmlCache.delete(key);
    proseHtmlCache.set(key, cached);
    return cached;
  }

  const { text: mdWithMathTokens, tokens: mathTokens, pending: mathPending } = mathOn
    ? extractMathTokens(md)
    : { text: md, tokens: new Map<string, string>(), pending: false };
  const effectiveSkipCache = skipCache || mathPending;

  let raw = marked.parse(mdWithMathTokens, { async: false }) as string;

  // Rewrite local/workspace/.duet/uploads/file:// image sources to Duet API endpoints BEFORE DOMPurify runs
  // (DOMPurify strips file:// schemes and unknown non-/api paths would otherwise fall through to index.html).
  if (raw.includes("<img")) {
    raw = raw.replace(
      /(<img\b[^>]*?\bsrc=")([^"]+)(")/gi,
      (full, pre: string, rawSrc: string, post: string) => {
        const decodedSrc = decodeHtmlEntities(rawSrc);
        const rewritten = rewriteLocalImageSrc(decodedSrc, imageBaseDir);
        if (!rewritten) return full;
        const escaped = rewritten.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
        return `${pre}${escaped}${post}`;
      },
    );
  }

  // Extract trusted thread/subagent and local file links as opaque tokens BEFORE DOMPurify runs
  // so DOMPurify strips ALL untrusted data-* attributes (ALLOW_DATA_ATTR: false) and cannot be spoofed.
  type TrustedLinkToken =
    | { kind: "thread"; ref: string; innerHtml: string }
    | { kind: "file"; path: string; line?: number; innerHtml: string };
  const linkTokens = new Map<string, TrustedLinkToken>();
  let linkSeq = 0;

  if (linkifyFiles || linkifyThreads) {
    raw = raw.replace(
      /<a\s+[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
      (full, rawHref: string, inner: string) => {
        const href = decodeHtmlEntities(rawHref);
        if (linkifyThreads) {
          const threadRef = parseThreadRefHref(href);
          if (threadRef) {
            const tok = `DUETLINKTOKEN${linkSeq++}END`;
            const cleanInner = inner.replace(/^<code>([\s\S]*)<\/code>$/i, "$1");
            linkTokens.set(tok, { kind: "thread", ref: threadRef, innerHtml: cleanInner });
            return tok;
          }
        }
        if (linkifyFiles && !VIDEO_EXT_RE.test(href) && !AUDIO_EXT_RE.test(href)) {
          const parsed = parseLocalFileHref(href);
          if (!parsed) return full;
          const tok = `DUETLINKTOKEN${linkSeq++}END`;
          const cleanInner = inner.replace(/^<code>([\s\S]*)<\/code>$/i, "$1");
          const lineNum = parsed.line ? Number(parsed.line) : undefined;
          linkTokens.set(tok, {
            kind: "file",
            path: parsed.path,
            line: Number.isFinite(lineNum) ? lineNum : undefined,
            innerHtml: cleanInner,
          });
          return tok;
        }
        return full;
      },
    );
  }

  const sanitizeCfg = {
    FORBID_TAGS: [
      "style",
      "form",
      "textarea",
      "select",
      "iframe",
      "object",
      "embed",
      "base",
      "meta",
      "link",
    ],
    FORBID_ATTR: ["style"],
    ALLOW_DATA_ATTR: false,
    ADD_ATTR: ["target", "rel", "type", "checked", "disabled"],
  };

  // Fast-path: when raw HTML contains no tags/tokens needing DOM post-processing,
  // sanitize directly to a string (skipping DOM fragment + TreeWalker + querySelectorAll passes).
  const needsDomPass = proseRawNeedsDomPass(raw, mathTokens.size > 0, linkTokens.size > 0);
  if (!needsDomPass) {
    const cleanHtml = DOMPurify.sanitize(raw, sanitizeCfg) as string;
    if (!effectiveSkipCache && md.length <= 24576) {
      if (proseHtmlCache.size >= MAX_PROSE_CACHE) {
        const oldest = proseHtmlCache.keys().next().value;
        if (oldest !== undefined) proseHtmlCache.delete(oldest);
      }
      proseHtmlCache.set(key, cleanHtml);
    }
    return cleanHtml;
  }

  const frag = DOMPurify.sanitize(raw, {
    ...sanitizeCfg,
    RETURN_DOM_FRAGMENT: true,
  });
  if (!frag) return "";

  const rawLower = raw.toLowerCase();
  const hasInput = rawLower.includes("<input");
  const hasAnchor = rawLower.includes("<a");
  const hasUploadUrl = raw.includes("/api/uploads/");
  let createdMedia = false;

  // Strip non-task inputs, spoofed internal UI classes, and enforce safe link attributes
  if (hasInput) {
    for (const inp of Array.from(frag.querySelectorAll("input"))) {
      if (inp.getAttribute("type") !== "checkbox" || !inp.closest("li")) {
        inp.remove();
      }
    }
  }
  if (rawLower.includes("md-")) {
    for (const el of Array.from(frag.querySelectorAll(".md-table-btn, .md-task-cb, .md-file-ref, .md-thread-ref"))) {
      el.classList.remove("md-table-btn", "md-task-cb", "md-file-ref", "md-thread-ref");
    }
  }

  // Restore trusted thread/file ref buttons post-sanitization
  if (linkTokens.size > 0) {
    const linkTextNodes: Text[] = [];
    const walker = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = walker.nextNode())) {
      const txt = n.nodeValue || "";
      if (txt.includes("DUETLINKTOKEN")) {
        linkTextNodes.push(n as Text);
      }
    }
    for (const textNode of linkTextNodes) {
      const txt = textNode.nodeValue || "";
      const repl = document.createDocumentFragment();
      let lastIdx = 0;
      const re = /DUETLINKTOKEN(\d+)END/g;
      let m: RegExpExecArray | null;
      let changed = false;
      while ((m = re.exec(txt)) !== null) {
        const entry = linkTokens.get(m[0]);
        if (!entry) continue;
        if (m.index > lastIdx) {
          repl.appendChild(document.createTextNode(txt.slice(lastIdx, m.index)));
        }
        const btn = document.createElement("button");
        btn.type = "button";
        const innerFrag = DOMPurify.sanitize(entry.innerHtml, {
          ALLOWED_TAGS: [
            "code",
            "em",
            "strong",
            "b",
            "i",
            "s",
            "del",
            "span",
            "sub",
            "sup",
            "mark",
            "kbd",
            "small",
          ],
          ALLOWED_ATTR: [],
          ALLOW_DATA_ATTR: false,
          FORBID_ATTR: ["style", "class"],
          RETURN_DOM_FRAGMENT: true,
        });
        if (entry.kind === "thread") {
          btn.className = "md-thread-ref";
          btn.setAttribute("data-thread-ref", entry.ref);
          btn.title = "Open thread in the next chat column";
          if (innerFrag) btn.appendChild(innerFrag);
          const arrow = document.createElement("span");
          arrow.className = "md-thread-ref-arrow";
          arrow.setAttribute("aria-hidden", "true");
          arrow.textContent = "↗";
          btn.appendChild(arrow);
        } else {
          btn.className = "md-file-ref";
          btn.setAttribute("data-file-path", entry.path);
          if (entry.line) btn.setAttribute("data-file-line", String(entry.line));
          const lineSuffix = entry.line ? `:${entry.line}` : "";
          btn.title = `Open ${entry.path}${lineSuffix} in Files pane`;
          if (innerFrag) btn.appendChild(innerFrag);
        }
        repl.appendChild(btn);
        lastIdx = m.index + m[0].length;
        changed = true;
      }
      if (changed) {
        if (lastIdx < txt.length) {
          repl.appendChild(document.createTextNode(txt.slice(lastIdx)));
        }
        textNode.parentNode?.replaceChild(repl, textNode);
      }
    }
  }
  if (hasAnchor) {
    for (const anchor of Array.from(frag.querySelectorAll("a[href]"))) {
      const href = (anchor.getAttribute("href") || "").trim();
      if (/^\/[\\/]/.test(href)) {
        anchor.removeAttribute("href");
        continue;
      }
      if (href && !href.startsWith("#") && !href.startsWith("/") && !safeHttpUrl(href)) {
        anchor.removeAttribute("href");
        continue;
      }
      anchor.setAttribute("rel", "noopener noreferrer");
      if (/^https?:\/\//i.test(href)) {
        anchor.setAttribute("target", "_blank");
        anchor.setAttribute("referrerpolicy", "no-referrer");
      }
    }
  }

  // Restore trusted KaTeX-rendered math HTML (katex runs with trust: false) in prose text nodes only.
  if (mathTokens.size > 0) {
    const mathNodes: Text[] = [];
    const walker = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = walker.nextNode())) {
      const txt = n.nodeValue || "";
      if (txt.includes("DUETMATHTOKEN") && !hasSkippedAncestor(n, SKIP_MATH_TRANSFORM_TAGS)) {
        mathNodes.push(n as Text);
      }
    }
    for (const textNode of mathNodes) {
      const txt = textNode.nodeValue || "";
      const repl = document.createDocumentFragment();
      let lastIdx = 0;
      const re = /DUETMATHTOKEN(\d+)END/g;
      let m: RegExpExecArray | null;
      let changed = false;
      while ((m = re.exec(txt)) !== null) {
        const rendered = mathTokens.get(m[0]);
        if (!rendered) continue;
        if (m.index > lastIdx) {
          repl.appendChild(document.createTextNode(txt.slice(lastIdx, m.index)));
        }
        const tpl = document.createElement("template");
        tpl.innerHTML = rendered;
        repl.appendChild(tpl.content);
        lastIdx = m.index + m[0].length;
        changed = true;
      }
      if (changed) {
        if (lastIdx < txt.length) {
          repl.appendChild(document.createTextNode(txt.slice(lastIdx)));
        }
        textNode.parentNode?.replaceChild(repl, textNode);
      }
    }
  }

  // Upgrade media links (<a href="...mp4|webm|mov|mp3|wav|ogg|m4a">) into inline <video>/<audio> players
  if (hasAnchor) {
    for (const a of Array.from(frag.querySelectorAll("a[href]"))) {
      const href = (a.getAttribute("href") || "").trim();
      if (!href || href.includes("*") || !isAllowedMediaHref(href)) continue;
      const label = (a.textContent || "").trim();
      const embed = createMediaEmbedEl(href, label);
      if (embed) {
        a.replaceWith(embed);
        createdMedia = true;
      }
    }
  }

  // Also detect bare local upload media URLs in prose text nodes only (never inside <code>/<pre>/<a>/etc.)
  if (hasUploadUrl) {
    const mediaTextNodes: Text[] = [];
    {
      const walker = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT);
      let n: Node | null;
      while ((n = walker.nextNode())) {
        const txt = n.nodeValue || "";
        if (txt.includes("/api/uploads/") && !hasSkippedAncestor(n, SKIP_TEXT_TRANSFORM_TAGS)) {
          mediaTextNodes.push(n as Text);
        }
      }
    }
    for (const textNode of mediaTextNodes) {
      const txt = textNode.nodeValue || "";
      BARE_UPLOAD_MEDIA_RE.lastIndex = 0;
      const repl = document.createDocumentFragment();
      let lastIdx = 0;
      let m: RegExpExecArray | null;
      let changed = false;
      while ((m = BARE_UPLOAD_MEDIA_RE.exec(txt)) !== null) {
        const pre = m[1];
        const url = m[2];
        const embed = createMediaEmbedEl(url);
        if (!embed) continue;
        const beforeEnd = m.index + pre.length;
        if (beforeEnd > lastIdx) {
          repl.appendChild(document.createTextNode(txt.slice(lastIdx, beforeEnd)));
        }
        repl.appendChild(embed);
        lastIdx = m.index + m[0].length;
        changed = true;
        createdMedia = true;
      }
      if (changed) {
        if (lastIdx < txt.length) {
          repl.appendChild(document.createTextNode(txt.slice(lastIdx)));
        }
        textNode.parentNode?.replaceChild(repl, textNode);
      }
    }
  }

  // Make task-list checkboxes interactive (remove disabled attribute and annotate index)
  if (hasInput) {
    let taskIdx = 0;
    for (const cb of Array.from(frag.querySelectorAll('input[type="checkbox"]'))) {
      cb.removeAttribute("disabled");
      cb.classList.add("md-task-cb");
      cb.setAttribute("data-task-idx", String(taskIdx++));
      cb.setAttribute(
        "style",
        "cursor:pointer;accent-color:var(--accent);vertical-align:middle;margin-right:6px;",
      );
    }
  }

  // Transform GitHub-style alert blockquotes (> [!NOTE] / TIP / IMPORTANT / WARNING / CAUTION)
  if (rawLower.includes("<blockquote") && raw.includes("[!")) {
    for (const bq of Array.from(frag.querySelectorAll("blockquote"))) {
      const firstP = bq.firstElementChild;
      if (!firstP || firstP.tagName !== "P") continue;
      const rawFirst = firstP.innerHTML || "";
      const m = rawFirst.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<br\s*\/?>\s*|\r?\n\s*)?([\s\S]*)$/i);
      if (!m) continue;
      const kind = m[1].toUpperCase();
      const meta = CALLOUT_META[kind];
      if (!meta) continue;
      const rest = m[2] || "";
      const callout = document.createElement("div");
      callout.className = `md-callout md-callout-${kind.toLowerCase()}`;
      const head = document.createElement("div");
      head.className = "md-callout-head";
      const iconSpan = document.createElement("span");
      iconSpan.className = "md-callout-icon";
      iconSpan.textContent = meta.icon;
      const titleSpan = document.createElement("span");
      titleSpan.className = "md-callout-title";
      titleSpan.textContent = meta.label;
      head.appendChild(iconSpan);
      head.appendChild(titleSpan);
      callout.appendChild(head);
      const body = document.createElement("div");
      body.className = "md-callout-body";
      if (rest.trim()) {
        firstP.innerHTML = rest;
        body.appendChild(firstP);
      } else {
        firstP.remove();
      }
      while (bq.firstChild) {
        body.appendChild(bq.firstChild);
      }
      callout.appendChild(body);
      bq.replaceWith(callout);
    }
  }

  // Attach interactive sortable/filterable/expandable table card to every top-level rendered <table>
  if (rawLower.includes("<table")) {
    for (const table of Array.from(frag.querySelectorAll("table"))) {
      if (table.parentElement?.closest("table, .md-table-wrap")) continue;
      const headCells = Array.from(table.querySelectorAll("thead th, thead td"));
      const bodyRows = Array.from(table.querySelectorAll("tbody tr"));
      const colCount =
        headCells.length ||
        (table.querySelector("tr")?.querySelectorAll("th, td").length ?? 0);
      const rowCount = bodyRows.length;
      headCells.forEach((th, ci) => {
        th.classList.add("md-th-sortable");
        th.setAttribute("data-sort-col", String(ci));
        th.setAttribute("title", "Click to sort column");
      });
      bodyRows.forEach((tr, ri) => {
        tr.setAttribute("data-orig-idx", String(ri));
      });
      const wrap = document.createElement("div");
      wrap.className = "md-table-wrap";
      const tpl = document.createElement("template");
      tpl.innerHTML = buildTableToolbarHtml(colCount, rowCount);
      wrap.appendChild(tpl.content);
      const scroll = document.createElement("div");
      scroll.className = "md-table-scroll";
      table.replaceWith(wrap);
      scroll.appendChild(table);
      wrap.appendChild(scroll);
    }
  }

  // Serve compact WebP thumbnails (?w=800) inline to save ~10x decoded image RAM while preserving full-res on click.
  // Always strip data-full-src on any <img> that isn't a verified /api/uploads/ or /api/files/raw path.
  // When a remote bearer token is active, defer loading via data-auth-src so ProseSegment hydrates blob URLs without 401s.
  const hasImg = rawLower.includes("<img");
  const hasMediaTag = createdMedia || rawLower.includes("<video") || rawLower.includes("<audio");
  if (hasImg || hasMediaTag) {
    const activeTargetUrl = getApiTarget()?.url || "";
    const isApiMediaPath = (s: string) =>
      s.startsWith("/api/uploads/") ||
      s.startsWith("/api/files/raw") ||
      (activeTargetUrl !== "" &&
        (s.startsWith(`${activeTargetUrl}/api/uploads/`) || s.startsWith(`${activeTargetUrl}/api/files/raw`)));

    if (hasImg) {
      for (const img of Array.from(frag.querySelectorAll("img"))) {
        img.removeAttribute("data-full-src");
        img.removeAttribute("data-auth-src");
        const src = (img.getAttribute("src") || "").trim();
        if (UPLOAD_THUMB_IMG_RE.test(src)) {
          const fullResolved = resolveAssetUrl(src);
          const thumbResolved = resolveAssetUrl(`${src}?w=800`);
          img.setAttribute("data-full-src", fullResolved);
          if (needsAuthorizedFetch(thumbResolved)) {
            img.removeAttribute("src");
            img.setAttribute("data-auth-src", thumbResolved);
          } else {
            img.setAttribute("src", thumbResolved);
          }
          img.setAttribute("loading", "lazy");
          img.setAttribute("decoding", "async");
        } else if (isApiMediaPath(src)) {
          const resolved = resolveAssetUrl(src);
          const isSvgApi = /\.svg(?:[?#]|$)/i.test(resolved);
          img.setAttribute("data-full-src", resolved);
          if (needsAuthorizedFetch(resolved) || isSvgApi) {
            img.removeAttribute("src");
            img.setAttribute("data-auth-src", resolved);
          } else {
            img.setAttribute("src", resolved);
          }
          img.setAttribute("loading", "lazy");
          img.setAttribute("decoding", "async");
        }
      }
    }

    if (hasMediaTag) {
      for (const media of Array.from(frag.querySelectorAll("video[src], audio[src]"))) {
        const src = (media.getAttribute("src") || "").trim();
        if (!isApiMediaPath(src)) continue;
        const resolved = resolveAssetUrl(src);
        if (needsAuthorizedFetch(resolved)) {
          media.removeAttribute("src");
          media.setAttribute("data-auth-src", resolved);
        } else {
          media.setAttribute("src", resolved);
        }
      }
    }
  }

  if (linkifyFiles && rawLower.includes("<code")) {
    for (const code of Array.from(frag.querySelectorAll("code"))) {
      if (code.childElementCount > 0) continue;
      if (code.parentElement?.closest("pre, a, button")) continue;
      const trimmed = (code.textContent || "").trim();
      const m = trimmed.match(FILE_REF_RE);
      if (!m) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "md-file-ref";
      btn.setAttribute("data-file-path", m[1]);
      if (m[2]) btn.setAttribute("data-file-line", m[2]);
      btn.title = `Open ${m[1]}${m[2] ? `:${m[2]}` : ""} in Files pane`;
      btn.textContent = trimmed;
      code.replaceWith(btn);
    }
  }

  const container = document.createElement("div");
  container.appendChild(frag);
  const html = container.innerHTML;

  if (!effectiveSkipCache && md.length <= 24576) {
    if (proseHtmlCache.size >= MAX_PROSE_CACHE) {
      const oldest = proseHtmlCache.keys().next().value;
      if (oldest !== undefined) proseHtmlCache.delete(oldest);
    }
    proseHtmlCache.set(key, html);
  }
  return html;
}

let mermaidLoader: Promise<typeof import("mermaid").default> | null = null;
let mermaidInitSig: string | null = null;
let mermaidSeq = 0;
const MAX_MERMAID_SVG_CACHE = 64;
const mermaidSvgCache = new Map<string, string>();

function readDocThemeState(): { mode: "dark" | "light"; sig: string } {
  if (typeof document === "undefined") return { mode: "dark", sig: "dark:default" };
  const root = document.documentElement;
  const themeId = root.getAttribute("data-theme") || "default";
  const schemeAttr = root.getAttribute("data-color-scheme");
  const mode: "dark" | "light" =
    schemeAttr === "light" || themeId === "paper" || themeId === "sepia" ? "light" : "dark";
  const cs = typeof getComputedStyle === "function" ? getComputedStyle(root) : null;
  const bg = cs?.getPropertyValue("--bg").trim() || "";
  const accent = cs?.getPropertyValue("--accent").trim() || "";
  const surface = cs?.getPropertyValue("--surface").trim() || "";
  return { mode, sig: `${mode}:${themeId}:${bg}:${surface}:${accent}` };
}

const initialThemeState = readDocThemeState();
const [docThemeMode, setDocThemeMode] = createSignal<"dark" | "light">(initialThemeState.mode);
const [docThemeSig, setDocThemeSig] = createSignal<string>(initialThemeState.sig);

if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
  const syncTheme = () => {
    const next = readDocThemeState();
    if (docThemeMode() !== next.mode) setDocThemeMode(next.mode);
    if (docThemeSig() !== next.sig) setDocThemeSig(next.sig);
  };
  const themeObs = new MutationObserver(syncTheme);
  themeObs.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-color-scheme", "style"],
  });
}

/** Rejects dangerous scripting/click-href directives before passing Mermaid code to the renderer. */
function isUnsafeMermaid(code: string): string | null {
  if (/javascript\s*:/i.test(code)) return "Blocked unsafe Mermaid directive: javascript: URLs are not allowed.";
  if (/<\s*script\b/i.test(code)) return "Blocked unsafe Mermaid directive: <script> tags are not allowed.";
  if (/\bdata\s*:\s*text\/html/i.test(code)) return "Blocked unsafe Mermaid directive: data:text/html is not allowed.";
  if (/^\s*click\s+\S+[^\n]*\b(?:href|call)\b/im.test(code)) {
    return "Blocked unsafe Mermaid directive: click href/call handlers are not allowed.";
  }
  if (/\bon(?:click|load|error|mouseover|focus)\s*=/i.test(code)) {
    return "Blocked unsafe Mermaid directive: inline event handlers are not allowed.";
  }
  return null;
}

function readCssColor(varName: string, fallback: string): string {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  return val && (val.startsWith("#") || val.startsWith("rgb") || val.startsWith("hsl")) ? val : fallback;
}

function configureMermaidTheme(m: typeof import("mermaid").default, mode: "dark" | "light", sig: string) {
  if (mermaidInitSig === sig) return;
  mermaidInitSig = sig;
  const isLight = mode === "light";
  const bg = readCssColor("--code-bg", readCssColor("--bg", isLight ? "#f8f9fb" : "#0c0e13"));
  const surface = readCssColor("--surface", isLight ? "#ffffff" : "#161c28");
  const surface2 = readCssColor("--surface-2", readCssColor("--surface-elevated", isLight ? "#eef2f6" : "#1a2232"));
  const surface3 = readCssColor("--surface-elevated", isLight ? "#f1f5f9" : "#141822");
  const text = readCssColor("--text", isLight ? "#111318" : "#eceef2");
  const textSoft = readCssColor("--text-soft", isLight ? "#334155" : "#cbd5e1");
  const border = readCssColor("--border-strong", isLight ? "#94a3b8" : "#4f6b8a");
  const borderSoft = readCssColor("--border", isLight ? "#cbd5e1" : "#334155");
  const accent = readCssColor("--accent", isLight ? "#0284c7" : "#7dd3fc");
  m.initialize({
    startOnLoad: false,
    theme: "base",
    securityLevel: "strict",
    secure: [
      "secure",
      "securityLevel",
      "startOnLoad",
      "maxTextSize",
      "suppressErrorRendering",
      "themeCSS",
      "fontFamily",
      "altFontFamily",
    ],
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    themeVariables: {
      darkMode: !isLight,
      background: bg,
      primaryColor: surface2,
      primaryTextColor: text,
      primaryBorderColor: border,
      secondaryColor: surface3,
      secondaryTextColor: textSoft,
      tertiaryColor: surface,
      lineColor: accent,
      textColor: text,
      mainBkg: surface,
      nodeBorder: border,
      clusterBkg: surface3,
      clusterBorder: borderSoft,
      edgeLabelBackground: bg,
      actorBkg: surface,
      actorBorder: accent,
      actorTextColor: text,
      signalColor: textSoft,
      signalTextColor: text,
    },
  });
}

function getMermaid(mode: "dark" | "light", sig: string) {
  if (!mermaidLoader) {
    mermaidLoader = import("mermaid")
      .then((mod) => mod.default)
      .catch((err) => {
        mermaidLoader = null;
        throw err;
      });
  }
  return mermaidLoader.then((m) => {
    configureMermaidTheme(m, mode, sig);
    return m;
  });
}

function downloadSvgFile(svgHtml: string, filename = "diagram.svg") {
  const blob = new Blob([svgHtml], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function downloadSvgAsPng(svgHtml: string, filename = "diagram.png") {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgHtml, "image/svg+xml");
  const svgEl = doc.querySelector("svg");
  if (!svgEl) return;
  const vb = svgEl.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  const w = Math.max(
    320,
    Math.min(2400, vb && vb.length === 4 && vb[2] > 0 ? vb[2] : Number(svgEl.getAttribute("width")) || 900),
  );
  const h = Math.max(
    200,
    Math.min(2400, vb && vb.length === 4 && vb[3] > 0 ? vb[3] : Number(svgEl.getAttribute("height")) || 600),
  );
  svgEl.setAttribute("width", String(w));
  svgEl.setAttribute("height", String(h));
  const serialized = new XMLSerializer().serializeToString(svgEl);
  const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = readCssColor("--code-bg", readCssColor("--bg", docThemeMode() === "light" ? "#f8f9fb" : "#0c0e13"));
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob((pngBlob) => {
        if (!pngBlob) return;
        const a = document.createElement("a");
        const pngUrl = URL.createObjectURL(pngBlob);
        a.href = pngUrl;
        a.download = filename;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(pngUrl), 1500);
      }, "image/png");
    }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}

function MermaidFullscreenModal(props: { svg: string; title?: string; onClose: () => void }) {
  const [scale, setScale] = createSignal(1);
  const [offset, setOffset] = createSignal({ x: 0, y: 0 });
  const [dragging, setDragging] = createSignal(false);
  const [copiedSvg, setCopiedSvg] = createSignal(false);
  let dragStart = { x: 0, y: 0, ox: 0, oy: 0 };

  const clampScale = (s: number) => Math.max(0.25, Math.min(4, Math.round(s * 100) / 100));
  const resetView = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  createEffect(
    () => true,
    () => {
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          props.onClose();
        } else if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          setScale((s) => clampScale(s * 1.2));
        } else if (e.key === "-") {
          e.preventDefault();
          setScale((s) => clampScale(s / 1.2));
        } else if (e.key === "0") {
          e.preventDefault();
          resetView();
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    },
  );

  return (
    <Portal mount={document.body}>
      <div
        class="modal-backdrop lightbox-backdrop"
        style="position:fixed;inset:0;z-index:1200;background:rgba(6,8,12,0.82);display:flex;align-items:center;justify-content:center;padding:20px;"
        onMouseDown={() => props.onClose()}
      >
        <div
          class="lightbox-frame"
          style="width:94vw;height:90vh;max-width:1600px;display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--border-strong);border-radius:12px;overflow:hidden;"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div
            class="lightbox-head"
            style="display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--border);background:var(--surface-elevated);"
          >
            <span class="lightbox-title" style="font-weight:600;font-size:13px;">
              {props.title || "Mermaid Diagram"}
            </span>
            <span class="spacer" />
            <button
              type="button"
              class="mini-btn"
              onClick={() => {
                void navigator.clipboard?.writeText(props.svg).then(() => {
                  setCopiedSvg(true);
                  window.setTimeout(() => setCopiedSvg(false), 1300);
                });
              }}
              title="Copy SVG markup"
            >
              {copiedSvg() ? "Copied SVG ✓" : "Copy SVG"}
            </button>
            <button
              type="button"
              class="mini-btn"
              onClick={() => downloadSvgFile(props.svg)}
              title="Download SVG file"
            >
              SVG ↓
            </button>
            <button
              type="button"
              class="mini-btn"
              onClick={() => downloadSvgAsPng(props.svg)}
              title="Download high-res PNG"
            >
              PNG ↓
            </button>
            <button
              type="button"
              class="mini-btn"
              onClick={() => setScale((s) => clampScale(s / 1.2))}
              title="Zoom out (-)"
            >
              −
            </button>
            <span style="font-size:11.5px;min-width:44px;text-align:center;color:var(--text-soft);">
              {Math.round(scale() * 100)}%
            </span>
            <button
              type="button"
              class="mini-btn"
              onClick={() => setScale((s) => clampScale(s * 1.2))}
              title="Zoom in (+)"
            >
              +
            </button>
            <button type="button" class="mini-btn" onClick={resetView} title="Reset zoom & pan (0)">
              Reset
            </button>
            <button type="button" class="settings-close-btn" onClick={() => props.onClose()} title="Close (Esc)">
              ×
            </button>
          </div>
          <div
            style={`flex:1;overflow:hidden;position:relative;display:flex;align-items:center;justify-content:center;cursor:${dragging() ? "grabbing" : "grab"};user-select:none;background:var(--code-bg, #0c0e13);`}
            onWheel={(e) => {
              e.preventDefault();
              const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
              setScale((s) => clampScale(s * factor));
            }}
            onPointerDown={(e) => {
              setDragging(true);
              const cur = offset();
              dragStart = { x: e.clientX, y: e.clientY, ox: cur.x, oy: cur.y };
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!dragging()) return;
              setOffset({
                x: dragStart.ox + (e.clientX - dragStart.x),
                y: dragStart.oy + (e.clientY - dragStart.y),
              });
            }}
            onPointerUp={(e) => {
              setDragging(false);
              try {
                (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
              } catch {}
            }}
          >
            <div
              class="md-diagram-svg"
              style={`background:transparent;transform:translate(${offset().x}px, ${offset().y}px) scale(${scale()});transform-origin:center center;`}
              innerHTML={props.svg}
            />
          </div>
        </div>
      </div>
    </Portal>
  );
}

function MermaidDiagram(props: { code: string; closed: boolean }) {
  const [svg, setSvg] = createSignal("");
  const [error, setError] = createSignal("");
  const [view, setView] = createSignal<"diagram" | "source">("diagram");
  const [copied, setCopied] = createSignal(false);
  const [fullscreen, setFullscreen] = createSignal(false);

  createEffect(
    () => [props.closed ? props.code.trim() : "", docThemeMode(), docThemeSig()] as const,
    ([code, mode, sig]) => {
      if (!code) return;
      const unsafeMsg = isUnsafeMermaid(code);
      if (unsafeMsg) {
        setSvg("");
        setError(unsafeMsg);
        return;
      }
      const cacheKey = `${sig}::${code}`;
      const cachedSvg = mermaidSvgCache.get(cacheKey);
      if (cachedSvg !== undefined) {
        mermaidSvgCache.delete(cacheKey);
        mermaidSvgCache.set(cacheKey, cachedSvg);
        setSvg(cachedSvg);
        setError("");
        return;
      }
      let cancelled = false;
      const renderId = `duet-mmd-${++mermaidSeq}`;
      void getMermaid(mode, sig)
        .then((m) => m.render(renderId, code))
        .then((res) => {
          document.getElementById(`d${renderId}`)?.remove();
          if (cancelled) return;
          const clean = DOMPurify.sanitize(res.svg, {
            USE_PROFILES: { svg: true, svgFilters: true },
            ADD_TAGS: ["foreignObject"],
          });
          if (mermaidSvgCache.size >= MAX_MERMAID_SVG_CACHE) {
            const oldest = mermaidSvgCache.keys().next().value;
            if (oldest !== undefined) mermaidSvgCache.delete(oldest);
          }
          mermaidSvgCache.set(cacheKey, clean);
          setSvg(clean);
          setError("");
        })
        .catch((err) => {
          document.getElementById(`d${renderId}`)?.remove();
          if (cancelled) return;
          setError(err instanceof Error ? err.message : "Invalid Mermaid syntax");
        });
      return () => {
        cancelled = true;
        document.getElementById(`d${renderId}`)?.remove();
      };
    },
  );

  const copy = () => {
    void navigator.clipboard?.writeText(props.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div class="md-diagram-card">
      <div class="md-code-bar">
        <span class="md-lang-tag">mermaid</span>
        <div class="md-bar-actions">
          <button
            type="button"
            class={`md-tab-btn ${view() === "diagram" ? "active" : ""}`}
            onClick={() => setView("diagram")}
          >
            Diagram
          </button>
          <button
            type="button"
            class={`md-tab-btn ${view() === "source" ? "active" : ""}`}
            onClick={() => setView("source")}
          >
            Source
          </button>
          <Show when={svg()}>
            <button
              type="button"
              class="md-copy-btn"
              title="Open fullscreen zoom & pan viewer"
              onClick={() => setFullscreen(true)}
            >
              <IconFocus size={11} /> Expand
            </button>
          </Show>
          <button type="button" class="md-copy-btn" onClick={copy}>
            {copied() ? "Copied ✓" : "Copy"}
          </button>
        </div>
      </div>

      <Show
        when={view() === "diagram"}
        fallback={
          <pre class="md-code-pre">
            <code>{props.code}</code>
          </pre>
        }
      >
        <Show
          when={svg()}
          fallback={
            <div class="md-diagram-placeholder">
              <Show when={error()} fallback={<span>Rendering diagram…</span>}>
                <div class="turn-error">{error()}</div>
              </Show>
            </div>
          }
        >
          <div
            class="md-diagram-svg is-zoomable"
            title="Click to zoom & pan"
            onClick={() => setFullscreen(true)}
            innerHTML={svg()}
          />
        </Show>
      </Show>

      <Show when={fullscreen() && svg()}>
        <MermaidFullscreenModal svg={svg()} onClose={() => setFullscreen(false)} />
      </Show>
    </div>
  );
}

function SvgPreview(props: { code: string }) {
  const [view, setView] = createSignal<"preview" | "source">("preview");
  const [copied, setCopied] = createSignal(false);
  const [fullscreen, setFullscreen] = createSignal(false);
  const safeSvg = createMemo(() =>
    DOMPurify.sanitize(props.code, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["style", "foreignObject", "script"],
      FORBID_ATTR: ["style"],
    }),
  );
  const copy = () => {
    void navigator.clipboard?.writeText(props.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };
  return (
    <div class="md-diagram-card">
      <div class="md-code-bar">
        <span class="md-lang-tag">svg</span>
        <div class="md-bar-actions">
          <button
            type="button"
            class={`md-tab-btn ${view() === "preview" ? "active" : ""}`}
            onClick={() => setView("preview")}
          >
            Preview
          </button>
          <button
            type="button"
            class={`md-tab-btn ${view() === "source" ? "active" : ""}`}
            onClick={() => setView("source")}
          >
            Source
          </button>
          <Show when={safeSvg()}>
            <button
              type="button"
              class="md-copy-btn"
              title="Open fullscreen zoom & pan viewer"
              onClick={() => setFullscreen(true)}
            >
              <IconFocus size={11} /> Expand
            </button>
          </Show>
          <button type="button" class="md-copy-btn" onClick={copy}>
            {copied() ? "Copied ✓" : "Copy"}
          </button>
        </div>
      </div>
      <Show
        when={view() === "preview"}
        fallback={
          <pre class="md-code-pre">
            <code>{props.code}</code>
          </pre>
        }
      >
        <div
          class="md-diagram-svg is-zoomable"
          title="Click to zoom & pan"
          onClick={() => setFullscreen(true)}
          innerHTML={safeSvg()}
        />
      </Show>
      <Show when={fullscreen() && safeSvg()}>
        <MermaidFullscreenModal
          svg={safeSvg()}
          title="SVG Graphic"
          onClose={() => setFullscreen(false)}
        />
      </Show>
    </div>
  );
}

function CodeFullscreenModal(props: {
  lang: string;
  text: string;
  highlightedHtml: string;
  onClose: () => void;
}) {
  const [wrapped, setWrapped] = createSignal(false);
  const [showLineNums, setShowLineNums] = createSignal(true);
  const [copied, setCopied] = createSignal(false);
  const lineCount = createMemo(() => countLines(props.text));
  const lineNumsText = createMemo(() =>
    Array.from({ length: lineCount() }, (_, i) => String(i + 1)).join("\n"),
  );

  createEffect(
    () => true,
    () => {
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          props.onClose();
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    },
  );

  const wrapStyle = () =>
    wrapped() ? "white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;" : undefined;

  return (
    <Portal mount={document.body}>
      <div
        class="modal-backdrop lightbox-backdrop"
        style="position:fixed;inset:0;z-index:1200;background:rgba(6,8,12,0.82);display:flex;align-items:center;justify-content:center;padding:20px;"
        onMouseDown={() => props.onClose()}
      >
        <div
          class="lightbox-frame"
          style="width:92vw;height:88vh;max-width:1400px;display:flex;flex-direction:column;background:var(--code-bg, var(--surface));border:1px solid var(--border-strong);border-radius:12px;overflow:hidden;"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div
            class="lightbox-head"
            style="display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--border);background:var(--surface-elevated);"
          >
            <span class="lightbox-title" style="font-family:var(--mono);font-weight:600;font-size:12.5px;text-transform:uppercase;">
              {props.lang || "code"} · {lineCount()}L
            </span>
            <span class="spacer" />
            <button
              type="button"
              class={`mini-btn ${showLineNums() ? "active" : ""}`}
              onClick={() => setShowLineNums((v) => !v)}
              title="Toggle line numbers"
            >
              #
            </button>
            <button
              type="button"
              class={`mini-btn ${wrapped() ? "active" : ""}`}
              onClick={() => setWrapped((v) => !v)}
              title="Toggle word wrap"
            >
              Wrap
            </button>
            <button
              type="button"
              class="mini-btn"
              onClick={() => {
                void navigator.clipboard?.writeText(props.text).then(() => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1300);
                });
              }}
            >
              {copied() ? "Copied ✓" : "Copy"}
            </button>
            <button type="button" class="settings-close-btn" onClick={() => props.onClose()} title="Close (Esc)">
              ×
            </button>
          </div>
          <div style="flex:1;overflow:auto;display:flex;align-items:flex-start;">
            <Show when={showLineNums() && !wrapped()}>
              <pre class="md-code-gutter" aria-hidden="true">
                {lineNumsText()}
              </pre>
            </Show>
            <Show
              when={props.highlightedHtml}
              fallback={
                <pre
                  class={`md-code-pre ${wrapped() ? "is-wrapped" : ""}`}
                  style={`flex:1;overflow:visible;font-size:13px;line-height:1.58;${wrapStyle() || ""}`}
                >
                  <code>{props.text}</code>
                </pre>
              }
            >
              <pre
                class={`md-code-pre ${wrapped() ? "is-wrapped" : ""}`}
                style={`flex:1;overflow:visible;font-size:13px;line-height:1.58;${wrapStyle() || ""}`}
              >
                <code class="hljs" innerHTML={props.highlightedHtml} />
              </pre>
            </Show>
          </div>
        </div>
      </div>
    </Portal>
  );
}

interface FullscreenTableData {
  headers: string[];
  rows: string[][];
}

function TableFullscreenModal(props: { data: FullscreenTableData; onClose: () => void }) {
  const [filter, setFilter] = createSignal("");
  const [sortCol, setSortCol] = createSignal<number | null>(null);
  const [sortDir, setSortDir] = createSignal<"asc" | "desc">("asc");
  const [compact, setCompact] = createSignal(false);
  const [copiedFmt, setCopiedFmt] = createSignal("");
  let tableRef: HTMLTableElement | undefined;

  createEffect(
    () => true,
    () => {
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          props.onClose();
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    },
  );

  const visibleRows = createMemo(() => {
    const q = filter().trim().toLowerCase();
    let list = props.data.rows;
    if (q) {
      list = list.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)));
    }
    const sc = sortCol();
    if (sc !== null) {
      const dir = sortDir() === "asc" ? 1 : -1;
      list = [...list].sort((a, b) => compareTableCells(a[sc] ?? "", b[sc] ?? "") * dir);
    }
    return list;
  });

  const toggleSort = (ci: number) => {
    if (sortCol() === ci) {
      if (sortDir() === "asc") setSortDir("desc");
      else setSortCol(null);
    } else {
      setSortCol(ci);
      setSortDir("asc");
    }
  };

  const copyFormat = (fmt: "md" | "csv" | "html" | "chat" | "png") => {
    const tbl = tableRef;
    if (!tbl) return;
    const flash = () => {
      setCopiedFmt(fmt);
      window.setTimeout(() => setCopiedFmt((cur) => (cur === fmt ? "" : cur)), 1300);
    };
    if (fmt === "png") {
      void copyTableAsPng(tbl).then(flash);
      return;
    }
    const payload =
      fmt === "md"
        ? tableToMarkdown(tbl)
        : fmt === "csv"
          ? tableToCsv(tbl)
          : fmt === "html"
            ? tbl.outerHTML
            : tableToChat(tbl);
    if (payload) void navigator.clipboard?.writeText(payload).then(flash);
  };

  return (
    <Portal mount={document.body}>
      <div
        class="modal-backdrop lightbox-backdrop"
        style="position:fixed;inset:0;z-index:1200;background:rgba(6,8,12,0.82);display:flex;align-items:center;justify-content:center;padding:20px;"
        onMouseDown={() => props.onClose()}
      >
        <div
          class="lightbox-frame"
          style="width:94vw;height:90vh;max-width:1600px;display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--border-strong);border-radius:12px;overflow:hidden;"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div
            class="lightbox-head"
            style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 14px;border-bottom:1px solid var(--border);background:var(--surface-elevated);"
          >
            <span class="lightbox-title" style="font-weight:600;font-size:13px;">
              Table · {props.data.headers.length}×{visibleRows().length}
              {visibleRows().length !== props.data.rows.length ? ` of ${props.data.rows.length}` : ""}
            </span>
            <input
              type="search"
              class="md-table-filter is-modal"
              placeholder="Filter rows…"
              value={filter()}
              onInput={(e) => setFilter(e.currentTarget.value)}
            />
            <span class="spacer" />
            <button
              type="button"
              class={`mini-btn ${compact() ? "active" : ""}`}
              onClick={() => setCompact((v) => !v)}
            >
              {compact() ? "Compact" : "Comfy"}
            </button>
            {(["md", "csv", "html", "chat", "png"] as const).map((fmt) => (
              <button
                type="button"
                class="mini-btn"
                onClick={() => copyFormat(fmt)}
              >
                {copiedFmt() === fmt ? "Copied ✓" : fmt.toUpperCase()}
              </button>
            ))}
            <button type="button" class="settings-close-btn" onClick={() => props.onClose()} title="Close (Esc)">
              ×
            </button>
          </div>
          <div class={`md-table-modal-scroll ${compact() ? "is-compact" : ""}`}>
            <table ref={tableRef} class="md-modal-table">
              <thead>
                <tr>
                  <For each={props.data.headers}>
                    {(h, ci) => (
                      <th
                        class={`md-th-sortable ${sortCol() === ci() ? (sortDir() === "asc" ? "is-sort-asc" : "is-sort-desc") : ""}`}
                        onClick={() => toggleSort(ci())}
                        title="Click to sort"
                      >
                        {h}
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <tbody>
                <For each={visibleRows()}>
                  {(row) => (
                    <tr>
                      <For each={props.data.headers}>
                        {(_h, ci) => <td>{row[ci()] ?? ""}</td>}
                      </For>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Portal>
  );
}

function CodeBlock(props: {
  lang: string;
  text: string;
  closed?: boolean;
  onRunInTerminal?: (cmd: string) => void;
  onPreviewImage?: (url: string, alt: string, images?: string[], initialIndex?: number) => void;
}) {
  ensureMathPrefListener();
  const [copied, setCopied] = createSignal(false);
  const [running, setRunning] = createSignal(false);
  const [runResult, setRunResult] = createSignal<LabRunResponse | null>(null);
  const [hlReady, setHlReady] = createSignal(Boolean(cachedHl));
  const [htmlPreviewOpen, setHtmlPreviewOpen] = createSignal(false);
  const [wrappedOverride, setWrappedOverride] = createSignal<boolean | null>(null);
  const wrapped = () => wrappedOverride() ?? codeWrapDefaultSignal();
  const setWrapped = (next: boolean | ((prev: boolean) => boolean)) => {
    setWrappedOverride((prev) => {
      const cur = prev ?? codeWrapDefaultSignal();
      return typeof next === "function" ? next(cur) : next;
    });
  };
  const [expanded, setExpanded] = createSignal(false);
  const [showLineNums, setShowLineNums] = createSignal(false);
  const [fullscreen, setFullscreen] = createSignal(false);

  const lineCount = createMemo(() => countLines(props.text));
  const foldThreshold = () => codeFoldLinesSignal();
  const isLongCode = () =>
    props.closed !== false && foldThreshold() > 0 && lineCount() > foldThreshold();
  const isFolded = () => isLongCode() && !expanded();
  const visibleLineCount = () =>
    isFolded() && !fullscreen() ? Math.min(lineCount(), foldThreshold()) : lineCount();
  const lineNumsText = createMemo(() =>
    showLineNums() && !wrapped()
      ? Array.from({ length: visibleLineCount() }, (_, i) => String(i + 1)).join("\n")
      : "",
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

  const labLang = () => RUNNABLE_LANG_MAP[props.lang.toLowerCase()] ?? "";
  const isShell = () => SHELL_LANGS.has(props.lang.toLowerCase());
  const isHtmlLang = () => {
    const l = props.lang.toLowerCase();
    return l === "html" || l === "htm";
  };

  const highlightedHtml = createMemo(() => {
    // Skip O(N^2) syntax highlighting on every token while a code fence is still streaming
    if (props.closed === false) return "";
    if (!hlReady() || !cachedHl) return "";
    void cachedHl.highlighterGrammarVersion();
    // While a long code block is folded inline, highlight only the visible top slice until expanded or opened fullscreen
    const src =
      isFolded() && !fullscreen()
        ? sliceFirstLines(props.text, foldThreshold() || FOLDED_CODE_PREVIEW_LINES)
        : props.text;
    return cachedHl.highlightCode(src, props.lang);
  });

  const copy = () => {
    void navigator.clipboard?.writeText(props.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  const runInline = async () => {
    const lang = labLang();
    if (!lang || running()) return;
    setRunning(true);
    try {
      const res = await api.labRun(lang, props.text, "run");
      setRunResult(res);
    } catch (err) {
      setRunResult({
        ok: false,
        exit_code: 1,
        timed_out: false,
        duration_ms: 0,
        stdout: "",
        stderr: err instanceof Error ? err.message : "Run failed",
      });
    } finally {
      setRunning(false);
    }
  };

  const actionCount = () =>
    2 + // Copy + Wrap
    (labLang() ? 1 : 0) +
    (isShell() && props.onRunInTerminal ? 1 : 0) +
    (isHtmlLang() ? 1 : 0) +
    (isLongCode() ? 1 : 0);

  const useVerticalActs = () => htmlPreviewOpen() || lineCount() >= Math.max(3, actionCount());
  const isFullWidth = () => useVerticalActs() || Boolean(runResult());
  const wrapStyle = () =>
    wrapped() ? "white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;" : undefined;

  return (
    <div
      class={`md-code-row ${useVerticalActs() ? "is-vertical-acts" : "is-inline-acts"} ${
        lineCount() <= 1 && !runResult() && !htmlPreviewOpen() ? "is-one-line" : ""
      } ${isFullWidth() ? "is-full" : ""}`}
    >
      <div class="md-code-wrap">
        <Show
          when={!htmlPreviewOpen()}
          fallback={
            <Loading fallback={null}>
              <HtmlRenderCard
                title="HTML Preview"
                html={props.text}
                onPreviewImage={props.onPreviewImage}
              />
            </Loading>
          }
        >
          <div class={`md-code-body ${isFolded() ? "is-folded" : ""}`}>
            <Show when={props.lang && lineCount() >= 2}>
              <span class="md-code-lang-pill" aria-hidden="true">
                {props.lang}
                <Show when={isLongCode()}> · {lineCount()}L</Show>
              </span>
            </Show>
            <div class={`md-code-scroller ${showLineNums() && !wrapped() ? "has-gutter" : ""}`}>
              <Show when={showLineNums() && !wrapped()}>
                <pre class="md-code-gutter" aria-hidden="true">
                  {lineNumsText()}
                </pre>
              </Show>
              <Show
                when={highlightedHtml()}
                fallback={
                  <pre class={`md-code-pre ${wrapped() ? "is-wrapped" : ""}`} style={wrapStyle()}>
                    <code>{props.text}</code>
                  </pre>
                }
              >
                <pre class={`md-code-pre ${wrapped() ? "is-wrapped" : ""}`} style={wrapStyle()}>
                  <code class="hljs" innerHTML={highlightedHtml()} />
                </pre>
              </Show>
            </div>
            <Show when={isFolded()}>
              <button
                type="button"
                class="md-code-fold-bar"
                onClick={() => setExpanded(true)}
              >
                Show all {lineCount()} lines ▾
              </button>
            </Show>
          </div>
        </Show>
        <Show when={runResult()}>
          {(res) => (
            <div class="md-run-tray">
              <div class="md-run-tray-head">
                <span class={`status-pill ${res().ok ? "st-ok" : "st-err"}`}>
                  {res().ok ? "✓ Passed" : `✕ Exit ${res().exit_code}`}
                </span>
                <span class="tp-tag">{res().duration_ms}ms</span>
                <span class="spacer" />
                <button
                  type="button"
                  class="md-copy-btn"
                  onClick={() => setRunResult(null)}
                >
                  Hide
                </button>
              </div>
              <Show when={res().stdout}>
                <pre class="lab-pre ok">{res().stdout}</pre>
              </Show>
              <Show when={res().stderr}>
                <pre class="lab-pre err">{res().stderr}</pre>
              </Show>
            </div>
          )}
        </Show>
      </div>

      <div class="md-code-side-actions">
        <button
          type="button"
          class={`md-code-icon-btn md-code-copy-btn ${copied() ? "copied" : ""}`}
          onClick={copy}
          title={copied() ? "Copied" : `Copy ${props.lang || "code"}`}
          aria-label={copied() ? "Copied" : `Copy ${props.lang || "code"}`}
        >
          <Show when={copied()} fallback={<IconCopy size={12} />}>
            <IconCheck size={12} />
          </Show>
        </button>
        <Show when={labLang()}>
          <button
            type="button"
            class={`md-code-icon-btn md-code-run-btn ${running() ? "running" : ""}`}
            disabled={running()}
            onClick={() => void runInline()}
            title={running() ? "Running…" : `Run ${labLang()} via Code Lab`}
            aria-label={running() ? "Running code" : `Run ${labLang()}`}
          >
            <Show when={!running()} fallback={<span class="mini-spinner" />}>
              <IconPlay size={12} />
            </Show>
          </button>
        </Show>
        <Show when={isShell() && props.onRunInTerminal}>
          <button
            type="button"
            class="md-code-icon-btn md-code-term-btn md-code-icon-hover"
            onClick={() => props.onRunInTerminal?.(props.text.trim())}
            title="Run in a live Terminal pane"
            aria-label="Run in live Terminal pane"
          >
            <IconTerminal size={12} />
          </button>
        </Show>
        <Show when={isHtmlLang()}>
          <button
            type="button"
            class={`md-code-icon-btn md-code-icon-hover ${htmlPreviewOpen() ? "active" : ""}`}
            onClick={() => setHtmlPreviewOpen((v) => !v)}
            title={htmlPreviewOpen() ? "Show HTML source" : "Render interactive HTML preview"}
            aria-label={htmlPreviewOpen() ? "Show HTML source" : "Render HTML preview"}
          >
            <Show when={htmlPreviewOpen()} fallback={<IconEye size={12} />}>
              <IconCode size={12} />
            </Show>
          </button>
        </Show>
        <Show when={lineCount() >= 3}>
          <button
            type="button"
            class={`md-code-icon-btn md-code-icon-hover ${showLineNums() ? "active" : ""}`}
            onClick={() => {
              setShowLineNums((v) => !v);
              if (wrapped()) setWrapped(false);
            }}
            title={showLineNums() ? "Hide line numbers" : "Show line numbers"}
            aria-label={showLineNums() ? "Hide line numbers" : "Show line numbers"}
            style="font-family:var(--mono);font-size:11px;font-weight:700;"
          >
            #
          </button>
        </Show>
        <button
          type="button"
          class={`md-code-icon-btn md-code-icon-hover ${wrapped() ? "active" : ""}`}
          onClick={() => setWrapped((v) => !v)}
          title={wrapped() ? "Disable wrap lines" : "Wrap lines"}
          aria-label={wrapped() ? "Disable wrap lines" : "Wrap lines"}
        >
          <IconWrapText size={12} />
        </button>
        <Show when={lineCount() >= 3}>
          <button
            type="button"
            class="md-code-icon-btn md-code-icon-hover"
            onClick={() => setFullscreen(true)}
            title="Open fullscreen code viewer"
            aria-label="Open fullscreen code viewer"
          >
            <IconFocus size={12} />
          </button>
        </Show>
        <Show when={isLongCode()}>
          <button
            type="button"
            class={`md-code-icon-btn md-code-icon-hover ${expanded() ? "active" : ""}`}
            onClick={() => setExpanded((v) => !v)}
            title={expanded() ? "Collapse long code block" : `Expand all ${lineCount()} lines`}
            aria-label={expanded() ? "Collapse code block" : `Expand all ${lineCount()} lines`}
          >
            <Show when={expanded()} fallback={<IconChevronsUpDown size={12} />}>
              <IconChevronsDownUp size={12} />
            </Show>
          </button>
        </Show>
      </div>
      <Show when={fullscreen()}>
        <CodeFullscreenModal
          lang={props.lang}
          text={props.text}
          highlightedHtml={highlightedHtml()}
          onClose={() => setFullscreen(false)}
        />
      </Show>
    </div>
  );
}

function ProseSegment(props: {
  text: string;
  hasFileOpener: boolean;
  hasThreadOpener: boolean;
  imageBaseDir?: string;
  isLiveTail?: boolean;
  onClick: (e: MouseEvent) => void;
  onInput?: (e: InputEvent) => void;
}) {
  let containerRef: HTMLDivElement | undefined;
  let lastAppliedHtml = "";

  // Stabilize incomplete inline syntax (**, `, ~~, half-typed links) on the live streaming tail
  // so text never flashes raw delimiters or wraps/collapses long partial URLs mid-token.
  // Because `effectiveText` is a memo, finalizing an already-balanced paragraph is a zero-work no-op.
  const effectiveText = createMemo(() =>
    props.isLiveTail ? stabilizeStreamingMarkdown(props.text) : props.text,
  );

  const html = createMemo(() => {
    const txt = effectiveText();
    if (isMathEnabled() && hasMathSyntax(txt)) void katexReady();
    return renderProseHtml(
      txt,
      props.hasFileOpener,
      props.hasThreadOpener,
      Boolean(props.isLiveTail),
      props.imageBaseDir || "",
    );
  });

  createEffect(
    () => html(),
    (nextHtml) => {
      const root = containerRef;
      if (!root) return;
      if (nextHtml !== lastAppliedHtml) {
        patchStreamingDom(root, nextHtml);
        lastAppliedHtml = nextHtml;
      }
      const mediaEls = Array.from(
        root.querySelectorAll<HTMLImageElement | HTMLVideoElement | HTMLAudioElement>(
          "img[data-auth-src], video[data-auth-src], audio[data-auth-src]",
        ),
      );
      if (mediaEls.length === 0) return;

      let cancelled = false;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const revokers: Array<() => void> = [];
      const revokeAll = () => {
        while (revokers.length > 0) {
          const fn = revokers.pop();
          try {
            fn?.();
          } catch {}
        }
      };

      const byUrl = new Map<string, Array<HTMLImageElement | HTMLVideoElement | HTMLAudioElement>>();
      for (const el of mediaEls) {
        if ((el.getAttribute("src") || "").startsWith("blob:")) continue;
        const authSrc = (el.getAttribute("data-auth-src") || "").trim();
        const isSvg = /\.svg(?:[?#]|$)/i.test(authSrc);
        if (!authSrc || (!needsAuthorizedFetch(authSrc) && !isSvg)) continue;
        const list = byUrl.get(authSrc);
        if (list) list.push(el);
        else byUrl.set(authSrc, [el]);
      }

      if (byUrl.size === 0) return;

      for (const [authSrc, els] of byUrl) {
        void fetchAuthorizedBlobUrl(authSrc, { signal: ctrl?.signal })
          .then((res) => {
            if (cancelled) {
              res.revoke();
              return;
            }
            revokers.push(res.revoke);
            for (const el of els) {
              if (el.isConnected) {
                el.src = res.url;
              }
            }
          })
          .catch(() => {
            // Ignore aborted or failed media loads
          });
      }

      return () => {
        cancelled = true;
        ctrl?.abort();
        revokeAll();
      };
    },
  );

  return (
    <div
      ref={(el) => {
        containerRef = el;
        const initial = html();
        if (initial !== lastAppliedHtml) {
          patchStreamingDom(el, initial);
          lastAppliedHtml = initial;
        }
      }}
      class="md-html"
      onClick={props.onClick}
      onInput={props.onInput}
    />
  );
}

export function RichText(props: {
  text: string;
  mono?: boolean;
  streaming?: boolean;
  allowHtmlRender?: boolean;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenThreadRef?: (threadRef: string) => void;
  onOpenPr?: (pr: PrReference) => void;
  embedPrs?: PrReference[];
  embedPrDir?: string;
  imageBaseDir?: string;
  activePrKey?: string;
  onPreviewImage?: (url: string, alt: string, images?: string[], initialIndex?: number) => void;
  onRunInTerminal?: (cmd: string) => void;
  onSubmitInlinePrompt?: (formattedText: string) => void;
  onToggleCheckbox?: (index: number, checked: boolean, text: string) => void;
  showSourceToggle?: boolean;
  defaultShowSource?: boolean;
}) {
  const [showSource, setShowSource] = createSignal(Boolean(props.defaultShowSource));
  const [sourceCopied, setSourceCopied] = createSignal(false);
  const [expandedTable, setExpandedTable] = createSignal<FullscreenTableData | null>(null);

  // Structural sharing across streaming chunks so unchanged completed paragraphs,
  // code blocks, SVGs, and Mermaid diagrams retain identical Segment object references
  // and do zero reactive work during 30Hz token streaming.
  const segments = createMemo<Segment[]>((prev) => {
    const next = splitSegments(props.text, Boolean(props.streaming));
    if (!prev || prev.length === 0) return next;
    let allSame = prev.length === next.length;
    for (let i = 0; i < next.length; i++) {
      const p = prev[i];
      const n = next[i];
      if (
        p &&
        p.kind === n.kind &&
        p.text === n.text &&
        (p.kind === "markdown" || (n.kind === "code" && p.lang === n.lang && p.closed === n.closed))
      ) {
        next[i] = p;
      } else {
        allSame = false;
      }
    }
    return allSame ? prev : next;
  });
  const segmentCount = createMemo(() => segments().length);
  const resolvedImageBaseDir = () => props.imageBaseDir || props.embedPrDir || "";

  const triggerPreviewImage = (
    url: string,
    alt: string,
    images?: string[],
    initialIndex?: number,
  ) => {
    if (props.onPreviewImage) {
      props.onPreviewImage(url, alt, images, initialIndex);
    } else if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("duet:preview-image", {
          detail: { url, name: alt, images, initialIndex },
        }),
      );
    }
  };

  // Anchor each PR owned by this turn right below the exact markdown paragraph where it first appears
  const prPlacementBySegIdx = createMemo<Map<number, PrReference[]>>(
    () => {
      const map = new Map<number, PrReference[]>();
      const prs = props.embedPrs;
      if (!prs || prs.length === 0 || !props.onOpenPr) return map;
      const segs = segments();
      for (const pr of prs) {
        const needle = `${pr.repo.toLowerCase()}/pull/${pr.number}`;
        for (let i = 0; i < segs.length; i++) {
          if (segs[i].text.toLowerCase().includes(needle)) {
            const list = map.get(i) ?? [];
            list.push(pr);
            map.set(i, list);
            break;
          }
        }
      }
      return map;
    },
    {
      equals: (a, b) => {
        if (a.size !== b.size) return false;
        for (const [k, listA] of a) {
          const listB = b.get(k);
          if (!listB || listA.length !== listB.length) return false;
          for (let i = 0; i < listA.length; i++) {
            if (listA[i] !== listB[i]) return false;
          }
        }
        return true;
      },
    },
  );

  const allowToggle = () => {
    if (props.mono) return false;
    if (props.showSourceToggle === false) return false;
    if (props.showSourceToggle === true) return true;
    if (props.streaming) return false;
    return props.text.length >= 60;
  };

  const handleProseInput = (e: InputEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target || !(target instanceof HTMLInputElement) || !target.classList.contains("md-table-filter")) {
      return;
    }
    const wrap = target.closest(".md-table-wrap");
    const table = wrap?.querySelector("table") as HTMLTableElement | null;
    if (!wrap || !table) return;
    const q = target.value.trim().toLowerCase();
    const tbody = table.querySelector("tbody");
    const rows = Array.from((tbody ?? table).querySelectorAll("tr"));
    let shown = 0;
    for (const tr of rows) {
      if (!tbody && tr.querySelector("th")) continue;
      const match = !q || (tr.textContent || "").toLowerCase().includes(q);
      tr.style.display = match ? "" : "none";
      if (match) shown += 1;
    }
    const lbl = wrap.querySelector(".md-table-label");
    if (lbl) {
      const totalRows = lbl.getAttribute("data-total-rows") || String(rows.length);
      const totalCols = lbl.getAttribute("data-total-cols") || "";
      lbl.textContent = q
        ? `Table · ${shown}/${totalRows} rows`
        : totalCols
          ? `Table · ${totalCols}×${totalRows}`
          : "Table";
    }
  };

  const handleProseClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    // Collapsible h2/h3 report sections
    const heading = target.closest(".md-html h2, .md-html h3") as HTMLElement | null;
    if (heading && !target.closest("a, button, input")) {
      e.preventDefault();
      const level = Number(heading.tagName.slice(1));
      const collapsed = heading.classList.toggle("is-heading-collapsed");
      let sib = heading.nextElementSibling as HTMLElement | null;
      let nestedHideUntilLevel = 0;
      while (sib) {
        const tag = sib.tagName;
        if (/^H[1-4]$/.test(tag)) {
          const sibLevel = Number(tag.slice(1));
          if (sibLevel <= level) break;
          if (!collapsed) {
            if (nestedHideUntilLevel && sibLevel <= nestedHideUntilLevel) {
              nestedHideUntilLevel = 0;
            }
            if (!nestedHideUntilLevel) {
              sib.classList.remove("md-section-folded");
              if (sib.classList.contains("is-heading-collapsed")) {
                nestedHideUntilLevel = sibLevel;
              }
            }
          } else {
            sib.classList.add("md-section-folded");
          }
          sib = sib.nextElementSibling as HTMLElement | null;
          continue;
        }
        if (collapsed) {
          sib.classList.add("md-section-folded");
        } else if (!nestedHideUntilLevel) {
          sib.classList.remove("md-section-folded");
        }
        sib = sib.nextElementSibling as HTMLElement | null;
      }
      return;
    }

    // Clickable sortable table column headers (asc -> desc -> original)
    const sortTh = target.closest("th.md-th-sortable") as HTMLTableCellElement | null;
    if (sortTh && !target.closest("a, button, input")) {
      const table = sortTh.closest("table") as HTMLTableElement | null;
      const tbody = table?.querySelector("tbody");
      const colIdx = Number(sortTh.getAttribute("data-sort-col") ?? "-1");
      if (table && tbody && colIdx >= 0) {
        e.preventDefault();
        const prevDir = sortTh.getAttribute("data-sort-dir") || "";
        const nextDir = prevDir === "asc" ? "desc" : prevDir === "desc" ? "" : "asc";
        for (const th of Array.from(table.querySelectorAll("thead th.md-th-sortable"))) {
          th.removeAttribute("data-sort-dir");
          th.classList.remove("is-sort-asc", "is-sort-desc");
        }
        const rows = Array.from(tbody.querySelectorAll("tr"));
        if (!nextDir) {
          rows.sort(
            (a, b) =>
              Number(a.getAttribute("data-orig-idx") || "0") -
              Number(b.getAttribute("data-orig-idx") || "0"),
          );
        } else {
          sortTh.setAttribute("data-sort-dir", nextDir);
          sortTh.classList.add(nextDir === "asc" ? "is-sort-asc" : "is-sort-desc");
          const mult = nextDir === "asc" ? 1 : -1;
          rows.sort((a, b) => {
            const ca = a.children[colIdx]?.textContent || "";
            const cb = b.children[colIdx]?.textContent || "";
            return compareTableCells(ca, cb) * mult;
          });
        }
        const frag = document.createDocumentFragment();
        for (const r of rows) frag.appendChild(r);
        tbody.appendChild(frag);
      }
      return;
    }

    // Interactive table toolbar buttons (expand + 5 copy formats)
    const tableBtn = target.closest(".md-table-btn") as HTMLButtonElement | null;
    if (tableBtn) {
      e.preventDefault();
      e.stopPropagation();
      const wrap = tableBtn.closest(".md-table-wrap");
      const table = wrap?.querySelector("table") as HTMLTableElement | null;
      const fmt = tableBtn.getAttribute("data-table-fmt") || "";
      if (table && fmt) {
        if (fmt === "expand") {
          setExpandedTable(extractTableMatrix(table));
          return;
        }
        const orig = tableBtn.getAttribute("data-orig") || fmt.toUpperCase();
        const flashCopied = () => {
          tableBtn.textContent = "Copied!";
          tableBtn.style.color = "var(--ok)";
          tableBtn.style.borderColor = "var(--ok)";
          window.setTimeout(() => {
            tableBtn.textContent = orig;
            tableBtn.style.color = "";
            tableBtn.style.borderColor = "";
          }, 1300);
        };
        if (fmt === "png") {
          void copyTableAsPng(table).then(flashCopied);
        } else {
          let payload = "";
          if (fmt === "md") payload = tableToMarkdown(table);
          else if (fmt === "csv") payload = tableToCsv(table);
          else if (fmt === "html") payload = table.outerHTML;
          else if (fmt === "chat") payload = tableToChat(table);
          if (payload) {
            void navigator.clipboard?.writeText(payload).then(flashCopied);
          }
        }
      }
      return;
    }

    // Interactive markdown task-list checkboxes
    if (target instanceof HTMLInputElement && target.type === "checkbox" && target.classList.contains("md-task-cb")) {
      const checked = target.checked;
      const li = target.closest("li");
      if (li) {
        li.classList.toggle("md-task-done", checked);
        li.style.opacity = checked ? "0.68" : "";
        li.style.textDecoration = checked ? "line-through" : "";
      }
      const idx = Number(target.getAttribute("data-task-idx") ?? "0");
      const lineText = (li?.textContent || "").trim();
      props.onToggleCheckbox?.(idx, checked, lineText);
      return;
    }

    const threadBtn = target.closest(".md-thread-ref") as HTMLElement | null;
    if (threadBtn && props.onOpenThreadRef) {
      e.preventDefault();
      e.stopPropagation();
      const refId = threadBtn.getAttribute("data-thread-ref") || "";
      if (refId) props.onOpenThreadRef(refId);
      return;
    }
    const refBtn = target.closest(".md-file-ref") as HTMLElement | null;
    if (refBtn && props.onOpenFile) {
      e.preventDefault();
      e.stopPropagation();
      const p = refBtn.getAttribute("data-file-path") || "";
      const lnStr = refBtn.getAttribute("data-file-line") || "";
      if (p) props.onOpenFile(p, lnStr ? Number(lnStr) : undefined);
      return;
    }
    const img = target.closest("img") as HTMLImageElement | null;
    if (img) {
      e.preventDefault();
      e.stopPropagation();
      const targetUrl = getApiTarget()?.url || "";
      const extractSafeImgUrl = (el: HTMLImageElement): string | null => {
        const fullAttr = el.getAttribute("data-full-src") || "";
        const trustedFull =
          UPLOAD_THUMB_IMG_RE.test(fullAttr) ||
          fullAttr.startsWith("/api/uploads/") ||
          fullAttr.startsWith("/api/files/raw") ||
          (targetUrl !== "" &&
            (fullAttr.startsWith(`${targetUrl}/api/uploads/`) ||
              fullAttr.startsWith(`${targetUrl}/api/files/raw`)))
            ? fullAttr
            : "";
        const rawCandidate =
          trustedFull || el.getAttribute("data-auth-src") || el.getAttribute("src") || "";
        return safeImageUrl(rawCandidate);
      };
      const safeUrl = extractSafeImgUrl(img);
      if (safeUrl) {
        const proseRoot = img.closest(".md-prose");
        const gallery: string[] = [];
        let clickedIdx = 0;
        if (proseRoot) {
          for (const candidate of Array.from(proseRoot.querySelectorAll("img"))) {
            const u = extractSafeImgUrl(candidate);
            if (!u) continue;
            if (candidate === img) clickedIdx = gallery.length;
            gallery.push(u);
          }
        }
        triggerPreviewImage(
          safeUrl,
          img.alt || "Image",
          gallery.length > 1 ? gallery : undefined,
          gallery.length > 1 ? clickedIdx : undefined,
        );
      }
      return;
    }
    const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
    if (anchor) {
      const href = (anchor.getAttribute("href") || "").trim();
      if (/^\/[\\/]/.test(href)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (/^https?:\/\//i.test(href)) {
        e.preventDefault();
        e.stopPropagation();
        const safeHref = safeExternalOpenUrl(href);
        if (!safeHref) return;
        if (!e.ctrlKey && !e.metaKey && !e.shiftKey && props.onOpenPr) {
          const pr = parsePrUrl(safeHref);
          if (pr) {
            props.onOpenPr(pr);
            return;
          }
        }
        openInExternalBrowser(safeHref);
      }
    }
  };

  return (
    <Show
      when={!props.mono}
      fallback={
        <pre class="md-shell-pre">
          <code>{props.text}</code>
        </pre>
      }
    >
    <div
      class="md-prose"
      style="position:relative;"
      ref={(el) => {
        const onImgError = (ev: Event) => {
          const t = ev.target;
          if (!(t instanceof HTMLImageElement) || t.dataset.duetFallbackApplied === "1") return;
          t.dataset.duetFallbackApplied = "1";
          t.classList.add("md-img-broken");
          const wrap = document.createElement("span");
          wrap.className = "md-img-fallback";
          const label = (t.alt || t.getAttribute("data-auth-src") || t.getAttribute("src") || "Image").trim();
          wrap.textContent = `Image unavailable: ${label.slice(0, 96)}`;
          t.replaceWith(wrap);
        };
        el.addEventListener("error", onImgError, true);
        onCleanup(() => el.removeEventListener("error", onImgError, true));
      }}
    >
      <Show when={allowToggle()}>
        <div
          class={`md-source-toggle-bar ${showSource() || props.showSourceToggle === true ? "is-pinned" : ""}`}
          style="position:absolute;top:0;right:0;z-index:4;display:flex;align-items:center;gap:4px;"
        >
          <Show when={showSource()}>
            <button
              type="button"
              class="md-copy-btn"
              style="font-size:10.5px;padding:2px 7px;background:var(--surface-elevated);border:1px solid var(--border-strong);border-radius:5px;color:var(--text-soft);cursor:pointer;"
              onClick={() => {
                void navigator.clipboard?.writeText(props.text).then(() => {
                  setSourceCopied(true);
                  setTimeout(() => setSourceCopied(false), 1200);
                });
              }}
            >
              {sourceCopied() ? "Copied!" : "Copy md"}
            </button>
          </Show>
          <button
            type="button"
            class={`md-copy-btn ${showSource() ? "active" : ""}`}
            style="font-size:10.5px;padding:2px 7px;background:var(--surface-elevated);border:1px solid var(--border-strong);border-radius:5px;color:var(--text-soft);cursor:pointer;display:inline-flex;align-items:center;gap:4px;"
            title={showSource() ? "Show rendered markdown" : "Show markdown source"}
            onClick={() => setShowSource((v) => !v)}
          >
            <Show when={showSource()} fallback={<IconCode size={11} />}>
              <IconEye size={11} />
            </Show>
            <span>{showSource() ? "Show rendered" : "Show markdown source"}</span>
          </button>
        </div>
      </Show>

      <Show
        when={!showSource()}
        fallback={
          <pre
            class="md-code-pre is-wrapped"
            style="white-space:pre-wrap;overflow-wrap:anywhere;padding:26px 12px 12px;margin:0;border:1px solid var(--border);border-radius:8px;background:var(--surface);font-family:var(--mono);font-size:12px;line-height:1.55;"
          >
            <code>{props.text}</code>
          </pre>
        }
      >
        <For each={segments()} keyed={false}>
          {(seg, idx) => {
            const codeSeg = () => {
              const s = seg();
              return s.kind === "code" ? s : null;
            };
            const segPrs = () => prPlacementBySegIdx().get(idx) ?? [];
            return (
              <>
                <Show
                  when={codeSeg()}
                  fallback={
                    <ProseSegment
                      text={seg().text}
                      hasFileOpener={Boolean(props.onOpenFile)}
                      hasThreadOpener={Boolean(props.onOpenThreadRef)}
                      imageBaseDir={resolvedImageBaseDir()}
                      isLiveTail={Boolean(props.streaming) && idx === segmentCount() - 1}
                      onClick={handleProseClick}
                      onInput={handleProseInput}
                    />
                  }
                >
                  {(cs) => (
                    <Show
                      when={cs().lang === "mermaid"}
                      fallback={
                        <Show
                          when={cs().lang === "svg" && cs().closed}
                          fallback={
                            <Show
                                when={
                                  Boolean(props.allowHtmlRender) &&
                                  (cs().lang === "html-render" ||
                                    cs().lang === "html-preview" ||
                                    cs().lang === "duet-html") &&
                                  cs().closed
                                }
                              fallback={
                                <Show
                                  when={
                                    (cs().lang === "duet-ask" ||
                                      cs().lang === "question" ||
                                      cs().lang === "ask-question") &&
                                    cs().closed &&
                                    looksLikePromptSpec(cs().text)
                                  }
                                  fallback={
                                    <CodeBlock
                                      lang={cs().lang}
                                      text={cs().text}
                                      closed={cs().closed}
                                      onRunInTerminal={props.onRunInTerminal}
                                      onPreviewImage={triggerPreviewImage}
                                    />
                                  }
                                >
                                  <Loading fallback={null}>
                                    <PromptInputCard
                                      specJson={cs().text}
                                      inlineMode
                                      onSubmit={(_, formatted) => {
                                        props.onSubmitInlinePrompt?.(formatted);
                                      }}
                                    />
                                  </Loading>
                                </Show>
                              }
                            >
                              <Loading fallback={null}>
                                <HtmlRenderCard
                                  title="Interactive HTML"
                                  html={cs().text}
                                  onPreviewImage={triggerPreviewImage}
                                />
                              </Loading>
                            </Show>
                          }
                        >
                          <SvgPreview code={cs().text} />
                        </Show>
                      }
                    >
                      <MermaidDiagram code={cs().text} closed={cs().closed} />
                    </Show>
                  )}
                </Show>
                <Show when={segPrs().length > 0 && props.onOpenPr}>
                  <div class="md-inline-pr-wrap">
                    <For each={segPrs()} keyed={(p) => prCacheKey(p)}>
                      {(pr) => (
                        <InlinePrCard
                          pr={pr()}
                          dir={props.embedPrDir || "."}
                          active={Boolean(props.activePrKey && props.activePrKey === prCacheKey(pr()))}
                          onPeek={(p) => props.onOpenPr?.(p)}
                        />
                      )}
                    </For>
                  </div>
                </Show>
              </>
            );
          }}
        </For>
      </Show>
      <Show when={expandedTable()}>
        {(tbl) => <TableFullscreenModal data={tbl()} onClose={() => setExpandedTable(null)} />}
      </Show>
    </div>
    </Show>
  );
}
