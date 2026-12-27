import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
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
        | "snapshot"
        | "click"
        | "fill"
        | "press"
        | "evaluate"
        | "errors"
        | "close",
      extra?: { url?: string; target?: string; value?: string; expression?: string },
      silent = false,
    ) => {
      if (silent && inFlightCountRef.current > 0) return;
      inFlightCountRef.current += 1;
      if (!silent) {
        interactiveInFlightRef.current += 1;
        setLoading(true);
        setErr("");
      }
      try {
        const res = await duetApi.browserCommand(host, { action, ...extra });
        if (!mountedRef.current) return;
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
      } catch (e) {
        if (mountedRef.current && !silent) {
          setErr(e instanceof Error ? e.message : "Browser command failed");
        }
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
              if (t.id === "dom" && !domText) void runCmd("snapshot");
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
            {status?.title ? (
              <Text style={s.pageTitle} numberOfLines={1}>
                {status.title}
              </Text>
            ) : null}
            {imgSrc ? (
              <View style={s.shotBox}>
                <Image source={imgSrc} style={s.shotImg} resizeMode="contain" />
              </View>
            ) : (
              <View style={s.emptyBox}>
                <Text style={s.emptyTxt}>
                  Open a localhost dev server URL or tap a detected port above to launch the shared CDP browser.
                </Text>
              </View>
            )}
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
                  onPress={() => {
                    setWatching(false);
                    void runCmd("close");
                  }}
                  style={({ pressed }) => [s.secBtn, { borderColor: theme.err }, pressStyle(pressed)]}
                >
                  <Text style={[s.secBtnTxt, { color: theme.err }]}>Close</Text>
                </Pressable>
              ) : null}
            </View>
          </>
        ) : tab === "interact" ? (
          <View style={s.card}>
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
    shotBox: {
      borderRadius: 12,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.bgCard,
    },
    shotImg: { width: "100%", height: 360 },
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
