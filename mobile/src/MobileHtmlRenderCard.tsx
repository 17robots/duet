import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import {
  authImageSource,
  duetApi,
  fetchWithTimeout,
  openSafeExternalUrl,
  type AuthImageSource,
} from "./api";
import {
  buildMobileHtmlThemeVars,
  buildMobileSandboxedHtml,
  computeFitZoomPct,
  DEFAULT_DESKTOP_STAGE_WIDTH,
  detectHtmlLayoutPreference,
  extractTrustedApiImageSrcs,
  isAllowedWebViewNavigationUrl,
  MAX_MOBILE_HTML_BYTES,
  MIN_HTML_FRAME_HEIGHT,
  parseMobileHtmlBridgeMessage,
  prepareVisualHtmlDocument,
  resolveHtmlArtifactUrl,
  SAFE_DATA_IMAGE_URL_RE,
  stripHtmlToReaderText,
  validateSafeExternalLinkUrl,
  type HtmlLayoutMode,
} from "./htmlRenderUtils";
import { HORIZONTAL_SWIPE_LOCK_PROPS } from "./tableUtils";
import { MONO_FONT, useTheme } from "./theme";
import type { PairedHost } from "./types";
import { pressStyle } from "./ui";
import { ZoomableImage } from "./ZoomableImage";

let mobileFrameSeq = 0;
const MAX_HTML_DOC_CACHE = 24;
const MAX_HTML_HEIGHT_CACHE = 48;
const MAX_INLINED_IMG_CACHE = 24;

const htmlDocCache = new Map<string, string>();
const htmlHeightCache = new Map<string, number>();
const inlinedImgCache = new Map<string, string>();

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, max: number) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function scopedCacheKey(hostActiveUrl: string | undefined, key: string): string {
  return `${hostActiveUrl || ""}::${key}`;
}

export async function fetchMobileHtmlArtifact(
  host: PairedHost,
  rawUrl: string,
  signal?: AbortSignal,
  bypassCache = false,
): Promise<{ html: string; resolvedUrl: string }> {
  const resolved = resolveHtmlArtifactUrl(host.activeUrl, rawUrl);
  if (!resolved.ok) {
    throw new Error(resolved.error);
  }
  const cacheKey = scopedCacheKey(host.activeUrl, resolved.url);
  if (!bypassCache) {
    const cached = htmlDocCache.get(cacheKey);
    if (cached !== undefined) {
      return { html: cached, resolvedUrl: resolved.url };
    }
  }
  const res = await fetchWithTimeout(
    resolved.url,
    {
      headers: { Authorization: `Bearer ${host.token}` },
      redirect: "error",
      signal,
    },
    14_000,
  );
  const contentLen = Number(res.headers.get("content-length") || "0");
  if (contentLen > MAX_MOBILE_HTML_BYTES) {
    throw new Error(
      `HTML visual exceeds 2.5 MB limit (${Math.round(contentLen / 1024)} KB). Open in Browser ↗ to view.`,
    );
  }
  const txt = await res.text();
  if (!res.ok) {
    throw new Error(`Failed to load HTML visual (HTTP ${res.status}).`);
  }
  const capped =
    txt.length > MAX_MOBILE_HTML_BYTES
      ? `${txt.slice(0, MAX_MOBILE_HTML_BYTES)}\n\n<!-- Truncated at 2.5 MB -->`
      : txt;
  setBoundedMap(htmlDocCache, cacheKey, capped, MAX_HTML_DOC_CACHE);
  return { html: capped, resolvedUrl: resolved.url };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === "undefined") {
      resolve("");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error || new Error("Failed reading image blob"));
    reader.readAsDataURL(blob);
  });
}

async function resolveMobileApiImages(
  host: PairedHost | undefined,
  rawHtml: string,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!host?.activeUrl || !host.token || !rawHtml) return out;
  const srcs = extractTrustedApiImageSrcs(rawHtml, host.activeUrl);
  if (srcs.length === 0) return out;

  const base = host.activeUrl.replace(/\/+$/, "");
  await Promise.all(
    srcs.map(async (src) => {
      const ck = scopedCacheKey(host.activeUrl, src);
      const cached = inlinedImgCache.get(ck);
      if (cached) {
        out.set(src, cached);
        return;
      }
      try {
        const fetchUrl = src.startsWith("/") ? `${base}${src}` : src;
        const res = await fetchWithTimeout(
          fetchUrl,
          {
            headers: { Authorization: `Bearer ${host.token}` },
            redirect: "error",
            signal,
          },
          10_000,
        );
        if (!res.ok) return;
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (!ct.startsWith("image/")) return;
        const blob = await res.blob();
        if (blob.size === 0 || blob.size > 6 * 1024 * 1024) return;
        const dataUrl = await blobToDataUrl(blob);
        if (dataUrl.startsWith("data:image/")) {
          setBoundedMap(inlinedImgCache, ck, dataUrl, MAX_INLINED_IMG_CACHE);
          out.set(src, dataUrl);
        }
      } catch {
        // Ignore aborted or failed inline image fetches
      }
    }),
  );
  return out;
}

export interface MobileHtmlFullscreenPayload {
  title: string;
  url?: string;
  html?: string;
  lang?: string;
  layoutMode?: HtmlLayoutMode;
  stageWidth?: number;
  initialZoomPct?: number;
}

interface SandboxWebViewProps {
  frameId: string;
  rawHtml: string;
  allowScroll: boolean;
  allowMermaidCdn?: boolean;
  host?: PairedHost;
  layoutMode: HtmlLayoutMode;
  stageWidth: number;
  containerWidth: number;
  zoomPct: number;
  reloadNonce: number;
  height?: number;
  flexFill?: boolean;
  onMetrics?: (m: {
    height: number;
    scrollWidth: number;
    clientWidth: number;
    zoom: number;
    layoutMode: HtmlLayoutMode;
  }) => void;
  onReady?: () => void;
  onError?: (msg: string) => void;
  onPreviewImage?: (source: AuthImageSource, alt: string) => void;
  imagePreviewOpen?: boolean;
}

const SandboxHtmlWebView = memo(function SandboxHtmlWebView({
  frameId,
  rawHtml,
  allowScroll,
  allowMermaidCdn = false,
  host,
  layoutMode,
  stageWidth,
  containerWidth,
  zoomPct,
  reloadNonce,
  height,
  flexFill = false,
  onMetrics,
  onReady,
  onError,
  onPreviewImage,
  imagePreviewOpen = false,
}: SandboxWebViewProps) {
  const { theme } = useTheme();
  const webViewRef = useRef<WebView<{}> | null>(null);
  const loadedRef = useRef(false);
  const linkAlertOpenRef = useRef(false);
  const imagePreviewOpenRef = useRef(imagePreviewOpen);
  imagePreviewOpenRef.current = imagePreviewOpen;
  const [inlinedImages, setInlinedImages] = useState<Map<string, string>>(() => new Map());

  const themeVars = useMemo(() => buildMobileHtmlThemeVars(theme), [theme]);
  const initialThemeVarsRef = useRef(themeVars);
  const initialViewRef = useRef({ layoutMode, stageWidth, containerWidth, zoomPct });

  // Hydrate trusted Duet /api/uploads/ and /api/files/raw images into data: URIs
  useEffect(() => {
    if (!host || !rawHtml || (!rawHtml.includes("/api/uploads/") && !rawHtml.includes("/api/files/raw"))) {
      setInlinedImages((prev) => (prev.size > 0 ? new Map() : prev));
      return;
    }
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    let cancelled = false;
    void resolveMobileApiImages(host, rawHtml, ctrl?.signal).then((map) => {
      if (!cancelled && map.size > 0) {
        setInlinedImages(map);
      }
    });
    return () => {
      cancelled = true;
      ctrl?.abort();
    };
  }, [host, rawHtml, reloadNonce]);

  // Snapshot initial theme & view settings when building a fresh document so live layout/zoom/theme updates never reset DOM state
  const sandboxedHtml = useMemo(() => {
    loadedRef.current = false;
    initialThemeVarsRef.current = themeVars;
    initialViewRef.current = { layoutMode, stageWidth, containerWidth, zoomPct };
    return buildMobileSandboxedHtml({
      rawHtml,
      frameId,
      themeVars: initialThemeVarsRef.current,
      allowScroll,
      inlinedImages,
      allowMermaidCdn,
      layoutMode: initialViewRef.current.layoutMode,
      stageWidth: initialViewRef.current.stageWidth,
      containerWidth: initialViewRef.current.containerWidth,
      initialZoomPct: initialViewRef.current.zoomPct,
    });
    // Intentionally exclude themeVars, layoutMode, stageWidth, containerWidth, zoomPct so updates apply live via injectJavaScript
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawHtml, frameId, allowScroll, inlinedImages, allowMermaidCdn, reloadNonce]);

  // Live theme variable sync without reloading the WebView
  useEffect(() => {
    if (!loadedRef.current || !webViewRef.current) return;
    const payload = JSON.stringify(themeVars).replace(/</g, "\\u003c");
    webViewRef.current.injectJavaScript(
      `window.__duetApplyTheme && window.__duetApplyTheme(${payload}); true;`,
    );
  }, [themeVars]);

  // Live layout mode + stageWidth + zoom sync without reloading the WebView
  useEffect(() => {
    if (!loadedRef.current || !webViewRef.current) return;
    const payload = JSON.stringify({
      layoutMode,
      stageWidth,
      containerWidth,
      zoomPct: Math.max(30, Math.min(200, Math.round(zoomPct || 100))),
    });
    webViewRef.current.injectJavaScript(
      `window.__duetSetView && window.__duetSetView(${payload}); true;`,
    );
  }, [layoutMode, stageWidth, containerWidth, zoomPct]);

  const promptExternalLink = useCallback(
    (rawUrl: string) => {
      const safeUrl = validateSafeExternalLinkUrl(rawUrl, host?.activeUrl);
      if (!safeUrl || linkAlertOpenRef.current) return;
      linkAlertOpenRef.current = true;
      const done = () => {
        linkAlertOpenRef.current = false;
      };
      Alert.alert(
        "Open External Link?",
        safeUrl,
        [
          { text: "Cancel", style: "cancel", onPress: done },
          {
            text: "Open",
            onPress: () => {
              done();
              void openSafeExternalUrl(safeUrl, host?.activeUrl);
            },
          },
        ],
        { cancelable: true, onDismiss: done },
      );
    },
    [host?.activeUrl],
  );

  const handleMessage = useCallback(
    (ev: WebViewMessageEvent) => {
      const msg = parseMobileHtmlBridgeMessage(ev.nativeEvent.data, frameId);
      if (!msg) return;
      if (msg.type === "metrics") {
        onMetrics?.({
          height: msg.height,
          scrollWidth: msg.scrollWidth,
          clientWidth: msg.clientWidth,
          zoom: msg.zoom,
          layoutMode: msg.layoutMode,
        });
        onReady?.();
        return;
      }
      if (msg.type === "link_click") {
        promptExternalLink(msg.href);
        return;
      }
      if (msg.type === "image_click" && onPreviewImage) {
        if (imagePreviewOpenRef.current) return;
        const src = msg.src;
        if (SAFE_DATA_IMAGE_URL_RE.test(src)) {
          onPreviewImage({ uri: src, headers: { Authorization: "" } }, msg.alt);
          return;
        }
        if (/^(?:javascript|file|vbscript|data|blob|content):/i.test(src)) {
          return;
        }
        const authSrc = authImageSource(host, src);
        if (authSrc) {
          onPreviewImage(authSrc, msg.alt);
        }
      }
    },
    [frameId, host, onMetrics, onPreviewImage, onReady, promptExternalLink],
  );

  const handleShouldStartLoad = useCallback(
    (req: { url: string; navigationType?: string }) => {
      if (isAllowedWebViewNavigationUrl(req.url)) {
        // Allow only the initial inline document load; deny subsequent navigations
        return !loadedRef.current;
      }
      if (req.navigationType === "click") {
        promptExternalLink(req.url);
      }
      return false;
    },
    [promptExternalLink],
  );

  return (
    <WebView<{}>
      key={`${frameId}:${reloadNonce}`}
      ref={webViewRef}
      source={{ html: sandboxedHtml, baseUrl: "about:blank" }}
      originWhitelist={["about:blank", "about:srcdoc"]}
      onShouldStartLoadWithRequest={handleShouldStartLoad}
      onMessage={handleMessage}
      onLoadEnd={() => {
        loadedRef.current = true;
        const varsPayload = JSON.stringify(themeVars).replace(/</g, "\\u003c");
        const viewPayload = JSON.stringify({
          layoutMode,
          stageWidth,
          containerWidth,
          zoomPct: Math.max(30, Math.min(200, Math.round(zoomPct || 100))),
        });
        webViewRef.current?.injectJavaScript(
          `window.__duetApplyTheme && window.__duetApplyTheme(${varsPayload}); window.__duetSetView && window.__duetSetView(${viewPayload}); true;`,
        );
        onReady?.();
      }}
      onError={(e) => {
        onError?.(e.nativeEvent.description || "WebView failed to render HTML");
      }}
      onRenderProcessGone={() => {
        onError?.("Renderer process restarted. Tap Reload to restore.");
      }}
      onContentProcessDidTerminate={() => {
        onError?.("Renderer process restarted. Tap Reload to restore.");
      }}
      javaScriptEnabled
      domStorageEnabled={false}
      thirdPartyCookiesEnabled={false}
      sharedCookiesEnabled={false}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      mixedContentMode="never"
      setSupportMultipleWindows={false}
      incognito
      cacheEnabled={false}
      scrollEnabled={allowScroll}
      nestedScrollEnabled={allowScroll}
      showsVerticalScrollIndicator={allowScroll}
      showsHorizontalScrollIndicator={allowScroll}
      bounces={allowScroll && Platform.OS === "ios"}
      overScrollMode={allowScroll ? "content" : "never"}
      scalesPageToFit={allowScroll}
      setBuiltInZoomControls={allowScroll}
      setDisplayZoomControls={false}
      automaticallyAdjustContentInsets={false}
      textInteractionEnabled
      style={[
        { backgroundColor: "transparent", width: "100%" },
        flexFill ? { flex: 1 } : { height: height ?? 240 },
      ]}
      containerStyle={flexFill ? { flex: 1, backgroundColor: "transparent" } : { backgroundColor: "transparent" }}
    />
  );
});

export interface MobileHtmlRenderCardProps {
  id?: string;
  title?: string;
  url?: string;
  html?: string;
  lang?: string;
  initialHeight?: number;
  host?: PairedHost;
  onExpandFullscreen?: (payload: MobileHtmlFullscreenPayload) => void;
  onPreviewImage?: (source: AuthImageSource, alt: string) => void;
  onExpandCode?: (lang: string, code: string) => void;
}

export const MobileHtmlRenderCard = memo(function MobileHtmlRenderCard({
  id,
  title,
  url,
  html,
  lang = "html-render",
  initialHeight,
  host,
  onExpandFullscreen,
  onPreviewImage,
  onExpandCode,
}: MobileHtmlRenderCardProps) {
  const { theme } = useTheme();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const frameIdRef = useRef(id || `mob-html-${++mobileFrameSeq}`);
  const frameId = frameIdRef.current;

  const docCacheKey = useMemo(() => {
    if (!url || !host?.activeUrl) return "";
    const resolved = resolveHtmlArtifactUrl(host.activeUrl, url);
    return resolved.ok ? scopedCacheKey(host.activeUrl, resolved.url) : "";
  }, [host?.activeUrl, url]);

  const initialCachedDoc = html ?? (docCacheKey ? htmlDocCache.get(docCacheKey) ?? "" : "");
  const inlineMaxHeight = Math.max(280, Math.min(580, Math.round(winHeight * 0.64)));

  const [rawSource, setRawSource] = useState(initialCachedDoc);
  const [loading, setLoading] = useState(!initialCachedDoc && Boolean(url));
  const [loadErr, setLoadErr] = useState("");
  const [viewMode, setViewMode] = useState<"live" | "source">("live");
  const [cardWidth, setCardWidth] = useState(() => Math.max(300, winWidth - 16));
  const [manualLayoutMode, setManualLayoutMode] = useState<HtmlLayoutMode | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [webViewErr, setWebViewErr] = useState("");
  const [copied, setCopied] = useState(false);
  const lastReloadRef = useRef(0);

  const detectedLayout = useMemo(
    () => detectHtmlLayoutPreference(rawSource, lang),
    [lang, rawSource],
  );
  const layoutMode: HtmlLayoutMode = manualLayoutMode ?? detectedLayout.defaultMode;
  const stageWidth = detectedLayout.stageWidth;

  const heightCacheKey = useMemo(() => {
    const rawKey = url || id || "";
    return rawKey ? scopedCacheKey(host?.activeUrl, `${rawKey}:${layoutMode}`) : "";
  }, [host?.activeUrl, id, layoutMode, url]);

  const cachedHeight = heightCacheKey ? htmlHeightCache.get(heightCacheKey) : undefined;
  const [contentHeight, setContentHeight] = useState<number>(
    cachedHeight ??
      (initialHeight
        ? Math.max(MIN_HTML_FRAME_HEIGHT, Math.min(inlineMaxHeight, initialHeight))
        : 260),
  );
  const [frameReady, setFrameReady] = useState(Boolean(cachedHeight));

  // Fetch remote artifact HTML when `url` is supplied
  useEffect(() => {
    const forceReload = reloadNonce !== lastReloadRef.current;
    lastReloadRef.current = reloadNonce;

    if (html !== undefined) {
      setRawSource(html);
      setLoading(false);
      setLoadErr("");
      return;
    }
    if (!url || !host) {
      setLoading(false);
      return;
    }
    if (!forceReload && docCacheKey) {
      const cached = htmlDocCache.get(docCacheKey);
      if (cached !== undefined) {
        setRawSource(cached);
        setLoading(false);
        setLoadErr("");
        return;
      }
    }

    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    let cancelled = false;
    setLoading(true);
    setLoadErr("");
    void fetchMobileHtmlArtifact(host, url, ctrl?.signal, forceReload)
      .then((res) => {
        if (cancelled) return;
        setRawSource(res.html);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadErr(err instanceof Error ? err.message : "Failed loading HTML visual");
        setLoading(false);
      });
    return () => {
      cancelled = true;
      ctrl?.abort();
    };
  }, [docCacheKey, host, html, reloadNonce, url]);

  const prepared = useMemo(
    () => prepareVisualHtmlDocument(lang, rawSource, theme.mode),
    [lang, rawSource, theme.mode],
  );

  // In Desktop stage mode, fit the full stageWidth cleanly into the card width so nothing pinches or clips!
  const desktopFitZoom = useMemo(
    () => computeFitZoomPct(stageWidth, Math.max(260, cardWidth - 4)),
    [cardWidth, stageWidth],
  );
  const activeZoomPct = layoutMode === "desktop" ? desktopFitZoom : 100;
  const clampedInlineHeight = Math.max(MIN_HTML_FRAME_HEIGHT, Math.min(inlineMaxHeight, contentHeight));
  const isTallerThanInline = contentHeight > inlineMaxHeight + 20;

  const handleMetrics = useCallback(
    (m: {
      height: number;
      scrollWidth: number;
      clientWidth: number;
      zoom: number;
      layoutMode: HtmlLayoutMode;
    }) => {
      setContentHeight((prev) => (Math.abs(prev - m.height) >= 3 ? m.height : prev));
      if (heightCacheKey) {
        setBoundedMap(htmlHeightCache, heightCacheKey, m.height, MAX_HTML_HEIGHT_CACHE);
      }
    },
    [heightCacheKey],
  );

  const openFullscreen = useCallback(() => {
    void Haptics.selectionAsync();
    onExpandFullscreen?.({
      title: title || "Interactive HTML",
      url,
      html: rawSource || html,
      lang,
      layoutMode,
      stageWidth,
    });
  }, [html, lang, layoutMode, onExpandFullscreen, rawSource, stageWidth, title, url]);

  const handleCopy = useCallback(async () => {
    const src = rawSource || html || "";
    if (!src) return;
    await Clipboard.setStringAsync(src);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }, [html, rawSource]);

  const displayTitle = (title || "Interactive HTML").trim() || "Interactive HTML";
  const showLayoutToggle = lang !== "svg" && lang !== "mermaid" && viewMode === "live";

  return (
    <View
      style={[
        styles.card,
        {
          borderColor: theme.border,
          backgroundColor: theme.bgCard,
        },
      ]}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 120 && Math.abs(w - cardWidth) >= 4) setCardWidth(w);
      }}
    >
      {/* Calm, spacious header bar */}
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <Pressable
          style={styles.titleWrap}
          onPress={onExpandFullscreen ? openFullscreen : () => setViewMode((v) => (v === "live" ? "source" : "live"))}
        >
          <Text style={[styles.titleTxt, { color: theme.accent }]} numberOfLines={1}>
            ◇ {displayTitle}
          </Text>
        </Pressable>

        <View style={styles.headerActs}>
          {showLayoutToggle && (
            <Pressable
              hitSlop={6}
              onPress={() => {
                void Haptics.selectionAsync();
                setManualLayoutMode(layoutMode === "mobile" ? "desktop" : "mobile");
              }}
              style={({ pressed }) => [
                styles.chipBtn,
                { borderColor: theme.border },
                pressStyle(pressed, 0.92),
              ]}
            >
              <Text style={[styles.chipTxt, { color: theme.textSoft }]}>
                {layoutMode === "desktop" ? "Desktop" : "Mobile"}
              </Text>
            </Pressable>
          )}

          <Pressable
            hitSlop={6}
            onPress={() => {
              void Haptics.selectionAsync();
              setViewMode((v) => (v === "live" ? "source" : "live"));
            }}
            style={({ pressed }) => [
              styles.chipBtn,
              {
                borderColor: viewMode === "source" ? theme.accentBorder : theme.border,
                backgroundColor: viewMode === "source" ? theme.accentBg : "transparent",
              },
              pressStyle(pressed, 0.92),
            ]}
          >
            <Text
              style={[
                styles.chipTxt,
                { color: viewMode === "source" ? theme.accent : theme.textMuted },
              ]}
            >
              {viewMode === "source" ? "Live" : "</>"}
            </Text>
          </Pressable>

          {onExpandFullscreen && (
            <Pressable
              hitSlop={6}
              onPress={openFullscreen}
              style={({ pressed }) => [
                styles.chipBtn,
                {
                  borderColor: theme.accentBorder,
                  backgroundColor: theme.accentBg,
                },
                pressStyle(pressed, 0.92),
              ]}
            >
              <Text style={[styles.chipTxt, { color: theme.accent, fontWeight: "700" }]}>
                ⤢ Full
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* Body */}
      {loading ? (
        <View style={styles.statusBox}>
          <ActivityIndicator size="small" color={theme.accent} />
          <Text style={[styles.statusTxt, { color: theme.textMuted }]}>Loading interactive visual…</Text>
        </View>
      ) : loadErr ? (
        <View style={styles.errorBox}>
          <Text style={[styles.errorTxt, { color: theme.err }]}>{loadErr}</Text>
          <View style={styles.errorActs}>
            <Pressable
              onPress={() => setReloadNonce((n) => n + 1)}
              style={[styles.chipBtn, { borderColor: theme.border }]}
            >
              <Text style={[styles.chipTxt, { color: theme.textSoft }]}>Retry</Text>
            </Pressable>
            {onExpandFullscreen && (
              <Pressable
                onPress={openFullscreen}
                style={[styles.chipBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
              >
                <Text style={[styles.chipTxt, { color: theme.accent }]}>Open Viewer ⤢</Text>
              </Pressable>
            )}
          </View>
        </View>
      ) : viewMode === "source" ? (
        <View style={styles.sourceWrap}>
          <View style={[styles.sourceBar, { borderBottomColor: theme.border }]}>
            <Text style={[styles.sourceMeta, { color: theme.textDim }]}>
              {lang} · {rawSource.split("\n").length} lines
            </Text>
            <View style={styles.headerActs}>
              {onExpandCode && (
                <Pressable
                  hitSlop={6}
                  onPress={() => onExpandCode(lang === "mermaid" ? "mermaid" : "html", rawSource)}
                  style={[styles.chipBtn, { borderColor: theme.border }]}
                >
                  <Text style={[styles.chipTxt, { color: theme.textMuted }]}>⤢</Text>
                </Pressable>
              )}
              <Pressable
                hitSlop={6}
                onPress={() => void handleCopy()}
                style={[styles.chipBtn, { borderColor: theme.border }]}
              >
                <Text style={[styles.chipTxt, { color: copied ? theme.ok : theme.textSoft }]}>
                  {copied ? "✓ Copied" : "Copy"}
                </Text>
              </Pressable>
            </View>
          </View>
          <ScrollView
            style={{ maxHeight: 300 }}
            nestedScrollEnabled
            contentContainerStyle={{ padding: 10 }}
          >
            <Text selectable style={[styles.sourceCode, { color: theme.textSoft }]}>
              {rawSource || "(empty)"}
            </Text>
          </ScrollView>
        </View>
      ) : webViewErr ? (
        <View style={styles.errorBox}>
          <Text style={[styles.errorTxt, { color: theme.err }]}>{webViewErr}</Text>
          <View style={styles.errorActs}>
            <Pressable
              onPress={() => {
                setWebViewErr("");
                setReloadNonce((n) => n + 1);
              }}
              style={[styles.chipBtn, { borderColor: theme.border }]}
            >
              <Text style={[styles.chipTxt, { color: theme.textSoft }]}>↻ Reload</Text>
            </Pressable>
            {onExpandFullscreen && (
              <Pressable
                onPress={openFullscreen}
                style={[styles.chipBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
              >
                <Text style={[styles.chipTxt, { color: theme.accent }]}>Fullscreen / PNG ⤢</Text>
              </Pressable>
            )}
          </View>
        </View>
      ) : (
        <View>
          <View
            style={[styles.webStage, { height: clampedInlineHeight }]}
            onTouchStart={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchStart}
            onTouchEnd={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchEnd}
            onTouchCancel={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchCancel}
          >
            <SandboxHtmlWebView
              frameId={frameId}
              rawHtml={prepared.html}
              allowScroll={false}
              allowMermaidCdn={prepared.allowMermaidCdn}
              host={host}
              layoutMode={layoutMode}
              stageWidth={stageWidth}
              containerWidth={cardWidth}
              zoomPct={activeZoomPct}
              reloadNonce={reloadNonce}
              height={clampedInlineHeight}
              onMetrics={handleMetrics}
              onReady={() => setFrameReady(true)}
              onError={(msg) => setWebViewErr(msg)}
              onPreviewImage={onPreviewImage}
            />
            {!frameReady && (
              <View pointerEvents="none" style={[styles.loadingOverlay, { backgroundColor: theme.bgCard }]}>
                <ActivityIndicator size="small" color={theme.accent} />
              </View>
            )}
          </View>

          {(isTallerThanInline || layoutMode === "desktop") && onExpandFullscreen && (
            <Pressable
              onPress={openFullscreen}
              style={({ pressed }) => [
                styles.footerBar,
                { borderTopColor: theme.border, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.98),
              ]}
            >
              <Text style={[styles.footerTxt, { color: theme.accent }]}>
                {layoutMode === "desktop"
                  ? "⤢ Open Fullscreen to zoom, pan & interact"
                  : "⤢ Open Fullscreen to scroll entire interactive view"}
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
});

export interface MobileHtmlFullscreenModalProps {
  payload: MobileHtmlFullscreenPayload | null;
  host?: PairedHost;
  onClose: () => void;
  onPreviewImage?: (source: AuthImageSource, alt: string) => void;
  imagePreviewOpen?: boolean;
}

export const MobileHtmlFullscreenModal = memo(function MobileHtmlFullscreenModal({
  payload,
  host,
  onClose,
  imagePreviewOpen = false,
}: MobileHtmlFullscreenModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const frameIdRef = useRef(`mob-html-modal-${++mobileFrameSeq}`);

  const [rawHtml, setRawHtml] = useState("");
  const [resolvedUrl, setResolvedUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [mode, setMode] = useState<"live" | "source" | "png">("live");
  const [layoutMode, setLayoutMode] = useState<HtmlLayoutMode>("mobile");
  const [stageWidth, setStageWidth] = useState(DEFAULT_DESKTOP_STAGE_WIDTH);
  const [zoomPct, setZoomPct] = useState(100);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [webViewErr, setWebViewErr] = useState("");
  const [copied, setCopied] = useState(false);

  // Inline image lightbox overlay (rendered inside this Modal so iOS never presents two concurrent <Modal>s)
  const [inlineLightbox, setInlineLightbox] = useState<{ source: AuthImageSource; name: string } | null>(null);
  const [inlineLightboxScale, setInlineLightboxScale] = useState(1);
  const inlineLightboxOpenRef = useRef(false);
  inlineLightboxOpenRef.current = Boolean(inlineLightbox);

  const closeInlineLightbox = useCallback(() => {
    inlineLightboxOpenRef.current = false;
    setInlineLightbox(null);
  }, []);

  const handleInlinePreviewImage = useCallback((source: AuthImageSource, alt: string) => {
    if (inlineLightboxOpenRef.current) return;
    inlineLightboxOpenRef.current = true;
    setInlineLightboxScale(1);
    setInlineLightbox({ source, name: alt || "Image" });
  }, []);

  // On-demand PNG snapshot state
  const [pngUrl, setPngUrl] = useState("");
  const [pngLoading, setPngLoading] = useState(false);
  const [pngErr, setPngErr] = useState("");
  const [pngRetryNonce, setPngRetryNonce] = useState(0);
  const pngInFlightRef = useRef(false);
  const pngFetchedKeyRef = useRef("");

  const applyDetectedDefaults = useCallback(
    (htmlText: string, langText: string | undefined, preferredMode?: HtmlLayoutMode, preferredStageW?: number) => {
      const detected = detectHtmlLayoutPreference(htmlText, langText);
      const nextMode = preferredMode ?? detected.defaultMode;
      const nextStageW = preferredStageW ?? detected.stageWidth;
      setLayoutMode(nextMode);
      setStageWidth(nextStageW);
      if (nextMode === "desktop") {
        // Start Desktop stage at Fit so the whole visual is immediately clear & un-pinched (with 1-tap 1:1 & pinch-zoom)
        setZoomPct(computeFitZoomPct(nextStageW, Math.max(280, winWidth - 8)));
      } else {
        setZoomPct(100);
      }
    },
    [winWidth],
  );

  useEffect(() => {
    inlineLightboxOpenRef.current = false;
    setInlineLightbox(null);
    setInlineLightboxScale(1);
    if (!payload) return;
    frameIdRef.current = `mob-html-modal-${++mobileFrameSeq}`;
    setMode("live");
    setWebViewErr("");
    setLoadErr("");
    setPngUrl("");
    setPngErr("");
    setPngLoading(false);
    setCopied(false);

    if (payload.html) {
      setRawHtml(payload.html);
      setLoading(false);
      applyDetectedDefaults(payload.html, payload.lang, payload.layoutMode, payload.stageWidth);
      if (payload.initialZoomPct) setZoomPct(payload.initialZoomPct);
      if (payload.url && host?.activeUrl) {
        const resolved = resolveHtmlArtifactUrl(host.activeUrl, payload.url);
        setResolvedUrl(resolved.ok ? resolved.url : "");
      } else {
        setResolvedUrl("");
      }
      return;
    }

    if (!payload.url || !host) {
      setRawHtml("");
      setResolvedUrl("");
      setLoading(false);
      setLoadErr("No HTML content available.");
      return;
    }

    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    let cancelled = false;
    setLoading(true);
    setRawHtml("");
    void fetchMobileHtmlArtifact(host, payload.url, ctrl?.signal, false)
      .then((res) => {
        if (cancelled) return;
        setRawHtml(res.html);
        setResolvedUrl(res.resolvedUrl);
        applyDetectedDefaults(res.html, payload.lang, payload.layoutMode, payload.stageWidth);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadErr(err instanceof Error ? err.message : "Failed to load HTML visual");
        setLoading(false);
      });
    return () => {
      cancelled = true;
      ctrl?.abort();
    };
  }, [applyDetectedDefaults, host, payload]);

  const prepared = useMemo(
    () => prepareVisualHtmlDocument(payload?.lang || "html-render", rawHtml, theme.mode),
    [payload?.lang, rawHtml, theme.mode],
  );

  // Reset cached PNG snapshot whenever render inputs change
  useEffect(() => {
    setPngUrl("");
    setPngErr("");
    setPngLoading(false);
    pngInFlightRef.current = false;
    pngFetchedKeyRef.current = "";
  }, [host, payload, prepared.html, stageWidth, theme.mode]);

  // Fetch PNG snapshot lazily only when the user explicitly switches to PNG mode
  useEffect(() => {
    if (!payload || mode !== "png" || !host || !prepared.html) return;
    const reqKey = `${host.id}:${host.activeUrl}:${stageWidth}:${theme.mode}:${pngRetryNonce}:${prepared.html}`;
    if (pngInFlightRef.current || pngFetchedKeyRef.current === reqKey) return;
    let cancelled = false;
    let settled = false;
    pngInFlightRef.current = true;
    setPngLoading(true);
    setPngErr("");
    const targetW = Math.max(640, Math.min(1024, stageWidth));
    void duetApi
      .htmlPreview(host, {
        html: prepared.html,
        width: targetW,
        appearance: theme.mode === "light" ? "light" : "dark",
      })
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.screenshot_url) {
          setPngUrl(res.screenshot_url);
        } else {
          setPngErr(res.error || "PNG snapshot unavailable");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setPngErr(err instanceof Error ? err.message : "PNG snapshot unavailable");
      })
      .finally(() => {
        settled = true;
        if (!cancelled) {
          pngInFlightRef.current = false;
          pngFetchedKeyRef.current = reqKey;
          setPngLoading(false);
        }
      });
    return () => {
      cancelled = true;
      pngInFlightRef.current = false;
      if (!settled) {
        setPngLoading(false);
      }
    };
  }, [host, mode, payload, pngRetryNonce, prepared.html, stageWidth, theme.mode]);

  const desktopFitZoom = useMemo(
    () => computeFitZoomPct(stageWidth, Math.max(280, winWidth - 8)),
    [stageWidth, winWidth],
  );

  const switchLayoutMode = useCallback(
    (next: HtmlLayoutMode) => {
      void Haptics.selectionAsync();
      setLayoutMode(next);
      setZoomPct(next === "desktop" ? desktopFitZoom : 100);
    },
    [desktopFitZoom],
  );

  const handleCopy = useCallback(async () => {
    if (!rawHtml) return;
    await Clipboard.setStringAsync(rawHtml);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }, [rawHtml]);

  const pngImgSrc = pngUrl ? authImageSource(host, pngUrl) : null;
  const showLayoutToggle = payload?.lang !== "svg" && payload?.lang !== "mermaid";

  return (
    <Modal
      visible={Boolean(payload)}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (inlineLightboxOpenRef.current) {
          closeInlineLightbox();
          return;
        }
        onClose();
      }}
    >
      <View style={[styles.modalRoot, { backgroundColor: theme.bg, paddingTop: Math.max(12, insets.top + 6) }]}>
        {/* Header */}
        <View style={[styles.modalHead, { borderBottomColor: theme.border }]}>
          <Text style={[styles.modalTitle, { color: theme.text }]} numberOfLines={1}>
            {payload?.title || "Interactive HTML"}
          </Text>

          <View style={[styles.modeGroup, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
            {(["live", "source", ...(host ? (["png"] as const) : [])] as const).map((m) => {
              const active = mode === m;
              return (
                <Pressable
                  key={m}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setMode(m);
                  }}
                  style={[
                    styles.modePill,
                    active && { backgroundColor: theme.accent },
                  ]}
                >
                  <Text
                    style={[
                      styles.modePillTxt,
                      { color: active ? theme.accentText : theme.textMuted },
                    ]}
                  >
                    {m === "live" ? "Live" : m === "source" ? "Source" : "PNG"}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable hitSlop={10} onPress={onClose} style={styles.closeBtn}>
            <Text style={{ fontSize: 17, color: theme.textMuted }}>✕</Text>
          </Pressable>
        </View>

        {/* Body */}
        {loading ? (
          <View style={styles.modalCenter}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.statusTxt, { color: theme.textMuted, marginTop: 10 }]}>
              Loading interactive HTML…
            </Text>
          </View>
        ) : loadErr ? (
          <ScrollView contentContainerStyle={{ padding: 18, gap: 12 }}>
            <Text style={{ color: theme.err, fontSize: 13.5, lineHeight: 20 }}>{loadErr}</Text>
            {resolvedUrl && host ? (
              <Pressable
                onPress={() => void openSafeExternalUrl(resolvedUrl, host.activeUrl)}
                style={[styles.actionBtn, { borderColor: theme.accent, backgroundColor: theme.accent, alignSelf: "flex-start" }]}
              >
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accentText }}>
                  Open in Browser ↗
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        ) : mode === "live" ? (
          webViewErr ? (
            <View style={styles.modalCenter}>
              <Text style={[styles.errorTxt, { color: theme.err, textAlign: "center" }]}>
                {webViewErr}
              </Text>
              <View style={[styles.errorActs, { marginTop: 12 }]}>
                <Pressable
                  onPress={() => {
                    setWebViewErr("");
                    setReloadNonce((n) => n + 1);
                  }}
                  style={[styles.actionBtn, { borderColor: theme.border }]}
                >
                  <Text style={{ fontSize: 12.5, color: theme.textSoft }}>↻ Reload</Text>
                </Pressable>
                {host && (
                  <Pressable
                    onPress={() => setMode("png")}
                    style={[styles.actionBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
                  >
                    <Text style={{ fontSize: 12.5, color: theme.accent }}>View PNG Snapshot</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ) : (
            <View style={{ flex: 1 }}>
              <SandboxHtmlWebView
                frameId={frameIdRef.current}
                rawHtml={prepared.html}
                allowScroll
                allowMermaidCdn={prepared.allowMermaidCdn}
                host={host}
                layoutMode={layoutMode}
                stageWidth={stageWidth}
                containerWidth={winWidth}
                zoomPct={zoomPct}
                reloadNonce={reloadNonce}
                flexFill
                onError={(msg) => setWebViewErr(msg)}
                onPreviewImage={handleInlinePreviewImage}
                imagePreviewOpen={Boolean(inlineLightbox) || imagePreviewOpen}
              />
            </View>
          )
        ) : mode === "source" ? (
          <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: Math.max(24, insets.bottom + 12) }}>
            <Text selectable style={[styles.sourceCode, { color: theme.textSoft, fontSize: 12, lineHeight: 18 }]}>
              {rawHtml || "(empty)"}
            </Text>
          </ScrollView>
        ) : pngLoading ? (
          <View style={styles.modalCenter}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.statusTxt, { color: theme.textMuted, marginTop: 10 }]}>
              Rendering PNG snapshot…
            </Text>
          </View>
        ) : pngImgSrc ? (
          <View style={{ flex: 1, justifyContent: "center", paddingHorizontal: 8 }}>
            <ZoomableImage
              source={pngImgSrc}
              height={Math.max(360, winHeight - insets.top - insets.bottom - 120)}
            />
            <Text style={{ fontSize: 11, color: theme.textDim, textAlign: "center", paddingBottom: Math.max(10, insets.bottom) }}>
              Pinch or double-tap to zoom snapshot
            </Text>
          </View>
        ) : (
          <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>
              {pngErr || "Snapshot unavailable. Showing extracted text:"}
            </Text>
            {pngErr ? (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setPngErr("");
                  setPngUrl("");
                  setPngRetryNonce((n) => n + 1);
                }}
                style={[styles.actionBtn, { alignSelf: "flex-start", borderColor: theme.border }]}
              >
                <Text style={{ fontSize: 12.5, color: theme.textSoft }}>↻ Retry PNG</Text>
              </Pressable>
            ) : null}
            <Text selectable style={{ fontSize: 13.5, lineHeight: 20, color: theme.text }}>
              {stripHtmlToReaderText(rawHtml) || "(empty)"}
            </Text>
          </ScrollView>
        )}

        {/* Bottom Interactive Controls Bar */}
        {!loading && !loadErr && (
          <View
            style={[
              styles.modalFoot,
              {
                borderTopColor: theme.border,
                backgroundColor: theme.bgCard,
                paddingBottom: Math.max(10, insets.bottom + 6),
              },
            ]}
          >
            {mode === "live" ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.footScrollRow}
              >
                {showLayoutToggle && (
                  <Pressable
                    hitSlop={6}
                    onPress={() => switchLayoutMode(layoutMode === "mobile" ? "desktop" : "mobile")}
                    style={({ pressed }) => [
                      styles.actionBtn,
                      {
                        borderColor: theme.accentBorder,
                        backgroundColor: theme.accentBg,
                      },
                      pressStyle(pressed, 0.92),
                    ]}
                  >
                    <Text style={[styles.actionTxt, { color: theme.accent }]}>
                      {layoutMode === "desktop" ? "Desktop" : "Mobile"}
                    </Text>
                  </Pressable>
                )}

                {layoutMode === "desktop" && (
                  <Pressable
                    hitSlop={6}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setZoomPct((z) => (Math.abs(z - desktopFitZoom) <= 2 ? 100 : desktopFitZoom));
                    }}
                    style={({ pressed }) => [
                      styles.actionBtn,
                      {
                        borderColor: Math.abs(zoomPct - desktopFitZoom) <= 2 ? theme.accentBorder : theme.border,
                        backgroundColor: Math.abs(zoomPct - desktopFitZoom) <= 2 ? theme.accentBg : "transparent",
                      },
                      pressStyle(pressed, 0.92),
                    ]}
                  >
                    <Text
                      style={[
                        styles.actionTxt,
                        { color: Math.abs(zoomPct - desktopFitZoom) <= 2 ? theme.accent : theme.textSoft },
                      ]}
                    >
                      {Math.abs(zoomPct - desktopFitZoom) <= 2 ? "1:1" : "Fit"}
                    </Text>
                  </Pressable>
                )}

                <Pressable
                  hitSlop={6}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setZoomPct((z) => Math.max(30, z - 15));
                  }}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    { borderColor: theme.border },
                    pressStyle(pressed, 0.92),
                  ]}
                >
                  <Text style={[styles.actionTxt, { color: theme.textSoft }]}>−</Text>
                </Pressable>

                <Pressable
                  hitSlop={6}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setZoomPct(100);
                  }}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    { borderColor: theme.border, minWidth: 48, alignItems: "center" },
                    pressStyle(pressed, 0.92),
                  ]}
                >
                  <Text style={[styles.actionTxt, { color: theme.text }]}>{zoomPct}%</Text>
                </Pressable>

                <Pressable
                  hitSlop={6}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setZoomPct((z) => Math.min(200, z + 15));
                  }}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    { borderColor: theme.border },
                    pressStyle(pressed, 0.92),
                  ]}
                >
                  <Text style={[styles.actionTxt, { color: theme.textSoft }]}>+</Text>
                </Pressable>

                <Pressable
                  hitSlop={6}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setWebViewErr("");
                    setReloadNonce((n) => n + 1);
                  }}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    { borderColor: theme.border },
                    pressStyle(pressed, 0.92),
                  ]}
                >
                  <Text style={[styles.actionTxt, { color: theme.textSoft }]}>↻</Text>
                </Pressable>

                <Pressable
                  hitSlop={6}
                  onPress={() => void handleCopy()}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    { borderColor: theme.border },
                    pressStyle(pressed, 0.92),
                  ]}
                >
                  <Text style={[styles.actionTxt, { color: copied ? theme.ok : theme.textSoft }]}>
                    {copied ? "✓ Copied" : "Copy"}
                  </Text>
                </Pressable>

                {resolvedUrl && host ? (
                  <Pressable
                    hitSlop={6}
                    onPress={() => void openSafeExternalUrl(resolvedUrl, host.activeUrl)}
                    style={({ pressed }) => [
                      styles.actionBtn,
                      { borderColor: theme.border },
                      pressStyle(pressed, 0.92),
                    ]}
                  >
                    <Text style={[styles.actionTxt, { color: theme.textSoft }]}>Browser ↗</Text>
                  </Pressable>
                ) : null}
              </ScrollView>
            ) : (
              <View style={styles.footRight}>
                <Pressable
                  hitSlop={6}
                  onPress={() => void handleCopy()}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    { borderColor: theme.border },
                    pressStyle(pressed, 0.92),
                  ]}
                >
                  <Text style={[styles.actionTxt, { color: copied ? theme.ok : theme.textSoft }]}>
                    {copied ? "✓ Copied" : "Copy HTML"}
                  </Text>
                </Pressable>
                {resolvedUrl && host ? (
                  <Pressable
                    hitSlop={6}
                    onPress={() => void openSafeExternalUrl(resolvedUrl, host.activeUrl)}
                    style={({ pressed }) => [
                      styles.actionBtn,
                      { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                      pressStyle(pressed, 0.92),
                    ]}
                  >
                    <Text style={[styles.actionTxt, { color: theme.accent }]}>Browser ↗</Text>
                  </Pressable>
                ) : null}
              </View>
            )}
          </View>
        )}
        {inlineLightbox && (
          <View style={styles.inlineLightboxBg}>
            <View style={[styles.inlineLightboxHead, { top: Math.max(12, insets.top + 8) }]}>
              <Text style={styles.inlineLightboxTitle} numberOfLines={1}>
                {inlineLightbox.name || "Image"}
                {inlineLightboxScale > 1.05 ? ` · ${inlineLightboxScale.toFixed(1)}×` : ""}
              </Text>
              {inlineLightbox.source?.uri ? (
                <Pressable
                  hitSlop={8}
                  style={styles.inlineLightboxClose}
                  onPress={() => {
                    void Share.share({
                      title: inlineLightbox.name || "Image",
                      url: inlineLightbox.source.uri,
                      message: inlineLightbox.source.uri,
                    }).catch(() => {});
                  }}
                >
                  <Text style={styles.inlineLightboxCloseTxt}>Share</Text>
                </Pressable>
              ) : null}
              <Pressable hitSlop={8} style={styles.inlineLightboxClose} onPress={closeInlineLightbox}>
                <Text style={styles.inlineLightboxCloseTxt}>Done</Text>
              </Pressable>
            </View>
            <ZoomableImage
              source={inlineLightbox.source}
              onSwipeDismiss={closeInlineLightbox}
              onScaleChange={setInlineLightboxScale}
            />
            <Text style={[styles.inlineLightboxHint, { bottom: Math.max(14, insets.bottom + 8) }]}>
              Pinch or double-tap to zoom · Swipe down to close
            </Text>
          </View>
        )}
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    overflow: "hidden",
    marginVertical: 6,
    marginHorizontal: -6,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
  },
  titleTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  headerActs: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  chipBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  webStage: {
    width: "100%",
    position: "relative",
    overflow: "hidden",
  },
  loadingOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  statusBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 22,
    paddingHorizontal: 12,
  },
  statusTxt: {
    fontSize: 12,
  },
  errorBox: {
    padding: 12,
    gap: 8,
  },
  errorTxt: {
    fontSize: 12,
    lineHeight: 17,
  },
  errorActs: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  footerBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
  },
  footerTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  sourceWrap: {
    width: "100%",
  },
  sourceBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sourceMeta: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  sourceCode: {
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    lineHeight: 17,
  },
  modalRoot: {
    flex: 1,
  },
  modalHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
  },
  modeGroup: {
    flexDirection: "row",
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 2,
    gap: 2,
  },
  modePill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  modePillTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  closeBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  modalCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  modalFoot: {
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footScrollRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
  },
  footRight: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
  },
  actionBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  inlineLightboxBg: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 50,
    backgroundColor: "rgba(0,0,0,0.96)",
    justifyContent: "center",
  },
  inlineLightboxHead: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  inlineLightboxTitle: {
    color: "#e4e4e7",
    fontSize: 13.5,
    fontFamily: MONO_FONT,
    flex: 1,
  },
  inlineLightboxClose: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  inlineLightboxCloseTxt: {
    color: "#ffffff",
    fontSize: 12.5,
    fontWeight: "600",
  },
  inlineLightboxHint: {
    position: "absolute",
    left: 0,
    right: 0,
    textAlign: "center",
    color: "rgba(255,255,255,0.48)",
    fontSize: 11.5,
  },
});
