import { Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { Portal } from "@solidjs/web";
import {
  api,
  fetchAuthenticatedText,
  fetchAuthorized,
  getApiTarget,
  onApiTargetChange,
} from "./api";
import { safeImageUrl } from "./urlSafety";
import {
  IconCheck,
  IconCode,
  IconCopy,
  IconDownload,
  IconEye,
  IconFocus,
  IconRefresh,
} from "./icons";

import { attachModalFocusTrap } from "./modalFocus";

export interface HtmlRenderCardProps {
  id?: string;
  title?: string;
  html?: string;
  url?: string;
  initialHeight?: number;
  defaultView?: "preview" | "source";
  onPreviewImage?: (url: string, alt: string, images?: string[], initialIndex?: number) => void;
}

let frameSeq = 0;
const MAX_HTML_DOC_CACHE = 32;
const MAX_HTML_HEIGHT_CACHE = 64;
const htmlDocCache = new Map<string, string>();
const htmlHeightCache = new Map<string, number>();

onApiTargetChange(() => {
  htmlDocCache.clear();
  htmlHeightCache.clear();
});

function scopedDocKey(url: string): string {
  return `${getApiTarget()?.url ?? ""}::${url}`;
}

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, max: number) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function sanitizeCssVarValue(val: string): string {
  return val
    .replace(/<\/style/gi, "")
    .replace(/<\/script/gi, "")
    .replace(/\/\*|\*\//g, "")
    .replace(/(?:url|image-set|cross-fade|expression)\s*\(/gi, "")
    .replace(/[;{}<>\\\u0000-\u001f\u007f]/g, "")
    .trim();
}

function readThemeVars(): Record<string, string> {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const v = (name: string, fallback: string) =>
    sanitizeCssVarValue(cs.getPropertyValue(name).trim()) || fallback;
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

// Shared module-level theme MutationObserver (PERF-4)
const htmlThemeSubscribers = new Set<() => void>();
let sharedHtmlThemeObserver: MutationObserver | null = null;
let sharedHtmlThemeListener: (() => void) | null = null;

function subscribeHtmlThemeChange(cb: () => void): () => void {
  htmlThemeSubscribers.add(cb);
  if (typeof document !== "undefined" && !sharedHtmlThemeObserver) {
    const notify = () => {
      for (const fn of htmlThemeSubscribers) {
        try {
          fn();
        } catch {}
      }
    };
    sharedHtmlThemeObserver = new MutationObserver(notify);
    sharedHtmlThemeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-accent", "style"],
    });
    sharedHtmlThemeListener = notify;
    window.addEventListener("duet:theme-change", notify);
  }
  return () => {
    htmlThemeSubscribers.delete(cb);
    if (htmlThemeSubscribers.size === 0) {
      sharedHtmlThemeObserver?.disconnect();
      sharedHtmlThemeObserver = null;
      if (sharedHtmlThemeListener) {
        window.removeEventListener("duet:theme-change", sharedHtmlThemeListener);
        sharedHtmlThemeListener = null;
      }
    }
  };
}

function isTrustedApiImageSrc(src: string): boolean {
  const s = (src || "").trim();
  if (!s) return false;
  if (s.startsWith("/api/uploads/") || s.startsWith("/api/files/raw")) return true;
  const targetUrl = getApiTarget()?.url || "";
  if (
    targetUrl &&
    (s.startsWith(`${targetUrl}/api/uploads/`) || s.startsWith(`${targetUrl}/api/files/raw`))
  ) {
    return true;
  }
  return false;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error || new Error("Failed reading image blob"));
    reader.readAsDataURL(blob);
  });
}

async function resolveApiImagesToDataUrls(
  rawHtml: string,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  if (!rawHtml || (!rawHtml.includes("/api/uploads/") && !rawHtml.includes("/api/files/raw"))) {
    return resolved;
  }
  if (typeof DOMParser === "undefined") return resolved;
  let urls: string[] = [];
  try {
    const doc = new DOMParser().parseFromString(rawHtml, "text/html");
    const seen = new Set<string>();
    for (const img of Array.from(doc.querySelectorAll("img[src]"))) {
      const src = (img.getAttribute("src") || "").trim();
      if (isTrustedApiImageSrc(src) && !seen.has(src)) {
        seen.add(src);
        urls.push(src);
        if (urls.length >= 12) break;
      }
    }
  } catch {
    return resolved;
  }
  if (urls.length === 0) return resolved;

  await Promise.all(
    urls.map(async (src) => {
      try {
        const res = await fetchAuthorized(src, { signal });
        if (!res.ok) return;
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (!ct.startsWith("image/")) return;
        const blob = await res.blob();
        if (blob.size === 0 || blob.size > 6 * 1024 * 1024) return;
        const dataUrl = await blobToDataUrl(blob);
        if (dataUrl.startsWith("data:image/")) {
          resolved.set(src, dataUrl);
        }
      } catch {
        // Ignore aborted or failed inline image fetches
      }
    }),
  );
  return resolved;
}

const SANDBOX_CSP =
  "default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none';";

function buildSandboxedDocument(
  rawHtml: string,
  frameId: string,
  vars: Record<string, string>,
  allowScroll = false,
  inlinedImages?: Map<string, string>,
): string {
  const varLines = Object.entries(vars)
    .map(([k, val]) => `${k}: ${sanitizeCssVarValue(val)};`)
    .join("\n    ");
  const baseCssText = `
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
    overflow-y: ${allowScroll ? "auto" : "hidden"};
    -webkit-font-smoothing: antialiased;
  }
  img {
    cursor: zoom-in;
  }
`;
  const safeFrameId = JSON.stringify(frameId).replace(/</g, "\\u003c");
  const bridgeScriptText = `
(function() {
  var FID = ${safeFrameId};
  var lastH = 0;
  var rafId = 0;
  var moTimer = 0;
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
  function scheduleMutationMeasure() {
    if (moTimer) return;
    moTimer = setTimeout(function() {
      moTimer = 0;
      scheduleMeasure();
    }, 150);
  }
  function isPreviewableImg(el) {
    if (!el || el.tagName !== "IMG") return false;
    var src = el.getAttribute("data-duet-orig-src") || el.currentSrc || el.getAttribute("src") || "";
    if (!src) return false;
    var w = el.naturalWidth || el.clientWidth || el.width || 0;
    var h = el.naturalHeight || el.clientHeight || el.height || 0;
    return w >= 32 && h >= 32;
  }
  document.addEventListener("click", function(ev) {
    var target = ev.target;
    if (!target || typeof target.closest !== "function") return;
    var img = target.closest("img");
    if (img && isPreviewableImg(img)) {
      ev.preventDefault();
      ev.stopPropagation();
      var allImgs = Array.prototype.slice.call(document.querySelectorAll("img")).filter(isPreviewableImg);
      var gallery = [];
      var idx = 0;
      for (var i = 0; i < allImgs.length; i++) {
        var s = allImgs[i].getAttribute("data-duet-orig-src") || allImgs[i].currentSrc || allImgs[i].getAttribute("src") || "";
        if (s) {
          if (allImgs[i] === img) idx = gallery.length;
          gallery.push(s);
        }
      }
      var clickedSrc = img.getAttribute("data-duet-orig-src") || img.currentSrc || img.getAttribute("src") || "";
      try {
        window.parent.postMessage({
          type: "duet:html-image-click",
          id: FID,
          src: clickedSrc,
          alt: img.alt || img.title || "Image",
          images: gallery.length > 1 ? gallery : undefined,
          index: idx
        }, "*");
      } catch (e) {}
      return;
    }
    var canvas = target.closest("canvas");
    if (canvas && canvas.width >= 64 && canvas.height >= 64) {
      var cursor = "";
      try { cursor = getComputedStyle(canvas).cursor || ""; } catch (e) {}
      if (canvas.hasAttribute("data-lightbox") || canvas.hasAttribute("data-preview") || cursor === "zoom-in") {
        try {
          var dataUrl = canvas.toDataURL("image/png");
          if (dataUrl && dataUrl.indexOf("data:image/") === 0) {
            ev.preventDefault();
            ev.stopPropagation();
            window.parent.postMessage({
              type: "duet:html-image-click",
              id: FID,
              src: dataUrl,
              alt: canvas.getAttribute("aria-label") || canvas.title || "Image"
            }, "*");
          }
        } catch (e) {}
      }
    }
  }, true);
  window.addEventListener("message", function(ev) {
    if (ev.source !== window.parent) return;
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
      var mo = new MutationObserver(scheduleMutationMeasure);
      mo.observe(document.body, { childList: true, subtree: true });
    }
  });
  document.addEventListener("DOMContentLoaded", measureNow);
})();
`;

  const trimmed = rawHtml.trim();
  if (typeof DOMParser !== "undefined") {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(trimmed, "text/html");
      // Remove any pre-existing CSP meta tags, meta refresh tags, or <base> tags so our CSP is authoritative
      doc
        .querySelectorAll('meta[http-equiv="content-security-policy" i], meta[http-equiv="refresh" i], base')
        .forEach((el) => el.remove());

      // Substitute hydrated Duet API images with safe data: URIs so opaque-origin sandbox iframes can render them
      if (inlinedImages && inlinedImages.size > 0) {
        doc.querySelectorAll("img[src]").forEach((el) => {
          const orig = (el.getAttribute("src") || "").trim();
          const dataUrl = inlinedImages.get(orig);
          if (dataUrl) {
            el.setAttribute("data-duet-orig-src", orig);
            el.setAttribute("src", dataUrl);
          }
        });
      }

      let head = doc.head;
      if (!head && doc.documentElement) {
        head = doc.createElement("head");
        doc.documentElement.insertBefore(head, doc.documentElement.firstChild);
      }
      if (head && doc.documentElement) {
        const cspMeta = doc.createElement("meta");
        cspMeta.setAttribute("http-equiv", "Content-Security-Policy");
        cspMeta.setAttribute("content", SANDBOX_CSP);

        const styleEl = doc.createElement("style");
        styleEl.id = "__duet_theme_base";
        styleEl.textContent = baseCssText;

        const scriptEl = doc.createElement("script");
        scriptEl.textContent = bridgeScriptText;

        const first = head.firstChild;
        head.insertBefore(cspMeta, first);
        head.insertBefore(styleEl, first);
        head.insertBefore(scriptEl, first);
        return `<!doctype html>\n${doc.documentElement.outerHTML}`;
      }
    } catch {
      // Fall through to safe prefix wrapper below
    }
  }

  const escapedStyle = baseCssText.replace(/<\/style/gi, "<\\/style");
  const escapedScript = bridgeScriptText.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}" /><style id="__duet_theme_base">${escapedStyle}</style><script>${escapedScript}</script></head><body>${trimmed}</body></html>`;
}

export function HtmlRenderCard(props: HtmlRenderCardProps) {
  const frameId = props.id || `duet-html-${++frameSeq}`;
  const cacheKey = () => {
    const raw = props.url || props.id || "";
    return raw ? scopedDocKey(raw) : "";
  };
  const initialDocKey = props.url ? scopedDocKey(props.url) : "";
  const initialCachedHtml =
    props.html || (initialDocKey ? htmlDocCache.get(initialDocKey) ?? "" : "");
  const cachedHeight =
    (initialDocKey ? htmlHeightCache.get(initialDocKey) : undefined) ??
    (props.id ? htmlHeightCache.get(scopedDocKey(props.id)) : undefined);
  const initialHeightVal = cachedHeight ?? props.initialHeight ?? 180;

  const [view, setView] = createSignal<"preview" | "source">(props.defaultView ?? "preview");
  const [rawSource, setRawSource] = createSignal<string>(initialCachedHtml);
  const [loading, setLoading] = createSignal<boolean>(!initialCachedHtml && Boolean(props.url));
  const [loadErr, setLoadErr] = createSignal<string>("");
  const [height, setHeight] = createSignal<number>(
    Math.max(48, Math.min(2600, initialHeightVal)),
  );
  const [manualHeight, setManualHeight] = createSignal<number | null>(null);
  let cleanupResizeDrag: (() => void) | null = null;
  onCleanup(() => {
    cleanupResizeDrag?.();
    cleanupResizeDrag = null;
  });
  const [resizingInline, setResizingInline] = createSignal(false);
  const [frameReady, setFrameReady] = createSignal<boolean>(Boolean(cachedHeight));
  const [expandedModal, setExpandedModal] = createSignal(false);
  const [modalZoom, setModalZoom] = createSignal(100);
  const [modalSplitSource, setModalSplitSource] = createSignal(false);
  const [copiedHtml, setCopiedHtml] = createSignal(false);
  const [pngState, setPngState] = createSignal<"idle" | "busy" | "done" | "err">("idle");
  const [reloadNonce, setReloadNonce] = createSignal(0);
  const [inlinedImages, setInlinedImages] = createSignal<Map<string, string>>(new Map());

  let iframeRef: HTMLIFrameElement | undefined;
  let modalIframeRef: HTMLIFrameElement | undefined;
  let modalDialogRef: HTMLDivElement | undefined;
  let stageRef: HTMLDivElement | undefined;
  let loadedUrl = initialCachedHtml && initialDocKey ? initialDocKey : "";
  let lastReloadNonce = 0;

  // Keep rawSource synced without unmounting/refetching when the same URL re-renders on live sync;
  // explicit reloadNonce clicks evict cache and retry even after transient fetch errors.
  createEffect(
    () => [props.html ?? "", props.url ?? "", reloadNonce()] as const,
    ([html, url, nonce]) => {
      const forceReload = nonce !== lastReloadNonce;
      lastReloadNonce = nonce;
      if (html !== "") {
        if (rawSource() !== html) setRawSource(html);
        setLoading(false);
        setLoadErr("");
        return;
      }
      if (!url) return;
      const docKey = scopedDocKey(url);
      if (forceReload) {
        htmlDocCache.delete(docKey);
        loadedUrl = "";
      } else {
        if (docKey === loadedUrl && rawSource()) {
          setLoading(false);
          return;
        }
        const cached = htmlDocCache.get(docKey);
        if (cached) {
          loadedUrl = docKey;
          if (rawSource() !== cached) setRawSource(cached);
          setLoading(false);
          setLoadErr("");
          return;
        }
      }
      let cancelled = false;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      setLoading(true);
      setLoadErr("");
      void fetchAuthenticatedText(url, ctrl?.signal)
        .then((txt) => {
          if (cancelled) return;
          setBoundedMap(htmlDocCache, docKey, txt, MAX_HTML_DOC_CACHE);
          loadedUrl = docKey;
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
        ctrl?.abort();
      };
    },
  );

  // Hydrate trusted Duet /api/uploads/ and /api/files/raw images inside rawSource into safe data: URIs
  createEffect(
    () => [rawSource(), reloadNonce()] as const,
    ([src]) => {
      if (!src || (!src.includes("/api/uploads/") && !src.includes("/api/files/raw"))) {
        if (inlinedImages().size > 0) setInlinedImages(new Map());
        return;
      }
      let cancelled = false;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      void resolveApiImagesToDataUrls(src, ctrl?.signal).then((map) => {
        if (!cancelled && map.size > 0) {
          setInlinedImages(map);
        }
      });
      return () => {
        cancelled = true;
        ctrl?.abort();
      };
    },
  );

  // Listen for iframe auto-height updates, image lightbox clicks, and live theme changes
  createEffect(
    () => true,
    () => {
      const onMsg = (ev: MessageEvent) => {
        if (ev.source !== iframeRef?.contentWindow && ev.source !== modalIframeRef?.contentWindow) return;
        const d = ev.data as {
          type?: string;
          id?: string;
          height?: number;
          src?: string;
          alt?: string;
          images?: unknown;
          index?: number;
        } | null;
        if (!d || d.id !== frameId) return;
        if (d.type === "duet:html-image-click") {
          const safeSrc = safeImageUrl(typeof d.src === "string" ? d.src : "");
          if (!safeSrc) return;
          const alt = (typeof d.alt === "string" ? d.alt.trim() : "") || props.title || "Image";
          const safeGallery = Array.isArray(d.images)
            ? d.images
                .map((item) => (typeof item === "string" ? safeImageUrl(item) : null))
                .filter((u): u is string => Boolean(u))
            : undefined;
          const gallery = safeGallery && safeGallery.length > 1 ? safeGallery : undefined;
          const rawIdx = typeof d.index === "number" && Number.isFinite(d.index) ? Math.floor(d.index) : 0;
          const initialIndex = gallery ? Math.max(0, Math.min(rawIdx, gallery.length - 1)) : 0;
          if (props.onPreviewImage) {
            props.onPreviewImage(safeSrc, alt, gallery, initialIndex);
          } else if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("duet:preview-image", {
                detail: { url: safeSrc, name: alt, images: gallery, initialIndex },
              }),
            );
          }
          return;
        }
        if (d.type !== "duet:html-height") return;
        const nextH = Number(d.height);
        if (Number.isFinite(nextH) && nextH >= 24) {
          const clamped = Math.max(48, Math.min(2600, Math.ceil(nextH)));
          if (manualHeight() === null && Math.abs(clamped - height()) >= 3) {
            setHeight(clamped);
            const ck = cacheKey();
            if (ck) setBoundedMap(htmlHeightCache, ck, clamped, MAX_HTML_HEIGHT_CACHE);
          }
          if (!frameReady()) setFrameReady(true);
        }
      };
      window.addEventListener("message", onMsg);

      const syncTheme = () => {
        const vars = readThemeVars();
        try {
          iframeRef?.contentWindow?.postMessage({ type: "duet:html-theme", vars }, "*");
          modalIframeRef?.contentWindow?.postMessage({ type: "duet:html-theme", vars }, "*");
        } catch {
          // ignore cross-origin postMessage errors
        }
      };
      const unsubTheme = subscribeHtmlThemeChange(syncTheme);

      return () => {
        window.removeEventListener("message", onMsg);
        unsubTheme();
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
      const cleanupTrap = attachModalFocusTrap(modalDialogRef);
      return () => {
        window.removeEventListener("keydown", onKey, true);
        cleanupTrap();
      };
    },
  );

  const srcDoc = createMemo(() => {
    void reloadNonce();
    const src = rawSource();
    if (!src) return "";
    return buildSandboxedDocument(src, frameId, readThemeVars(), false, inlinedImages());
  });

  const modalSrcDoc = createMemo(() => {
    if (!expandedModal()) return "";
    void reloadNonce();
    const src = rawSource();
    if (!src) return "";
    return buildSandboxedDocument(src, frameId, readThemeVars(), true, inlinedImages());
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
      const imgRes = await fetchAuthorized(res.screenshot_url);
      if (!imgRes.ok) {
        throw new Error(`Screenshot fetch failed (HTTP ${imgRes.status})`);
      }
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
            aria-label={view() === "preview" ? "View HTML source" : "Back to live preview"}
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
            aria-label="Copy high-res PNG snapshot"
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
            aria-label="Copy HTML source"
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
            aria-label="Reload visual"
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
            aria-label="Download HTML file"
            onClick={downloadHtml}
          >
            <IconDownload size={12} />
          </button>
          <button
            type="button"
            class="html-float-btn"
            title="Expand fullscreen"
            aria-label="Expand fullscreen"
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
                  referrerpolicy="no-referrer"
                  srcdoc={srcDoc()}
                  style={{
                    height: `${manualHeight() ?? height()}px`,
                    "pointer-events": resizingInline() ? "none" : "auto",
                  }}
                  onLoad={() => setFrameReady(true)}
                />
                <div
                  class={`html-resize-handle ${resizingInline() ? "is-active" : ""}`}
                  title={
                    manualHeight() !== null
                      ? "Drag to resize height · Double-click to reset auto-height"
                      : "Drag to resize height"
                  }
                  onDblClick={() => setManualHeight(null)}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    cleanupResizeDrag?.();
                    const startY = e.clientY;
                    const startH = manualHeight() ?? height();
                    setResizingInline(true);
                    const onMove = (me: PointerEvent) => {
                      const next = Math.max(120, Math.min(1800, Math.round(startH + (me.clientY - startY))));
                      setManualHeight(next);
                    };
                    const onUp = () => {
                      setResizingInline(false);
                      window.removeEventListener("pointermove", onMove);
                      window.removeEventListener("pointerup", onUp);
                      window.removeEventListener("pointercancel", onUp);
                      if (cleanupResizeDrag === onUp) {
                        cleanupResizeDrag = null;
                      }
                    };
                    cleanupResizeDrag = onUp;
                    window.addEventListener("pointermove", onMove);
                    window.addEventListener("pointerup", onUp);
                    window.addEventListener("pointercancel", onUp);
                  }}
                >
                  <span class="html-resize-pill" />
                </div>
              </div>
            </Show>
          </Show>
        </Show>
      </div>

      <Show when={expandedModal()}>
        <Portal mount={document.body}>
          <div
            class="html-modal-backdrop"
            onClick={() => setExpandedModal(false)}
          >
            <div
              ref={(el) => (modalDialogRef = el)}
              class="html-modal-dialog"
              role="dialog"
              aria-modal="true"
              aria-label={props.title || "Interactive Visual"}
              onClick={(e) => e.stopPropagation()}
            >
              <div class="html-modal-head">
                <span class="html-render-title">{props.title || "Interactive Visual"}</span>
                <span class="spacer" />
                <button
                  type="button"
                  class="mini-btn"
                  title="Zoom out"
                  onClick={() => setModalZoom((z) => Math.max(50, z - 15))}
                >
                  −
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  title="Reset zoom to 100%"
                  onClick={() => setModalZoom(100)}
                  style="min-width:44px;text-align:center;"
                >
                  {modalZoom()}%
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  title="Zoom in"
                  onClick={() => setModalZoom((z) => Math.min(200, z + 15))}
                >
                  +
                </button>
                <button
                  type="button"
                  class={`mini-btn ${modalSplitSource() ? "active" : ""}`}
                  title="Toggle side-by-side HTML source"
                  onClick={() => setModalSplitSource((v) => !v)}
                >
                  Source
                </button>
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
              <div class={`html-modal-body ${modalSplitSource() ? "is-split" : ""}`}>
                <div class="html-modal-canvas-wrap">
                  <div
                    class="html-modal-zoom-stage"
                    style={
                      modalZoom() === 100
                        ? "width:100%;height:100%;"
                        : `width:${Math.round(10000 / modalZoom())}%;height:${Math.round(10000 / modalZoom())}%;transform:scale(${modalZoom() / 100});transform-origin:0 0;`
                    }
                  >
                    <iframe
                      ref={(el) => {
                        modalIframeRef = el;
                      }}
                      class="html-modal-iframe"
                      title={props.title || "Interactive HTML"}
                      sandbox="allow-scripts"
                      referrerpolicy="no-referrer"
                      srcdoc={modalSrcDoc()}
                    />
                  </div>
                </div>
                <Show when={modalSplitSource()}>
                  <div class="html-modal-source-pane">
                    <div class="html-modal-source-bar">
                      <span>HTML Source</span>
                      <button type="button" class="mini-btn" onClick={copySource}>
                        {copiedHtml() ? "Copied ✓" : "Copy"}
                      </button>
                    </div>
                    <pre class="md-code-pre html-modal-source-pre">
                      <code>{rawSource()}</code>
                    </pre>
                  </div>
                </Show>
              </div>
            </div>
          </div>
        </Portal>
      </Show>
    </>
  );
}
