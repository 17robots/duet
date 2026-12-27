export interface HtmlThemePaletteInput {
  mode: "dark" | "light";
  bg: string;
  bgCard: string;
  bgElevated: string;
  bgCode: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  accentText: string;
  accentBg: string;
  ok: string;
  warn: string;
  err: string;
  synKeyword?: string;
  synType?: string;
}

export type HtmlLayoutMode = "mobile" | "desktop";

export const MOBILE_HTML_SANDBOX_CSP =
  "default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none';";

export const MOBILE_HTML_MERMAID_CSP =
  "default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; connect-src 'none'; form-action 'none'; base-uri 'none';";

export const HTML_ARTIFACT_PATH_RE = /^\/api\/(?:html|uploads)\/[A-Za-z0-9._-]+$/;
export const MAX_MOBILE_HTML_BYTES = Math.round(2.5 * 1024 * 1024); // 2.5 MiB (matches server 2 MiB artifact limit + overhead)
export const MIN_HTML_FRAME_HEIGHT = 96;
export const MAX_HTML_FRAME_HEIGHT = 2400;
export const DEFAULT_DESKTOP_STAGE_WIDTH = 920;

export function sanitizeCssVarValue(val: string): string {
  return (val || "")
    .replace(/<\/style/gi, "")
    .replace(/<\/script/gi, "")
    .replace(/\/\*|\*\//g, "")
    .replace(/(?:url|image-set|cross-fade|expression)\s*\(/gi, "")
    .replace(/[;{}<>\\\u0000-\u001f\u007f]/g, "")
    .trim();
}

export function buildMobileHtmlThemeVars(theme: HtmlThemePaletteInput): Record<string, string> {
  const isLight = theme.mode === "light";
  const bg = sanitizeCssVarValue(theme.bg) || (isLight ? "#f5f5f7" : "#09090b");
  const fg = sanitizeCssVarValue(theme.text) || (isLight ? "#111318" : "#f1f1f3");
  const mutedFg = sanitizeCssVarValue(theme.textMuted) || (isLight ? "#64748b" : "#8e8e98");
  const card = sanitizeCssVarValue(theme.bgCard) || (isLight ? "#ffffff" : "#141417");
  const secondary = sanitizeCssVarValue(theme.bgElevated) || (isLight ? "#eef0f4" : "#1d1d22");
  const border =
    sanitizeCssVarValue(theme.border) ||
    (isLight ? "rgba(15,23,42,0.1)" : "rgba(255,255,255,0.09)");
  const accent = sanitizeCssVarValue(theme.accent) || (isLight ? "#0284c7" : "#7dd3fc");
  const accentFg = sanitizeCssVarValue(theme.accentText) || (isLight ? "#ffffff" : "#0b1220");
  const accentSoft =
    sanitizeCssVarValue(theme.accentBg) ||
    (isLight ? "rgba(2,132,199,0.12)" : "rgba(125,211,252,0.14)");
  const green = sanitizeCssVarValue(theme.ok) || (isLight ? "#059669" : "#34d399");
  const amber = sanitizeCssVarValue(theme.warn) || (isLight ? "#d97706" : "#fbbf24");
  const red = sanitizeCssVarValue(theme.err) || (isLight ? "#dc2626" : "#f87171");
  const codeBg = sanitizeCssVarValue(theme.bgCode) || (isLight ? "#f1f3f7" : "#111216");
  const chart4 =
    sanitizeCssVarValue(theme.synKeyword || "") || (isLight ? "#7c3aed" : "#c4b5fd");
  const chart6 = sanitizeCssVarValue(theme.synType || "") || (isLight ? "#0e7490" : "#67e8f9");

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
    "--accent-foreground": accentFg,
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
    "--info-foreground": accentFg,
    "--code-background": codeBg,
    "--chart-1": accent,
    "--chart-2": green,
    "--chart-3": amber,
    "--chart-4": chart4,
    "--chart-5": red,
    "--chart-6": chart6,
    "--radius": "10px",
    "--font-sans": '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif',
    "--font-mono": 'ui-monospace, "SFMono-Regular", Menlo, Monaco, monospace',
    "color-scheme": isLight ? "light" : "dark",
  };
}

export function resolveHtmlArtifactUrl(
  hostActiveUrl: string,
  rawPath: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const cleanPath = (rawPath || "").trim();
  try {
    if (
      !cleanPath ||
      cleanPath.includes("\\") ||
      cleanPath.startsWith("//") ||
      /^[a-z][a-z0-9+.-]*:/i.test(cleanPath)
    ) {
      return { ok: false, error: "Invalid preview path" };
    }
    const normPath = cleanPath.startsWith("/") ? cleanPath : `/${cleanPath}`;
    const rawSegments = normPath.split("?")[0].split("#")[0].split("/");
    if (rawSegments.some((s) => s === ".." || s === "." || /%2e%2e|%2f|%5c/i.test(s))) {
      return { ok: false, error: "Path traversal blocked" };
    }
    const baseParsed = new URL(hostActiveUrl);
    const basePath = baseParsed.pathname.replace(/\/+$/, "");
    const resolved = new URL(`${basePath}${normPath}`, baseParsed.origin);
    const relPathname =
      basePath && resolved.pathname.startsWith(basePath)
        ? resolved.pathname.slice(basePath.length)
        : resolved.pathname;
    if (
      resolved.origin !== baseParsed.origin ||
      !HTML_ARTIFACT_PATH_RE.test(relPathname) ||
      resolved.pathname.includes("..")
    ) {
      return {
        ok: false,
        error: "Preview blocked: only host /api/html/ and /api/uploads/ artifacts are allowed.",
      };
    }
    return { ok: true, url: resolved.toString() };
  } catch {
    return {
      ok: false,
      error: "Preview blocked: only host /api/html/ and /api/uploads/ artifacts are allowed.",
    };
  }
}

export function isTrustedApiImageSrc(src: string, hostActiveUrl?: string): boolean {
  const s = (src || "").trim();
  if (!s || s.includes("\\") || s.includes("..")) return false;

  let pathWithQuery = "";
  if (/^https?:\/\//i.test(s)) {
    const base = (hostActiveUrl || "").trim().replace(/\/+$/, "");
    if (!base) return false;
    try {
      const parsed = new URL(s);
      const baseParsed = new URL(base);
      if (parsed.origin !== baseParsed.origin) return false;
      const basePath = baseParsed.pathname.replace(/\/+$/, "");
      if (basePath && !parsed.pathname.startsWith(`${basePath}/`)) return false;
      const relPathname = basePath ? parsed.pathname.slice(basePath.length) : parsed.pathname;
      pathWithQuery = `${relPathname}${parsed.search}`;
    } catch {
      return false;
    }
  } else {
    if (!s.startsWith("/") || s.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(s)) return false;
    pathWithQuery = s;
  }

  const pathname = pathWithQuery.split("?")[0].split("#")[0];
  const isAllowedPath =
    (pathname.startsWith("/api/uploads/") && pathname.length > "/api/uploads/".length) ||
    pathname === "/api/files/raw";
  if (!isAllowedPath) return false;

  const segments = pathname.split("/");
  if (segments.some((seg) => seg === ".." || seg === "." || /%2e%2e|%2f|%5c/i.test(seg))) {
    return false;
  }
  return true;
}

const IMG_TAG_RE = /<img\b[^>]*>/gi;
const IMG_SRC_ATTR_RE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;

export function extractTrustedApiImageSrcs(rawHtml: string, hostActiveUrl?: string): string[] {
  if (!rawHtml || (!rawHtml.includes("/api/uploads/") && !rawHtml.includes("/api/files/raw"))) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of rawHtml.matchAll(IMG_TAG_RE)) {
    const tag = match[0];
    const srcMatch = IMG_SRC_ATTR_RE.exec(tag);
    if (!srcMatch) continue;
    const rawSrc = (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? "").trim();
    if (!rawSrc || !isTrustedApiImageSrc(rawSrc, hostActiveUrl) || seen.has(rawSrc)) continue;
    seen.add(rawSrc);
    out.push(rawSrc);
    if (out.length >= 12) break;
  }
  return out;
}

export function inlineApiImagesInHtml(
  rawHtml: string,
  inlinedImages?: Map<string, string>,
): string {
  if (!rawHtml || !inlinedImages || inlinedImages.size === 0) return rawHtml;
  return rawHtml.replace(IMG_TAG_RE, (tag) => {
    const srcMatch = IMG_SRC_ATTR_RE.exec(tag);
    if (!srcMatch) return tag;
    const rawSrc = (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? "").trim();
    const dataUrl = inlinedImages.get(rawSrc);
    if (!dataUrl || !dataUrl.startsWith("data:image/")) return tag;
    const escapedOrig = rawSrc.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const escapedData = dataUrl.replace(/"/g, "&quot;");
    return tag.replace(
      IMG_SRC_ATTR_RE,
      `data-duet-orig-src="${escapedOrig}" src="${escapedData}"`,
    );
  });
}

/**
 * Inspects generated HTML to pick the most readable default mobile layout mode:
 * - "desktop" (virtual 920px+ desktop stage, scaled/pannable) when the HTML relies on
 *   fixed desktop X-coordinates (e.g. `left: 626px`), wide fixed-pixel SVG overlays, or
 *   explicit wide `min-width` that would clip under a narrow phone viewport.
 * - "mobile" (full-width phone layout with smart anti-pinch grid/flex stacking) for
 *   card grids, phone mockups, dashboards, forms, tables, SVG, and Mermaid diagrams.
 */
export function detectHtmlLayoutPreference(
  rawHtml: string,
  lang = "html-render",
): { defaultMode: HtmlLayoutMode; stageWidth: number } {
  const normLang = (lang || "").trim().toLowerCase();
  if (normLang === "svg" || normLang === "mermaid" || !rawHtml) {
    return { defaultMode: "mobile", stageWidth: DEFAULT_DESKTOP_STAGE_WIDTH };
  }

  let fixedDesktopCanvas = false;
  let maxDetectedRight = 0;

  // 1. Wide absolute-positioned elements (e.g. `left: 626px; ... width: 248px`)
  const styleBlockRe = /style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let wideLeftHits = 0;
  for (const m of rawHtml.matchAll(styleBlockRe)) {
    const css = m[1] ?? m[2] ?? "";
    const leftM = /\bleft\s*:\s*(\d{3,4})\s*px/i.exec(css);
    if (leftM) {
      const leftPx = Number(leftM[1]);
      if (leftPx >= 340) {
        wideLeftHits += 1;
        const wM = /\bwidth\s*:\s*(\d{2,4})\s*px/i.exec(css);
        const rightPx = leftPx + (wM ? Number(wM[1]) : 220);
        if (rightPx > maxDetectedRight) maxDetectedRight = rightPx;
      }
    }
  }
  if (wideLeftHits >= 2 || maxDetectedRight >= 680) {
    fixedDesktopCanvas = true;
  }

  // 2. Wide explicit pixel widths in CSS / SVG overlays (e.g. `.edges-svg { width: 918px }` or `min-width: 780px`)
  const minWRe = /\bmin-width\s*:\s*(\d{3,4})\s*px/gi;
  for (const m of rawHtml.matchAll(minWRe)) {
    const px = Number(m[1]);
    if (px >= 580 && px <= 1800) {
      fixedDesktopCanvas = true;
      if (px > maxDetectedRight) maxDetectedRight = px;
    }
  }

  const absSvgWRe = /position\s*:\s*absolute[\s\S]{0,180}?\bwidth\s*:\s*(\d{3,4})\s*px/gi;
  for (const m of rawHtml.matchAll(absSvgWRe)) {
    const px = Number(m[1]);
    if (px >= 580 && px <= 1800) {
      fixedDesktopCanvas = true;
      if (px > maxDetectedRight) maxDetectedRight = px;
    }
  }

  const stageWidth =
    maxDetectedRight > 0
      ? Math.max(840, Math.min(1120, Math.ceil(maxDetectedRight + 32)))
      : DEFAULT_DESKTOP_STAGE_WIDTH;

  return {
    defaultMode: fixedDesktopCanvas ? "desktop" : "mobile",
    stageWidth,
  };
}

export function prepareVisualHtmlDocument(
  lang: string,
  code: string,
  mode: "dark" | "light",
): { html: string; allowMermaidCdn: boolean } {
  const norm = (lang || "").trim().toLowerCase();
  if (norm === "svg") {
    return {
      html: `<!doctype html><html><body style="margin:0;padding:12px;background:transparent;display:flex;justify-content:center;align-items:center;">${code}</body></html>`,
      allowMermaidCdn: false,
    };
  }
  if (norm === "mermaid") {
    const escaped = (code || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    const mmdTheme = mode === "light" ? "default" : "dark";
    const fg = mode === "light" ? "#111318" : "#f1f1f3";
    return {
      html: `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;padding:14px;background:transparent;color:${fg};font-family:-apple-system,BlinkMacSystemFont,sans-serif;display:flex;justify-content:center;}
.mermaid{max-width:100%;}
.mermaid svg{max-width:100%;height:auto;}
pre{white-space:pre-wrap;font-family:ui-monospace,Menlo,monospace;font-size:12px;}
</style></head><body><div class="mermaid">${escaped}</div>
<script type="module">
import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
mermaid.initialize({ startOnLoad: true, theme: "${mmdTheme}", securityLevel: "strict" });
</script></body></html>`,
      allowMermaidCdn: true,
    };
  }
  return { html: code, allowMermaidCdn: false };
}

export interface BuildMobileHtmlOptions {
  rawHtml: string;
  frameId: string;
  themeVars: Record<string, string>;
  allowScroll?: boolean;
  inlinedImages?: Map<string, string>;
  allowMermaidCdn?: boolean;
  layoutMode?: HtmlLayoutMode;
  stageWidth?: number;
  containerWidth?: number;
  initialZoomPct?: number;
}

export function buildMobileSandboxedHtml(options: BuildMobileHtmlOptions): string {
  const {
    rawHtml,
    frameId,
    themeVars,
    allowScroll = false,
    inlinedImages,
    allowMermaidCdn = false,
    layoutMode = "mobile",
    stageWidth = DEFAULT_DESKTOP_STAGE_WIDTH,
    containerWidth = 375,
    initialZoomPct = 100,
  } = options;

  const csp = allowMermaidCdn ? MOBILE_HTML_MERMAID_CSP : MOBILE_HTML_SANDBOX_CSP;
  const varLines = Object.entries(themeVars)
    .map(([k, val]) => `${k}: ${sanitizeCssVarValue(val)};`)
    .join("\n    ");
  const safeStageW = Math.max(640, Math.min(1280, Math.round(stageWidth || DEFAULT_DESKTOP_STAGE_WIDTH)));
  const safeContainerW = Math.max(260, Math.min(1200, Math.round(containerWidth || 375)));
  const clampedZoom = Math.max(30, Math.min(200, Math.round(initialZoomPct || 100)));
  const initMode = layoutMode === "desktop" ? "desktop" : "mobile";

  const baseCssText = `
  :root {
    ${varLines}
  }
  *, *::before, *::after {
    box-sizing: border-box;
    -webkit-tap-highlight-color: transparent;
  }
  html {
    background: transparent !important;
    margin: 0;
    padding: 0;
    -webkit-font-smoothing: antialiased;
    -webkit-text-size-adjust: 100%;
    overflow-x: ${allowScroll ? "auto" : "hidden"};
    overflow-y: ${allowScroll ? "auto" : "hidden"};
  }
  body {
    background: transparent !important;
    color: var(--foreground);
    font-family: var(--font-sans);
    margin: 0;
    padding: ${allowScroll ? "10px 10px 24px" : "6px 6px 10px"};
    touch-action: manipulation;
    transform-origin: 0 0;
  }
  img {
    cursor: zoom-in;
  }
  /* Smart Mobile Reflow: prevents desktop multi-column grids from pinching into tiny unreadable slivers */
  html.duet-mobile-reflow body {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
    padding: ${allowScroll ? "10px 10px 28px" : "6px 6px 10px"} !important;
  }
  html.duet-mobile-reflow [data-duet-reflow="stack"] {
    grid-template-columns: minmax(0, 1fr) !important;
    gap: 14px !important;
  }
  html.duet-mobile-reflow [data-duet-reflow="grid-2"] {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    gap: 10px !important;
  }
  html.duet-mobile-reflow [data-duet-reflow="flex-wrap"] {
    flex-wrap: wrap !important;
  }
  html.duet-mobile-reflow [data-duet-reflow="flex-wrap"] > * {
    flex-basis: min(100%, 260px) !important;
    max-width: 100% !important;
  }
  html.duet-mobile-reflow [data-duet-table-wrap="1"] {
    width: 100%;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }
  /* Desktop Virtual Stage: preserves exact desktop proportions with zero clipping or pinching */
  html.duet-desktop-stage body {
    width: var(--duet-stage-w, ${safeStageW}px) !important;
    min-width: var(--duet-stage-w, ${safeStageW}px) !important;
    padding: 10px !important;
  }
`.replace(/<\/style/gi, "<\\/style");

  const safeFrameId = JSON.stringify(frameId).replace(/</g, "\\u003c");
  const bridgeScriptText = `
(function() {
  var FID = ${safeFrameId};
  var ALLOW_SCROLL = ${allowScroll ? "true" : "false"};
  var layoutMode = ${JSON.stringify(initMode)};
  var stageWidth = ${safeStageW};
  var containerWidth = ${safeContainerW};
  var currentZoom = ${clampedZoom};
  var lastH = 0;
  var lastW = 0;
  var lastMode = "";
  var rafId = 0;
  var moTimer = 0;

  function post(payload) {
    try {
      if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === "function") {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    } catch (e) {}
  }

  function applyMobileReflowPass() {
    var body = document.body;
    if (!body) return;
    if (layoutMode !== "mobile") return;
    var availW = Math.max(260, containerWidth - 20);
    var els = body.querySelectorAll("*");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el || el.tagName === "SVG" || el.tagName === "SCRIPT" || el.tagName === "STYLE") continue;
      if (el.tagName === "TABLE") {
        if (!el.parentElement || el.parentElement.getAttribute("data-duet-table-wrap") !== "1") {
          var wrap = document.createElement("div");
          wrap.setAttribute("data-duet-table-wrap", "1");
          el.parentNode.insertBefore(wrap, el);
          wrap.appendChild(el);
        }
        continue;
      }
      var cs;
      try { cs = getComputedStyle(el); } catch (e) { continue; }
      if (!cs) continue;
      if (cs.display === "grid" || cs.display === "inline-grid") {
        // Temporarily clear our reflow attr to inspect the author's real track count
        var prevAttr = el.getAttribute("data-duet-reflow");
        if (prevAttr) el.removeAttribute("data-duet-reflow");
        var colsRaw = getComputedStyle(el).gridTemplateColumns || "";
        var tracks = colsRaw.trim().split(/\\s+/).filter(function(t) { return t && t !== "none"; });
        if (tracks.length >= 2) {
          var rect = el.getBoundingClientRect();
          var boxW = rect.width || availW;
          var avgCol = boxW / tracks.length;
          // Preserve compact button bars / segmented controls (all children short <= 56px)
          var maxChildH = 0;
          var kids = el.children;
          for (var k = 0; k < kids.length; k++) {
            var kr = kids[k].getBoundingClientRect();
            if (kr.height > maxChildH) maxChildH = kr.height;
          }
          var isCompactBtnBar = maxChildH > 0 && maxChildH <= 56 && tracks.length <= 4;
          if (!isCompactBtnBar && avgCol < 185) {
            if (tracks.length >= 4 && maxChildH <= 140 && boxW >= 300) {
              el.setAttribute("data-duet-reflow", "grid-2");
            } else {
              el.setAttribute("data-duet-reflow", "stack");
            }
          }
        }
      } else if (cs.display === "flex" && cs.flexDirection === "row" && cs.flexWrap === "nowrap") {
        var kids2 = el.children;
        if (kids2.length >= 2) {
          var rect2 = el.getBoundingClientRect();
          var maxH2 = 0;
          for (var j = 0; j < kids2.length; j++) {
            var jr = kids2[j].getBoundingClientRect();
            if (jr.height > maxH2) maxH2 = jr.height;
          }
          if (maxH2 >= 96 && (rect2.width / kids2.length) < 175) {
            el.setAttribute("data-duet-reflow", "flex-wrap");
          }
        }
      }
    }
  }

  function applyLayoutClassesAndScale() {
    var root = document.documentElement;
    var body = document.body;
    if (!root || !body) return;
    root.style.setProperty("--duet-stage-w", stageWidth + "px");
    if (layoutMode === "desktop") {
      root.classList.remove("duet-mobile-reflow");
      root.classList.add("duet-desktop-stage");
    } else {
      root.classList.remove("duet-desktop-stage");
      root.classList.add("duet-mobile-reflow");
    }

    var scale = currentZoom / 100;
    if (layoutMode === "desktop") {
      body.style.transform = Math.abs(scale - 1) < 0.002 ? "" : "scale(" + scale.toFixed(4) + ")";
      body.style.zoom = "";
    } else {
      body.style.transform = "";
      body.style.zoom = Math.abs(scale - 1) < 0.002 ? "" : String(scale);
    }
  }

  function measureNow() {
    rafId = 0;
    var body = document.body;
    var docEl = document.documentElement;
    if (!body || !docEl) return;

    applyLayoutClassesAndScale();
    if (layoutMode === "mobile") {
      applyMobileReflowPass();
    }

    var scale = currentZoom / 100;
    var unscaledH = Math.max(body.scrollHeight || 0, body.offsetHeight || 0);
    var bodyRect = body.getBoundingClientRect();
    var kids = body.children;
    var maxChildBottom = 0;
    for (var i = 0; i < kids.length; i++) {
      var r = kids[i].getBoundingClientRect();
      if (r.height > 0) {
        var relBottom = r.bottom - bodyRect.top;
        if (relBottom > maxChildBottom) maxChildBottom = relBottom;
      }
    }
    if (layoutMode === "desktop") {
      var fromKids = scale > 0.1 ? maxChildBottom / scale : maxChildBottom;
      if (fromKids > unscaledH) unscaledH = fromKids;
      var scaledW = Math.ceil(stageWidth * scale);
      var scaledH = Math.ceil(unscaledH * scale) + 8;
      docEl.style.width = ALLOW_SCROLL ? Math.max(containerWidth, scaledW) + "px" : "100%";
      docEl.style.height = ALLOW_SCROLL ? Math.max(120, scaledH) + "px" : scaledH + "px";
      if (scaledH >= 24 && (Math.abs(scaledH - lastH) >= 2 || Math.abs(stageWidth - lastW) >= 4 || layoutMode !== lastMode)) {
        lastH = scaledH;
        lastW = stageWidth;
        lastMode = layoutMode;
        post({
          type: "duet:html-metrics",
          id: FID,
          height: scaledH,
          scrollWidth: stageWidth,
          clientWidth: containerWidth,
          zoom: currentZoom,
          layoutMode: layoutMode
        });
      }
    } else {
      docEl.style.width = "";
      docEl.style.height = "";
      var h = Math.ceil(Math.max(maxChildBottom > 24 ? maxChildBottom + 14 : 0, unscaledH * scale));
      var cw = Math.ceil(docEl.clientWidth || containerWidth || window.innerWidth || 0);
      var sw = Math.ceil(Math.max(body.scrollWidth || 0, docEl.scrollWidth || 0));
      if (h >= 24 && (Math.abs(h - lastH) >= 2 || Math.abs(sw - lastW) >= 4 || layoutMode !== lastMode)) {
        lastH = h;
        lastW = sw;
        lastMode = layoutMode;
        post({
          type: "duet:html-metrics",
          id: FID,
          height: h,
          scrollWidth: sw,
          clientWidth: cw,
          zoom: currentZoom,
          layoutMode: layoutMode
        });
      }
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

  window.__duetApplyTheme = function(vars) {
    if (!vars || typeof vars !== "object") return;
    var root = document.documentElement;
    Object.keys(vars).forEach(function(k) {
      if (k === "color-scheme") root.style.colorScheme = vars[k];
      else root.style.setProperty(k, vars[k]);
    });
    setTimeout(scheduleMeasure, 30);
  };

  window.__duetSetView = function(opts) {
    if (!opts || typeof opts !== "object") return;
    if (opts.layoutMode === "desktop" || opts.layoutMode === "mobile") {
      layoutMode = opts.layoutMode;
    }
    if (typeof opts.stageWidth === "number" && opts.stageWidth >= 640) {
      stageWidth = Math.round(opts.stageWidth);
    }
    if (typeof opts.containerWidth === "number" && opts.containerWidth >= 260) {
      containerWidth = Math.round(opts.containerWidth);
    }
    if (typeof opts.zoomPct === "number" && opts.zoomPct >= 30 && opts.zoomPct <= 200) {
      currentZoom = Math.round(opts.zoomPct);
    }
    lastH = 0;
    measureNow();
    setTimeout(scheduleMeasure, 60);
  };

  window.__duetSetZoom = function(pct) {
    window.__duetSetView({ zoomPct: Number(pct) || 100 });
  };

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
    var link = target.closest("a[href]");
    if (link) {
      var href = (link.getAttribute("href") || "").trim();
      if (href && href.charAt(0) !== "#" && !/^javascript:/i.test(href)) {
        ev.preventDefault();
        ev.stopPropagation();
        post({ type: "duet:html-link-click", id: FID, href: href });
        return;
      }
    }
    var img = target.closest("img");
    if (img && isPreviewableImg(img)) {
      ev.preventDefault();
      ev.stopPropagation();
      var clickedSrc = img.getAttribute("data-duet-orig-src") || img.currentSrc || img.getAttribute("src") || "";
      post({ type: "duet:html-image-click", id: FID, src: clickedSrc, alt: img.alt || img.title || "Image" });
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
            post({ type: "duet:html-image-click", id: FID, src: dataUrl, alt: canvas.getAttribute("aria-label") || canvas.title || "Image" });
          }
        } catch (e) {}
      }
    }
  }, true);

  window.addEventListener("load", function() {
    measureNow();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(scheduleMeasure).catch(function() {});
    }
    setTimeout(scheduleMeasure, 100);
    setTimeout(scheduleMeasure, 350);
    setTimeout(scheduleMeasure, 900);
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
`.replace(/<\/script/gi, "<\\/script");

  const viewportContent = allowScroll
    ? "width=device-width, initial-scale=1.0, minimum-scale=0.5, maximum-scale=4.0, user-scalable=yes"
    : "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no";

  const headInjection = `<meta http-equiv="Content-Security-Policy" content="${csp}" /><meta charset="utf-8" /><meta name="viewport" content="${viewportContent}" /><style id="__duet_theme_base">${baseCssText}</style><script>${bridgeScriptText}</script>`;

  // Strip conflicting CSP, meta refresh, viewport, and <base> tags before injecting our authoritative head tags
  const cleaned = inlineApiImagesInHtml((rawHtml || "").trim(), inlinedImages)
    .replace(/<meta\b[^>]*http-equiv\s*=\s*(?:"content-security-policy"|'content-security-policy'|content-security-policy)[^>]*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv\s*=\s*(?:"refresh"|'refresh'|refresh)[^>]*>/gi, "")
    .replace(/<meta\b[^>]*name\s*=\s*(?:"viewport"|'viewport'|viewport)[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "");

  // Never regex-splice into untrusted <head>/<html> tags (which can match inside HTML comments).
  // Strip only leading doctype(s) and unconditionally prepend our authoritative <head> with CSP first.
  const withoutDoctype = cleaned.replace(/^\uFEFF?\s*(?:<!doctype\b[^>]*>\s*)+/i, "");
  return `<!doctype html><html><head>${headInjection}</head><body>${withoutDoctype}</body></html>`;
}

export type MobileHtmlBridgeEvent =
  | {
      type: "metrics";
      height: number;
      scrollWidth: number;
      clientWidth: number;
      zoom: number;
      layoutMode: HtmlLayoutMode;
    }
  | {
      type: "image_click";
      src: string;
      alt: string;
    }
  | {
      type: "link_click";
      href: string;
    };

export function parseMobileHtmlBridgeMessage(
  rawData: string,
  expectedFrameId: string,
): MobileHtmlBridgeEvent | null {
  if (!rawData || rawData.length > 512 * 1024) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const d = parsed as Record<string, unknown>;
  if (d.id !== expectedFrameId) return null;

  if (d.type === "duet:html-metrics") {
    const rawH = Number(d.height);
    if (!Number.isFinite(rawH) || rawH < 24) return null;
    const height = Math.max(MIN_HTML_FRAME_HEIGHT, Math.min(MAX_HTML_FRAME_HEIGHT, Math.ceil(rawH)));
    const rawSW = Number(d.scrollWidth);
    const rawCW = Number(d.clientWidth);
    const rawZoom = Number(d.zoom);
    const layoutMode: HtmlLayoutMode = d.layoutMode === "desktop" ? "desktop" : "mobile";
    return {
      type: "metrics",
      height,
      scrollWidth: Number.isFinite(rawSW) && rawSW > 0 ? Math.ceil(rawSW) : 0,
      clientWidth: Number.isFinite(rawCW) && rawCW > 0 ? Math.ceil(rawCW) : 0,
      zoom: Number.isFinite(rawZoom) && rawZoom >= 30 && rawZoom <= 200 ? Math.round(rawZoom) : 100,
      layoutMode,
    };
  }

  if (d.type === "duet:html-image-click") {
    const src = typeof d.src === "string" ? d.src.trim() : "";
    if (!src) return null;
    const alt = typeof d.alt === "string" && d.alt.trim() ? d.alt.trim() : "Image";
    return { type: "image_click", src, alt };
  }

  if (d.type === "duet:html-link-click") {
    const href = typeof d.href === "string" ? d.href.trim() : "";
    if (!href) return null;
    return { type: "link_click", href };
  }

  return null;
}

export function isAllowedWebViewNavigationUrl(url: string): boolean {
  const u = (url || "").trim().toLowerCase();
  if (!u) return false;
  return u === "about:blank" || u === "about:srcdoc";
}

export function validateSafeExternalLinkUrl(rawUrl: string, allowHttpOrigin?: string): string | null {
  const u = (rawUrl || "").trim();
  if (!u) return null;
  try {
    const parsed = new URL(u);
    const isHttps = parsed.protocol === "https:";
    const isAllowedHttp =
      parsed.protocol === "http:" &&
      Boolean(allowHttpOrigin) &&
      parsed.origin === new URL(allowHttpOrigin!).origin;
    if (!isHttps && !isAllowedHttp) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export const SAFE_DATA_IMAGE_URL_RE = /^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i;

export function computeFitZoomPct(contentWidth: number, viewportWidth: number): number {
  if (!Number.isFinite(contentWidth) || !Number.isFinite(viewportWidth)) return 100;
  if (contentWidth <= 0 || viewportWidth <= 0 || contentWidth <= viewportWidth + 4) return 100;
  const pct = Math.floor((viewportWidth / contentWidth) * 100);
  return Math.max(30, Math.min(100, pct));
}

export function stripHtmlToReaderText(html: string): string {
  return (html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
