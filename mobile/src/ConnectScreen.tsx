import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { claimPairingOnUrls, normalizeBaseUrl, parseQrOrDeepLink, pickReachableUrl } from "./hosts";
import { COLORS } from "./theme";
import type { PairedHost } from "./types";

interface ConnectScreenProps {
  hosts: PairedHost[];
  activeHostId: string | null;
  connected: boolean;
  onSelectHost: (host: PairedHost) => void;
  onHostAdded: (host: PairedHost) => void;
  onRemoveHost: (hostId: string) => void;
  onHostUrlUpdated: (hostId: string, url: string) => void;
}

export function ConnectScreen({
  hosts,
  activeHostId,
  connected,
  onSelectHost,
  onHostAdded,
  onRemoveHost,
  onHostUrlUpdated,
}: ConnectScreenProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [scannedLock, setScannedLock] = useState(false);
  const [manualUrl, setManualUrl] = useState("");
  const [manualCode, setManualCode] = useState("");
  const [deviceName, setDeviceName] = useState(Platform.OS === "ios" ? "iPhone" : "Android Phone");
  const [pairing, setPairing] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  const openScanner = async () => {
    setErrorMsg("");
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setErrorMsg("Camera permission is required to scan QR codes — or use manual pairing below.");
        return;
      }
    }
    setScannedLock(false);
    setScanning(true);
  };

  const handleBarcodeScanned = async ({ data }: { data: string }) => {
    if (scannedLock || pairing) return;
    const parsed = parseQrOrDeepLink(data);
    if (!parsed) return;
    setScannedLock(true);
    setScanning(false);
    setPairing(true);
    setErrorMsg("");
    setInfoMsg(`Connecting to ${parsed.name || "desktop"}…`);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    try {
      const host = await claimPairingOnUrls(parsed.urls, parsed.code, deviceName);
      onHostAdded(host);
      setInfoMsg(`Paired with ${host.name} (${host.activeUrl})`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Pairing failed");
      setInfoMsg("");
    } finally {
      setPairing(false);
    }
  };

  const handleManualPair = async () => {
    const cleanUrl = normalizeBaseUrl(manualUrl);
    const code = manualCode.trim().toUpperCase();
    if (!cleanUrl || !code) {
      setErrorMsg("Enter your desktop's Tailscale/LAN URL and pairing code.");
      return;
    }
    setPairing(true);
    setErrorMsg("");
    setInfoMsg("Pairing…");
    try {
      const host = await claimPairingOnUrls([cleanUrl], code, deviceName);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onHostAdded(host);
      setManualCode("");
      setInfoMsg(`Paired with ${host.name}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Pairing failed");
      setInfoMsg("");
    } finally {
      setPairing(false);
    }
  };

  const handleReprobeHost = async (host: PairedHost) => {
    setProbingId(host.id);
    setErrorMsg("");
    try {
      const best = await pickReachableUrl(host.urls);
      if (!best) {
        setErrorMsg(`Could not reach ${host.name} on Tailscale or Wi-Fi.`);
      } else {
        onHostUrlUpdated(host.id, best.url);
        setInfoMsg(`${host.name} reachable in ${best.latencyMs}ms via ${best.url}`);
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
          onBarcodeScanned={(e) => void handleBarcodeScanned(e)}
        />
        <View style={styles.scannerOverlay}>
          <Text style={styles.scannerTitle}>Scan duet Desktop QR Code</Text>
          <View style={styles.scannerBox} />
          <Text style={styles.scannerSub}>
            Open duet on desktop → tap the phone icon (or ⌘K → Duet Connect)
          </Text>
          <Pressable style={styles.cancelScanBtn} onPress={() => setScanning(false)}>
            <Text style={styles.cancelScanTxt}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.heroCard}>
          <Text style={styles.heroTitle}>Duet Connect</Text>
          <Text style={styles.heroSub}>
            Pair over Tailscale or Wi-Fi for instant live streaming, approvals, and full project sync
            with your desktop.
          </Text>
          <Pressable
            style={[styles.primaryBtn, pairing && styles.disabledBtn]}
            disabled={pairing}
            onPress={() => void openScanner()}
          >
            {pairing ? (
              <ActivityIndicator color="#08101c" />
            ) : (
              <Text style={styles.primaryBtnTxt}>Scan Desktop QR Code</Text>
            )}
          </Pressable>
        </View>

        {errorMsg ? (
          <View style={[styles.banner, styles.bannerErr]}>
            <Text style={styles.bannerErrTxt}>{errorMsg}</Text>
          </View>
        ) : null}
        {infoMsg ? (
          <View style={[styles.banner, styles.bannerOk]}>
            <Text style={styles.bannerOkTxt}>{infoMsg}</Text>
          </View>
        ) : null}

        {/* Paired Hosts Switcher (T3 Connect style) */}
        {hosts.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>PAIRED MACHINES ({hosts.length})</Text>
            {hosts.map((h) => {
              const isActive = h.id === activeHostId;
              return (
                <Pressable
                  key={h.id}
                  style={[styles.hostCard, isActive && styles.hostCardActive]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelectHost(h);
                  }}
                >
                  <View style={styles.hostRowTop}>
                    <View
                      style={[
                        styles.dot,
                        isActive && connected
                          ? styles.dotOk
                          : isActive
                            ? styles.dotWarn
                            : styles.dotIdle,
                      ]}
                    />
                    <Text style={styles.hostName}>{h.name}</Text>
                    {isActive ? <Text style={styles.activePill}>Active</Text> : null}
                  </View>
                  <Text style={styles.hostUrl} numberOfLines={1}>
                    {h.activeUrl}
                  </Text>
                  <View style={styles.hostActions}>
                    <Pressable
                      style={styles.smallBtn}
                      onPress={() => void handleReprobeHost(h)}
                    >
                      <Text style={styles.smallBtnTxt}>
                        {probingId === h.id ? "Checking…" : "Switch Route"}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={[styles.smallBtn, styles.smallBtnDanger]}
                      onPress={() => onRemoveHost(h.id)}
                    >
                      <Text style={styles.smallBtnDangerTxt}>Forget</Text>
                    </Pressable>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {/* Manual Pair Fallback */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>PAIR MANUALLY</Text>
          <View style={styles.formCard}>
            <Text style={styles.fieldLabel}>Desktop URL (Tailscale IP, MagicDNS, or LAN)</Text>
            <TextInput
              style={styles.input}
              placeholder="http://100.117.224.103:4321"
              placeholderTextColor={COLORS.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              value={manualUrl}
              onChangeText={setManualUrl}
            />
            <Text style={styles.fieldLabel}>One-time Pairing Code</Text>
            <TextInput
              style={[styles.input, styles.codeInput]}
              placeholder="A7K9-M3P2"
              placeholderTextColor={COLORS.textDim}
              autoCapitalize="characters"
              autoCorrect={false}
              value={manualCode}
              onChangeText={setManualCode}
            />
            <Text style={styles.fieldLabel}>This Device&apos;s Name</Text>
            <TextInput
              style={styles.input}
              placeholder="My Phone"
              placeholderTextColor={COLORS.textDim}
              value={deviceName}
              onChangeText={setDeviceName}
            />
            <Pressable
              style={[styles.secondaryBtn, pairing && styles.disabledBtn]}
              disabled={pairing}
              onPress={() => void handleManualPair()}
            >
              <Text style={styles.secondaryBtnTxt}>Pair Device</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { padding: 16, gap: 16, paddingBottom: 40 },
  heroCard: {
    padding: 18,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    gap: 10,
  },
  heroTitle: { color: COLORS.text, fontSize: 20, fontWeight: "700" },
  heroSub: { color: COLORS.textMuted, fontSize: 13.5, lineHeight: 19 },
  primaryBtn: {
    marginTop: 4,
    height: 46,
    borderRadius: 11,
    backgroundColor: COLORS.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnTxt: { color: "#07101f", fontSize: 15, fontWeight: "700" },
  secondaryBtn: {
    marginTop: 4,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.accentBorder,
    backgroundColor: COLORS.accentBg,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtnTxt: { color: COLORS.accent, fontSize: 14, fontWeight: "600" },
  disabledBtn: { opacity: 0.55 },
  banner: { padding: 12, borderRadius: 10, borderWidth: 1 },
  bannerErr: { backgroundColor: COLORS.errBg, borderColor: "rgba(248,113,113,0.35)" },
  bannerErrTxt: { color: "#fecaca", fontSize: 13 },
  bannerOk: { backgroundColor: COLORS.okBg, borderColor: "rgba(74,222,128,0.35)" },
  bannerOkTxt: { color: "#bbf7d0", fontSize: 13 },
  section: { gap: 8 },
  sectionLabel: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  hostCard: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    gap: 6,
  },
  hostCardActive: {
    borderColor: COLORS.accentBorder,
    backgroundColor: "rgba(110, 168, 254, 0.08)",
  },
  hostRowTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotOk: { backgroundColor: COLORS.ok },
  dotWarn: { backgroundColor: COLORS.warn },
  dotIdle: { backgroundColor: COLORS.textDim },
  hostName: { color: COLORS.text, fontSize: 15.5, fontWeight: "600", flex: 1 },
  activePill: {
    color: COLORS.accent,
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: COLORS.accentBg,
    overflow: "hidden",
  },
  hostUrl: { color: COLORS.textMuted, fontFamily: "monospace", fontSize: 12 },
  hostActions: { flexDirection: "row", gap: 8, marginTop: 4 },
  smallBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgElevated,
  },
  smallBtnTxt: { color: COLORS.textSoft, fontSize: 12, fontWeight: "600" },
  smallBtnDanger: { borderColor: "rgba(248,113,113,0.28)", backgroundColor: COLORS.errBg },
  smallBtnDangerTxt: { color: COLORS.err, fontSize: 12, fontWeight: "600" },
  formCard: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    gap: 8,
  },
  fieldLabel: { color: COLORS.textSoft, fontSize: 12, fontWeight: "600" },
  input: {
    height: 42,
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgInput,
    color: COLORS.text,
    fontSize: 14,
  },
  codeInput: { fontFamily: "monospace", fontSize: 16, letterSpacing: 1.5, fontWeight: "700" },
  scannerWrap: { flex: 1, backgroundColor: "#000" },
  scannerOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 18,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  scannerTitle: { color: "#fff", fontSize: 18, fontWeight: "700" },
  scannerBox: {
    width: 240,
    height: 240,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: COLORS.accent,
    backgroundColor: "transparent",
  },
  scannerSub: { color: "#cbd5e1", fontSize: 13, textAlign: "center", lineHeight: 18 },
  cancelScanBtn: {
    paddingHorizontal: 24,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: "rgba(15,18,26,0.9)",
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  cancelScanTxt: { color: "#fff", fontSize: 14, fontWeight: "600" },
});
