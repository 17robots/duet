import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  type AppStateStatus,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { authImageSource, duetApi } from "./api";
import { useBackHandler } from "./backHandlerStack";
import { HORIZONTAL_SWIPE_LOCK_PROPS } from "./MarkdownView";
import { MONO_FONT, useTheme } from "./theme";
import type {
  ComputerScreenshotResponse,
  ComputerStatusResponse,
  PairedHost,
} from "./types";

interface ComputerUseScreenProps {
  host: PairedHost;
  onDrivePrompt: (prompt: string) => void;
}

export function ComputerUseScreen({ host, onDrivePrompt }: ComputerUseScreenProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const [status, setStatus] = useState<ComputerStatusResponse | null>(null);
  const [shot, setShot] = useState<ComputerScreenshotResponse | null>(null);
  const [shotFetchedAt, setShotFetchedAt] = useState(0);
  const [targetWinId, setTargetWinId] = useState(0);
  const targetWinIdRef = useRef(0);
  targetWinIdRef.current = targetWinId;
  const captureInFlightRef = useRef(false);
  const captureSeqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [watching, setWatching] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState<1 | 2>(2);
  const [winPickerOpen, setWinPickerOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [errMsg, setErrMsg] = useState("");
  const [tapMode, setTapMode] = useState<"zoom" | "click" | "double_click" | "right_click">("zoom");
  const [controlsOpen, setControlsOpen] = useState(false);
  const [typeInput, setTypeInput] = useState("");
  const [launchAppInput, setLaunchAppInput] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const actionBusyRef = useRef(false);
  const [stageBox, setStageBox] = useState({ w: 1, h: 1 });
  const captureRef = useRef<(winId?: number, silent?: boolean) => Promise<void>>(async () => {});
  const isWindowTarget = targetWinId > 0;

  useBackHandler(() => {
    if (zoomOpen) {
      setZoomOpen(false);
      return true;
    }
    if (winPickerOpen) {
      setWinPickerOpen(false);
      return true;
    }
    return false;
  }, zoomOpen || winPickerOpen);

  useEffect(() => {
    if (isWindowTarget && tapMode !== "zoom") {
      setTapMode("zoom");
    }
  }, [isWindowTarget, tapMode]);

  const runComputerAction = useCallback(
    async (payload: Parameters<typeof duetApi.computerAction>[1]) => {
      if (actionBusyRef.current) return;
      actionBusyRef.current = true;
      setActionBusy(true);
      setErrMsg("");
      try {
        const res = await duetApi.computerAction(host, {
          ...payload,
          window_id: payload.window_id ?? targetWinIdRef.current,
          capture_after: payload.capture_after ?? true,
          confirmed: true,
        });
        if (!mountedRef.current) return;
        if (!res.ok) {
          setErrMsg(res.error || "Action failed");
        } else {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          if (res.screenshot_url) {
            setShot({ ok: true, url: res.screenshot_url, path: res.screenshot_path, target: "", ts: Date.now(), error: "" });
            setShotFetchedAt(Date.now());
          } else {
            void captureRef.current(targetWinIdRef.current, true);
          }
          if (payload.action === "clipboard_get" && res.output) {
            await Clipboard.setStringAsync(res.output);
            if (!mountedRef.current) return;
            Alert.alert("Host Clipboard Copied", res.output.slice(0, 400));
          }
        }
      } catch (e) {
        if (mountedRef.current) {
          setErrMsg(e instanceof Error ? e.message : "Action failed");
        }
      } finally {
        actionBusyRef.current = false;
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [host],
  );

  const confirmSendAltF4 = useCallback(() => {
    Alert.alert(
      "Close Active Window (Alt+F4)?",
      "This sends Alt+F4 to the host desktop and will close the currently focused window.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Send Alt+F4",
          style: "destructive",
          onPress: () => void runComputerAction({ action: "key", key: "alt+F4" }),
        },
      ],
    );
  }, [runComputerAction]);

  const setSafety = useCallback(
    async (mode: string, halted: boolean) => {
      try {
        const next = await duetApi.computerSafety(host, mode, halted);
        setStatus(next);
        void Haptics.selectionAsync();
      } catch (e) {
        setErrMsg(e instanceof Error ? e.message : "Could not update safety mode");
      }
    },
    [host],
  );

  const capture = useCallback(
    async (winId?: number, silent = false) => {
      const effectiveWinId = winId ?? targetWinIdRef.current;
      if (silent && captureInFlightRef.current) return;
      const seq = ++captureSeqRef.current;
      captureInFlightRef.current = true;
      if (!silent) setCapturing(true);
      setErrMsg("");
      try {
        const res = await duetApi.computerScreenshot(host, effectiveWinId);
        if (!mountedRef.current || captureSeqRef.current !== seq) return;
        if (!res.ok) setErrMsg(res.error || "Screenshot failed");
        else {
          setShot(res);
          setShotFetchedAt(res.ts || res.captured_at || Date.now());
        }
      } catch (err) {
        if (!mountedRef.current || captureSeqRef.current !== seq) return;
        if (!silent) setErrMsg(err instanceof Error ? err.message : "Capture failed");
      } finally {
        if (captureSeqRef.current === seq) {
          captureInFlightRef.current = false;
          if (mountedRef.current) setCapturing(false);
        }
      }
    },
    [host],
  );
  captureRef.current = capture;

  const loadStatus = useCallback(async () => {
    try {
      const s = await duetApi.computerStatus(host);
      if (mountedRef.current) setStatus(s);
    } catch {
      // ignore
    }
  }, [host]);

  useEffect(() => {
    void loadStatus();
    void capture(0, false);
  }, [loadStatus, capture]);

  const [appState, setAppState] = useState<AppStateStatus>(
    () => (AppState.currentState as AppStateStatus) || "active",
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      setAppState(next);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!watching || appState !== "active") return;
    const t = setInterval(() => {
      if (AppState.currentState === "active") {
        void capture(targetWinIdRef.current, true);
      }
    }, 2600);
    return () => clearInterval(t);
  }, [watching, appState, capture]);

  const targetLabel = () => {
    if (targetWinId === 0) {
      const st = status;
      const w = st?.outputs?.[0]?.width || st?.screen_width || 0;
      const h = st?.outputs?.[0]?.height || st?.screen_height || 0;
      return w > 0 && h > 0 ? `Screen (${w}×${h})` : "Full Screen";
    }
    const w = (status?.windows ?? []).find((x) => x.id === targetWinId);
    return w ? w.title || w.app_id : `Window #${targetWinId}`;
  };

  const handleDrive = () => {
    const txt = prompt.trim();
    if (!txt) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const full = shot?.url
      ? `[Attached image: ${shot.path || "screen.png"}](${shot.url})\n\n${txt}`
      : txt;
    setPrompt("");
    onDrivePrompt(full);
  };

  const shotTs = shot?.ts || shot?.captured_at || shotFetchedAt;
  const shotPath = shot?.url
    ? `${shot.url}${shot.url.includes("?") ? "&" : "?"}t=${encodeURIComponent(String(shotTs))}`
    : "";
  const previewSource = shotPath ? authImageSource(host, shotPath, 1024) : null;
  const fullSource = shotPath ? authImageSource(host, shotPath) : null;

  const naturalW = status?.outputs?.[0]?.width || status?.screen_width || 1600;
  const naturalH = status?.outputs?.[0]?.height || status?.screen_height || 900;
  const aspect = naturalW > 0 && naturalH > 0 ? naturalW / naturalH : 16 / 9;
  const baseZoomW = Math.max(winWidth, Math.min(naturalW, winWidth * zoomScale));
  const baseZoomH = Math.round(baseZoomW / aspect);
  const modalImgWidth = Math.max(winWidth, baseZoomW);
  const modalImgHeight = Math.max(Math.min(winHeight * 0.7, baseZoomH), baseZoomH);

  return (
    <KeyboardAvoidingView
      style={[styles.wrap, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 48 : 0}
    >
      {/* Slim Header Bar */}
      <View style={[styles.head, { borderBottomColor: theme.border }]}>
        <Pressable
          style={[styles.targetBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
          onPress={() => {
            void Haptics.selectionAsync();
            void loadStatus();
            setWinPickerOpen((v) => !v);
          }}
        >
          <Text style={[styles.targetTxt, { color: theme.text }]} numberOfLines={1}>
            {targetLabel()}
          </Text>
          <Text style={[styles.caret, { color: theme.textMuted }]}>▾</Text>
        </Pressable>

        <View style={styles.headRight}>
          <Pressable
            style={[
              styles.ctrlBtn,
              { borderColor: theme.border, backgroundColor: theme.bgCard },
            ]}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              void capture(targetWinId, false);
            }}
          >
            <Text style={[styles.ctrlTxt, { color: theme.textSoft }]}>
              {capturing ? "…" : "Capture"}
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.ctrlBtn,
              {
                borderColor: watching ? theme.ok : theme.border,
                backgroundColor: watching ? theme.okBg : theme.bgCard,
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setWatching((v) => !v);
            }}
          >
            <Text style={[styles.ctrlTxt, { color: watching ? theme.ok : theme.textSoft }]}>
              {watching ? "● Live" : "Watch"}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Safety Mode, Tap Mode & Visually Isolated HALT Bar */}
      <View
        style={[
          styles.controlBarWrap,
          { borderBottomColor: theme.border, backgroundColor: theme.bgCard },
        ]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flex: 1, minWidth: 0 }}
          contentContainerStyle={{ paddingLeft: 12, paddingRight: 10, paddingVertical: 6, gap: 6, alignItems: "center" }}
          {...HORIZONTAL_SWIPE_LOCK_PROPS}
        >
          {(["observe", "confirm", "auto"] as const).map((m) => {
            const active = (status?.safety_mode || "observe") === m;
            const localOnly = m === "auto";
            return (
              <Pressable
                key={m}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Safety mode: ${localOnly ? `${m}, local host only` : m}`}
                accessibilityState={{ selected: active }}
                onPress={() => {
                  if (localOnly && !active) {
                    Alert.alert(
                      "Local Host Only",
                      "Auto safety mode can only be enabled directly on the host desktop for security.",
                    );
                    return;
                  }
                  void setSafety(m, Boolean(status?.halted));
                }}
                style={[
                  styles.ctrlBtn,
                  {
                    minHeight: 34,
                    minWidth: 56,
                    opacity: localOnly && !active ? 0.5 : 1,
                    borderColor: active ? theme.accent : theme.border,
                    backgroundColor: active ? theme.accentBg : theme.bgElevated,
                  },
                ]}
              >
                <Text style={[styles.ctrlTxt, { fontSize: 11.5, color: active ? theme.accent : theme.textMuted }]}>
                  {localOnly ? `${m} (local)` : m}
                </Text>
              </Pressable>
            );
          })}
          <View style={[styles.barDivider, { backgroundColor: theme.border }]} />
          {(
            [
              { id: "zoom", label: "Zoom" },
              { id: "click", label: "Click" },
              { id: "double_click", label: "2×Click" },
              { id: "right_click", label: "R-Click" },
            ] as const
          ).map((tm) => {
            const disabled = isWindowTarget && tm.id !== "zoom";
            const selected = tapMode === tm.id && !disabled;
            return (
              <Pressable
                key={tm.id}
                hitSlop={6}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={
                  disabled
                    ? `Tap mode: ${tm.label} (switch to Full Screen to enable)`
                    : `Tap mode: ${tm.label}`
                }
                accessibilityState={{ selected, disabled }}
                onPress={() => setTapMode(tm.id)}
                style={[
                  styles.ctrlBtn,
                  {
                    minHeight: 34,
                    minWidth: 58,
                    opacity: disabled ? 0.38 : 1,
                    borderColor: selected ? theme.accent : theme.border,
                    backgroundColor: selected ? theme.accentBg : theme.bgElevated,
                  },
                ]}
              >
                <Text style={[styles.ctrlTxt, { fontSize: 11.5, color: selected ? theme.accent : theme.textSoft }]}>
                  {tm.label}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={controlsOpen ? "Hide keyboard controls" : "Show keyboard controls"}
            accessibilityState={{ expanded: controlsOpen }}
            onPress={() => setControlsOpen((v) => !v)}
            style={[
              styles.ctrlBtn,
              {
                minHeight: 34,
                borderColor: controlsOpen ? theme.accent : theme.border,
                backgroundColor: controlsOpen ? theme.accentBg : theme.bgElevated,
              },
            ]}
          >
            <Text style={[styles.ctrlTxt, { fontSize: 11.5, color: controlsOpen ? theme.accent : theme.textSoft }]}>
              Controls {controlsOpen ? "▾" : "▸"}
            </Text>
          </Pressable>
        </ScrollView>

        {/* Visually isolated HALT emergency zone — never adjacent to auto/Zoom */}
        <View style={[styles.haltZone, { borderLeftColor: theme.borderStrong, backgroundColor: theme.bgCard }]}>
          <Pressable
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={status?.halted ? "Emergency halt active, resume on host" : "Trigger Emergency HALT"}
            onPress={() => {
              if (status?.halted) {
                Alert.alert(
                  "Local Host Required",
                  "For safety, resuming from Emergency HALT must be confirmed directly on the host desktop.",
                );
                return;
              }
              Alert.alert(
                "Trigger Emergency HALT?",
                "This stops all remote desktop control immediately. Resuming requires local access on the host machine.",
                [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "HALT Now",
                    style: "destructive",
                    onPress: () => void setSafety(status?.safety_mode || "observe", true),
                  },
                ],
              );
            }}
            style={[
              styles.ctrlBtn,
              {
                minHeight: 36,
                minWidth: 74,
                paddingHorizontal: 12,
                borderColor: status?.halted ? theme.warn : theme.err,
                backgroundColor: status?.halted ? theme.warnBg : theme.errBg,
              },
            ]}
          >
            <Text style={[styles.ctrlTxt, { fontSize: 12, color: status?.halted ? theme.warn : theme.err, fontWeight: "700" }]}>
              {status?.halted ? "HALTED" : "■ HALT"}
            </Text>
          </Pressable>
        </View>
      </View>

      {controlsOpen && (
        <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 6, borderBottomWidth: 1, borderBottomColor: theme.border, backgroundColor: theme.bgCard }}>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <TextInput
              style={[styles.input, { height: 34, fontSize: 12.5, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
              value={typeInput}
              onChangeText={setTypeInput}
              placeholder="Type text on host…"
              placeholderTextColor={theme.textDim}
            />
            <Pressable
              onPress={() => {
                if (!typeInput) return;
                void runComputerAction({ action: "type", text: typeInput });
                setTypeInput("");
              }}
              style={[styles.ctrlBtn, { borderColor: theme.accent, backgroundColor: theme.accent }]}
            >
              <Text style={[styles.ctrlTxt, { color: theme.accentText }]}>Type</Text>
            </Pressable>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: "center" }} {...HORIZONTAL_SWIPE_LOCK_PROPS}>
            {["Return", "Escape", "Tab", "BackSpace", "ctrl+c", "ctrl+v"].map((k) => (
              <Pressable
                key={k}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Send key ${k}`}
                onPress={() => void runComputerAction({ action: "key", key: k })}
                style={[styles.ctrlBtn, { minHeight: 34, minWidth: 44, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
              >
                <Text style={[styles.ctrlTxt, { fontSize: 11.5, color: theme.textSoft }]}>{k}</Text>
              </Pressable>
            ))}
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Scroll up on host"
              onPress={() => void runComputerAction({ action: "scroll", delta_y: -360 })}
              style={[styles.ctrlBtn, { minHeight: 34, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
            >
              <Text style={[styles.ctrlTxt, { fontSize: 11.5, color: theme.textSoft }]}>Scroll ↑</Text>
            </Pressable>
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Scroll down on host"
              onPress={() => void runComputerAction({ action: "scroll", delta_y: 360 })}
              style={[styles.ctrlBtn, { minHeight: 34, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
            >
              <Text style={[styles.ctrlTxt, { fontSize: 11.5, color: theme.textSoft }]}>Scroll ↓</Text>
            </Pressable>
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Get host clipboard"
              onPress={() => void runComputerAction({ action: "clipboard_get", capture_after: false })}
              style={[styles.ctrlBtn, { minHeight: 34, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
            >
              <Text style={[styles.ctrlTxt, { fontSize: 11.5, color: theme.textSoft }]}>Get Clip</Text>
            </Pressable>
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Send mobile clipboard to host"
              onPress={() =>
                void Clipboard.getStringAsync()
                  .then((t) => {
                    if (t) void runComputerAction({ action: "clipboard_set", text: t, capture_after: false });
                  })
                  .catch(() => {
                    if (mountedRef.current) setErrMsg("Could not read mobile clipboard");
                  })
              }
              style={[styles.ctrlBtn, { minHeight: 34, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
            >
              <Text style={[styles.ctrlTxt, { fontSize: 11.5, color: theme.textSoft }]}>Send Clip</Text>
            </Pressable>
            <View style={[styles.barDivider, { backgroundColor: theme.borderStrong, marginHorizontal: 4 }]} />
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Close active window with Alt+F4 (confirmation required)"
              onPress={confirmSendAltF4}
              style={[styles.ctrlBtn, { minHeight: 34, borderColor: theme.err, backgroundColor: theme.errBg }]}
            >
              <Text style={[styles.ctrlTxt, { fontSize: 11.5, color: theme.err, fontWeight: "700" }]}>
                Close Window (Alt+F4)
              </Text>
            </Pressable>
          </ScrollView>
          {targetWinId > 0 && (
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Pressable
                onPress={() => void runComputerAction({ action: "focus_window", window_id: targetWinId })}
                style={[styles.ctrlBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
              >
                <Text style={[styles.ctrlTxt, { color: theme.accent }]}>Focus Window</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {/* Optional Window Target Picker */}
      {winPickerOpen && (
        <View style={[styles.winMenu, { backgroundColor: theme.bgCard, borderBottomColor: theme.border }]}>
          <ScrollView style={{ maxHeight: 190 }}>
            <Pressable
              style={[styles.winRow, { borderBottomColor: theme.border }]}
              onPress={() => {
                setTargetWinId(0);
                setWinPickerOpen(false);
                void capture(0, false);
              }}
            >
              <Text style={[styles.winTitle, { color: targetWinId === 0 ? theme.accent : theme.text }]}>
                Full Screen
              </Text>
            </Pressable>
            {(status?.windows ?? []).map((w) => (
              <Pressable
                key={w.id}
                style={[styles.winRow, { borderBottomColor: theme.border }]}
                onPress={() => {
                  setTargetWinId(w.id);
                  setWinPickerOpen(false);
                  void capture(w.id, false);
                }}
              >
                <Text
                  style={[styles.winTitle, { color: targetWinId === w.id ? theme.accent : theme.text }]}
                  numberOfLines={1}
                >
                  {w.title || w.app_id}
                </Text>
                <Text style={[styles.winSub, { color: theme.textDim }]}>{w.app_id}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Live Screen Stage */}
      <View style={styles.stage}>
        {errMsg ? (
          <Text style={[styles.errTxt, { color: theme.err }]}>{errMsg}</Text>
        ) : null}

        {isWindowTarget ? (
          <View
            style={[
              styles.windowClickBanner,
              { backgroundColor: theme.bgCard, borderColor: theme.borderStrong },
            ]}
          >
            <Text style={[styles.windowClickHint, { color: theme.textMuted }]} numberOfLines={2}>
              Window preview is view-only — coordinate clicks require Full Screen.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Switch to Full Screen to click"
              onPress={() => {
                void Haptics.selectionAsync();
                setTargetWinId(0);
                setTapMode("click");
                setErrMsg("");
                void capture(0, false);
              }}
              style={[
                styles.ctrlBtn,
                { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
              ]}
            >
              <Text style={[styles.ctrlTxt, { color: theme.accent, fontWeight: "700" }]}>
                Switch to Full Screen to click
              </Text>
            </Pressable>
          </View>
        ) : null}

        {previewSource ? (
          <Pressable
            style={styles.imgWrap}
            onLayout={(e) => setStageBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
            onPress={(e) => {
              if (isWindowTarget || tapMode === "zoom") {
                setZoomOpen(true);
                return;
              }
              const boxW = Math.max(1, stageBox.w);
              const boxH = Math.max(1, stageBox.h);
              const imgAspect = naturalW / Math.max(1, naturalH);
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
              const px = Math.round(nx * naturalW);
              const py = Math.round(ny * naturalH);
              void runComputerAction({ action: tapMode, x: px, y: py, capture_after: true });
            }}
          >
            <Image source={previewSource} style={styles.img} resizeMode="contain" />
            <View style={[styles.zoomHint, { backgroundColor: "rgba(0,0,0,0.68)" }]}>
              <Text style={styles.zoomHintTxt}>
                {actionBusy
                  ? "Sending…"
                  : isWindowTarget
                    ? "Tap to zoom (window view)"
                    : tapMode === "zoom"
                      ? "Tap to zoom"
                      : `Tap anywhere to ${tapMode.replace("_", " ")}`}
              </Text>
            </View>
          </Pressable>
        ) : (
          <View style={styles.empty}>
            {capturing ? (
              <ActivityIndicator color={theme.accent} />
            ) : (
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                Tap Capture to view your desktop
              </Text>
            )}
          </View>
        )}
      </View>

      {/* Minimal Bottom Drive Composer */}
      <View style={[styles.composerBar, { borderTopColor: theme.border, backgroundColor: theme.bgCard }]}>
        <TextInput
          style={[
            styles.input,
            { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
          ]}
          placeholder="Ask agent to inspect or drive this screen…"
          placeholderTextColor={theme.textDim}
          value={prompt}
          onChangeText={setPrompt}
          onSubmitEditing={handleDrive}
          returnKeyType="send"
        />
        <Pressable
          style={[
            styles.driveBtn,
            { backgroundColor: theme.accent, opacity: prompt.trim() ? 1 : 0.4 },
          ]}
          disabled={!prompt.trim()}
          onPress={handleDrive}
        >
          <Text style={[styles.driveTxt, { color: theme.accentText }]}>Drive</Text>
        </Pressable>
      </View>

      {/* Fullscreen Zoom Modal */}
      <Modal visible={zoomOpen} transparent animationType="fade" onRequestClose={() => setZoomOpen(false)}>
        <View style={styles.modalBg}>
          <View style={[styles.modalTopControls, { top: insets.top + 12 }]}>
            <Pressable
              hitSlop={8}
              style={styles.modalBtn}
              onPress={() => setZoomScale((s) => (s === 2 ? 1 : 2))}
            >
              <Text style={styles.modalCloseTxt}>{zoomScale === 2 ? "1× Fit" : "2× Zoom"}</Text>
            </Pressable>
            <Pressable hitSlop={8} style={styles.modalBtn} onPress={() => setZoomOpen(false)}>
              <Text style={styles.modalCloseTxt}>Done</Text>
            </Pressable>
          </View>
          <ScrollView
            style={{ flex: 1, width: "100%" }}
            contentContainerStyle={styles.modalScrollContent}
            maximumZoomScale={3}
            minimumZoomScale={1}
            bouncesZoom
            showsVerticalScrollIndicator={false}
          >
            <ScrollView
              horizontal
              nestedScrollEnabled
              contentContainerStyle={styles.modalScrollContent}
              showsHorizontalScrollIndicator={false}
            >
              {fullSource ? (
                <Image
                  source={fullSource}
                  style={{ width: modalImgWidth, height: modalImgHeight }}
                  resizeMode="contain"
                />
              ) : null}
            </ScrollView>
          </ScrollView>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  targetBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
  },
  targetTxt: { fontSize: 12.5, fontWeight: "500", flex: 1 },
  caret: { fontSize: 11 },
  headRight: { flexDirection: "row", gap: 6 },
  ctrlBtn: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  ctrlTxt: { fontSize: 12, fontWeight: "500" },
  controlBarWrap: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  barDivider: {
    width: 1,
    height: 20,
    marginHorizontal: 2,
  },
  haltZone: {
    paddingLeft: 12,
    paddingRight: 12,
    paddingVertical: 5,
    borderLeftWidth: 1,
    justifyContent: "center",
  },
  windowClickBanner: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 8,
  },
  windowClickHint: {
    flex: 1,
    fontSize: 11.5,
    lineHeight: 16,
  },
  winMenu: {
    borderBottomWidth: 1,
    paddingHorizontal: 14,
  },
  winRow: {
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  winTitle: { fontSize: 13, fontWeight: "500", flex: 1 },
  winSub: { fontSize: 11, fontFamily: MONO_FONT },
  stage: {
    flex: 1,
    padding: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  errTxt: { fontSize: 12.5, marginBottom: 8 },
  imgWrap: {
    width: "100%",
    flex: 1,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#060608",
    justifyContent: "center",
    alignItems: "center",
  },
  img: { width: "100%", height: "100%" },
  zoomHint: {
    position: "absolute",
    bottom: 10,
    right: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  zoomHintTxt: { color: "#e4e4e7", fontSize: 11 },
  empty: { alignItems: "center", justifyContent: "center", padding: 24 },
  emptyTxt: { fontSize: 13 },
  composerBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    height: 38,
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 13.5,
  },
  driveBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  driveTxt: { fontSize: 13, fontWeight: "600" },
  modalBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.95)",
    justifyContent: "center",
    alignItems: "center",
  },
  modalTopControls: {
    position: "absolute",
    right: 16,
    zIndex: 10,
    flexDirection: "row",
    gap: 8,
  },
  modalBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  modalScrollContent: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  modalCloseTxt: { color: "#ffffff", fontSize: 13, fontWeight: "600" },
});
