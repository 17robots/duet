import * as Haptics from "expo-haptics";
import React, { useEffect, useRef, useState } from "react";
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
import { duetApi, subscribeTerminalStream } from "./api";
import { useTheme } from "./theme";
import type { PairedHost, TerminalInfo } from "./types";

interface TerminalScreenProps {
  host: PairedHost;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
}

function stripAnsi(raw: string): string {
  return raw
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "")
    .replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, "")
    .replace(/\r/g, "");
}

export function TerminalScreen({ host, workspaces, workspaceDirs }: TerminalScreenProps) {
  const { theme } = useTheme();
  const [selectedWs, setSelectedWs] = useState(workspaces[0] || "home");
  const [term, setTerm] = useState<TerminalInfo | null>(null);
  const [output, setOutput] = useState("");
  const [cmdInput, setCmdInput] = useState("");
  const [starting, setStarting] = useState(false);
  const [exited, setExited] = useState(false);
  const unsubRef = useRef<(() => void) | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    return () => {
      unsubRef.current?.();
    };
  }, []);

  const startTerminal = async () => {
    setStarting(true);
    setExited(false);
    setOutput("");
    unsubRef.current?.();
    try {
      const cwd = selectedWs === "home" ? "." : workspaceDirs[selectedWs] || ".";
      const info = await duetApi.createTerminal(host, cwd);
      setTerm(info);
      unsubRef.current = subscribeTerminalStream(host, info.id, {
        onChunk: (chunk) => {
          setOutput((prev) => {
            const next = prev + stripAnsi(chunk);
            return next.length > 32_000 ? next.slice(-28_000) : next;
          });
          setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 30);
        },
        onExit: (code) => {
          setExited(true);
          setOutput((prev) => `${prev}\n[exited ${code}]\n`);
        },
      });
    } catch (err) {
      setOutput(`Failed starting shell: ${err instanceof Error ? err.message : "error"}`);
    } finally {
      setStarting(false);
    }
  };

  const sendRaw = async (data: string) => {
    if (!term) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    await duetApi.terminalInput(host, term.id, data).catch(() => {});
  };

  const sendCommand = async () => {
    if (!term) return;
    const line = cmdInput;
    setCmdInput("");
    await sendRaw(`${line}\r`);
  };

  const killTerminal = async () => {
    if (!term) return;
    unsubRef.current?.();
    await duetApi.deleteTerminal(host, term.id).catch(() => {});
    setTerm(null);
    setOutput("");
    setExited(false);
  };

  return (
    <KeyboardAvoidingView
      style={[styles.wrap, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View style={[styles.topRow, { borderBottomColor: theme.border }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.wsChips}>
          {workspaces.map((ws) => {
            const active = selectedWs === ws;
            return (
              <Pressable
                key={ws}
                style={[
                  styles.wsChip,
                  { borderColor: active ? theme.borderStrong : theme.border },
                  active && { backgroundColor: theme.bgElevated },
                ]}
                onPress={() => setSelectedWs(ws)}
              >
                <Text style={[styles.wsTxt, { color: active ? theme.text : theme.textMuted }]}>
                  {ws === "home" ? "Home" : `/${ws}`}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {term ? (
          <Pressable
            style={[styles.actionBtn, { borderColor: theme.err, backgroundColor: theme.errBg }]}
            onPress={() => void killTerminal()}
          >
            <Text style={[styles.actionTxt, { color: theme.err }]}>Close</Text>
          </Pressable>
        ) : (
          <Pressable
            style={[styles.actionBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
            onPress={() => void startTerminal()}
            disabled={starting}
          >
            {starting ? (
              <ActivityIndicator size="small" color={theme.accentText} />
            ) : (
              <Text style={[styles.actionTxt, { color: theme.accentText }]}>Start Shell</Text>
            )}
          </Pressable>
        )}
      </View>

      <ScrollView
        ref={scrollRef}
        style={[styles.termView, { backgroundColor: theme.bgCode }]}
        contentContainerStyle={styles.termContent}
      >
        {term ? (
          <Text selectable style={[styles.termText, { color: theme.text }]}>
            {output || `$ ${term.cwd}\n`}
          </Text>
        ) : (
          <View style={styles.empty}>
            <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
              Tap Start Shell to open a live PTY on {host.name}
            </Text>
          </View>
        )}
      </ScrollView>

      {term && !exited && (
        <View style={[styles.inputArea, { borderTopColor: theme.border, backgroundColor: theme.bgCard }]}>
          <View style={styles.quickKeys}>
            {[
              { label: "Ctrl+C", data: "\x03" },
              { label: "Tab", data: "\t" },
              { label: "↑", data: "\x1b[A" },
              { label: "↓", data: "\x1b[B" },
              { label: "Clear", data: "clear\r" },
            ].map((k) => (
              <Pressable
                key={k.label}
                style={[styles.qKey, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                onPress={() => void sendRaw(k.data)}
              >
                <Text style={[styles.qKeyTxt, { color: theme.textSoft }]}>{k.label}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.cmdRow}>
            <TextInput
              style={[
                styles.cmdInput,
                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
              ]}
              placeholder="Run command…"
              placeholderTextColor={theme.textDim}
              value={cmdInput}
              onChangeText={setCmdInput}
              onSubmitEditing={() => void sendCommand()}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="send"
            />
            <Pressable
              style={[styles.runBtn, { backgroundColor: theme.accent }]}
              onPress={() => void sendCommand()}
            >
              <Text style={[styles.runBtnTxt, { color: theme.accentText }]}>↵</Text>
            </Pressable>
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  wsChips: { gap: 6 },
  wsChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  wsTxt: { fontSize: 12, fontWeight: "500" },
  actionBtn: {
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  actionTxt: { fontSize: 12, fontWeight: "600" },
  termView: { flex: 1 },
  termContent: { padding: 12, flexGrow: 1 },
  termText: { fontFamily: "monospace", fontSize: 12.5, lineHeight: 18 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28 },
  emptyTxt: { fontSize: 13, textAlign: "center" },
  inputArea: { padding: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  quickKeys: { flexDirection: "row", gap: 6 },
  qKey: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 7, borderWidth: 1 },
  qKeyTxt: { fontSize: 11.5, fontFamily: "monospace", fontWeight: "500" },
  cmdRow: { flexDirection: "row", gap: 8 },
  cmdInput: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 11,
    fontFamily: "monospace",
    fontSize: 13,
  },
  runBtn: {
    width: 42,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  runBtnTxt: { fontSize: 16, fontWeight: "700" },
});
