import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBackHandler } from "./backHandlerStack";
import {
  claimPairingOnUrls,
  isInsecureSecretTransport,
  parseQrOrDeepLink,
  pickReachableUrl,
  sanitizeUrls,
} from "./hosts";
import { MOBILE_THEME_LIST, MONO_FONT, useTheme } from "./theme";
import type { PairedHost, QrPairPayload } from "./types";

interface ConnectScreenProps {
  hosts: PairedHost[];
  activeHostId: string | null;
  connected: boolean;
  pendingDeepLink?: QrPairPayload | null;
  onClearPendingDeepLink?: () => void;
  onSelectHost: (host: PairedHost) => void;
  onHostAdded: (host: PairedHost) => void;
  onRemoveHost: (hostId: string) => void;
  onHostUrlUpdated: (hostId: string, url: string) => void;
  onClose?: () => void;
}

export function ConnectScreen({
  hosts,
  activeHostId,
  connected,
  pendingDeepLink,
  onClearPendingDeepLink,
  onSelectHost,
  onHostAdded,
  onRemoveHost,
  onHostUrlUpdated,
  onClose,
}: ConnectScreenProps) {
  const { theme, themeId, setThemeId } = useTheme();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [scannedLock, setScannedLock] = useState(false);
  const [scanHint, setScanHint] = useState("");
  const lastInvalidScanAtRef = useRef(0);
  const scanHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isColdStart = hosts.length === 0;
  const [pendingPair, setPendingPair] = useState<QrPairPayload | null>(pendingDeepLink ?? null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualUrl, setManualUrl] = useState("");
  const [manualCode, setManualCode] = useState("");
  const [deviceName, setDeviceName] = useState(Platform.OS === "ios" ? "iPhone" : "Android");
  const [pairing, setPairing] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  useEffect(() => {
    if (pendingDeepLink) {
      setScanning(false);
      setScannedLock(true);
      setPendingPair(pendingDeepLink);
    }
  }, [pendingDeepLink]);

  useEffect(() => {
    return () => {
      if (scanHintTimerRef.current) clearTimeout(scanHintTimerRef.current);
    };
  }, []);

  const openScanner = async () => {
    setErrorMsg("");
    setScanHint("");
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setErrorMsg("Camera permission required — or enter URL + code below.");
        setManualOpen(true);
        return;
      }
    }
    setScannedLock(false);
    setScanning(true);
  };

  const dismissPendingPair = () => {
    setPendingPair(null);
    setScannedLock(false);
    onClearPendingDeepLink?.();
  };

  useBackHandler(() => {
    if (pendingPair) {
      dismissPendingPair();
      return true;
    }
    if (scanning) {
      setScanHint("");
      setScanning(false);
      return true;
    }
    return false;
  }, scanning || Boolean(pendingPair));

  const executeQrPair = async (parsed: QrPairPayload) => {
    setPendingPair(null);
    onClearPendingDeepLink?.();
    setPairing(true);
    setErrorMsg("");
    setInfoMsg(`Connecting to ${parsed.name || "desktop"}…`);

    try {
      const host = await claimPairingOnUrls(parsed.urls, parsed.code, deviceName);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onHostAdded(host);
      setInfoMsg(`Paired with ${host.name}`);
      onClose?.();
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setErrorMsg(err instanceof Error ? err.message : "Pairing failed");
      setInfoMsg("");
    } finally {
      setPairing(false);
      setScannedLock(false);
    }
  };

  const handleBarcodeScanned = ({ data }: { data: string }) => {
    if (scannedLock || pairing || pendingPair) return;
    const parsed = parseQrOrDeepLink(data);
    if (!parsed) {
      const now = Date.now();
      if (now - lastInvalidScanAtRef.current > 2200) {
        lastInvalidScanAtRef.current = now;
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setScanHint("Not a Duet pairing QR code — open Pair Mobile on Duet Desktop.");
        if (scanHintTimerRef.current) clearTimeout(scanHintTimerRef.current);
        scanHintTimerRef.current = setTimeout(() => setScanHint(""), 3200);
      }
      return;
    }
    setScanHint("");
    setScannedLock(true);
    setScanning(false);
    setPendingPair(parsed);
  };

  const executeManualPair = async (cleanUrl: string, code: string) => {
    setPairing(true);
    setErrorMsg("");
    setInfoMsg("Pairing…");
    try {
      const host = await claimPairingOnUrls([cleanUrl], code, deviceName);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onHostAdded(host);
      setManualCode("");
      setInfoMsg(`Paired with ${host.name}`);
      onClose?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Pairing failed");
      setInfoMsg("");
    } finally {
      setPairing(false);
    }
  };

  const handleManualPair = () => {
    const validUrls = sanitizeUrls([manualUrl]);
    const cleanUrl = validUrls[0] || "";
    const code = manualCode.trim().toUpperCase();
    if (!cleanUrl || !code) {
      setErrorMsg("Enter a valid http:// or https:// desktop URL and 8-character pairing code.");
      return;
    }
    if (isInsecureSecretTransport(cleanUrl)) {
      Alert.alert(
        "Unencrypted HTTP Pairing",
        `You are about to send your pairing code and receive a device token over cleartext HTTP (${cleanUrl}). Use HTTPS (e.g. Tailscale HTTPS or a TLS proxy) unless you trust this local network.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Pair Over HTTP",
            style: "destructive",
            onPress: () => void executeManualPair(cleanUrl, code),
          },
        ],
      );
      return;
    }
    void executeManualPair(cleanUrl, code);
  };

  const confirmRemoveHost = (host: PairedHost) => {
    Alert.alert(
      `Unpair ${host.name}?`,
      `This removes the saved credentials for ${host.activeUrl} from this device. You can re-pair anytime.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unpair",
          style: "destructive",
          onPress: () => onRemoveHost(host.id),
        },
      ],
    );
  };

  const handleReprobeHost = async (host: PairedHost) => {
    setProbingId(host.id);
    setErrorMsg("");
    try {
      const best = await pickReachableUrl(host.urls, {
        currentUrl: host.activeUrl,
        expectedHostId: host.hostId,
      });
      if (!best) {
        setErrorMsg(`Could not reach ${host.name} on Tailscale or Wi-Fi.`);
      } else {
        onHostUrlUpdated(host.id, best.url);
        setInfoMsg(`${host.name} reachable in ${best.latencyMs}ms`);
      }
    } finally {
      setProbingId(null);
    }
  };

  if (scanning) {
    return (
      <View style={styles.scannerWrap}>
        <CameraView
          style={StyleSheet.absoluteFill}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={(ev) => void handleBarcodeScanned(ev)}
        />
        <View style={styles.scannerOverlay}>
          <Text style={styles.scannerTitle}>Scan Duet QR Code</Text>
          <View style={styles.scannerBox} />
          {scanHint ? (
            <View style={styles.scannerHintPill}>
              <Text style={styles.scannerHintTxt}>{scanHint}</Text>
            </View>
          ) : null}
          <Pressable
            style={styles.scannerCancel}
            accessibilityRole="button"
            accessibilityLabel="Cancel QR code scan"
            onPress={() => {
              setScanHint("");
              setScanning(false);
            }}
          >
            <Text style={styles.scannerCancelTxt}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.wrap, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0}
    >
      <View style={[styles.topHead, { borderBottomColor: theme.border }]}>
        <Text style={[styles.topTitle, { color: theme.text }]}>
          {isColdStart ? "Pair Desktop" : "Machines & Theme"}
        </Text>
        {onClose ? (
          <Pressable
            onPress={onClose}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Done"
          >
            <Text style={[styles.doneTxt, { color: theme.accent }]}>Done</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Paired Machines */}
        {hosts.length > 0 && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>PAIRED MACHINES</Text>
            <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
              {hosts.map((h, idx) => {
                const active = h.id === activeHostId;
                return (
                  <View
                    key={h.id}
                    style={[
                      styles.hostRow,
                      idx < hosts.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
                    ]}
                  >
                    <Pressable
                      style={styles.hostRowMain}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onSelectHost(h);
                        onClose?.();
                      }}
                    >
                      <View
                        style={[
                          styles.dot,
                          { backgroundColor: active && connected ? theme.ok : theme.textDim },
                        ]}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.hostName, { color: theme.text }]} numberOfLines={1}>
                          {h.name}
                        </Text>
                        <Text style={[styles.hostUrl, { color: theme.textMuted }]} numberOfLines={1}>
                          {h.activeUrl}
                        </Text>
                      </View>
                    </Pressable>
                    <Pressable
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Ping ${h.name}`}
                      style={[styles.smallBtn, { borderColor: theme.border }]}
                      onPress={() => void handleReprobeHost(h)}
                    >
                      <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>
                        {probingId === h.id ? "…" : "Ping"}
                      </Text>
                    </Pressable>
                    <Pressable
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Unpair ${h.name}`}
                      style={[styles.smallBtn, styles.removeBtn, { borderColor: theme.border }]}
                      onPress={() => confirmRemoveHost(h)}
                    >
                      <Text style={[styles.smallBtnTxt, { color: theme.err }]}>×</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* Pair New Machine */}
        <View style={styles.section}>
          {!isColdStart && (
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>PAIR DESKTOP</Text>
          )}
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: isColdStart ? 16 : 12, gap: 12 }]}>
            <View style={{ gap: 6 }}>
              {isColdStart && (
                <Text style={[styles.qrHeroTitle, { color: theme.text }]}>
                  Scan Desktop QR
                </Text>
              )}
              <View style={[styles.qrStepsBox, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                <Text style={[styles.qrStepTxt, { color: theme.textSoft }]}>
                  1. Open Duet on desktop → Mobile QR
                </Text>
                <Text style={[styles.qrStepTxt, { color: theme.textSoft }]}>
                  2. Scan code below
                </Text>
              </View>
            </View>

            <Pressable
              style={[
                styles.primaryBtn,
                isColdStart && styles.primaryBtnHero,
                { backgroundColor: theme.accent, opacity: pairing ? 0.7 : 1 },
              ]}
              onPress={() => void openScanner()}
              disabled={pairing}
              accessibilityRole="button"
              accessibilityLabel="Scan Desktop QR"
            >
              {pairing && !manualOpen ? (
                <ActivityIndicator size="small" color={theme.accentText} />
              ) : (
                <Text style={[styles.primaryTxt, { color: theme.accentText }]}>
                  Scan Desktop QR
                </Text>
              )}
            </Pressable>

            <Pressable
              hitSlop={8}
              accessibilityRole="button"
              accessibilityState={{ expanded: manualOpen }}
              onPress={() => setManualOpen((v) => !v)}
            >
              <Text style={[styles.linkRow, { color: theme.textMuted }]}>
                {manualOpen ? "Hide manual address ▴" : "Enter address manually ▾"}
              </Text>
            </Pressable>

            {manualOpen && (
              <View style={{ gap: 8 }}>
                <TextInput
                  style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                  placeholder="https://desktop.tailnet.ts.net or http://192.168.1.5:4321"
                  placeholderTextColor={theme.textDim}
                  value={manualUrl}
                  onChangeText={setManualUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TextInput
                    style={[styles.input, { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                    placeholder="Pairing code"
                    placeholderTextColor={theme.textDim}
                    value={manualCode}
                    onChangeText={setManualCode}
                    autoCapitalize="characters"
                    autoCorrect={false}
                  />
                  <TextInput
                    style={[styles.input, { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                    placeholder="Device name"
                    placeholderTextColor={theme.textDim}
                    value={deviceName}
                    onChangeText={setDeviceName}
                  />
                </View>
                <Pressable
                  style={[styles.outlineBtn, { borderColor: theme.borderStrong }]}
                  onPress={() => handleManualPair()}
                  disabled={pairing}
                >
                  {pairing ? (
                    <ActivityIndicator size="small" color={theme.accent} />
                  ) : (
                    <Text style={[styles.outlineTxt, { color: theme.text }]}>Pair Machine</Text>
                  )}
                </Pressable>
                <Text style={[styles.transportHint, { color: theme.textDim }]}>
                  HTTPS (e.g. Tailscale HTTPS or TLS proxy) is recommended. Plain HTTP is restricted by iOS/Android outside local LAN addresses.
                </Text>
              </View>
            )}

            {pairing && !manualOpen ? (
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 4 }}>
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={[styles.infoTxt, { color: theme.textSoft }]}>
                  {infoMsg || "Pairing…"}
                </Text>
              </View>
            ) : null}
            {errorMsg ? <Text style={[styles.errTxt, { color: theme.err }]}>{errorMsg}</Text> : null}
            {infoMsg && !(pairing && !manualOpen) ? <Text style={[styles.infoTxt, { color: theme.ok }]}>{infoMsg}</Text> : null}
          </View>
        </View>

        {/* Theme Picker (shown once paired to keep cold-start onboarding focused on QR pairing) */}
        {!isColdStart && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>APPEARANCE</Text>
            <View style={styles.themeGrid}>
              {MOBILE_THEME_LIST.map((t) => {
                const selected = t.id === themeId;
                return (
                  <Pressable
                    key={t.id}
                    style={[
                      styles.themeTile,
                      {
                        backgroundColor: t.bgCard,
                        borderColor: selected ? theme.accent : theme.border,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setThemeId(t.id);
                    }}
                  >
                    <View style={styles.swatchRow}>
                      <View style={[styles.swatch, { backgroundColor: t.bg }]} />
                      <View style={[styles.swatch, { backgroundColor: t.accent }]} />
                      <View style={[styles.swatch, { backgroundColor: t.ok }]} />
                    </View>
                    <Text style={[styles.themeName, { color: t.text }]} numberOfLines={1}>
                      {t.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
      </ScrollView>

      {/* Explicit Confirmation Modal for Scanned QR / Deep Link Pairing */}
      <Modal
        visible={Boolean(pendingPair)}
        transparent
        animationType="fade"
        onRequestClose={dismissPendingPair}
      >
        <View style={styles.confirmBackdrop}>
          <View style={[styles.confirmCard, { backgroundColor: theme.bgCard, borderColor: theme.borderStrong }]}>
            <Text style={[styles.confirmTitle, { color: theme.text }]}>
              Pair with {pendingPair?.name || "duet host"}?
            </Text>
            <Text style={[styles.confirmSub, { color: theme.textMuted }]}>
              Verify the host URLs below before pairing your device.
            </Text>
            <View style={[styles.confirmUrlBox, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
              {(pendingPair?.urls ?? []).map((u) => {
                const isHttp = /^http:\/\//i.test(u);
                return (
                  <Text
                    key={u}
                    style={[styles.confirmUrlTxt, { color: isHttp ? theme.warn : theme.text }]}
                    numberOfLines={2}
                  >
                    {isHttp ? "HTTP · " : "HTTPS · "}
                    {u}
                  </Text>
                );
              })}
            </View>
            {(pendingPair?.urls ?? []).some((u) => /^http:\/\//i.test(u)) ? (
              <View style={[styles.warnBox, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
                <Text style={[styles.warnTxt, { color: theme.warn }]}>
                  Warning: One or more URLs use unencrypted cleartext HTTP. Only proceed on a trusted network or Tailscale.
                </Text>
              </View>
            ) : null}
            <View style={styles.confirmActions}>
              <Pressable
                style={[styles.confirmCancelBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                onPress={dismissPendingPair}
              >
                <Text style={[styles.confirmBtnTxt, { color: theme.textSoft }]}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.confirmPairBtn, { backgroundColor: theme.accent }]}
                disabled={pairing || !pendingPair}
                onPress={() => {
                  if (pendingPair) void executeQrPair(pendingPair);
                }}
              >
                <Text style={[styles.confirmBtnTxt, { color: theme.accentText }]}>Confirm &amp; Pair</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  topHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topTitle: { fontSize: 15.5, fontWeight: "600" },
  doneTxt: { fontSize: 14, fontWeight: "600" },
  scroll: { padding: 14, gap: 18, paddingBottom: 32 },
  section: { gap: 7 },
  sectionLabel: { fontSize: 11, fontWeight: "600", letterSpacing: 0.7, paddingHorizontal: 2 },
  card: { borderRadius: 13, borderWidth: 1, overflow: "hidden" },
  hostRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  hostRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 2,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  hostName: { fontSize: 14, fontWeight: "600" },
  hostUrl: { fontSize: 11.5, fontFamily: MONO_FONT, marginTop: 1 },
  smallBtn: {
    minHeight: 34,
    paddingHorizontal: 11,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  removeBtn: {
    minWidth: 34,
    paddingHorizontal: 0,
  },
  smallBtnTxt: { fontSize: 12, fontWeight: "500" },
  transportHint: { fontSize: 11, lineHeight: 15 },
  primaryBtn: {
    height: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnHero: {
    height: 46,
    borderRadius: 12,
  },
  qrHeroTitle: {
    fontSize: 17,
    fontWeight: "700",
  },
  qrStepsBox: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  qrStepTxt: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: "500",
  },
  primaryTxt: { fontSize: 14, fontWeight: "600" },
  linkRow: { fontSize: 12.5, textAlign: "center", paddingVertical: 2 },
  input: {
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 11,
    fontSize: 13,
  },
  outlineBtn: {
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  outlineTxt: { fontSize: 13.5, fontWeight: "600" },
  errTxt: { fontSize: 12.5 },
  infoTxt: { fontSize: 12.5 },
  themeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  themeTile: {
    width: "48.5%",
    borderRadius: 11,
    borderWidth: 1.5,
    padding: 10,
    gap: 8,
  },
  swatchRow: { flexDirection: "row", gap: 5 },
  swatch: { width: 14, height: 14, borderRadius: 7 },
  themeName: { fontSize: 12.5, fontWeight: "600" },
  scannerWrap: { flex: 1, backgroundColor: "#000" },
  scannerOverlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 64,
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  scannerTitle: { color: "#fff", fontSize: 17, fontWeight: "600" },
  scannerBox: {
    width: 240,
    height: 240,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: "#f4f4f5",
  },
  scannerCancel: {
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  scannerCancelTxt: { color: "#fff", fontSize: 14, fontWeight: "600" },
  scannerHintPill: {
    marginHorizontal: 24,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "rgba(239,68,68,0.88)",
  },
  scannerHintTxt: { color: "#fff", fontSize: 12.5, fontWeight: "600", textAlign: "center" },
  confirmBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    padding: 20,
  },
  confirmCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  confirmTitle: { fontSize: 16, fontWeight: "700" },
  confirmSub: { fontSize: 12.5, lineHeight: 17 },
  confirmUrlBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 5,
  },
  confirmUrlTxt: { fontSize: 11.5, fontFamily: MONO_FONT },
  warnBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 9,
  },
  warnTxt: { fontSize: 11.5, lineHeight: 16, fontWeight: "600" },
  confirmActions: { flexDirection: "row", gap: 8, marginTop: 4 },
  confirmCancelBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmPairBtn: {
    flex: 1.4,
    height: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmBtnTxt: { fontSize: 13.5, fontWeight: "700" },
});
