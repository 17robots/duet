import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { duetApi } from "./api";
import { isRfc1918LanUrl } from "./hosts";
import { useTheme } from "./theme";
import type { GuestMessageItem, GuestShareItem, PairedHost } from "./types";
import { contrastOnFill, SheetHeader } from "./ui";

const SAFE_GUEST_PATH_RE = /^\/(?:\?|#)guest=[A-Za-z0-9._-]+$/;

function buildGuestShareUrl(activeUrl: string, token: string, urlPath?: string): string {
  const base = activeUrl.replace(/\/+$/, "");
  const cleanPath = (urlPath || "").trim();
  if (cleanPath && SAFE_GUEST_PATH_RE.test(cleanPath)) {
    return `${base}${cleanPath}`;
  }
  return `${base}/?guest=${encodeURIComponent(token)}`;
}

function maskGuestShareUrl(fullUrl: string): string {
  return fullUrl.replace(/((?:\?|#)guest=)([A-Za-z0-9._%-]+)/, (_m, prefix: string, tok: string) => {
    const tail = tok.length > 6 ? tok.slice(-4) : "";
    return `${prefix}••••••${tail}`;
  });
}

interface GuestShareModalProps {
  visible: boolean;
  host: PairedHost;
  runId: string;
  runTitle: string;
  onClose: () => void;
}

export function GuestShareModal({
  visible,
  host,
  runId,
  runTitle,
  onClose,
}: GuestShareModalProps) {
  const { theme } = useTheme();
  const [loading, setLoading] = useState(false);
  const [shares, setShares] = useState<GuestShareItem[]>([]);
  const [pendingMsgs, setPendingMsgs] = useState<GuestMessageItem[]>([]);
  const [label, setLabel] = useState("");
  const [allowMessages, setAllowMessages] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createdUrl, setCreatedUrl] = useState("");
  const [feedback, setFeedback] = useState("");
  const [err, setErr] = useState("");
  const [decidingIds, setDecidingIds] = useState<Record<number, boolean>>({});
  const mountedRef = useRef(true);
  const decidingIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!runId) return;
    setLoading(true);
    setErr("");
    try {
      const res = await duetApi.guestSharesList(host, runId);
      if (!mountedRef.current) return;
      setShares(res.shares ?? []);
      setPendingMsgs((res.pending_messages ?? []).filter((m) => m.status === "pending"));
    } catch (e) {
      if (mountedRef.current) {
        setErr(e instanceof Error ? e.message : "Could not load guest shares");
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [host, runId]);

  useEffect(() => {
    if (visible) {
      setFeedback("");
      setCreatedUrl("");
      void load();
    }
  }, [visible, load]);

  const isCleartextHttp = !/^https:\/\//i.test(host.activeUrl.trim());
  const isLanIp = isRfc1918LanUrl(host.activeUrl);

  const doCreate = async () => {
    if (creating) return;
    setCreating(true);
    setErr("");
    setCreatedUrl("");
    try {
      const res = await duetApi.guestShareCreate(host, runId, label.trim() || "Guest link", allowMessages);
      if (!mountedRef.current) return;
      if (res.ok && (res.url_path || res.token)) {
        if (res.url_path && !SAFE_GUEST_PATH_RE.test(res.url_path.trim())) {
          setErr("Server returned an unexpected guest share URL path.");
          return;
        }
        const fullUrl = buildGuestShareUrl(host.activeUrl, res.token || "", res.url_path);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setLabel("");
        setCreatedUrl(fullUrl);
        setFeedback(
          isCleartextHttp
            ? "Share link created (warning: cleartext HTTP — unencrypted). Use Copy or Share below."
            : isLanIp
              ? "Share link created (LAN IP — local network only). Use Copy or Share below."
              : "Share link created. Tap Copy or Share below.",
        );
        void load();
      }
    } catch (e) {
      if (mountedRef.current) setErr(e instanceof Error ? e.message : "Create failed");
    } finally {
      if (mountedRef.current) setCreating(false);
    }
  };

  const handleCreate = () => {
    if (creating) return;
    if (isCleartextHttp) {
      Alert.alert(
        "Unencrypted HTTP Guest Link",
        `This host is currently using cleartext HTTP (${host.activeUrl}). Sharing a guest link over HTTP exposes the guest token and thread contents to anyone on the network.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Create Anyway", style: "destructive", onPress: () => void doCreate() },
        ],
      );
      return;
    }
    void doCreate();
  };

  const doCopyUrl = async (fullUrl: string) => {
    await Clipboard.setStringAsync(fullUrl);
    void Haptics.selectionAsync();
    setFeedback(
      isCleartextHttp
        ? "Copied cleartext HTTP share URL to clipboard (unencrypted — contains bearer token; clear clipboard after pasting)."
        : "Copied share URL to clipboard (contains bearer token — clear clipboard after pasting).",
    );
  };

  const doShareUrl = async (fullUrl: string) => {
    try {
      await Share.share(Platform.OS === "ios" ? { url: fullUrl } : { message: fullUrl });
    } catch {
      // user cancelled or share unavailable
    }
  };

  const handleCopyUrl = (fullUrl: string) => {
    if (isCleartextHttp) {
      Alert.alert(
        "Cleartext HTTP Link",
        "This link uses unencrypted HTTP and contains a guest access token. Copying it also exposes the token on the system clipboard.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Copy Anyway", style: "destructive", onPress: () => void doCopyUrl(fullUrl) },
        ],
      );
      return;
    }
    Alert.alert(
      "Copy Guest Share Link?",
      "This link contains a bearer access token. Copying places it on the system clipboard where other apps may read it.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Copy Link", onPress: () => void doCopyUrl(fullUrl) },
      ],
    );
  };

  const handleShareUrl = (fullUrl: string) => {
    if (isCleartextHttp) {
      Alert.alert(
        "Cleartext HTTP Link",
        "This link uses unencrypted HTTP. Switch to an HTTPS endpoint before sharing over untrusted networks.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Share Anyway", style: "destructive", onPress: () => void doShareUrl(fullUrl) },
        ],
      );
      return;
    }
    void doShareUrl(fullUrl);
  };

  const handleCopy = (token: string) => {
    const fullUrl = buildGuestShareUrl(host.activeUrl, token);
    handleCopyUrl(fullUrl);
  };

  const doRevoke = async (token: string) => {
    try {
      await duetApi.guestShareRevoke(host, token);
      if (!mountedRef.current) return;
      void Haptics.selectionAsync();
      setFeedback("Share revoked.");
      void load();
    } catch (e) {
      if (mountedRef.current) setErr(e instanceof Error ? e.message : "Revoke failed");
    }
  };

  const handleRevoke = (token: string, shareLabel?: string) => {
    Alert.alert(
      "Revoke Guest Share?",
      `Revoking "${shareLabel || "Guest Link"}" will immediately cut off access for anyone using this link.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Revoke", style: "destructive", onPress: () => void doRevoke(token) },
      ],
    );
  };

  const handleDecide = async (mid: number, approve: boolean) => {
    if (decidingIdsRef.current.has(mid)) return;
    decidingIdsRef.current.add(mid);
    setDecidingIds((prev) => ({ ...prev, [mid]: true }));
    setErr("");
    setFeedback("");
    try {
      const res = await duetApi.guestMessageDecide(host, mid, approve);
      if (!mountedRef.current) return;
      if (res && res.ok) {
        void Haptics.selectionAsync();
        setFeedback(approve ? "Guest message approved." : "Guest message denied.");
      } else {
        setErr("This guest message was already decided or expired.");
      }
      void load();
    } catch (e) {
      if (mountedRef.current) {
        setErr(e instanceof Error ? e.message : "Action failed");
      }
    } finally {
      decidingIdsRef.current.delete(mid);
      if (mountedRef.current) {
        setDecidingIds((prev) => {
          if (!prev[mid]) return prev;
          const next = { ...prev };
          delete next[mid];
          return next;
        });
      }
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      onRequestClose={onClose}
    >
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
        <KeyboardAvoidingView
          style={styles.safe}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
        <SheetHeader title="Guest Share" subtitle={runTitle} onClose={onClose} style={{ paddingVertical: 11 }} />

        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {isCleartextHttp || isLanIp ? (
            <View
              style={[
                styles.card,
                { backgroundColor: theme.warnBg, borderColor: theme.warn, padding: 10 },
              ]}
            >
              <Text style={[styles.hintTxt, { color: theme.warn, fontWeight: "700" }]}>
                {isCleartextHttp && isLanIp
                  ? `Cleartext HTTP on LAN (${host.activeUrl}): unencrypted and only reachable on your local network.`
                  : isCleartextHttp
                    ? `Cleartext HTTP warning: this host uses ${host.activeUrl}. Guest links created here will transmit the share token without TLS encryption.`
                    : `LAN IP notice (${host.activeUrl}): guests outside your local Wi-Fi will not be able to reach this link.`}
              </Text>
            </View>
          ) : null}
          {feedback ? <Text style={[styles.okTxt, { color: theme.ok }]}>{feedback}</Text> : null}
          {err ? <Text style={[styles.errTxt, { color: theme.err }]}>{err}</Text> : null}

          <Text style={[styles.secLabel, { color: theme.textMuted }]}>CREATE SHARE LINK</Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12, gap: 10 }]}>
            <TextInput
              style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
              placeholder="Label (e.g. Review with Alex)"
              placeholderTextColor={theme.textDim}
              value={label}
              onChangeText={setLabel}
            />
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>Allow Guest Suggestions</Text>
                <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                  Guest messages queue for your approval before steering
                </Text>
              </View>
              <Switch
                value={allowMessages}
                onValueChange={setAllowMessages}
                trackColor={{ false: theme.bgElevated, true: theme.accent }}
                thumbColor={theme.bgCard}
              />
            </View>
            <Pressable
              style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              disabled={creating}
              onPress={() => handleCreate()}
            >
              <Text style={[styles.primaryTxt, { color: theme.accentText }]}>
                {creating ? "Creating…" : "Create Share Link"}
              </Text>
            </Pressable>
            {createdUrl ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4 }}>
                <Text style={[styles.hintTxt, { color: theme.textSoft, flex: 1 }]} numberOfLines={1}>
                  {maskGuestShareUrl(createdUrl)}
                </Text>
                <Pressable
                  hitSlop={8}
                  style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  onPress={() => handleCopyUrl(createdUrl)}
                >
                  <Text style={[styles.smallTxt, { color: theme.text }]}>Copy</Text>
                </Pressable>
                <Pressable
                  hitSlop={8}
                  style={[styles.smallBtn, { borderColor: theme.accent, backgroundColor: theme.accentBg }]}
                  onPress={() => handleShareUrl(createdUrl)}
                >
                  <Text style={[styles.smallTxt, { color: theme.accent }]}>Share</Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          {pendingMsgs.length > 0 && (
            <>
              <Text style={[styles.secLabel, { color: theme.warn }]}>
                PENDING GUEST MESSAGES ({pendingMsgs.length})
              </Text>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.warn }]}>
                {pendingMsgs.map((m, idx) => (
                  <View
                    key={m.id}
                    style={[
                      styles.msgRow,
                      idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    ]}
                  >
                    <Text style={[styles.rowTitle, { color: theme.text }]}>{m.guest_name || "Guest"}</Text>
                    <Text style={[styles.msgBody, { color: theme.textSoft }]}>{m.text}</Text>
                    <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                      <Pressable
                        disabled={Boolean(decidingIds[m.id])}
                        style={[
                          styles.smallBtn,
                          {
                            backgroundColor: theme.ok,
                            borderColor: theme.ok,
                            opacity: decidingIds[m.id] ? 0.55 : 1,
                          },
                        ]}
                        onPress={() => void handleDecide(m.id, true)}
                      >
                        <Text style={[styles.smallTxt, { color: contrastOnFill(theme.ok) }]}>
                          {decidingIds[m.id] ? "Working…" : "Approve & Send"}
                        </Text>
                      </Pressable>
                      <Pressable
                        disabled={Boolean(decidingIds[m.id])}
                        style={[
                          styles.smallBtn,
                          { borderColor: theme.err, opacity: decidingIds[m.id] ? 0.55 : 1 },
                        ]}
                        onPress={() => void handleDecide(m.id, false)}
                      >
                        <Text style={[styles.smallTxt, { color: theme.err }]}>Deny</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            </>
          )}

          <Text style={[styles.secLabel, { color: theme.textMuted }]}>
            ACTIVE LINKS ({shares.length})
          </Text>
          {loading ? (
            <ActivityIndicator color={theme.accent} style={{ marginTop: 16 }} />
          ) : (
            <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
              {shares.length === 0 ? (
                <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                  No active share links for this thread.
                </Text>
              ) : (
                shares.map((s, idx) => (
                  <View
                    key={`${idx}-${s.created_at ?? 0}-${(s.token || "").slice(0, 8)}`}
                    style={[
                      styles.shareRow,
                      idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    ]}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                        {s.label || "Guest Link"}
                      </Text>
                      <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                        {s.allow_messages ? "Interactive (moderated)" : "Read-only"}
                      </Text>
                    </View>
                    <Pressable
                      hitSlop={8}
                      style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                      onPress={() => handleCopy(s.token)}
                    >
                      <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Copy</Text>
                    </Pressable>
                    <Pressable
                      hitSlop={8}
                      style={[styles.smallBtn, { borderColor: theme.err }]}
                      onPress={() => handleRevoke(s.token, s.label)}
                    >
                      <Text style={[styles.smallTxt, { color: theme.err }]}>Revoke</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </View>
          )}
        </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { padding: 14, paddingBottom: 32, gap: 10 },
  secLabel: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.7, marginTop: 4 },
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  input: {
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 13,
  },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  rowTitle: { fontSize: 13, fontWeight: "600" },
  hintTxt: { fontSize: 11.5 },
  primaryBtn: { height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  primaryTxt: { fontSize: 13, fontWeight: "700" },
  shareRow: { flexDirection: "row", alignItems: "center", gap: 7, padding: 12 },
  msgRow: { padding: 12, gap: 4 },
  msgBody: { fontSize: 12.5 },
  smallBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    minHeight: 34,
    justifyContent: "center",
    borderRadius: 7,
    borderWidth: 1,
  },
  smallTxt: { fontSize: 11.5, fontWeight: "600" },
  emptyTxt: { padding: 14, fontSize: 12.5 },
  okTxt: { fontSize: 12, fontWeight: "600" },
  errTxt: { fontSize: 12 },
});
