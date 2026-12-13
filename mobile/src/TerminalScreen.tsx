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
import { COLORS } from "./theme";
import type { PairedHost, TerminalInfo } from "./types";

interface TerminalScreenProps {
  host: PairedHost;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
}

// Strip ANSI escape sequences for crisp native monospace readability
function stripAnsi(raw: string): string {
  return raw
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "")
    .replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, "")
    .replace(/\r/g, "");
}

export function TerminalScreen({ host, workspaces, workspaceDirs }: TerminalScreenProps) {
  const [selectedWs, setSelectedWs] = useState(workspaces[0] || "home");
  const [term, setTerm] = useState<TerminalInfo | null>(null);
  const [output, setOutput] = useState("");
  const [cmdInput, setCmdInput] = useState("");
  const [starting, setStarting] = useState(false);
  const [exited, setExited] = useState(false);
  const unsubRef = useRef<(() => void) | null>(null);
  const scrollRef = useRef<ScrollView>(null);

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
          setOutput((prev) => `${prev}\n[process exited with code ${code}]\n`);
        },
      });
    } catch (err) {
      setOutput(`Failed to start desktop shell: ${err instanceof Error ? err.message : "error"}`);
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
      style={styles.wrap}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      {/* Top Controls */}
      <View style={styles.topRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.wsChips}>
          {workspaces.map((ws) => (
            <Pressable
              key={ws}
              style={[styles.wsChip, selectedWs === ws && styles.wsChipActive]}
              onPress={() => setSelectedWs(ws)}
            >
              <Text style={[styles.wsTxt, selectedWs === ws && styles.wsTxtActive]}>
                {ws === "home" ? "⌂ Home" : `/${ws}`}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        {term ? (
          <Pressable style={styles.killBtn} onPress={() => void killTerminal()}>
            <Text style={styles.killTxt}>Close</Text>
          </Pressable>
        ) : (
          <Pressable
            style={styles.startBtn}
            disabled={starting}
            onPress={() => void startTerminal()}
          >
            {starting ? (
              <ActivityIndicator size="small" color="#07101f" />
            ) : (
              <Text style={styles.startTxt}>Open Shell</Text>
            )}
          </Pressable>
        )}
      </View>

      {/* Terminal Output */}
      <ScrollView
        ref={scrollRef}
        style={styles.termBox}
        contentContainerStyle={styles.termContent}
      >
        {term ? (
          <Text selectable style={styles.termText}>
            {output || `Connected to ${host.name} (${term.shell})…`}
          </Text>
        ) : (
          <View style={styles.placeholder}>
            <Text style={styles.placeholderTitle}>Remote Desktop Terminal</Text>
            <Text style={styles.placeholderSub}>
              Pick a project above and tap Open Shell to attach a live PTY running on {host.name}.
            </Text>
          </View>
        )}
      </ScrollView>

      {/* Quick Control Keys + Command Input */}
      {term && !exited ? (
        <View style={styles.inputArea}>
          <View style={styles.quickKeys}>
            <Pressable style={styles.keyBtn} onPress={() => void sendRaw("\x03")}>
              <Text style={styles.keyTxt}>Ctrl+C</Text>
            </Pressable>
            <Pressable style={styles.keyBtn} onPress={() => void sendRaw("\t")}>
              <Text style={styles.keyTxt}>Tab</Text>
            </Pressable>
            <Pressable style={styles.keyBtn} onPress={() => void sendRaw("\x1b[A")}>
              <Text style={styles.keyTxt}>↑</Text>
            </Pressable>
            <Pressable style={styles.keyBtn} onPress={() => void sendRaw("\x1b[B")}>
              <Text style={styles.keyTxt}>↓</Text>
            </Pressable>
            <Pressable style={styles.keyBtn} onPress={() => setOutput("")}>
              <Text style={styles.keyTxt}>Clear</Text>
            </Pressable>
          </View>
          <View style={styles.cmdRow}>
            <TextInput
              style={styles.cmdInput}
              placeholder="Run command…"
              placeholderTextColor={COLORS.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="send"
              value={cmdInput}
              onChangeText={setCmdInput}
              onSubmitEditing={() => void sendCommand()}
            />
            <Pressable style={styles.runBtn} onPress={() => void sendCommand()}>
              <Text style={styles.runTxt}>↵</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: COLORS.bg },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  wsChips: { gap: 6 },
  wsChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
  },
  wsChipActive: { borderColor: COLORS.accentBorder, backgroundColor: COLORS.accentBg },
  wsTxt: { color: COLORS.textMuted, fontSize: 12, fontWeight: "600" },
  wsTxtActive: { color: COLORS.accent },
  startBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: COLORS.accent,
  },
  startTxt: { color: "#07101f", fontSize: 12.5, fontWeight: "700" },
  killBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: COLORS.errBg,
    borderWidth: 1,
    borderColor: "rgba(248,113,113,0.35)",
  },
  killTxt: { color: COLORS.err, fontSize: 12.5, fontWeight: "700" },
  termBox: { flex: 1, backgroundColor: "#07090e" },
  termContent: { padding: 12, paddingBottom: 24 },
  termText: {
    color: "#d1fae5",
    fontFamily: "monospace",
    fontSize: 12.5,
    lineHeight: 18,
  },
  placeholder: { alignItems: "center", paddingTop: 60, paddingHorizontal: 24, gap: 8 },
  placeholderTitle: { color: COLORS.text, fontSize: 16, fontWeight: "700" },
  placeholderSub: { color: COLORS.textMuted, fontSize: 13, textAlign: "center", lineHeight: 19 },
  inputArea: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    padding: 10,
    gap: 8,
  },
  quickKeys: { flexDirection: "row", gap: 6 },
  keyBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgElevated,
  },
  keyTxt: { color: COLORS.textSoft, fontFamily: "monospace", fontSize: 11.5, fontWeight: "600" },
  cmdRow: { flexDirection: "row", gap: 8 },
  cmdInput: {
    flex: 1,
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgInput,
    color: COLORS.text,
    fontFamily: "monospace",
    fontSize: 13.5,
  },
  runBtn: {
    width: 40,
    height: 40,
    borderRadius: 9,
    backgroundColor: COLORS.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  runTxt: { color: "#07101f", fontSize: 18, fontWeight: "800" },
});
