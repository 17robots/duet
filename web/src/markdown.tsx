import { For, Loading, Show, createEffect, createMemo, createSignal, lazy } from "solid-js";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { api } from "./api";
import {
  IconCheck,
  IconChevronsDownUp,
  IconChevronsUpDown,
  IconCode,
  IconCopy,
  IconEye,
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

let hlLoader: Promise<typeof import("./highlighter")> | null = null;
let cachedHl: (typeof import("./highlighter")) | null = null;
function loadHighlighter() {
  if (!hlLoader) {
    hlLoader = import("./highlighter").then((mod) => {
      cachedHl = mod;
      return mod;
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

const MAX_SEGMENTS_CACHE = 100;
const segmentsCache = new Map<string, Segment[]>();

/**
 * Splits text into markdown prose segments and fenced code/diagram blocks so
 * Mermaid diagrams, SVG previews, and syntax-highlighted code blocks can mount
 * as reactive Solid components without clobbering state during live streaming.
 */
function splitSegments(source: string): Segment[] {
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
    const emitChunk = () => {
      const joined = chunk.join("\n").trim();
      if (joined.length > 0) {
        out.push({ kind: "markdown", text: joined });
      }
      chunk = [];
    };
    for (let j = 0; j < prose.length; j++) {
      const line = prose[j];
      if (line.trim().length === 0) {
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
  if (source.length <= 24576) {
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
  if (href.startsWith("#") || href.startsWith("//") || href.startsWith("/api/")) return null;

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

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const MAX_PROSE_CACHE = 160;
const proseHtmlCache = new Map<string, string>();

function renderProseHtml(md: string, linkifyFiles: boolean, linkifyThreads = false): string {
  const key = (linkifyFiles ? "1" : "0") + (linkifyThreads ? "1:" : "0:") + md;
  const cached = proseHtmlCache.get(key);
  if (cached !== undefined) {
    proseHtmlCache.delete(key);
    proseHtmlCache.set(key, cached);
    return cached;
  }
  let raw = marked.parse(md, { async: false }) as string;
  // Convert markdown thread/subagent links (t3://thread/..., duet://thread/..., conversation://...)
  // and local file links BEFORE DOMPurify strips non-http(s) custom schemes.
  if (linkifyFiles || linkifyThreads) {
    raw = raw.replace(
      /<a\s+[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
      (full, href: string, inner: string) => {
        if (linkifyThreads) {
          const threadRef = parseThreadRefHref(href);
          if (threadRef) {
            const safeRef = escapeHtmlAttr(threadRef);
            const cleanInner = inner.replace(/^<code>([\s\S]*)<\/code>$/i, "$1");
            return `<button type="button" class="md-thread-ref" data-thread-ref="${safeRef}" title="Open thread in the next chat column">${cleanInner}<span class="md-thread-ref-arrow" aria-hidden="true">↗</span></button>`;
          }
        }
        if (linkifyFiles) {
          const parsed = parseLocalFileHref(href);
          if (!parsed) return full;
          const safePath = escapeHtmlAttr(parsed.path);
          const lineAttr = parsed.line ? ` data-file-line="${parsed.line}"` : "";
          const lineSuffix = parsed.line ? `:${parsed.line}` : "";
          const cleanInner = inner.replace(/^<code>([\s\S]*)<\/code>$/i, "$1");
          return `<button type="button" class="md-file-ref" data-file-path="${safePath}"${lineAttr} title="Open ${safePath}${lineSuffix} in Files pane">${cleanInner}</button>`;
        }
        return full;
      },
    );
  }
  let html = DOMPurify.sanitize(raw, {
    ADD_ATTR: [
      "target",
      "rel",
      "type",
      "checked",
      "disabled",
      "data-file-path",
      "data-file-line",
      "data-thread-ref",
    ],
  });
  // Serve compact WebP thumbnails (?w=800) inline to save ~10x decoded image RAM while preserving full-res on click.
  html = html.replace(
    /<img\s+([^>]*?)src="(\/api\/uploads\/[^"?]+\.(?:png|jpe?g|webp))"/gi,
    (_m, pre: string, src: string) =>
      `<img ${pre}src="${src}?w=800" data-full-src="${src}" loading="lazy" decoding="async"`,
  );
  if (linkifyFiles) {
    html = html.replace(/<code>([^<]+)<\/code>/g, (full, inner: string) => {
      const trimmed = inner.trim();
      const m = trimmed.match(FILE_REF_RE);
      if (!m) return full;
      const safePath = escapeHtmlAttr(m[1]);
      const lineAttr = m[2] ? ` data-file-line="${m[2]}"` : "";
      return `<button type="button" class="md-file-ref" data-file-path="${safePath}"${lineAttr} title="Open ${safePath}${m[2] ? `:${m[2]}` : ""} in Files pane">${trimmed}</button>`;
    });
  }
  if (md.length <= 24576) {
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

function getMermaid() {
  if (!mermaidLoader) {
    mermaidLoader = import("mermaid").then((mod) => {
      const m = mod.default;
      m.initialize({
        startOnLoad: false,
        theme: "dark",
        securityLevel: "strict",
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
    });
  }
  return mermaidLoader;
}

function MermaidDiagram(props: { code: string; closed: boolean }) {
  const [svg, setSvg] = createSignal("");
  const [error, setError] = createSignal("");
  const [view, setView] = createSignal<"diagram" | "source">("diagram");
  const [copied, setCopied] = createSignal(false);

  createEffect(
    () => ({ code: props.code.trim(), closed: props.closed }),
    ({ code, closed }) => {
      if (!code || !closed) return;
      let cancelled = false;
      const renderId = `duet-mmd-${++mermaidSeq}`;
      void getMermaid()
        .then((m) => m.render(renderId, code))
        .then((res) => {
          if (cancelled) return;
          const clean = DOMPurify.sanitize(res.svg, {
            USE_PROFILES: { svg: true, svgFilters: true },
            ADD_TAGS: ["foreignObject"],
          });
          setSvg(clean);
          setError("");
        })
        .catch((err) => {
          if (cancelled) return;
          // Clean up any stray error element mermaid may have appended
          document.getElementById(`d${renderId}`)?.remove();
          setError(err instanceof Error ? err.message : "Invalid Mermaid syntax");
        });
      return () => {
        cancelled = true;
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
    </div>
  );
}

function SvgPreview(props: { code: string }) {
  const [view, setView] = createSignal<"preview" | "source">("preview");
  const [copied, setCopied] = createSignal(false);
  const safeSvg = createMemo(() =>
    DOMPurify.sanitize(props.code, { USE_PROFILES: { svg: true, svgFilters: true } }),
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
      void loadHighlighter().then(() => setHlReady(true));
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
              <HtmlRenderCard title="HTML Preview" html={props.text} />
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
                <pre class={`md-code-pre ${wrapped() ? "is-wrapped" : ""}`}>
                  <code>{props.text}</code>
                </pre>
              }
            >
              <pre class={`md-code-pre ${wrapped() ? "is-wrapped" : ""}`}>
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
          title={wrapped() ? "Disable line wrapping" : "Toggle line wrapping"}
          aria-label="Toggle line wrapping"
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
  onClick: (e: MouseEvent) => void;
}) {
  const html = createMemo(() =>
    renderProseHtml(props.text, props.hasFileOpener, props.hasThreadOpener),
  );
  return <div class="md-html" onClick={props.onClick} innerHTML={html()} />;
}

export function RichText(props: {
  text: string;
  mono?: boolean;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenThreadRef?: (threadRef: string) => void;
  onOpenPr?: (pr: PrReference) => void;
  embedPrs?: PrReference[];
  embedPrDir?: string;
  activePrKey?: string;
  onPreviewImage?: (url: string, alt: string) => void;
  onRunInTerminal?: (cmd: string) => void;
  onSubmitInlinePrompt?: (formattedText: string) => void;
}) {
  if (props.mono) {
    return (
      <pre class="md-shell-pre">
        <code>{props.text}</code>
      </pre>
    );
  }
  const segments = createMemo(() => splitSegments(props.text));
  // Anchor each PR owned by this turn right below the exact markdown paragraph where it first appears
  const prPlacementBySegIdx = createMemo(() => {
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
  });
  const handleProseClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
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
    if (img && props.onPreviewImage) {
      e.preventDefault();
      e.stopPropagation();
      props.onPreviewImage(img.getAttribute("data-full-src") || img.src, img.alt || "Image");
      return;
    }
    const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
    if (anchor) {
      const href = (anchor.getAttribute("href") || "").trim();
      if (href.startsWith("http://") || href.startsWith("https://")) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.ctrlKey && !e.metaKey && !e.shiftKey && props.onOpenPr) {
          const pr = parsePrUrl(href);
          if (pr) {
            props.onOpenPr(pr);
            return;
          }
        }
        openInExternalBrowser(href);
      }
    }
  };
  return (
    <div class="md-prose">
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
                            <HtmlRenderCard title="Interactive HTML" html={cs().text} />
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
    </div>
  );
}
