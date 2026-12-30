import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { authImageSource, duetApi } from "./api";
import { HORIZONTAL_SWIPE_LOCK_PROPS } from "./MarkdownView";
import { MONO_FONT, type ThemePalette, useTheme } from "./theme";
import type { BrowserCommandResponse, DiscoveredPortItem, PairedHost } from "./types";
import { pressStyle } from "./ui";

interface SnapshotElement {
  ref: string;
  role: string;
  label: string;
  isInput: boolean;
}

interface InspectedElement {
  tag: string;
  selector: string;
  text: string;
}

function parseSnapshotElements(raw: string): SnapshotElement[] {
  if (!raw) return [];
  const out: SnapshotElement[] = [];
  for (const line of raw.split("\n")) {
    const m = line.trim().match(/^(@e\d+)\s+\[([^\]]+)\]\s*(.*)$/);
    if (!m) continue;
    const ref = m[1];
    const role = m[2];
    let label = (m[3] || "").trim();
    if (label.startsWith('"') && label.endsWith('"')) {
      try {
        label = JSON.parse(label) as string;
      } catch {
        label = label.slice(1, -1);
      }
    }
    const lowRole = role.toLowerCase();
    const isInput =
      lowRole.startsWith("input") ||
      lowRole === "textarea" ||
      lowRole === "select" ||
      lowRole === "textbox";
    out.push({
      ref,
      role,
      label: label || role,
      isInput,
    });
  }
  return out;
}

export function PreviewScreen({
  host,
  onSendToChat,
}: {
  host: PairedHost;
  onSendToChat?: (prompt: string) => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(theme), [theme]);
  const [urlInput, setUrlInput] = useState("http://127.0.0.1:5173");
  const [ports, setPorts] = useState<DiscoveredPortItem[]>([]);
  const [status, setStatus] = useState<BrowserCommandResponse | null>(null);
  const [tab, setTab] = useState<"view" | "interact" | "dom" | "errors">("view");
  const [loading, setLoading] = useState(false);
  const [watching, setWatching] = useState(false);
  const [shotTick, setShotTick] = useState(0);
  const [selector, setSelector] = useState("");
  const [fillVal, setFillVal] = useState("");
  const [jsExpr, setJsExpr] = useState("document.title");
  const [evalOut, setEvalOut] = useState("");
  const [errorsText, setErrorsText] = useState("");
  const [domText, setDomText] = useState("");
  const [err, setErr] = useState("");
  const [previewTapMode, setPreviewTapMode] = useState<"click" | "inspect">("click");
  const [shotBoxSize, setShotBoxSize] = useState({ w: 1, h: 1 });
  const [imgNaturalSize, setImgNaturalSize] = useState({ w: 1280, h: 820 });
  const [lastTapDot, setLastTapDot] = useState<{ x: number; y: number } | null>(null);
  const [inspectedEl, setInspectedEl] = useState<InspectedElement | null>(null);
  const [quickFillTarget, setQuickFillTarget] = useState<{ target: string; label: string } | null>(null);
  const [quickFillVal, setQuickFillVal] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [tapFeedback, setTapFeedback] = useState("");
  const appActiveRef = useRef((AppState.currentState || "active") === "active");
  const mountedRef = useRef(true);
  const inFlightCountRef = useRef(0);
  const interactiveInFlightRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => {
      appActiveRef.current = st === "active";
    });
    return () => sub.remove();
  }, []);

  const refreshPortsAndStatus = useCallback(async () => {
    try {
      const [pRes, bRes] = await Promise.all([
        duetApi.portsScan(host).catch(() => ({ ports: [] })),
        duetApi.browserStatus(host).catch(() => null),
      ]);
      if (!mountedRef.current) return;
      setPorts(pRes.ports || []);
      if (bRes) {
        setStatus((prev) => ({
          ...bRes,
          screenshot_url: bRes.screenshot_url || prev?.screenshot_url || "",
          screenshot_path: bRes.screenshot_path || prev?.screenshot_path || "",
        }));
        if (bRes.url) setUrlInput(bRes.url);
      }
    } catch {
      // ignore
    }
  }, [host]);

  useEffect(() => {
    void refreshPortsAndStatus();
  }, [refreshPortsAndStatus]);

  const runCmd = useCallback(
    async (
      action:
        | "open"
        | "screenshot"
        | "inspect_at"
        | "snapshot"
        | "click"
        | "fill"
        | "press"
        | "evaluate"
        | "errors"
        | "close",
      extra?: { url?: string; target?: string; value?: string; expression?: string },
      silent = false,
    ): Promise<BrowserCommandResponse | null> => {
      if (silent && inFlightCountRef.current > 0) return null;
      inFlightCountRef.current += 1;
      if (!silent) {
        interactiveInFlightRef.current += 1;
        setLoading(true);
        setErr("");
      }
      try {
        const res = await duetApi.browserCommand(host, { action, ...extra });
        if (!mountedRef.current) return null;
        setStatus((prev) => ({
          ...res,
          screenshot_url: action === "close" ? "" : res.screenshot_url || prev?.screenshot_url || "",
          screenshot_path: action === "close" ? "" : res.screenshot_path || prev?.screenshot_path || "",
        }));
        if (res.url) setUrlInput(res.url);
        if (res.screenshot_url) setShotTick((t) => t + 1);
        if (action === "snapshot") setDomText(res.elements || res.text || "(empty)");
        if (action === "errors") {
          let formatted = (res.text || "").trim();
          if (!formatted && res.value_json) {
            try {
              const parsed = JSON.parse(res.value_json);
              if (parsed && Array.isArray(parsed.errors)) {
                formatted =
                  parsed.errors.length === 0
                    ? ""
                    : parsed.errors
                        .map((item: unknown) =>
                          typeof item === "string" ? item : JSON.stringify(item),
                        )
                        .join("\n");
              } else {
                formatted = res.value_json;
              }
            } catch {
              formatted = res.value_json;
            }
          }
          setErrorsText(formatted);
        }
        if (action === "evaluate") setEvalOut(res.value_json || res.text || "(undefined)");
        if (!silent && !res.ok && res.error) setErr(res.error);
        return res;
      } catch (e) {
        if (mountedRef.current && !silent) {
          setErr(e instanceof Error ? e.message : "Browser command failed");
        }
        return null;
      } finally {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        if (!silent) {
          interactiveInFlightRef.current = Math.max(0, interactiveInFlightRef.current - 1);
          if (mountedRef.current && interactiveInFlightRef.current === 0) {
            setLoading(false);
          }
        }
      }
    },
    [host],
  );

  const snapshotElements = useMemo(() => parseSnapshotElements(domText), [domText]);

  const confirmCloseBrowser = useCallback(() => {
    Alert.alert(
      "Close Shared Browser?",
      "This closes the shared desktop preview browser session on your host machine.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Close Browser",
          style: "destructive",
          onPress: () => {
            setWatching(false);
            setInspectedEl(null);
            setQuickFillTarget(null);
            setTapFeedback("");
            void runCmd("close");
          },
        },
      ],
    );
  }, [runCmd]);

  const handleTapScreenshot = useCallback(
    async (locationX: number, locationY: number) => {
      if (loading) return;
      const boxW = Math.max(1, shotBoxSize.w);
      const boxH = Math.max(1, shotBoxSize.h);
      const imgAspect = imgNaturalSize.w / Math.max(1, imgNaturalSize.h);
      const boxAspect = boxW / boxH;
      let drawW = boxW;
      let drawH = boxH;
      let offX = 0;
      let offY = 0;
      if (imgAspect > boxAspect) {
        drawH = boxW / imgAspect;
        offY = (boxH - drawH) / 2;
      } else {
        drawW = boxH * imgAspect;
        offX = (boxW - drawW) / 2;
      }
      const xPct = Math.max(0, Math.min(1, (locationX - offX) / Math.max(1, drawW)));
      const yPct = Math.max(0, Math.min(1, (locationY - offY) / Math.max(1, drawH)));
      setLastTapDot({ x: locationX, y: locationY });
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const res = await runCmd("inspect_at", {
        target: `${xPct.toFixed(4)},${yPct.toFixed(4)}`,
      });
      if (!mountedRef.current || !res?.ok) return;
      let el: InspectedElement | null = null;
      if (res.value_json) {
        try {
          const parsed = JSON.parse(res.value_json);
          const rawEl = parsed?.element;
          if (rawEl && typeof rawEl.selector === "string") {
            el = {
              tag: String(rawEl.tag || "element"),
              selector: rawEl.selector,
              text: String(rawEl.text || ""),
            };
          }
        } catch {
          // ignore malformed payload
        }
      }
      if (!el) {
        setTapFeedback("No interactive element found at tap point.");
        return;
      }
      setInspectedEl(el);
      setSelector(el.selector);
      const elDesc = el.text ? `${el.tag} "${el.text.slice(0, 32)}"` : `<${el.tag}>`;
      const isTextInput = el.tag === "input" || el.tag === "textarea";
      if (previewTapMode === "click") {
        if (isTextInput) {
          setQuickFillTarget({ target: el.selector, label: el.text || el.selector });
          setTapFeedback(`Selected input ${elDesc} — type below to fill.`);
        } else {
          setQuickFillTarget(null);
          const clickRes = await runCmd("click", { target: el.selector });
          if (mountedRef.current && clickRes?.ok) {
            setTapFeedback(`Clicked ${elDesc}`);
            if (!clickRes.screenshot_url) {
              void runCmd("screenshot", undefined, true);
            }
          }
        }
      } else {
        setTapFeedback(`Inspected ${elDesc}`);
      }
    },
    [loading, shotBoxSize, imgNaturalSize, previewTapMode, runCmd],
  );

  useEffect(() => {
    if (!watching) return;
    const t = setInterval(() => {
      if (appActiveRef.current) {
        void runCmd("screenshot", undefined, true);
      }
    }, 3000);
    return () => clearInterval(t);
  }, [watching, runCmd]);

  const imgSrc = useMemo(() => {
    const raw = status?.screenshot_url;
    if (!raw) return null;
    const sep = raw.includes("?") ? "&" : "?";
    return authImageSource(host, `${raw}${sep}_t=${shotTick}`);
  }, [host, status?.screenshot_url, shotTick]);

  return (
    <KeyboardAvoidingView
      style={s.wrap}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 48 : 0}
    >
      {/* URL Bar */}
      <View style={s.urlBar}>
        <TextInput
          style={s.urlInput}
          value={urlInput}
          onChangeText={setUrlInput}
          placeholder="http://127.0.0.1:5173"
          placeholderTextColor={theme.textDim}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={() => void runCmd("open", { url: urlInput.trim() })}
        />
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            void runCmd("open", { url: urlInput.trim() });
          }}
          style={({ pressed }) => [s.goBtn, pressStyle(pressed)]}
        >
          <Text style={s.goBtnTxt}>Open</Text>
        </Pressable>
        <Pressable
          onPress={() => void runCmd("screenshot")}
          accessibilityRole="button"
          accessibilityLabel="Refresh preview screenshot"
          style={({ pressed }) => [s.iconBtn, pressStyle(pressed)]}
        >
          <Text style={s.iconBtnTxt}>↻</Text>
        </Pressable>
        <Pressable
          onPress={() => setWatching((v) => !v)}
          style={({ pressed }) => [s.iconBtn, watching && s.iconBtnOn, pressStyle(pressed)]}
        >
          <Text style={[s.iconBtnTxt, watching && { color: theme.accent }]}>
            {watching ? "Live" : "Watch"}
          </Text>
        </Pressable>
      </View>

      {/* Discovered Localhost Ports */}
      {ports.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={s.portsStrip}
          contentContainerStyle={{ paddingHorizontal: 10, gap: 6, alignItems: "center" }}
          {...HORIZONTAL_SWIPE_LOCK_PROPS}
        >
          <Text style={s.portsLabel}>Ports:</Text>
          {ports.map((p) => (
            <Pressable
              key={p.port}
              onPress={() => {
                setUrlInput(p.url);
                void runCmd("open", { url: p.url });
              }}
              style={({ pressed }) => [s.portChip, pressStyle(pressed)]}
            >
              <Text style={s.portTxt}>
                :{p.port} {p.label || p.command}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {/* Sub-tabs */}
      <View style={s.tabRow}>
        {(
          [
            { id: "view", label: "Preview" },
            { id: "interact", label: "Interact" },
            { id: "dom", label: "DOM" },
            { id: "errors", label: "Errors" },
          ] as const
        ).map((t) => (
          <Pressable
            key={t.id}
            onPress={() => {
              setTab(t.id);
              if ((t.id === "dom" || t.id === "interact") && !domText) void runCmd("snapshot");
              if (t.id === "errors") void runCmd("errors");
            }}
            style={[s.tabBtn, tab === t.id && s.tabBtnOn]}
          >
            <Text style={[s.tabTxt, tab === t.id && s.tabTxtOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      {err ? <Text style={s.errTxt}>{err}</Text> : null}

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        keyboardShouldPersistTaps="handled"
      >
        {loading && <ActivityIndicator color={theme.accent} />}

        {tab === "view" ? (
          <>
            <View style={s.previewHeaderRow}>
              <Text style={[s.pageTitle, { flex: 1 }]} numberOfLines={1}>
                {status?.title || (imgSrc ? "Live Preview" : "")}
              </Text>
              {imgSrc ? (
                <View style={s.tapModeToggle}>
                  {(
                    [
                      { id: "click", label: "Tap: Click" },
                      { id: "inspect", label: "Inspect" },
                    ] as const
                  ).map((m) => {
                    const active = previewTapMode === m.id;
                    return (
                      <Pressable
                        key={m.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setPreviewTapMode(m.id);
                        }}
                        style={[s.tapModeBtn, active && s.tapModeBtnOn]}
                      >
                        <Text style={[s.tapModeTxt, active && s.tapModeTxtOn]}>{m.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </View>
            {imgSrc ? (
              <Pressable
                style={s.shotBox}
                accessibilityRole="button"
                accessibilityLabel={
                  previewTapMode === "click"
                    ? "Preview screenshot, tap anywhere to click element"
                    : "Preview screenshot, tap anywhere to inspect element"
                }
                onLayout={(e) =>
                  setShotBoxSize({
                    w: e.nativeEvent.layout.width,
                    h: e.nativeEvent.layout.height,
                  })
                }
                onPress={(e) =>
                  void handleTapScreenshot(e.nativeEvent.locationX, e.nativeEvent.locationY)
                }
              >
                <Image
                  source={imgSrc}
                  style={s.shotImg}
                  resizeMode="contain"
                  onLoad={(e) => {
                    const src = e.nativeEvent?.source;
                    if (src && src.width > 0 && src.height > 0) {
                      setImgNaturalSize({ w: src.width, h: src.height });
                    }
                  }}
                />
                {lastTapDot ? (
                  <View
                    pointerEvents="none"
                    style={[
                      s.tapDot,
                      { left: lastTapDot.x - 10, top: lastTapDot.y - 10 },
                    ]}
                  />
                ) : null}
                <View pointerEvents="none" style={s.shotHintPill}>
                  <Text style={s.shotHintTxt}>
                    {previewTapMode === "click"
                      ? "Tap preview to click"
                      : "Tap preview to inspect"}
                  </Text>
                </View>
              </Pressable>
            ) : (
              <View style={s.emptyBox}>
                <Text style={s.emptyTxt}>
                  Open a localhost dev server URL or tap a detected port above to launch the shared CDP browser.
                </Text>
              </View>
            )}

            {inspectedEl ? (
              <View style={s.inspectedBar}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.inspectedTitle} numberOfLines={1}>
                    {tapFeedback || `<${inspectedEl.tag}> ${inspectedEl.text}`}
                  </Text>
                  <Text style={s.inspectedSel} numberOfLines={1}>
                    {inspectedEl.selector}
                  </Text>
                </View>
                <Pressable
                  hitSlop={6}
                  style={({ pressed }) => [s.secBtn, pressStyle(pressed)]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void runCmd("click", { target: inspectedEl.selector }).then((r) => {
                      if (r?.ok && !r.screenshot_url) void runCmd("screenshot", undefined, true);
                    });
                  }}
                >
                  <Text style={s.secBtnTxt}>Click</Text>
                </Pressable>
                <Pressable
                  hitSlop={6}
                  style={({ pressed }) => [s.secBtn, pressStyle(pressed)]}
                  onPress={() =>
                    setQuickFillTarget({
                      target: inspectedEl.selector,
                      label: inspectedEl.text || inspectedEl.selector,
                    })
                  }
                >
                  <Text style={s.secBtnTxt}>Fill</Text>
                </Pressable>
              </View>
            ) : tapFeedback ? (
              <Text style={s.tapFeedbackTxt}>{tapFeedback}</Text>
            ) : null}

            {quickFillTarget ? (
              <View style={s.quickFillRow}>
                <TextInput
                  style={[s.input, { flex: 1 }]}
                  value={quickFillVal}
                  onChangeText={setQuickFillVal}
                  placeholder={`Type into ${quickFillTarget.label.slice(0, 28)}…`}
                  placeholderTextColor={theme.textDim}
                  returnKeyType="send"
                  onSubmitEditing={() => {
                    void runCmd("fill", { target: quickFillTarget.target, value: quickFillVal }).then((r) => {
                      if (r?.ok) {
                        setQuickFillVal("");
                        setQuickFillTarget(null);
                        setTapFeedback(`Filled ${quickFillTarget.label.slice(0, 28)}`);
                        if (!r.screenshot_url) void runCmd("screenshot", undefined, true);
                      }
                    });
                  }}
                />
                <Pressable
                  style={({ pressed }) => [s.goBtn, pressStyle(pressed)]}
                  onPress={() => {
                    void runCmd("fill", { target: quickFillTarget.target, value: quickFillVal }).then((r) => {
                      if (r?.ok) {
                        setQuickFillVal("");
                        setQuickFillTarget(null);
                        setTapFeedback(`Filled ${quickFillTarget.label.slice(0, 28)}`);
                        if (!r.screenshot_url) void runCmd("screenshot", undefined, true);
                      }
                    });
                  }}
                >
                  <Text style={s.goBtnTxt}>Fill</Text>
                </Pressable>
                <Pressable
                  hitSlop={8}
                  style={s.secBtn}
                  onPress={() => setQuickFillTarget(null)}
                >
                  <Text style={s.secBtnTxt}>✕</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={s.btnRow}>
              <Pressable
                onPress={() => void runCmd("screenshot")}
                style={({ pressed }) => [s.secBtn, pressStyle(pressed)]}
              >
                <Text style={s.secBtnTxt}>Capture</Text>
              </Pressable>
              {onSendToChat && status?.url ? (
                <Pressable
                  onPress={() =>
                    onSendToChat(
                      `Inspect the live preview at ${status.url}${status.screenshot_path ? ` (screenshot saved at ${status.screenshot_path})` : ""} and help fix any layout or console issues.`,
                    )
                  }
                  style={({ pressed }) => [s.secBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }, pressStyle(pressed)]}
                >
                  <Text style={[s.secBtnTxt, { color: theme.accent }]}>Send to Chat →</Text>
                </Pressable>
              ) : null}
              {status?.running ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close shared desktop browser"
                  onPress={confirmCloseBrowser}
                  style={({ pressed }) => [s.secBtn, { borderColor: theme.err }, pressStyle(pressed)]}
                >
                  <Text style={[s.secBtnTxt, { color: theme.err }]}>Close</Text>
                </Pressable>
              ) : null}
            </View>
          </>
        ) : tab === "interact" ? (
          <View style={s.card}>
            <View style={s.btnRow}>
              <Text style={s.label}>Quick Page Actions</Text>
              <Pressable
                onPress={() => void runCmd("snapshot")}
                style={({ pressed }) => [s.secBtn, pressStyle(pressed)]}
              >
                <Text style={s.secBtnTxt}>Refresh Elements</Text>
              </Pressable>
            </View>
            {snapshotElements.length > 0 ? (
              <View style={s.elementChipsWrap}>
                {snapshotElements.slice(0, 32).map((el) => {
                  const selectedInput = quickFillTarget?.target === el.ref;
                  return (
                    <Pressable
                      key={el.ref}
                      accessibilityRole="button"
                      accessibilityLabel={`${el.isInput ? "Fill" : "Click"} ${el.label}`}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        if (el.isInput) {
                          setQuickFillTarget({ target: el.ref, label: el.label });
                          setSelector(el.ref);
                        } else {
                          void runCmd("click", { target: el.ref }).then((r) => {
                            if (r?.ok) {
                              setTapFeedback(`Clicked "${el.label.slice(0, 28)}"`);
                              if (!r.screenshot_url) void runCmd("screenshot", undefined, true);
                            }
                          });
                        }
                      }}
                      style={({ pressed }) => [
                        s.elementChip,
                        el.isInput && s.elementChipInput,
                        selectedInput && s.elementChipSelected,
                        pressStyle(pressed, 0.96),
                      ]}
                    >
                      <Text style={[s.elementChipKind, el.isInput && { color: theme.accent }]}>
                        {el.isInput ? "✎" : "▸"}
                      </Text>
                      <Text style={s.elementChipTxt} numberOfLines={1}>
                        {el.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <Text style={s.emptyTxt}>
                Tap Refresh Elements (or tap directly on the Preview screenshot) to interact without typing CSS selectors.
              </Text>
            )}

            {quickFillTarget ? (
              <View style={[s.quickFillRow, { marginTop: 6 }]}>
                <TextInput
                  style={[s.input, { flex: 1 }]}
                  value={quickFillVal}
                  onChangeText={setQuickFillVal}
                  placeholder={`Fill "${quickFillTarget.label.slice(0, 28)}"…`}
                  placeholderTextColor={theme.textDim}
                  returnKeyType="send"
                  onSubmitEditing={() => {
                    void runCmd("fill", { target: quickFillTarget.target, value: quickFillVal }).then((r) => {
                      if (r?.ok) {
                        setQuickFillVal("");
                        setTapFeedback(`Filled "${quickFillTarget.label.slice(0, 28)}"`);
                      }
                    });
                  }}
                />
                <Pressable
                  onPress={() => {
                    void runCmd("fill", { target: quickFillTarget.target, value: quickFillVal }).then((r) => {
                      if (r?.ok) {
                        setQuickFillVal("");
                        setTapFeedback(`Filled "${quickFillTarget.label.slice(0, 28)}"`);
                      }
                    });
                  }}
                  style={({ pressed }) => [s.goBtn, pressStyle(pressed)]}
                >
                  <Text style={s.goBtnTxt}>Fill</Text>
                </Pressable>
              </View>
            ) : null}

            {tapFeedback ? <Text style={s.tapFeedbackTxt}>{tapFeedback}</Text> : null}

            <Pressable
              hitSlop={8}
              accessibilityRole="button"
              accessibilityState={{ expanded: advancedOpen }}
              onPress={() => setAdvancedOpen((v) => !v)}
              style={s.advancedToggle}
            >
              <Text style={s.advancedToggleTxt}>
                {advancedOpen ? "Hide advanced selector & JS ▴" : "Advanced selector & JS ▾"}
              </Text>
            </Pressable>

            {advancedOpen && (
              <View style={{ gap: 6, paddingTop: 4 }}>
                <Text style={s.label}>Click / Fill CSS Selector</Text>
                <TextInput
                  style={s.input}
                  value={selector}
                  onChangeText={setSelector}
                  placeholder="e.g. button.submit or #email"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                />
                <View style={s.btnRow}>
                  <Pressable
                    onPress={() => void runCmd("click", { target: selector.trim() })}
                    style={({ pressed }) => [s.secBtn, pressStyle(pressed)]}
                  >
                    <Text style={s.secBtnTxt}>Click</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void runCmd("press", { target: selector.trim(), value: "Enter" })}
                    style={({ pressed }) => [s.secBtn, pressStyle(pressed)]}
                  >
                    <Text style={s.secBtnTxt}>Press Enter</Text>
                  </Pressable>
                </View>
                <TextInput
                  style={[s.input, { marginTop: 8 }]}
                  value={fillVal}
                  onChangeText={setFillVal}
                  placeholder="Text to fill into selector…"
                  placeholderTextColor={theme.textDim}
                />
                <Pressable
                  onPress={() => void runCmd("fill", { target: selector.trim(), value: fillVal })}
                  style={({ pressed }) => [s.secBtn, { marginTop: 6 }, pressStyle(pressed)]}
                >
                  <Text style={s.secBtnTxt}>Fill Input</Text>
                </Pressable>

                <Text style={[s.label, { marginTop: 14 }]}>Evaluate JavaScript</Text>
                <TextInput
                  style={[s.input, { fontFamily: MONO_FONT, fontSize: 12 }]}
                  value={jsExpr}
                  onChangeText={setJsExpr}
                  placeholder="document.title"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                />
                <Pressable
                  onPress={() => void runCmd("evaluate", { expression: jsExpr })}
                  style={({ pressed }) => [s.goBtn, { marginTop: 8, alignSelf: "flex-start" }, pressStyle(pressed)]}
                >
                  <Text style={s.goBtnTxt}>Run JS</Text>
                </Pressable>
                {evalOut ? <Text selectable style={s.monoBlock}>{evalOut}</Text> : null}
              </View>
            )}
          </View>
        ) : tab === "dom" ? (
          <View style={s.card}>
            <View style={s.btnRow}>
              <Text style={s.label}>Interactive Elements Snapshot</Text>
              <Pressable onPress={() => void runCmd("snapshot")} style={s.secBtn}>
                <Text style={s.secBtnTxt}>Refresh</Text>
              </Pressable>
            </View>
            <Text selectable style={s.monoBlock}>
              {domText || "Tap Refresh to inspect page elements."}
            </Text>
          </View>
        ) : (
          <View style={s.card}>
            <View style={s.btnRow}>
              <Text style={s.label}>Console &amp; HTTP Errors</Text>
              <Pressable onPress={() => void runCmd("errors")} style={s.secBtn}>
                <Text style={s.secBtnTxt}>Refresh</Text>
              </Pressable>
            </View>
            <Text selectable style={s.monoBlock}>
              {errorsText || "No errors captured."}
            </Text>
            {onSendToChat && errorsText ? (
              <Pressable
                onPress={() =>
                  onSendToChat(`Fix these browser console/network errors on ${status?.url || urlInput}:\n\n\`\`\`\n${errorsText.slice(0, 3000)}\n\`\`\``)
                }
                style={({ pressed }) => [s.goBtn, { marginTop: 10, alignSelf: "flex-start" }, pressStyle(pressed)]}
              >
                <Text style={s.goBtnTxt}>Fix Errors in Chat →</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function makeStyles(c: ThemePalette) {
  return StyleSheet.create({
    wrap: { flex: 1, backgroundColor: c.bg },
    urlBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    urlInput: {
      flex: 1,
      backgroundColor: c.bgInput,
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 7,
      color: c.text,
      fontSize: 12.5,
      fontFamily: MONO_FONT,
    },
    goBtn: {
      backgroundColor: c.accent,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 9,
    },
    goBtnTxt: { color: c.accentText, fontSize: 12, fontWeight: "700" },
    iconBtn: {
      paddingHorizontal: 9,
      paddingVertical: 8,
      borderRadius: 9,
      backgroundColor: c.bgElevated,
      borderWidth: 1,
      borderColor: c.border,
    },
    iconBtnOn: { backgroundColor: c.accentBg, borderColor: c.accentBorder },
    iconBtnTxt: { color: c.textSoft, fontSize: 12, fontWeight: "600" },
    portsStrip: {
      maxHeight: 38,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
      backgroundColor: c.bgCard,
    },
    portsLabel: { color: c.textMuted, fontSize: 11, fontWeight: "600" },
    portChip: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: c.bgElevated,
      borderWidth: 1,
      borderColor: c.borderStrong,
    },
    portTxt: { color: c.accent, fontSize: 11, fontFamily: MONO_FONT, fontWeight: "600" },
    tabRow: {
      flexDirection: "row",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    tabBtn: {
      flex: 1,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: c.bgElevated,
      alignItems: "center",
    },
    tabBtnOn: { backgroundColor: c.accentBg, borderWidth: 1, borderColor: c.accentBorder },
    tabTxt: { color: c.textMuted, fontSize: 12, fontWeight: "600" },
    tabTxtOn: { color: c.accent },
    pageTitle: { color: c.text, fontSize: 13, fontWeight: "600" },
    previewHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    tapModeToggle: {
      flexDirection: "row",
      borderRadius: 8,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.bgCard,
      padding: 2,
      gap: 2,
    },
    tapModeBtn: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    tapModeBtnOn: {
      backgroundColor: c.accentBg,
    },
    tapModeTxt: {
      color: c.textMuted,
      fontSize: 11,
      fontWeight: "600",
    },
    tapModeTxtOn: {
      color: c.accent,
    },
    shotBox: {
      borderRadius: 12,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.bgCard,
      position: "relative",
    },
    shotImg: { width: "100%", height: 360 },
    tapDot: {
      position: "absolute",
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 2,
      borderColor: c.accent,
      backgroundColor: c.accentBg,
    },
    shotHintPill: {
      position: "absolute",
      bottom: 8,
      right: 8,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.68)",
    },
    shotHintTxt: { color: "#e4e4e7", fontSize: 11, fontWeight: "500" },
    inspectedBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      padding: 9,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.bgCard,
    },
    inspectedTitle: { color: c.text, fontSize: 12, fontWeight: "600" },
    inspectedSel: { color: c.textMuted, fontSize: 10.5, fontFamily: MONO_FONT, marginTop: 1 },
    tapFeedbackTxt: { color: c.textSoft, fontSize: 12, paddingHorizontal: 2 },
    quickFillRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    elementChipsWrap: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 7,
      marginTop: 4,
    },
    elementChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      minHeight: 36,
      maxWidth: "100%",
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.bgElevated,
    },
    elementChipInput: {
      borderColor: c.accentBorder,
    },
    elementChipSelected: {
      backgroundColor: c.accentBg,
      borderColor: c.accent,
    },
    elementChipKind: { color: c.textMuted, fontSize: 11, fontWeight: "700" },
    elementChipTxt: { color: c.text, fontSize: 12, fontWeight: "500", flexShrink: 1 },
    advancedToggle: {
      marginTop: 10,
      paddingVertical: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
      alignItems: "center",
    },
    advancedToggleTxt: { color: c.textMuted, fontSize: 12, fontWeight: "600" },
    emptyBox: {
      padding: 24,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.bgCard,
      alignItems: "center",
    },
    emptyTxt: { color: c.textMuted, fontSize: 13, textAlign: "center", lineHeight: 19 },
    btnRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
    secBtn: {
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.bgElevated,
    },
    secBtnTxt: { color: c.textSoft, fontSize: 12, fontWeight: "600" },
    card: {
      backgroundColor: c.bgCard,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      padding: 12,
      gap: 6,
    },
    label: { color: c.text, fontSize: 12.5, fontWeight: "700" },
    input: {
      backgroundColor: c.bgInput,
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 8,
      color: c.text,
      fontSize: 13,
    },
    monoBlock: {
      marginTop: 8,
      padding: 10,
      borderRadius: 8,
      backgroundColor: c.bgCode,
      color: c.textSoft,
      fontFamily: MONO_FONT,
      fontSize: 11.5,
      lineHeight: 17,
    },
    errTxt: { color: c.err, fontSize: 12, paddingHorizontal: 12, paddingTop: 6 },
  });
}
