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
import { duetApi } from "./api";
import { HORIZONTAL_SWIPE_LOCK_PROPS } from "./MarkdownView";
import { MONO_FONT, type ThemePalette, useTheme } from "./theme";
import type { DeviceInfo, PairedHost } from "./types";
import { pressStyle } from "./ui";

export function DeviceScreen({
  host,
  onSendToChat,
}: {
  host: PairedHost;
  onSendToChat?: (prompt: string) => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(theme), [theme]);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [avds, setAvds] = useState<string[]>([]);
  const [adbAvail, setAdbAvail] = useState(true);
  const [selectedId, setSelectedId] = useState("");
  const [tab, setTab] = useState<"screen" | "logcat">("screen");
  const [shotB64, setShotB64] = useState("");
  const [logcat, setLogcat] = useState("");
  const [logFilter, setLogFilter] = useState("");
  const [deepUrl, setDeepUrl] = useState("");
  const [pkgId, setPkgId] = useState("");
  const [watching, setWatching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [imgSize, setImgSize] = useState({ w: 1, h: 1 });
  const [shotDims, setShotDims] = useState({ w: 1080, h: 2400 });
  const appActiveRef = useRef((AppState.currentState || "active") === "active");
  const mountedRef = useRef(true);
  const inFlightCountRef = useRef(0);
  const nonSilentInFlightRef = useRef(0);
  const actSeqRef = useRef(0);
  const selectedIdRef = useRef("");
  selectedIdRef.current = selectedId;
  const avdRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadDevicesRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (avdRefreshTimerRef.current) {
        clearTimeout(avdRefreshTimerRef.current);
        avdRefreshTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => {
      appActiveRef.current = st === "active";
    });
    return () => sub.remove();
  }, []);

  const loadDevices = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      const res = await duetApi.devicesList(host);
      if (!mountedRef.current) return;
      const list = Array.isArray(res.devices) ? res.devices : [];
      setDevices(list);
      setAvds(Array.isArray(res.avds) ? res.avds : []);
      setAdbAvail(Boolean(res.adb_available));
      const cur = selectedIdRef.current;
      if (!cur || !list.some((d) => d.id === cur)) {
        setSelectedId(list[0]?.id || "");
      }
    } catch (e) {
      if (mountedRef.current) setErr(e instanceof Error ? e.message : "Could not list devices");
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [host]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);
  loadDevicesRef.current = loadDevices;

  const act = useCallback(
    async (
      action: string,
      extra?: { x?: number; y?: number; value?: string; package_id?: string },
      silent = false,
    ): Promise<boolean> => {
      const serial = selectedIdRef.current;
      if (!serial) return false;
      if (silent && inFlightCountRef.current > 0) return false;
      const seq = ++actSeqRef.current;
      inFlightCountRef.current += 1;
      if (!silent) {
        nonSilentInFlightRef.current += 1;
        setBusy(true);
        setErr("");
      }
      try {
        const res = await duetApi.deviceAction(host, { serial, action, ...extra });
        if (!mountedRef.current || selectedIdRef.current !== serial || actSeqRef.current !== seq) {
          return false;
        }
        if (!res.ok) throw new Error(res.error || `Action ${action} failed`);
        if (res.image_b64) {
          setShotB64(res.image_b64);
          Image.getSize(
            `data:image/png;base64,${res.image_b64}`,
            (w, h) => {
              if (
                mountedRef.current &&
                selectedIdRef.current === serial &&
                actSeqRef.current === seq &&
                w > 0 &&
                h > 0
              ) {
                setShotDims({ w, h });
              }
            },
            () => {},
          );
        }
        if (action === "logcat") setLogcat(res.output || "(empty logcat)");
        return true;
      } catch (e) {
        if (
          mountedRef.current &&
          selectedIdRef.current === serial &&
          actSeqRef.current === seq &&
          !silent
        ) {
          setErr(e instanceof Error ? e.message : "Device action failed");
        }
        return false;
      } finally {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        if (!silent) {
          nonSilentInFlightRef.current = Math.max(0, nonSilentInFlightRef.current - 1);
          if (mountedRef.current && nonSilentInFlightRef.current === 0) {
            setBusy(false);
          }
        }
      }
    },
    [host],
  );

  useEffect(() => {
    if (selectedId && tab === "screen") {
      void act("screenshot");
    }
  }, [selectedId, tab, act]);

  useEffect(() => {
    if (!watching || !selectedId || tab !== "screen") return;
    const t = setInterval(() => {
      if (appActiveRef.current) void act("screenshot", undefined, true);
    }, 2800);
    return () => clearInterval(t);
  }, [watching, selectedId, tab, act]);

  const filteredLogcat = useMemo(() => {
    if (!logFilter.trim()) return logcat;
    const q = logFilter.trim().toLowerCase();
    return logcat
      .split("\n")
      .filter((l) => l.toLowerCase().includes(q))
      .join("\n");
  }, [logcat, logFilter]);

  return (
    <KeyboardAvoidingView
      style={s.wrap}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 48 : 0}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={s.bar}
        contentContainerStyle={{ paddingHorizontal: 10, gap: 6, alignItems: "center" }}
        {...HORIZONTAL_SWIPE_LOCK_PROPS}
      >
        <Pressable onPress={() => void loadDevices()} style={s.chip}>
          <Text style={s.chipTxt}>↻ Scan</Text>
        </Pressable>
        {devices.map((d) => (
          <Pressable
            key={d.id}
            onPress={() => {
              actSeqRef.current += 1;
              setSelectedId(d.id);
            }}
            style={[s.chip, selectedId === d.id && s.chipOn]}
          >
            <Text style={[s.chipTxt, selectedId === d.id && s.chipTxtOn]}>
              📱 {d.name || d.id}
            </Text>
          </Pressable>
        ))}
        {avds.map((avd) => (
          <Pressable
            key={`avd:${avd}`}
            onPress={() => {
              setErr("");
              void duetApi
                .deviceAction(host, { action: "boot_avd", value: avd })
                .then((res) => {
                  if (!mountedRef.current) return;
                  if (!res.ok) setErr(res.error || `Could not launch AVD ${avd}`);
                  else {
                    if (avdRefreshTimerRef.current) clearTimeout(avdRefreshTimerRef.current);
                    avdRefreshTimerRef.current = setTimeout(() => {
                      avdRefreshTimerRef.current = null;
                      if (mountedRef.current) void loadDevicesRef.current();
                    }, 2500);
                  }
                })
                .catch((e) => {
                  if (mountedRef.current) setErr(e instanceof Error ? e.message : "Could not launch AVD");
                });
            }}
            style={s.chip}
          >
            <Text style={s.chipTxt}>▶ AVD {avd}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <View style={s.tabRow}>
        <Pressable
          onPress={() => setTab("screen")}
          style={[s.tabBtn, tab === "screen" && s.tabBtnOn]}
        >
          <Text style={[s.tabTxt, tab === "screen" && s.tabTxtOn]}>Screen &amp; Controls</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            setTab("logcat");
            void act("logcat");
          }}
          style={[s.tabBtn, tab === "logcat" && s.tabBtnOn]}
        >
          <Text style={[s.tabTxt, tab === "logcat" && s.tabTxtOn]}>Logcat</Text>
        </Pressable>
      </View>

      {err ? <Text style={s.errTxt}>{err}</Text> : null}

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 10 }} keyboardShouldPersistTaps="handled">
        {!adbAvail ? (
          <Text style={s.emptyTxt}>ADB is not installed on the host machine.</Text>
        ) : devices.length === 0 ? (
          <Text style={s.emptyTxt}>
            No connected Android devices found. Connect a device via USB/Wi-Fi ADB or launch an AVD above.
          </Text>
        ) : tab === "screen" ? (
          <>
            <View style={s.btnRow}>
              <Pressable onPress={() => void act("screenshot")} style={({ pressed }) => [s.secBtn, pressStyle(pressed)]}>
                <Text style={s.secBtnTxt}>↻ Capture</Text>
              </Pressable>
              <Pressable
                onPress={() => setWatching((v) => !v)}
                style={({ pressed }) => [s.secBtn, watching && s.chipOn, pressStyle(pressed)]}
              >
                <Text style={[s.secBtnTxt, watching && { color: theme.accent }]}>
                  {watching ? "● Live" : "Watch"}
                </Text>
              </Pressable>
              <Pressable onPress={() => void act("key", { value: "4" })} style={s.secBtn}>
                <Text style={s.secBtnTxt}>◀ Back</Text>
              </Pressable>
              <Pressable onPress={() => void act("key", { value: "3" })} style={s.secBtn}>
                <Text style={s.secBtnTxt}>● Home</Text>
              </Pressable>
              <Pressable onPress={() => void act("dark")} style={s.secBtn}>
                <Text style={s.secBtnTxt}>☾ Dark</Text>
              </Pressable>
              <Pressable onPress={() => void act("light")} style={s.secBtn}>
                <Text style={s.secBtnTxt}>☀ Light</Text>
              </Pressable>
            </View>

            {busy && <ActivityIndicator color={theme.accent} />}

            {shotB64 ? (
              <View style={s.shotBox}>
                <Pressable
                  style={{ width: "100%" }}
                  onLayout={(e) => setImgSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
                  onPress={(e) => {
                    const boxW = Math.max(1, imgSize.w);
                    const boxH = Math.max(1, imgSize.h);
                    const imgAspect = shotDims.w / Math.max(1, shotDims.h);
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
                    const nx = Math.max(0, Math.min(1, (e.nativeEvent.locationX - offX) / Math.max(1, drawW)));
                    const ny = Math.max(0, Math.min(1, (e.nativeEvent.locationY - offY) / Math.max(1, drawH)));
                    const rx = Math.round(nx * shotDims.w);
                    const ry = Math.round(ny * shotDims.h);
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    void act("tap", { x: rx, y: ry }).then((ok) => {
                      if (ok) void act("screenshot", undefined, true);
                    });
                  }}
                >
                  <Image
                    source={{ uri: `data:image/png;base64,${shotB64}` }}
                    style={s.shotImg}
                    resizeMode="contain"
                  />
                </Pressable>
                <Text style={s.hintTxt}>Tap anywhere on screen to send touch ({shotDims.w}×{shotDims.h})</Text>
              </View>
            ) : null}

            <View style={s.card}>
              <Text style={s.label}>Open Deep Link / URL</Text>
              <View style={s.inlineRow}>
                <TextInput
                  style={[s.input, { flex: 1 }]}
                  value={deepUrl}
                  onChangeText={setDeepUrl}
                  placeholder="https://example.com"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                />
                <Pressable
                  onPress={() => void act("url", { value: deepUrl.trim() })}
                  style={s.goBtn}
                >
                  <Text style={s.goBtnTxt}>Open</Text>
                </Pressable>
              </View>
              <Text style={[s.label, { marginTop: 8 }]}>App Package</Text>
              <View style={s.inlineRow}>
                <TextInput
                  style={[s.input, { flex: 1 }]}
                  value={pkgId}
                  onChangeText={setPkgId}
                  placeholder="com.example.app"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                />
                <Pressable onPress={() => void act("launch", { package_id: pkgId.trim() })} style={s.secBtn}>
                  <Text style={s.secBtnTxt}>Launch</Text>
                </Pressable>
                <Pressable onPress={() => void act("stop", { package_id: pkgId.trim() })} style={s.secBtn}>
                  <Text style={[s.secBtnTxt, { color: theme.err }]}>Stop</Text>
                </Pressable>
              </View>
            </View>
          </>
        ) : (
          <View style={s.card}>
            <View style={s.inlineRow}>
              <TextInput
                style={[s.input, { flex: 1 }]}
                value={logFilter}
                onChangeText={setLogFilter}
                placeholder="Filter logcat lines…"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
              />
              <Pressable onPress={() => void act("logcat")} style={s.secBtn}>
                <Text style={s.secBtnTxt}>↻</Text>
              </Pressable>
              {onSendToChat && filteredLogcat ? (
                <Pressable
                  onPress={() =>
                    onSendToChat(`Android Logcat from ${selectedId}:\n\n\`\`\`\n${filteredLogcat.slice(-3000)}\n\`\`\``)
                  }
                  style={s.goBtn}
                >
                  <Text style={s.goBtnTxt}>To Chat</Text>
                </Pressable>
              ) : null}
            </View>
            <Text selectable style={s.monoBlock}>
              {filteredLogcat.slice(-8000) || "Tap ↻ to load logcat."}
            </Text>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function makeStyles(c: ThemePalette) {
  return StyleSheet.create({
    wrap: { flex: 1, backgroundColor: c.bg },
    bar: {
      maxHeight: 46,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
      backgroundColor: c.bgCard,
    },
    chip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 9,
      backgroundColor: c.bgElevated,
      borderWidth: 1,
      borderColor: c.border,
    },
    chipOn: { backgroundColor: c.accentBg, borderColor: c.accentBorder },
    chipTxt: { color: c.textSoft, fontSize: 12, fontWeight: "600" },
    chipTxtOn: { color: c.accent },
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
    btnRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    inlineRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    secBtn: {
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.bgElevated,
    },
    secBtnTxt: { color: c.textSoft, fontSize: 12, fontWeight: "600" },
    goBtn: {
      backgroundColor: c.accent,
      paddingHorizontal: 11,
      paddingVertical: 8,
      borderRadius: 8,
    },
    goBtnTxt: { color: c.accentText, fontSize: 12, fontWeight: "700" },
    shotBox: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.bgCard,
      overflow: "hidden",
      alignItems: "center",
    },
    shotImg: { width: "100%", height: 420 },
    hintTxt: { color: c.textMuted, fontSize: 11, paddingVertical: 6 },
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
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
      color: c.text,
      fontSize: 12.5,
    },
    monoBlock: {
      marginTop: 6,
      padding: 10,
      borderRadius: 8,
      backgroundColor: c.bgCode,
      color: c.textSoft,
      fontFamily: MONO_FONT,
      fontSize: 10.5,
      lineHeight: 15,
    },
    emptyTxt: { color: c.textMuted, fontSize: 13, textAlign: "center", marginVertical: 28 },
    errTxt: { color: c.err, fontSize: 12, paddingHorizontal: 12, paddingTop: 6 },
  });
}
