import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { duetApi } from "./api";
import { isInsecureSecretTransport } from "./hosts";
import { SECRET_BACKGROUND_GRACE_MS } from "./promptUtils";
import { MONO_FONT, useTheme } from "./theme";
import type { PairedHost, SecretListResponse } from "./types";

export function SecretsVaultPanel({ host }: { host: PairedHost }) {
  const { theme } = useTheme();
  const [data, setData] = useState<SecretListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [keyInput, setKeyInput] = useState("");
  const [valInput, setValInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [err, setErr] = useState("");
  const [confirmDelKey, setConfirmDelKey] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await duetApi.secretsList(host);
      setData(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load secrets vault");
    } finally {
      setLoading(false);
    }
  }, [host]);

  useEffect(() => {
    void load();
  }, [load]);

  // Clear unsaved secret value after a 60s background grace period (or unmount)
  // so switching to 1Password / password managers does not wipe the field.
  useEffect(() => {
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let backgroundedAt: number | null = null;

    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        if (graceTimer) {
          clearTimeout(graceTimer);
          graceTimer = null;
        }
        if (
          backgroundedAt !== null &&
          Date.now() - backgroundedAt >= SECRET_BACKGROUND_GRACE_MS
        ) {
          setValInput("");
        }
        backgroundedAt = null;
        return;
      }
      if (backgroundedAt === null) {
        backgroundedAt = Date.now();
      }
      if (!graceTimer) {
        graceTimer = setTimeout(() => {
          graceTimer = null;
          setValInput("");
        }, SECRET_BACKGROUND_GRACE_MS);
      }
    });
    return () => {
      sub.remove();
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      backgroundedAt = null;
      setValInput("");
    };
  }, []);

  const insecureRemoteHttp = isInsecureSecretTransport(host.activeUrl);

  const performSave = async (k: string, v: string) => {
    setSaving(true);
    setErr("");
    setStatusMsg("");
    try {
      const source = v.startsWith("op://") ? "one_password" : "stored";
      await duetApi.secretsUpsert(host, k, v, source);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setKeyInput("");
      setValInput("");
      setStatusMsg(`Saved secret ${k} (write-only 0600 vault)`);
      void load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save secret");
    } finally {
      setSaving(false);
    }
  };

  const handleSave = () => {
    const k = keyInput.trim();
    const v = valInput;
    if (!k || v.length === 0 || saving) return;
    if (insecureRemoteHttp && !v.startsWith("op://")) {
      Alert.alert(
        "Unencrypted HTTP Connection",
        `This host (${host.activeUrl}) uses an unencrypted HTTP connection. Sending secrets without HTTPS exposes them to interception.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Send Anyway",
            style: "destructive",
            onPress: () => void performSave(k, v),
          },
        ],
      );
      return;
    }
    void performSave(k, v);
  };

  const handleTest = async (key: string) => {
    setStatusMsg(`Testing ${key}…`);
    setErr("");
    try {
      const res = await duetApi.secretsTest(host, key);
      setStatusMsg(res?.resolved ? `✓ ${key}: ${res.detail || res.source}` : `✗ ${key}: ${res?.detail || "Unresolved"}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Test failed");
    }
  };

  const handleDelete = async (key: string) => {
    if (confirmDelKey !== key) {
      setConfirmDelKey(key);
      void Haptics.selectionAsync();
      return;
    }
    setConfirmDelKey("");
    try {
      await duetApi.secretsDelete(host, key);
      void Haptics.selectionAsync();
      setStatusMsg(`Removed ${key}`);
      void load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <Text style={[styles.secLabel, { color: theme.textMuted }]}>
        ADD OR ROTATE SECRET (WRITE-ONLY 0600 VAULT)
      </Text>
      {insecureRemoteHttp ? (
        <View style={[styles.card, { backgroundColor: theme.warnBg, borderColor: theme.warn, padding: 10 }]}>
          <Text style={[styles.hintTxt, { color: theme.warn, fontWeight: "700" }]}>
            Warning: {host.activeUrl} uses an unencrypted HTTP connection. Switch to HTTPS before sending raw secrets.
          </Text>
        </View>
      ) : null}
      <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12, gap: 8 }]}>
        <TextInput
          style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
          placeholder="KEY_NAME (e.g. OPENAI_API_KEY)"
          placeholderTextColor={theme.textDim}
          value={keyInput}
          onChangeText={setKeyInput}
          autoCapitalize="characters"
          autoCorrect={false}
        />
        <TextInput
          style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
          placeholder="Secret value or op://Vault/Item/field"
          placeholderTextColor={theme.textDim}
          value={valInput}
          onChangeText={setValInput}
          secureTextEntry={!valInput.startsWith("op://")}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          textContentType="none"
        />
        <Pressable
          style={[
            styles.saveBtn,
            { backgroundColor: keyInput.trim().length > 0 && valInput.length > 0 ? theme.accent : theme.bgElevated },
          ]}
          disabled={keyInput.trim().length === 0 || valInput.length === 0 || saving}
          onPress={() => handleSave()}
        >
          <Text
            style={[
              styles.saveBtnTxt,
              { color: keyInput.trim().length > 0 && valInput.length > 0 ? theme.accentText : theme.textMuted },
            ]}
          >
            {saving ? "Saving…" : "Save to Vault"}
          </Text>
        </Pressable>
        <Text style={[styles.hintTxt, { color: theme.textDim }]}>
          Values are never returned in plaintext.
          {data?.op_available ? " 1Password CLI (op://) detected on host." : ""}
        </Text>
      </View>

      {statusMsg ? <Text style={[styles.okTxt, { color: theme.ok }]}>{statusMsg}</Text> : null}
      {err ? <Text style={[styles.errTxt, { color: theme.err }]}>{err}</Text> : null}

      <Text style={[styles.secLabel, { color: theme.textMuted }]}>
        STORED SECRETS ({Array.isArray(data?.secrets) ? data.secrets.length : 0})
      </Text>
      {loading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : (
        <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
          {(Array.isArray(data?.secrets) ? data.secrets : []).length === 0 ? (
            <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
              No secrets stored in vault yet.
            </Text>
          ) : (
            (Array.isArray(data?.secrets) ? data.secrets : []).map((s, idx) => (
              <View
                key={s.key || idx}
                style={[
                  styles.row,
                  idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                ]}
              >
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={[styles.keyTxt, { color: theme.text }]} numberOfLines={1}>
                    {s.key}
                  </Text>
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={1}>
                    {s.source === "one_password"
                      ? `1Password · ${s.op_ref || "op://"}`
                      : s.has_value
                        ? "Stored (0600 masked)"
                        : "Empty"}
                  </Text>
                </View>
                <Pressable
                  hitSlop={8}
                  style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  onPress={() => void handleTest(s.key)}
                >
                  <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Test</Text>
                </Pressable>
                <Pressable
                  hitSlop={8}
                  style={[
                    styles.smallBtn,
                    {
                      borderColor: theme.err,
                      backgroundColor: confirmDelKey === s.key ? theme.err : "transparent",
                    },
                  ]}
                  onPress={() => void handleDelete(s.key)}
                >
                  <Text style={[styles.smallTxt, { color: confirmDelKey === s.key ? "#fff" : theme.err }]}>
                    {confirmDelKey === s.key ? "Confirm" : "Del"}
                  </Text>
                </Pressable>
              </View>
            ))
          )}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 14, paddingBottom: 32, gap: 10 },
  center: { paddingVertical: 32, alignItems: "center" },
  secLabel: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.7, marginTop: 4 },
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  input: {
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 12.5,
    fontFamily: MONO_FONT,
  },
  saveBtn: { height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  saveBtnTxt: { fontSize: 13, fontWeight: "700" },
  hintTxt: { fontSize: 11 },
  okTxt: { fontSize: 12, fontWeight: "600" },
  errTxt: { fontSize: 12 },
  emptyTxt: { padding: 14, fontSize: 12.5 },
  row: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 12, paddingVertical: 10 },
  keyTxt: { fontSize: 12.8, fontWeight: "700", fontFamily: MONO_FONT },
  smallBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    minHeight: 34,
    justifyContent: "center",
    borderRadius: 7,
    borderWidth: 1,
  },
  smallTxt: { fontSize: 11.5, fontWeight: "600" },
});
