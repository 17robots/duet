import { Show, createEffect, createMemo, createSignal } from "solid-js";
import { api, resolveAssetUrl } from "./api";
import {
  IconCheck,
  IconCode,
  IconCopy,
  IconDownload,
  IconEye,
  IconFocus,
  IconRefresh,
} from "./icons";

export interface HtmlRenderCardProps {
  id?: string;
  title?: string;
  html?: string;
  url?: string;
  initialHeight?: number;
  defaultView?: "preview" | "source";
}

let frameSeq = 0;
const MAX_HTML_DOC_CACHE = 32;
const MAX_HTML_HEIGHT_CACHE = 64;
const htmlDocCache = new Map<string, string>();
const htmlHeightCache = new Map<string, number>();

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, max: number) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function readThemeVars(): Record<string, string> {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const isLight = root.getAttribute("data-theme") === "paper";
  const bg = v("--bg", isLight ? "#f5f5f7" : "#0c0c0d");
  const fg = v("--text", isLight ? "#111318" : "#f2f2f3");
  const mutedFg = v("--text-muted", isLight ? "#64748b" : "#8e8e98");
  const card = v("--surface", isLight ? "#ffffff" : "#141417");
  const secondary = v("--surface-2", isLight ? "#eef0f4" : "#1d1d22");
  const border = v("--border", isLight ? "rgba(15,23,42,0.1)" : "rgba(255,255,255,0.09)");
  const accent = v("--accent", isLight ? "#0284c7" : "#7dd3fc");
  const accentSoft = v("--accent-soft", isLight ? "rgba(2,132,199,0.12)" : "rgba(125,211,252,0.14)");
  const green = v("--green", isLight ? "#059669" : "#34d399");
  const amber = v("--amber", isLight ? "#d97706" : "#fbbf24");
  const red = v("--red", isLight ? "#dc2626" : "#f87171");
  const mono = v("--mono", 'ui-monospace, "SFMono-Regular", Menlo, monospace');
  const sans = v("--sans", '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif');

  return {
    "--background": bg,
    "--foreground": fg,
    "--card": card,
    "--card-foreground": fg,
    "--popover": card,
    "--popover-foreground": fg,
    "--secondary": secondary,
    "--secondary-foreground": fg,
    "--muted": secondary,
    "--muted-foreground": mutedFg,
    "--border": border,
    "--ring": accent,
    "--primary": isLight ? "#111318" : "#f4f4f5",
    "--primary-foreground": isLight ? "#ffffff" : "#0c0c0d",
    "--accent": accent,
    "--accent-foreground": isLight ? "#ffffff" : "#0b1220",
    "--accent-surface": accentSoft,
    "--destructive": red,
    "--destructive-foreground": "#ffffff",
    "--destructive-surface": isLight ? "rgba(220,38,38,0.10)" : "rgba(248,113,113,0.14)",
    "--warning": amber,
    "--warning-foreground": "#111318",
    "--warning-surface": isLight ? "rgba(217,119,6,0.10)" : "rgba(251,191,36,0.14)",
    "--success": green,
    "--success-foreground": "#06150f",
    "--info": accent,
    "--info-foreground": "#0b1220",
    "--code-background": isLight ? "#f1f3f7" : "#111216",
    "--chart-1": accent,
    "--chart-2": green,
    "--chart-3": amber,
    "--chart-4": isLight ? "#7c3aed" : "#c4b5fd",
    "--chart-5": red,
    "--chart-6": isLight ? "#0e7490" : "#67e8f9",
    "--radius": "10px",
    "--font-sans": sans,
    "--font-mono": mono,
    "color-scheme": isLight ? "light" : "dark",
  };
}

function buildSandboxedDocument(rawHtml: string, frameId: string, vars: Record<string, string>): string {
  const varLines = Object.entries(vars)
    .map(([k, val]) => `${k}: ${val};`)
    .join("\n    ");
  const injectedHead = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none';" />
<style id="__duet_theme_base">
  :root {
    ${varLines}
  }
  *, *::before, *::after {
    box-sizing: border-box;
  }
  html, body {
    background: transparent !important;
    color: var(--foreground);
    font-family: var(--font-sans);
    margin: 0;
    padding: 4px 2px;
    overflow-x: hidden;
    overflow-y: hidden;
    -webkit-font-smoothing: antialiased;
  }
</style>
<script>
(function() {
  var FID = ${JSON.stringify(frameId)};
  var lastH = 0;
  var rafId = 0;
  function measureNow() {
    rafId = 0;
    var body = document.body;
    if (!body) return;
    var bottom = 0;
    var kids = body.children;
    for (var i = 0; i < kids.length; i++) {
      var r = kids[i].getBoundingClientRect();
      if (r.height > 0 && r.bottom > bottom) bottom = r.bottom;
    }
    var h = Math.ceil(bottom > 24 ? bottom + 8 : (body.scrollHeight || 0));
    if (h >= 24 && Math.abs(h - lastH) >= 2) {
      lastH = h;
      try { window.parent.postMessage({ type: "duet:html-height", id: FID, height: h }, "*"); } catch (e) {}
    }
  }
  function scheduleMeasure() {
    if (rafId) return;
    rafId = requestAnimationFrame(measureNow);
  }
  window.addEventListener("message", function(ev) {
    var d = ev && ev.data;
    if (!d || d.type !== "duet:html-theme" || !d.vars) return;
    var root = document.documentElement;
    Object.keys(d.vars).forEach(function(k) {
      if (k === "color-scheme") root.style.colorScheme = d.vars[k];
      else root.style.setProperty(k, d.vars[k]);
    });
    setTimeout(scheduleMeasure, 30);
  });
  window.addEventListener("load", function() {
    measureNow();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(scheduleMeasure).catch(function() {});
    }
    setTimeout(scheduleMeasure, 100);
    setTimeout(scheduleMeasure, 350);
    if (typeof ResizeObserver !== "undefined" && document.body) {
      var ro = new ResizeObserver(scheduleMeasure);
      ro.observe(document.body);
    }
    if (typeof MutationObserver !== "undefined" && document.body) {
      var mo = new MutationObserver(scheduleMeasure);
      mo.observe(document.body, { childList: true, subtree: true, attributes: true });
    }
  });
  document.addEventListener("DOMContentLoaded", measureNow);
})();
</script>`;

  const trimmed = rawHtml.trim();
  const hasHtmlTag = /<html[\s>]/i.test(trimmed);
  const hasHeadClose = /<\/head>/i.test(trimmed);
  const hasHeadOpen = /<head[\s>]/i.test(trimmed);

  if (hasHeadOpen) {
    return trimmed.replace(/<head([^>]*)>/i, `<head$1>\n${injectedHead}`);
  }
  if (hasHeadClose) {
    return trimmed.replace(/<\/head>/i, `${injectedHead}\n</head>`);
  }
  if (hasHtmlTag) {
    return trimmed.replace(/<html([^>]*)>/i, `<html$1>\n<head><meta charset="utf-8" />${injectedHead}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />${injectedHead}</head><body>${trimmed}</body></html>`;
}

export function HtmlRenderCard(props: HtmlRenderCardProps) {
  const frameId = props.id || `duet-html-${++frameSeq}`;
  const cacheKey = () => props.url || props.id || "";
  const initialCachedHtml = props.html || (props.url ? htmlDocCache.get(props.url) ?? "" : "");
  const cachedHeight =
    (props.url ? htmlHeightCache.get(props.url) : undefined) ??
    (props.id ? htmlHeightCache.get(props.id) : undefined);
  const initialHeightVal = cachedHeight ?? props.initialHeight ?? 180;

  const [view, setView] = createSignal<"preview" | "source">(props.defaultView ?? "preview");
  const [rawSource, setRawSource] = createSignal<string>(initialCachedHtml);
  const [loading, setLoading] = createSignal<boolean>(!initialCachedHtml && Boolean(props.url));
  const [loadErr, setLoadErr] = createSignal<string>("");
  const [height, setHeight] = createSignal<number>(
    Math.max(48, Math.min(2600, initialHeightVal)),
  );
  const [frameReady, setFrameReady] = createSignal<boolean>(Boolean(cachedHeight));
  const [expandedModal, setExpandedModal] = createSignal(false);
  const [copiedHtml, setCopiedHtml] = createSignal(false);
  const [pngState, setPngState] = createSignal<"idle" | "busy" | "done" | "err">("idle");
  const [reloadNonce, setReloadNonce] = createSignal(0);

  let iframeRef: HTMLIFrameElement | undefined;
  let modalIframeRef: HTMLIFrameElement | undefined;
  let stageRef: HTMLDivElement | undefined;
  let loadedUrl = initialCachedHtml && props.url ? props.url : "";

  // Keep rawSource synced without unmounting/refetching when the same URL re-renders on live sync
  createEffect(
    () => [props.html ?? "", props.url ?? ""] as const,
    ([html, url]) => {
      if (html !== "") {
        if (rawSource() !== html) setRawSource(html);
        setLoading(false);
        setLoadErr("");
        return;
      }
      if (!url) return;
      if (url === loadedUrl && rawSource()) {
        setLoading(false);
        return;
      }
      const cached = htmlDocCache.get(url);
      if (cached) {
        loadedUrl = url;
        if (rawSource() !== cached) setRawSource(cached);
        setLoading(false);
        setLoadErr("");
        return;
      }
      let cancelled = false;
      setLoading(true);
      setLoadErr("");
      void fetch(resolveAssetUrl(url))
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return await res.text();
        })
        .then((txt) => {
          if (cancelled) return;
          setBoundedMap(htmlDocCache, url, txt, MAX_HTML_DOC_CACHE);
          loadedUrl = url;
          setRawSource(txt);
          setLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setLoadErr(err instanceof Error ? err.message : "Failed loading HTML artifact");
          setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    },
  );

  // Listen for iframe auto-height updates and live theme changes
  createEffect(
    () => true,
    () => {
      const onMsg = (ev: MessageEvent) => {
        if (ev.source !== iframeRef?.contentWindow && ev.source !== modalIframeRef?.contentWindow) return;
        const d = ev.data as { type?: string; id?: string; height?: number } | null;
        if (!d || d.type !== "duet:html-height" || d.id !== frameId) return;
        const nextH = Number(d.height);
        if (Number.isFinite(nextH) && nextH >= 24) {
          const clamped = Math.max(48, Math.min(2600, Math.ceil(nextH)));
          if (Math.abs(clamped - height()) >= 3) {
            setHeight(clamped);
            const ck = cacheKey();
            if (ck) setBoundedMap(htmlHeightCache, ck, clamped, MAX_HTML_HEIGHT_CACHE);
          }
          if (!frameReady()) setFrameReady(true);
        }
      };
      window.addEventListener("message", onMsg);

      const obs = new MutationObserver(() => {
        const vars = readThemeVars();
        try {
          iframeRef?.contentWindow?.postMessage({ type: "duet:html-theme", vars }, "*");
          modalIframeRef?.contentWindow?.postMessage({ type: "duet:html-theme", vars }, "*");
        } catch {
          // ignore cross-origin postMessage errors
        }
      });
      obs.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme", "data-accent"],
      });

      return () => {
        window.removeEventListener("message", onMsg);
        obs.disconnect();
      };
    },
  );

  // Escape closes fullscreen modal
  createEffect(
    () => expandedModal(),
    (isOpen) => {
      if (!isOpen) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setExpandedModal(false);
        }
      };
      window.addEventListener("keydown", onKey, true);
      return () => window.removeEventListener("keydown", onKey, true);
    },
  );

  const srcDoc = createMemo(() => {
    void reloadNonce();
    const src = rawSource();
    if (!src) return "";
    return buildSandboxedDocument(src, frameId, readThemeVars());
  });

  const copySource = () => {
    void navigator.clipboard?.writeText(rawSource()).then(() => {
      setCopiedHtml(true);
      setTimeout(() => setCopiedHtml(false), 1400);
    });
  };

  // T3 Code-style high-res PNG snapshot copy via Duet's headless Chromium html_preview renderer
  const copyPngSnapshot = async () => {
    if (pngState() === "busy") return;
    const html = rawSource();
    if (!html) return;
    setPngState("busy");
    try {
      const isLight = document.documentElement.getAttribute("data-theme") === "paper";
      const width = Math.max(480, Math.min(1200, Math.round(stageRef?.clientWidth || 760)));
      const res = await api.htmlPreview({
        html,
        width,
        appearance: isLight ? "light" : "dark",
      });
      if (!res.ok || !res.screenshot_url) {
        throw new Error(res.error || "Render failed");
      }
      const imgRes = await fetch(resolveAssetUrl(res.screenshot_url));
      const blob = await imgRes.blob();
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ [blob.type || "image/png"]: blob })]);
        setPngState("done");
      } else {
        // Fallback: download PNG if clipboard image API unavailable
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = `${(props.title || "visual").toLowerCase().replace(/[^a-z0-9]+/g, "-") || "visual"}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        setPngState("done");
      }
      setTimeout(() => setPngState("idle"), 1600);
    } catch {
      setPngState("err");
      setTimeout(() => setPngState("idle"), 1800);
    }
  };

  const downloadHtml = () => {
    const blob = new Blob([rawSource()], { type: "text/html;charset=utf-8" });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = (props.title || "duet-visual")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    a.href = blobUrl;
    a.download = `${slug || "visual"}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  };

  return (
    <>
      <div class={`html-render-embed ${view() === "source" ? "is-source" : ""}`}>
        {/* Floating minimal T3-style corner controls (revealed quietly on hover, always visible in Source mode) */}
        <div class="html-render-float-bar">
          <Show when={props.title && props.title !== "Interactive HTML"}>
            <span class="html-render-float-title" title={props.title}>
              {props.title}
            </span>
          </Show>
          <button
            type="button"
            class={`html-float-btn ${view() === "source" ? "active" : ""}`}
            title={view() === "preview" ? "View HTML source" : "Back to live preview"}
            onClick={() => setView((v) => (v === "preview" ? "source" : "preview"))}
          >
            <Show when={view() === "preview"} fallback={<IconEye size={12} />}>
              <IconCode size={12} />
            </Show>
          </button>
          <button
            type="button"
            class={`html-float-btn ${pngState() === "done" ? "ok" : ""}`}
            title="Copy high-res PNG snapshot"
            disabled={pngState() === "busy"}
            onClick={() => void copyPngSnapshot()}
          >
            <Show
              when={pngState() === "done"}
              fallback={<span>{pngState() === "busy" ? "…" : pngState() === "err" ? "Err" : "PNG"}</span>}
            >
              <IconCheck size={12} />
            </Show>
          </button>
          <button
            type="button"
            class={`html-float-btn ${copiedHtml() ? "ok" : ""}`}
            title="Copy HTML source"
            onClick={copySource}
          >
            <Show when={copiedHtml()} fallback={<IconCopy size={12} />}>
              <IconCheck size={12} />
            </Show>
          </button>
          <button
            type="button"
            class="html-float-btn"
            title="Reload visual"
            onClick={() => {
              setFrameReady(false);
              setReloadNonce((n) => n + 1);
            }}
          >
            <IconRefresh size={12} />
          </button>
          <button
            type="button"
            class="html-float-btn"
            title="Download .html"
            onClick={downloadHtml}
          >
            <IconDownload size={12} />
          </button>
          <button
            type="button"
            class="html-float-btn"
            title="Expand fullscreen"
            onClick={() => setExpandedModal(true)}
          >
            <IconFocus size={12} />
          </button>
        </div>

        <Show
          when={!loading()}
          fallback={<div class="html-render-status">Rendering visual…</div>}
        >
          <Show
            when={!loadErr()}
            fallback={<div class="turn-error">{loadErr()}</div>}
          >
            <Show
              when={view() === "preview"}
              fallback={
                <pre class="md-code-pre html-render-source">
                  <code>{rawSource()}</code>
                </pre>
              }
            >
              <div ref={stageRef} class="html-render-stage">
                <iframe
                  ref={(el) => {
                    iframeRef = el;
                  }}
                  class={`html-render-iframe ${frameReady() ? "is-ready" : ""}`}
                  title={props.title || "Interactive HTML"}
                  sandbox="allow-scripts"
                  srcdoc={srcDoc()}
                  style={{ height: `${height()}px` }}
                  onLoad={() => setFrameReady(true)}
                />
              </div>
            </Show>
          </Show>
        </Show>
      </div>

      <Show when={expandedModal()}>
        <div
          class="html-modal-backdrop"
          onClick={() => setExpandedModal(false)}
        >
          <div
            class="html-modal-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="html-modal-head">
              <span class="html-render-title">{props.title || "Interactive Visual"}</span>
              <span class="spacer" />
              <button
                type="button"
                class="mini-btn"
                disabled={pngState() === "busy"}
                onClick={() => void copyPngSnapshot()}
              >
                {pngState() === "busy" ? "Capturing…" : pngState() === "done" ? "Copied PNG" : "Copy PNG"}
              </button>
              <button type="button" class="mini-btn" onClick={downloadHtml}>
                Download .html
              </button>
              <button
                type="button"
                class="mini-btn"
                onClick={() => setExpandedModal(false)}
              >
                Close
              </button>
            </div>
            <div class="html-modal-body">
              <iframe
                ref={(el) => {
                  modalIframeRef = el;
                }}
                class="html-modal-iframe"
                title={props.title || "Interactive HTML"}
                sandbox="allow-scripts"
                srcdoc={srcDoc()}
              />
            </div>
          </div>
        </div>
      </Show>
    </>
  );
}
