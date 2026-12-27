import { describe, expect, test } from "bun:test";
import {
  buildMobileHtmlThemeVars,
  buildMobileSandboxedHtml,
  computeFitZoomPct,
  detectHtmlLayoutPreference,
  extractTrustedApiImageSrcs,
  inlineApiImagesInHtml,
  isAllowedWebViewNavigationUrl,
  isTrustedApiImageSrc,
  MOBILE_HTML_MERMAID_CSP,
  MOBILE_HTML_SANDBOX_CSP,
  parseMobileHtmlBridgeMessage,
  prepareVisualHtmlDocument,
  resolveHtmlArtifactUrl,
  SAFE_DATA_IMAGE_URL_RE,
  sanitizeCssVarValue,
  validateSafeExternalLinkUrl,
} from "./htmlRenderUtils";

const DARK_PALETTE = {
  mode: "dark" as const,
  bg: "#09090b",
  bgCard: "#0f1012",
  bgElevated: "#151619",
  bgCode: "#111215",
  border: "rgba(255, 255, 255, 0.062)",
  text: "#f1f1f3",
  textMuted: "#787a84",
  accent: "#7dd3fc",
  accentText: "#09090b",
  accentBg: "rgba(125, 211, 252, 0.1)",
  ok: "#34d399",
  warn: "#fbbf24",
  err: "#f87171",
  synKeyword: "#c084fc",
  synType: "#67e8f9",
};

describe("mobile htmlRenderUtils", () => {
  test("sanitizeCssVarValue strips style breakout and url/expression injections", () => {
    const cleaned = sanitizeCssVarValue("#fff; }</style><script>alert(1)</script>");
    expect(cleaned).not.toContain("<");
    expect(cleaned).not.toContain(">");
    expect(cleaned).not.toContain(";");
    expect(cleaned).not.toContain("}");
    expect(sanitizeCssVarValue("url(https://evil.example/x.png)")).not.toContain("url(");
    expect(sanitizeCssVarValue("rgba(255, 255, 255, 0.12)")).toBe("rgba(255, 255, 255, 0.12)");
  });

  test("buildMobileHtmlThemeVars exposes standard Duet theme variables for dark and light modes", () => {
    const darkVars = buildMobileHtmlThemeVars(DARK_PALETTE);
    expect(darkVars["--background"]).toBe("#09090b");
    expect(darkVars["--foreground"]).toBe("#f1f1f3");
    expect(darkVars["--card"]).toBe("#0f1012");
    expect(darkVars["--accent"]).toBe("#7dd3fc");
    expect(darkVars["--chart-1"]).toBe("#7dd3fc");
    expect(darkVars["--chart-2"]).toBe("#34d399");
    expect(darkVars["color-scheme"]).toBe("dark");

    const lightVars = buildMobileHtmlThemeVars({
      ...DARK_PALETTE,
      mode: "light",
      bg: "#f5f5f7",
      text: "#111318",
    });
    expect(lightVars["color-scheme"]).toBe("light");
    expect(lightVars["--primary"]).toBe("#111318");
  });

  test("resolveHtmlArtifactUrl permits host /api/uploads and /api/html only and blocks traversal/external URLs", () => {
    expect(resolveHtmlArtifactUrl("https://host.ts.net:4321", "/api/uploads/run_html_1.html")).toEqual({
      ok: true,
      url: "https://host.ts.net:4321/api/uploads/run_html_1.html",
    });
    expect(resolveHtmlArtifactUrl("http://127.0.0.1:4321/base/", "/api/html/chart_2.html")).toEqual({
      ok: true,
      url: "http://127.0.0.1:4321/base/api/html/chart_2.html",
    });
    expect(resolveHtmlArtifactUrl("https://host.ts.net", "https://evil.example/x.html").ok).toBe(false);
    expect(resolveHtmlArtifactUrl("https://host.ts.net", "//evil.example/x.html").ok).toBe(false);
    expect(resolveHtmlArtifactUrl("https://host.ts.net", "/api/uploads/../secrets.txt").ok).toBe(false);
    expect(resolveHtmlArtifactUrl("https://host.ts.net", "/api/files/raw?path=foo").ok).toBe(false);
  });

  test("extractTrustedApiImageSrcs and inlineApiImagesInHtml hydrate only trusted Duet API images", () => {
    const html = `
      <img src="/api/uploads/shot1.png" alt="one">
      <img src='https://myhost.local/api/files/raw?path=a.png'>
      <img src="https://evil.example/track.png">
      <img src="/api/uploads/../secret.png">
      <img src="/api/uploads/shot1.png">
    `;
    const srcs = extractTrustedApiImageSrcs(html, "https://myhost.local");
    expect(srcs).toEqual(["/api/uploads/shot1.png", "https://myhost.local/api/files/raw?path=a.png"]);

    const map = new Map<string, string>([
      ["/api/uploads/shot1.png", "data:image/png;base64,AAAA"],
    ]);
    const inlined = inlineApiImagesInHtml(html, map);
    expect(inlined).toContain('data-duet-orig-src="/api/uploads/shot1.png" src="data:image/png;base64,AAAA"');
    expect(inlined).toContain('src="https://evil.example/track.png"');
  });

  test("detectHtmlLayoutPreference picks desktop stage for fixed-coordinate boards and mobile reflow for fluid grids", () => {
    const fixedBoard = `
      <style>.edges-svg { position: absolute; left: 0; top: 0; width: 918px; height: 416px; }</style>
      <div class="grp" style="left: 360px; top: 96px; width: 242px;"></div>
      <div class="grp" style="left: 626px; top: 96px; width: 248px;"></div>
    `;
    const fixedPref = detectHtmlLayoutPreference(fixedBoard, "html-render");
    expect(fixedPref.defaultMode).toBe("desktop");
    expect(fixedPref.stageWidth).toBeGreaterThanOrEqual(920);

    const gridPhones = `
      <style>.phones-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }</style>
      <div class="phones-grid"><div class="phone"><div style="left: 16px; right: 16px;">A</div></div></div>
    `;
    const gridPref = detectHtmlLayoutPreference(gridPhones, "html-render");
    expect(gridPref.defaultMode).toBe("mobile");

    expect(detectHtmlLayoutPreference("<svg width='900'></svg>", "svg").defaultMode).toBe("mobile");
    expect(detectHtmlLayoutPreference("graph TD; A-->B;", "mermaid").defaultMode).toBe("mobile");
  });

  test("buildMobileSandboxedHtml strips untrusted meta/base tags, injects authoritative CSP, anti-pinch reflow & desktop stage hooks", () => {
    const raw = `<!doctype html><html><head>
      <meta http-equiv="Content-Security-Policy" content="default-src *">
      <meta http-equiv="refresh" content="0;url=https://evil.example">
      <base href="https://evil.example/">
      <meta name="viewport" content="width=1200">
      <title>Demo</title>
    </head><body><button onclick="alert(1)">Click</button></body></html>`;

    const built = buildMobileSandboxedHtml({
      rawHtml: raw,
      frameId: "frame-1",
      themeVars: buildMobileHtmlThemeVars(DARK_PALETTE),
      allowScroll: false,
      layoutMode: "mobile",
    });

    expect(built).toContain(`content="${MOBILE_HTML_SANDBOX_CSP}"`);
    expect(built).not.toContain('content="default-src *"');
    expect(built).not.toContain("evil.example");
    expect(built).toContain("user-scalable=no");
    expect(built).toContain("--accent: #7dd3fc;");
    expect(built).toContain("duet-mobile-reflow");
    expect(built).toContain("duet-desktop-stage");
    expect(built).toContain("window.__duetSetView");
    expect(built).toContain("window.__duetApplyTheme");
    expect(built).toContain("window.ReactNativeWebView");
  });

  test("buildMobileSandboxedHtml wraps HTML fragments and configures desktop stage width and mermaid CDN", () => {
    const frag = buildMobileSandboxedHtml({
      rawHtml: "<div id='app'>Hello</div>",
      frameId: "frag-1",
      themeVars: buildMobileHtmlThemeVars(DARK_PALETTE),
      allowScroll: true,
      allowMermaidCdn: true,
      layoutMode: "desktop",
      stageWidth: 960,
      initialZoomPct: 45,
    });

    expect(frag.startsWith("<!doctype html><html><head>")).toBe(true);
    expect(frag).toContain(`content="${MOBILE_HTML_MERMAID_CSP}"`);
    expect(frag).toContain("user-scalable=yes");
    expect(frag).toContain("stageWidth = 960");
    expect(frag).toContain("currentZoom = 45");
    expect(frag).toContain("<body><div id='app'>Hello</div></body>");
  });

  test("prepareVisualHtmlDocument wraps svg and mermaid and passes html through", () => {
    const svg = prepareVisualHtmlDocument("svg", "<svg><circle r='5'/></svg>", "dark");
    expect(svg.allowMermaidCdn).toBe(false);
    expect(svg.html).toContain("<svg><circle r='5'/></svg>");

    const mmd = prepareVisualHtmlDocument("mermaid", "graph TD; A-->B;", "light");
    expect(mmd.allowMermaidCdn).toBe(true);
    expect(mmd.html).toContain('theme: "default"');

    const raw = prepareVisualHtmlDocument("html-render", "<p>Hi</p>", "dark");
    expect(raw.allowMermaidCdn).toBe(false);
    expect(raw.html).toBe("<p>Hi</p>");
  });

  test("parseMobileHtmlBridgeMessage validates frameId and parses metrics, image clicks, and link clicks", () => {
    expect(parseMobileHtmlBridgeMessage("not json", "f1")).toBeNull();
    expect(
      parseMobileHtmlBridgeMessage(
        JSON.stringify({ type: "duet:html-metrics", id: "wrong", height: 300 }),
        "f1",
      ),
    ).toBeNull();

    expect(
      parseMobileHtmlBridgeMessage(
        JSON.stringify({
          type: "duet:html-metrics",
          id: "f1",
          height: 312.4,
          scrollWidth: 920,
          clientWidth: 360,
          zoom: 42,
          layoutMode: "desktop",
        }),
        "f1",
      ),
    ).toEqual({
      type: "metrics",
      height: 313,
      scrollWidth: 920,
      clientWidth: 360,
      zoom: 42,
      layoutMode: "desktop",
    });

    expect(
      parseMobileHtmlBridgeMessage(
        JSON.stringify({ type: "duet:html-metrics", id: "f1", height: 99999 }),
        "f1",
      ),
    ).toEqual({
      type: "metrics",
      height: 2400,
      scrollWidth: 0,
      clientWidth: 0,
      zoom: 100,
      layoutMode: "mobile",
    });

    expect(
      parseMobileHtmlBridgeMessage(
        JSON.stringify({
          type: "duet:html-image-click",
          id: "f1",
          src: "data:image/png;base64,ABC",
          alt: "Chart",
        }),
        "f1",
      ),
    ).toEqual({
      type: "image_click",
      src: "data:image/png;base64,ABC",
      alt: "Chart",
    });

    expect(
      parseMobileHtmlBridgeMessage(
        JSON.stringify({ type: "duet:html-link-click", id: "f1", href: "https://example.com" }),
        "f1",
      ),
    ).toEqual({
      type: "link_click",
      href: "https://example.com",
    });
  });

  test("isTrustedApiImageSrc enforces exact /api/files/raw and rejects path traversal and encoded separators", () => {
    expect(isTrustedApiImageSrc("/api/uploads/shot1.png")).toBe(true);
    expect(isTrustedApiImageSrc("/api/files/raw?path=a.png")).toBe(true);
    expect(isTrustedApiImageSrc("https://myhost.local/api/files/raw?path=a.png", "https://myhost.local")).toBe(true);
    expect(isTrustedApiImageSrc("https://myhost.local/base/api/uploads/x.png", "https://myhost.local/base")).toBe(true);

    // Reject prefix spoofing on /api/files/raw
    expect(isTrustedApiImageSrc("/api/files/raw_extra?path=a.png")).toBe(false);
    expect(isTrustedApiImageSrc("/api/files/raw/extra.png")).toBe(false);
    expect(isTrustedApiImageSrc("https://myhost.local/api/files/raw2", "https://myhost.local")).toBe(false);
    // Reject empty uploads path & traversal segments (raw and percent-encoded)
    expect(isTrustedApiImageSrc("/api/uploads/")).toBe(false);
    expect(isTrustedApiImageSrc("/api/uploads/../secret.png")).toBe(false);
    expect(isTrustedApiImageSrc("/api/uploads/%2e%2e/secret.png")).toBe(false);
    expect(isTrustedApiImageSrc("/api/uploads/a%2fb.png")).toBe(false);
    expect(isTrustedApiImageSrc("/api/uploads/a%5cb.png")).toBe(false);
    expect(isTrustedApiImageSrc("/api/uploads/./a.png")).toBe(false);
    expect(isTrustedApiImageSrc("https://myhost.local/api/uploads/%2e%2e/secret.png", "https://myhost.local")).toBe(false);
    // Reject cross-origin and non-http schemes
    expect(isTrustedApiImageSrc("https://myhost.local.evil.com/api/uploads/a.png", "https://myhost.local")).toBe(false);
    expect(isTrustedApiImageSrc("javascript:alert(1)", "https://myhost.local")).toBe(false);
    expect(isTrustedApiImageSrc("file:///api/uploads/a.png", "https://myhost.local")).toBe(false);
  });

  test("buildMobileSandboxedHtml guarantees CSP is first in <head> even with commented <head>/<html> attacks", () => {
    const attack = `<!-- <head> --><script>fetch("https://evil.example")</script><html><head><title>X</title></head><body>ok</body></html>`;
    const built = buildMobileSandboxedHtml({
      rawHtml: attack,
      frameId: "attack-1",
      themeVars: buildMobileHtmlThemeVars(DARK_PALETTE),
    });

    const expectedPrefix = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${MOBILE_HTML_SANDBOX_CSP}" />`;
    expect(built.startsWith(expectedPrefix)).toBe(true);
    // CSP meta must appear strictly before the untrusted comment and script
    expect(built.indexOf("Content-Security-Policy")).toBeLessThan(built.indexOf("<!-- <head> -->"));
    expect(built.indexOf("Content-Security-Policy")).toBeLessThan(built.indexOf("evil.example"));
    // Leading doctype should not be duplicated
    const withDoctype = buildMobileSandboxedHtml({
      rawHtml: `<!DOCTYPE html><!-- <head> --><div>hi</div>`,
      frameId: "attack-2",
      themeVars: buildMobileHtmlThemeVars(DARK_PALETTE),
    });
    expect(withDoctype.startsWith(expectedPrefix)).toBe(true);
    expect(withDoctype.match(/<!doctype/gi)?.length).toBe(1);
  });

  test("isAllowedWebViewNavigationUrl blocks data:text/html and allows only about:blank and about:srcdoc", () => {
    expect(isAllowedWebViewNavigationUrl("about:blank")).toBe(true);
    expect(isAllowedWebViewNavigationUrl("about:srcdoc")).toBe(true);
    expect(isAllowedWebViewNavigationUrl("data:text/html;charset=utf-8,<h1>Hi</h1>")).toBe(false);
    expect(isAllowedWebViewNavigationUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isAllowedWebViewNavigationUrl("https://evil.example")).toBe(false);
    expect(isAllowedWebViewNavigationUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedWebViewNavigationUrl("javascript:alert(1)")).toBe(false);
  });

  test("validateSafeExternalLinkUrl and SAFE_DATA_IMAGE_URL_RE validate external links and data images", () => {
    expect(validateSafeExternalLinkUrl("https://example.com/docs")).toBe("https://example.com/docs");
    expect(validateSafeExternalLinkUrl("http://192.168.1.5:4321/a", "http://192.168.1.5:4321")).toBe(
      "http://192.168.1.5:4321/a",
    );
    expect(validateSafeExternalLinkUrl("http://evil.example/a", "http://192.168.1.5:4321")).toBeNull();
    expect(validateSafeExternalLinkUrl("javascript:alert(1)")).toBeNull();
    expect(validateSafeExternalLinkUrl("file:///etc/passwd")).toBeNull();
    expect(SAFE_DATA_IMAGE_URL_RE.test("data:image/png;base64,AAAA")).toBe(true);
    expect(SAFE_DATA_IMAGE_URL_RE.test("data:text/html,<script>1</script>")).toBe(false);
    expect(SAFE_DATA_IMAGE_URL_RE.test("javascript:alert(1)")).toBe(false);
  });

  test("computeFitZoomPct scales wide layouts proportionally within [30, 100]", () => {
    expect(computeFitZoomPct(360, 360)).toBe(100);
    expect(computeFitZoomPct(920, 368)).toBe(40);
    expect(computeFitZoomPct(2000, 360)).toBe(30);
    expect(computeFitZoomPct(0, 360)).toBe(100);
  });
});
