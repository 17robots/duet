import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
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
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { authImageSource, duetApi } from "./api";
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

        {previewSource ? (
          <Pressable style={styles.imgWrap} onPress={() => setZoomOpen(true)}>
            <Image source={previewSource} style={styles.img} resizeMode="contain" />
            <View style={[styles.zoomHint, { backgroundColor: "rgba(0,0,0,0.62)" }]}>
              <Text style={styles.zoomHintTxt}>Tap to zoom</Text>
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
