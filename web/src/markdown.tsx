import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import lua from "highlight.js/lib/languages/lua";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { api } from "./api";
import type { LabRunResponse } from "./types";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("sh", bash);
hljs.registerLanguage("shell", bash);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("css", css);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("go", go);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("js", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("lua", lua);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("md", markdown);
hljs.registerLanguage("python", python);
hljs.registerLanguage("py", python);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("rs", rust);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("html", xml);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("yml", yaml);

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

/**
 * Splits text into markdown prose segments and fenced code/diagram blocks so
 * Mermaid diagrams, SVG previews, and syntax-highlighted code blocks can mount
 * as reactive Solid components without clobbering state during live streaming.
 */
function splitSegments(source: string): Segment[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const out: Segment[] = [];
  let prose: string[] = [];
  let i = 0;

  const flushProse = () => {
    const joined = prose.join("\n").trim();
    if (joined.length > 0) {
      out.push({ kind: "markdown", text: joined });
    }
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
  return out;
}

const FILE_REF_RE =
  /^([A-Za-z0-9_./-]+\.(?:dyn|dcf|tsx?|jsx?|css|scss|html|json|md|py|rs|go|c|cc|cpp|h|hpp|zig|lua|sh|bash|sql|toml|ya?ml|txt|env|lock))(?::(\d+)(?:-\d+)?)?$/;

function renderProseHtml(md: string, linkifyFiles: boolean): string {
  const raw = marked.parse(md, { async: false }) as string;
  let html = DOMPurify.sanitize(raw, {
    ADD_ATTR: ["target", "rel", "type", "checked", "disabled"],
  });
  if (linkifyFiles) {
    html = html.replace(/<code>([^<]+)<\/code>/g, (full, inner: string) => {
      const trimmed = inner.trim();
      const m = trimmed.match(FILE_REF_RE);
      if (!m) return full;
      const safePath = m[1].replace(/"/g, "");
      const lineAttr = m[2] ? ` data-file-line="${m[2]}"` : "";
      return `<button type="button" class="md-file-ref" data-file-path="${safePath}"${lineAttr} title="Open ${safePath}${m[2] ? `:${m[2]}` : ""} in Files pane">${trimmed}</button>`;
    });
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

function CodeBlock(props: { lang: string; text: string }) {
  const [copied, setCopied] = createSignal(false);
  const [running, setRunning] = createSignal(false);
  const [runResult, setRunResult] = createSignal<LabRunResponse | null>(null);

  const labLang = () => RUNNABLE_LANG_MAP[props.lang.toLowerCase()] ?? "";

  const highlightedHtml = createMemo(() => {
    try {
      if (props.lang && hljs.getLanguage(props.lang)) {
        return hljs.highlight(props.text, { language: props.lang, ignoreIllegals: true }).value;
      }
      if (props.text.length < 12000) {
        return hljs.highlightAuto(props.text).value;
      }
    } catch {
      // Fallback to plain escaped text
    }
    return "";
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

  return (
    <div class="md-code-wrap">
      <div class="md-code-bar">
        <span class="md-lang-tag">{props.lang || "code"}</span>
        <div class="md-bar-actions">
          <Show when={labLang()}>
            <button
              type="button"
              class="md-run-btn"
              disabled={running()}
              onClick={() => void runInline()}
              title={`Run with ${labLang()} via Code Lab`}
            >
              {running() ? "Running…" : "▶ Run"}
            </button>
          </Show>
          <button type="button" class="md-copy-btn" onClick={copy}>
            {copied() ? "Copied ✓" : "Copy"}
          </button>
        </div>
      </div>
      <Show
        when={highlightedHtml()}
        fallback={
          <pre class="md-code-pre">
            <code>{props.text}</code>
          </pre>
        }
      >
        <pre class="md-code-pre">
          <code class="hljs" innerHTML={highlightedHtml()} />
        </pre>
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
  );
}

export function RichText(props: {
  text: string;
  mono?: boolean;
  onOpenFile?: (path: string, line?: number) => void;
  onPreviewImage?: (url: string, alt: string) => void;
}) {
  if (props.mono) {
    return (
      <pre class="md-shell-pre">
        <code>{props.text}</code>
      </pre>
    );
  }
  const segments = createMemo(() => splitSegments(props.text));
  const handleProseClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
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
      props.onPreviewImage(img.src, img.alt || "Image");
    }
  };
  return (
    <div class="md-prose">
      <For each={segments()}>
        {(seg) => {
          if (seg.kind === "code") {
            if (seg.lang === "mermaid") {
              return <MermaidDiagram code={seg.text} closed={seg.closed} />;
            }
            if (seg.lang === "svg" && seg.closed) {
              return <SvgPreview code={seg.text} />;
            }
            return <CodeBlock lang={seg.lang} text={seg.text} />;
          }
          return (
            <div
              class="md-html"
              onClick={handleProseClick}
              innerHTML={renderProseHtml(seg.text, Boolean(props.onOpenFile))}
            />
          );
        }}
      </For>
    </div>
  );
}
