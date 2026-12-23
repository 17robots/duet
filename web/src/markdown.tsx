import { For, Loading, Show, createEffect, createMemo, createSignal, lazy } from "solid-js";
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

function isMathEnabled(): boolean {
  try {
    return typeof localStorage === "undefined" || localStorage.getItem("duet.renderMath") !== "false";
  } catch {
    return true;
  }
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

function buildTableToolbarHtml(): string {
  const btnStyle =
    "background:transparent;border:1px solid var(--border);color:var(--text-muted);font-size:10.5px;padding:1px 6px;border-radius:4px;cursor:pointer;line-height:1.4;";
  return (
    `<div class="md-table-toolbar" style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;background:var(--surface-2);border-bottom:1px solid var(--border);font-size:11px;color:var(--text-muted);">` +
    `<span class="md-table-label" style="font-weight:500;letter-spacing:0.01em;">Table</span>` +
    `<div class="md-table-acts" style="display:flex;align-items:center;gap:4px;">` +
    `<button type="button" class="md-table-btn" data-table-fmt="md" data-orig="MD" title="Copy table as Markdown" style="${btnStyle}">MD</button>` +
    `<button type="button" class="md-table-btn" data-table-fmt="csv" data-orig="CSV" title="Copy table as CSV" style="${btnStyle}">CSV</button>` +
    `<button type="button" class="md-table-btn" data-table-fmt="html" data-orig="HTML" title="Copy table as HTML" style="${btnStyle}">HTML</button>` +
    `<button type="button" class="md-table-btn" data-table-fmt="chat" data-orig="Chat" title="Copy table as aligned plain text / Slack" style="${btnStyle}">Chat</button>` +
    `<button type="button" class="md-table-btn" data-table-fmt="png" data-orig="PNG" title="Copy table as PNG image" style="${btnStyle}">PNG</button>` +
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
  const needsDomPass =
    mathTokens.size > 0 ||
    linkTokens.size > 0 ||
    /<(?:a|input|table|img|video|audio|code)\b/i.test(raw) ||
    raw.includes("DUETMATHTOKEN") ||
    raw.includes("DUETLINKTOKEN") ||
    raw.includes("/api/uploads/") ||
    raw.includes("/api/files/raw") ||
    /\bclass\s*=/i.test(raw);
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

  // Strip non-task inputs, spoofed internal UI classes, and enforce safe link attributes
  for (const inp of Array.from(frag.querySelectorAll("input"))) {
    if (inp.getAttribute("type") !== "checkbox" || !inp.closest("li")) {
      inp.remove();
    }
  }
  for (const el of Array.from(frag.querySelectorAll(".md-table-btn, .md-task-cb, .md-file-ref, .md-thread-ref"))) {
    el.classList.remove("md-table-btn", "md-task-cb", "md-file-ref", "md-thread-ref");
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
  for (const a of Array.from(frag.querySelectorAll("a[href]"))) {
    const href = (a.getAttribute("href") || "").trim();
    if (!href || href.includes("*") || !isAllowedMediaHref(href)) continue;
    const label = (a.textContent || "").trim();
    const embed = createMediaEmbedEl(href, label);
    if (embed) {
      a.replaceWith(embed);
    }
  }

  // Also detect bare local upload media URLs in prose text nodes only (never inside <code>/<pre>/<a>/etc.)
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
    }
    if (changed) {
      if (lastIdx < txt.length) {
        repl.appendChild(document.createTextNode(txt.slice(lastIdx)));
      }
      textNode.parentNode?.replaceChild(repl, textNode);
    }
  }

  // Make task-list checkboxes interactive (remove disabled attribute and annotate index)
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

  // Attach 5-format table copy toolbar to every top-level rendered <table>
  for (const table of Array.from(frag.querySelectorAll("table"))) {
    if (table.parentElement?.closest("table, .md-table-wrap")) continue;
    const wrap = document.createElement("div");
    wrap.className = "md-table-wrap";
    wrap.setAttribute(
      "style",
      "margin:10px 0;border:1px solid var(--border);border-radius:8px;overflow:hidden;background:var(--surface);",
    );
    const tpl = document.createElement("template");
    tpl.innerHTML = buildTableToolbarHtml();
    wrap.appendChild(tpl.content);
    const scroll = document.createElement("div");
    scroll.className = "md-table-scroll";
    scroll.setAttribute("style", "overflow-x:auto;");
    table.replaceWith(wrap);
    scroll.appendChild(table);
    wrap.appendChild(scroll);
  }

  // Serve compact WebP thumbnails (?w=800) inline to save ~10x decoded image RAM while preserving full-res on click.
  // Always strip data-full-src on any <img> that isn't a verified /api/uploads/ or /api/files/raw path.
  // When a remote bearer token is active, defer loading via data-auth-src so ProseSegment hydrates blob URLs without 401s.
  const activeTargetUrl = getApiTarget()?.url || "";
  const isApiMediaPath = (s: string) =>
    s.startsWith("/api/uploads/") ||
    s.startsWith("/api/files/raw") ||
    (activeTargetUrl !== "" &&
      (s.startsWith(`${activeTargetUrl}/api/uploads/`) || s.startsWith(`${activeTargetUrl}/api/files/raw`)));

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

  if (linkifyFiles) {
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
let mermaidSeq = 0;
const MAX_MERMAID_SVG_CACHE = 64;
const mermaidSvgCache = new Map<string, string>();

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

function getMermaid() {
  if (!mermaidLoader) {
    mermaidLoader = import("mermaid")
      .then((mod) => {
        const m = mod.default;
        m.initialize({
          startOnLoad: false,
          theme: "dark",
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
            darkMode: true,
            background: "#0c0e13",
            primaryColor: "#1a2232",
            primaryTextColor: "#eceef2",
            primaryBorderColor: "#4f6b8a",
            secondaryColor: "#181d2b",
            secondaryTextColor: "#dbe7f5",
            tertiaryColor: "#141822",
            lineColor: "#7dd3fc",
            textColor: "#eceef2",
            mainBkg: "#161c28",
            nodeBorder: "#4e6b8a",
            clusterBkg: "#111520",
            clusterBorder: "#334155",
            edgeLabelBackground: "#111318",
            actorBkg: "#161c28",
            actorBorder: "#7dd3fc",
            actorTextColor: "#eceef2",
            signalColor: "#94a3b8",
            signalTextColor: "#eceef2",
          },
        });
        return m;
      })
      .catch((err) => {
        mermaidLoader = null;
        throw err;
      });
  }
  return mermaidLoader;
}

function MermaidFullscreenModal(props: { svg: string; onClose: () => void }) {
  const [scale, setScale] = createSignal(1);
  const [offset, setOffset] = createSignal({ x: 0, y: 0 });
  const [dragging, setDragging] = createSignal(false);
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
        style="position:fixed;inset:0;z-index:1200;background:rgba(6,8,12,0.88);display:flex;align-items:center;justify-content:center;padding:20px;"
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
              Mermaid Diagram
            </span>
            <span class="spacer" />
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
            style={`flex:1;overflow:hidden;position:relative;display:flex;align-items:center;justify-content:center;cursor:${dragging() ? "grabbing" : "grab"};user-select:none;background:#0c0e13;`}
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
              style={`transform:translate(${offset().x}px, ${offset().y}px) scale(${scale()});transform-origin:center center;`}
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
    () => (props.closed ? props.code.trim() : ""),
    (code) => {
      if (!code) return;
      const unsafeMsg = isUnsafeMermaid(code);
      if (unsafeMsg) {
        setSvg("");
        setError(unsafeMsg);
        return;
      }
      const cachedSvg = mermaidSvgCache.get(code);
      if (cachedSvg !== undefined) {
        mermaidSvgCache.delete(code);
        mermaidSvgCache.set(code, cachedSvg);
        setSvg(cachedSvg);
        setError("");
        return;
      }
      let cancelled = false;
      const renderId = `duet-mmd-${++mermaidSeq}`;
      void getMermaid()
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
          mermaidSvgCache.set(code, clean);
          setSvg(clean);
          setError("");
        })
        .catch((err) => {
          // Clean up any stray error element mermaid may have appended, even if cancelled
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
          <div class="md-diagram-svg" innerHTML={svg()} />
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
        <div class="md-diagram-svg" innerHTML={safeSvg()} />
      </Show>
    </div>
  );
}

function CodeBlock(props: {
  lang: string;
  text: string;
  closed?: boolean;
  onRunInTerminal?: (cmd: string) => void;
  onPreviewImage?: (url: string, alt: string, images?: string[], initialIndex?: number) => void;
}) {
  const [copied, setCopied] = createSignal(false);
  const [running, setRunning] = createSignal(false);
  const [runResult, setRunResult] = createSignal<LabRunResponse | null>(null);
  const [hlReady, setHlReady] = createSignal(Boolean(cachedHl));
  const [htmlPreviewOpen, setHtmlPreviewOpen] = createSignal(false);
  const [wrapped, setWrapped] = createSignal(false);
  const [expanded, setExpanded] = createSignal(false);

  const lineCount = createMemo(() => (props.text ? props.text.split("\n").length : 0));
  const isLongCode = () => props.closed !== false && lineCount() > 40;
  const isFolded = () => isLongCode() && !expanded();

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
    return cachedHl.highlightCode(props.text, props.lang);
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
        <button
          type="button"
          class={`md-code-icon-btn md-code-icon-hover ${wrapped() ? "active" : ""}`}
          onClick={() => setWrapped((v) => !v)}
          title={wrapped() ? "Disable wrap lines" : "Wrap lines"}
          aria-label={wrapped() ? "Disable wrap lines" : "Wrap lines"}
        >
          <IconWrapText size={12} />
        </button>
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
    </div>
  );
}

function ProseSegment(props: {
  text: string;
  hasFileOpener: boolean;
  hasThreadOpener: boolean;
  imageBaseDir?: string;
  skipCache?: boolean;
  onClick: (e: MouseEvent) => void;
}) {
  let containerRef: HTMLDivElement | undefined;
  const html = createMemo(() => {
    if (hasMathSyntax(props.text)) void katexReady();
    return renderProseHtml(
      props.text,
      props.hasFileOpener,
      props.hasThreadOpener,
      Boolean(props.skipCache),
      props.imageBaseDir || "",
    );
  });

  createEffect(
    () => html(),
    () => {
      const root = containerRef;
      if (!root) return;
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
        const authSrc = (el.getAttribute("data-auth-src") || "").trim();
        const isSvg = /\.svg(?:[?#]|$)/i.test(authSrc);
        if (!authSrc || (!needsAuthorizedFetch(authSrc) && !isSvg)) continue;
        const list = byUrl.get(authSrc);
        if (list) list.push(el);
        else byUrl.set(authSrc, [el]);
      }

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

  return <div ref={containerRef} class="md-html" onClick={props.onClick} innerHTML={html()} />;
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
    return props.text.length >= 60;
  };

  const handleProseClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    // 5-format table copy toolbar buttons
    const tableBtn = target.closest(".md-table-btn") as HTMLButtonElement | null;
    if (tableBtn) {
      e.preventDefault();
      e.stopPropagation();
      const wrap = tableBtn.closest(".md-table-wrap");
      const table = wrap?.querySelector("table") as HTMLTableElement | null;
      const fmt = tableBtn.getAttribute("data-table-fmt") || "";
      if (table && fmt) {
        const orig = tableBtn.getAttribute("data-orig") || fmt.toUpperCase();
        const flashCopied = () => {
          tableBtn.textContent = "Copied!";
          tableBtn.style.color = "var(--ok)";
          tableBtn.style.borderColor = "var(--ok)";
          window.setTimeout(() => {
            tableBtn.textContent = orig;
            tableBtn.style.color = "var(--text-muted)";
            tableBtn.style.borderColor = "var(--border)";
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
                      skipCache={Boolean(props.streaming) && idx === segmentCount() - 1}
                      onClick={handleProseClick}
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
    </div>
    </Show>
  );
}
