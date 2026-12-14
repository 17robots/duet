import { Show, createEffect, createMemo, createSignal } from "solid-js";
import { resolveAssetUrl } from "./api";

export interface HtmlRenderCardProps {
  id?: string;
  title?: string;
  html?: string;
  url?: string;
  initialHeight?: number;
  defaultView?: "preview" | "source";
}

let frameSeq = 0;
const MAX_HTML_DOC_CACHE = 24;
const MAX_HTML_HEIGHT_CACHE = 48;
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
  const injectedHead = `<style id="__duet_theme_base">
  :root {
    ${varLines}
  }
  html, body {
    background: transparent !important;
    color: var(--foreground);
    font-family: var(--font-sans);
    margin: 0;
    padding: 8px;
    overflow-x: hidden;
    -webkit-font-smoothing: antialiased;
  }
</style>
<script>
(function() {
  var FID = ${JSON.stringify(frameId)};
  var lastH = 0;
  function measure() {
    var body = document.body;
    if (!body) return;
    var bottom = 0;
    var kids = body.children;
    for (var i = 0; i < kids.length; i++) {
      var r = kids[i].getBoundingClientRect();
      if (r.bottom > bottom) bottom = r.bottom;
    }
    var h = Math.ceil(bottom > 40 ? bottom + 12 : (body.scrollHeight || 0));
    if (h > 40 && Math.abs(h - lastH) >= 3) {
      lastH = h;
      try { window.parent.postMessage({ type: "duet:html-height", id: FID, height: h }, "*"); } catch (e) {}
    }
  }
  window.addEventListener("message", function(ev) {
    var d = ev && ev.data;
    if (!d || d.type !== "duet:html-theme" || !d.vars) return;
    var root = document.documentElement;
    Object.keys(d.vars).forEach(function(k) {
      if (k === "color-scheme") root.style.colorScheme = d.vars[k];
      else root.style.setProperty(k, d.vars[k]);
    });
    setTimeout(measure, 30);
  });
  window.addEventListener("load", function() {
    measure();
    setTimeout(measure, 120);
    setTimeout(measure, 400);
    if (typeof ResizeObserver !== "undefined" && document.body) {
      var ro = new ResizeObserver(function() { measure(); });
      ro.observe(document.body);
    }
    if (typeof MutationObserver !== "undefined" && document.body) {
      var mo = new MutationObserver(function() { measure(); });
      mo.observe(document.body, { childList: true, subtree: true, attributes: true });
    }
  });
  document.addEventListener("DOMContentLoaded", measure);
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
  const initialCachedHeight =
    (props.url ? htmlHeightCache.get(props.url) : undefined) ??
    (props.id ? htmlHeightCache.get(props.id) : undefined) ??
    props.initialHeight ??
    420;
  const [view, setView] = createSignal<"preview" | "source">(props.defaultView ?? "preview");
  const [rawSource, setRawSource] = createSignal<string>(initialCachedHtml);
  const [loading, setLoading] = createSignal<boolean>(!initialCachedHtml && Boolean(props.url));
  const [loadErr, setLoadErr] = createSignal<string>("");
  const [height, setHeight] = createSignal<number>(
    Math.max(120, Math.min(2400, initialCachedHeight)),
  );
  const [collapsed, setCollapsed] = createSignal(false);
  const [expandedModal, setExpandedModal] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const [reloadNonce, setReloadNonce] = createSignal(0);

  let iframeRef: HTMLIFrameElement | undefined;
  let modalIframeRef: HTMLIFrameElement | undefined;
  let loadedUrl = initialCachedHtml && props.url ? props.url : "";

  // Keep rawSource synced without unmounting/refetching when the same URL re-renders on 2s sync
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
        const d = ev.data as { type?: string; id?: string; height?: number } | null;
        if (!d || d.type !== "duet:html-height" || d.id !== frameId) return;
        const nextH = Number(d.height);
        if (Number.isFinite(nextH) && nextH >= 60) {
          const clamped = Math.max(80, Math.min(2400, Math.ceil(nextH)));
          if (Math.abs(clamped - height()) >= 4) {
            setHeight(clamped);
            const ck = cacheKey();
            if (ck) setBoundedMap(htmlHeightCache, ck, clamped, MAX_HTML_HEIGHT_CACHE);
          }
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

  const srcDoc = createMemo(() => {
    void reloadNonce();
    const src = rawSource();
    if (!src) return "";
    return buildSandboxedDocument(src, frameId, readThemeVars());
  });

  const copySource = () => {
    void navigator.clipboard?.writeText(rawSource()).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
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
      <div class="html-render-card">
        <div class="html-render-bar">
          <div class="html-render-title-wrap">
            <span class="html-render-badge">HTML</span>
            <span class="html-render-title" title={props.title || "Interactive HTML"}>
              {props.title || "Interactive HTML"}
            </span>
          </div>
          <div class="md-bar-actions">
            <button
              type="button"
              class={`md-tab-btn ${view() === "preview" ? "active" : ""}`}
              onClick={() => {
                setView("preview");
                setCollapsed(false);
              }}
            >
              Preview
            </button>
            <button
              type="button"
              class={`md-tab-btn ${view() === "source" ? "active" : ""}`}
              onClick={() => {
                setView("source");
                setCollapsed(false);
              }}
            >
              Source
            </button>
            <button
              type="button"
              class="md-copy-btn"
              onClick={() => setReloadNonce((n) => n + 1)}
              title="Reload interactive HTML"
            >
              ↻
            </button>
            <button
              type="button"
              class="md-copy-btn"
              onClick={() => setExpandedModal(true)}
              title="Open fullscreen"
            >
              ⤢
            </button>
            <button type="button" class="md-copy-btn" onClick={copySource}>
              {copied() ? "Copied ✓" : "Copy"}
            </button>
            <button
              type="button"
              class="md-copy-btn"
              onClick={downloadHtml}
              title="Download .html file"
            >
              ↓
            </button>
            <button
              type="button"
              class="md-copy-btn"
              onClick={() => setCollapsed((v) => !v)}
              title={collapsed() ? "Expand" : "Collapse"}
            >
              {collapsed() ? "Show" : "Hide"}
            </button>
          </div>
        </div>

        <Show when={!collapsed()}>
          <Show
            when={!loading()}
            fallback={<div class="html-render-status">Loading interactive visual…</div>}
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
                <div class="html-render-stage">
                  <iframe
                    ref={(el) => {
                      iframeRef = el;
                    }}
                    class="html-render-iframe"
                    title={props.title || "Interactive HTML"}
                    sandbox="allow-scripts"
                    srcdoc={srcDoc()}
                    style={{ height: `${height()}px` }}
                  />
                </div>
              </Show>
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
              <span class="html-render-badge">HTML</span>
              <span class="html-render-title">{props.title || "Interactive HTML"}</span>
              <span class="spacer" />
              <button type="button" class="mini-btn" onClick={downloadHtml}>
                Download .html
              </button>
              <button
                type="button"
                class="mini-btn"
                onClick={() => setExpandedModal(false)}
              >
                Close ✕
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
