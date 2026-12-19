import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Keyboard,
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
import { duetApi, subscribeTerminalStream, type TerminalStreamHandle } from "./api";
import { useTheme } from "./theme";
import type { PairedHost, TerminalInfo } from "./types";

interface TerminalScreenProps {
  host: PairedHost;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  initialWorkspace?: string;
}

function cleanTerminalEscapes(raw: string): string {
  return raw
    // DCS / APC / PM / SOS strings
    .replace(/\x1b[P_^X][\s\S]*?(?:\x1b\\|\x07)/g, "")
    // OSC sequences (non-greedy, handles BEL or ST terminator)
    .replace(/\x1b\](?:[^\x07\x1b]|\x1b(?!\\))*(?:\x07|\x1b\\)/g, "")
    // Full ECMA-48 CSI sequences (including private ?, >, = params and intermediate bytes)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    // Charset designation & 2-byte ESC sequences
    .replace(/\x1b[()*+\-./][0-9A-Za-z]/g, "")
    .replace(/\x1b[=>78DEHMNOPVWXYZ\\^_c]/g, "")
    // Stray NUL / BEL
    .replace(/[\x00\x07]/g, "")
    .replace(/\r\n/g, "\n");
}

function applyTerminalChunk(prev: string, raw: string): string {
  const clean = cleanTerminalEscapes(raw);
  if (!clean) return prev;
  const lastNl = prev.lastIndexOf("\n");
  const lines: string[] = lastNl >= 0 ? [prev.slice(0, lastNl)] : [];
  let curLine = lastNl >= 0 ? prev.slice(lastNl + 1) : prev;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === "\n") {
      lines.push(curLine);
      curLine = "";
    } else if (ch === "\r") {
      curLine = "";
    } else if (ch === "\b" || ch === "\x7f") {
      if (curLine.length > 0) curLine = curLine.slice(0, -1);
    } else {
      curLine += ch;
    }
  }
  lines.push(curLine);
  const next = lines.join("\n");
  return next.length > 32_000 ? next.slice(-28_000) : next;
}

export function TerminalScreen({
  host,
  workspaces,
  workspaceDirs,
  initialWorkspace,
}: TerminalScreenProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [selectedWs, setSelectedWs] = useState(
    initialWorkspace && workspaces.includes(initialWorkspace)
      ? initialWorkspace
      : workspaces[0] || "home",
  );
  const [term, setTerm] = useState<TerminalInfo | null>(null);
  const [termWs, setTermWs] = useState<string>("");
  const [output, setOutput] = useState("");
  const [cmdInput, setCmdInput] = useState("");
  const [starting, setStarting] = useState(false);
  const [exited, setExited] = useState(false);
  const [streamState, setStreamState] = useState<"idle" | "connecting" | "connected" | "polling" | "reconnecting">("idle");
  const [errMsg, setErrMsg] = useState("");
  const [androidKbPad, setAndroidKbPad] = useState(0);

  const subRef = useRef<TerminalStreamHandle | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const wrapRef = useRef<React.ComponentRef<typeof View>>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subShow = Keyboard.addListener("keyboardDidShow", (e) => {
      const kbTop = e.endCoordinates?.screenY ?? 0;
      const kbH = e.endCoordinates?.height ?? 0;
      const measure = () => {
        wrapRef.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
          if (!h) return;
          const bottomEdge = y + h;
          let overlap = 0;
          if (kbTop > 0 && bottomEdge > kbTop + 2) {
            overlap = bottomEdge - kbTop;
          } else if (kbTop === 0 && kbH > 0) {
            const winH = Dimensions.get("window").height;
            if (h > winH - kbH + 40) overlap = kbH;
          }
          setAndroidKbPad(Math.max(0, Math.round(overlap)));
        });
      };
      measure();
      requestAnimationFrame(measure);
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
    });
    const subHide = Keyboard.addListener("keyboardDidHide", () => {
      setAndroidKbPad(0);
    });
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

  const pendingChunksRef = useRef("");
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushPendingChunks = useCallback(() => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const batch = pendingChunksRef.current;
    if (!batch) return;
    pendingChunksRef.current = "";
    setOutput((prev) => applyTerminalChunk(prev, batch));
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 24);
  }, []);

  const attachTerminal = useCallback(
    (info: TerminalInfo, wsName: string) => {
      subRef.current?.close();
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingChunksRef.current = "";
      setTerm(info);
      setTermWs(wsName);
      setExited(Boolean(info.exited));
      setErrMsg("");
      setOutput("");
      setStreamState("connecting");
      subRef.current = subscribeTerminalStream(host, info.id, {
        onChunk: (chunk) => {
          pendingChunksRef.current += chunk;
          if (pendingChunksRef.current.length >= 16_384) {
            flushPendingChunks();
          } else if (!flushTimerRef.current) {
            flushTimerRef.current = setTimeout(flushPendingChunks, 50);
          }
        },
        onExit: (code) => {
          flushPendingChunks();
          setExited(true);
          setStreamState("idle");
          setOutput((prev) => `${prev}${prev.endsWith("\n") || !prev ? "" : "\n"}[exited ${code}]\n`);
        },
        onStatus: (st) => {
          setStreamState(st);
          if (st === "connected" || st === "polling") {
            setErrMsg("");
          }
        },
        onError: (msg) => {
          setErrMsg(msg);
        },
      });
    },
    [host, flushPendingChunks],
  );

  // Reattach to an existing live shell on this host when returning to the Shell tool
  useEffect(() => {
    let cancelled = false;
    void duetApi
      .listTerminals(host)
      .then((list) => {
        if (cancelled || !Array.isArray(list)) return;
        const alive = list.filter((t) => !t.exited);
        if (alive.length === 0) return;
        const wantDir = selectedWs === "home" ? "." : workspaceDirs[selectedWs] || "";
        const match =
          (wantDir ? alive.find((t) => t.cwd === wantDir) : undefined) ?? alive[alive.length - 1];
        if (!match) return;
        const matchedWs =
          Object.entries(workspaceDirs).find(([, dir]) => dir === match.cwd)?.[0] ||
          (match.cwd === "." ? "home" : selectedWs);
        setSelectedWs(matchedWs);
        attachTerminal(match, matchedWs);
      })
      .catch(() => {
        // Older host without GET /api/terminals — user can tap Start Shell normally
      });
    return () => {
      cancelled = true;
      subRef.current?.close();
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingChunksRef.current = "";
    };
  }, [host]);

  const startTerminal = async (wsOverride?: string) => {
    const targetWs = wsOverride || selectedWs;
    setStarting(true);
    setExited(false);
    setErrMsg("");
    setOutput("");
    subRef.current?.close();
    try {
      const cwd = targetWs === "home" ? "." : workspaceDirs[targetWs] || ".";
      const info = await duetApi.createTerminal(host, cwd, 80, 24);
      attachTerminal(info, targetWs);
    } catch (err) {
      setTerm(null);
      setTermWs("");
      setStreamState("idle");
      setErrMsg(`Failed starting shell: ${err instanceof Error ? err.message : "error"}`);
    } finally {
      setStarting(false);
    }
  };

  const sendRaw = async (data: string) => {
    if (!term || exited) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await duetApi.terminalInput(host, term.id, data);
      setErrMsg("");
      subRef.current?.nudge();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed sending input";
      setErrMsg(msg);
      if (/NotFound|InvalidInput|not found/i.test(msg)) {
        setExited(true);
      }
    }
  };

  const sendCommand = async () => {
    if (!term || exited) return;
    const line = cmdInput;
    setCmdInput("");
    await sendRaw(`${line}\r`);
  };

  const killTerminal = async () => {
    if (!term) return;
    subRef.current?.close();
    const id = term.id;
    setTerm(null);
    setTermWs("");
    setOutput("");
    setExited(false);
    setStreamState("idle");
    setErrMsg("");
    await duetApi.deleteTerminal(host, id).catch(() => {});
  };

  const shellName = term?.shell ? term.shell.split("/").pop() || "shell" : "shell";
  const statusDotColor = exited
    ? theme.err
    : streamState === "connected" || streamState === "polling"
      ? theme.ok
      : theme.warn;
  const statusLabel = exited
    ? "Exited"
    : streamState === "connected"
      ? "Live"
      : streamState === "polling"
        ? "Sync"
        : streamState === "reconnecting"
          ? "Reconnecting…"
          : "Connecting…";
  const wsDiffers = Boolean(term && termWs && selectedWs !== termWs);

  return (
    <View
      ref={wrapRef}
      style={[
        styles.wrap,
        {
          backgroundColor: theme.bg,
          paddingBottom: Platform.OS === "android" ? androidKbPad : 0,
        },
      ]}
    >
      <KeyboardAvoidingView
        style={styles.wrap}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 48 : 0}
      >
        <View style={[styles.topRow, { borderBottomColor: theme.border }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.wsChips}
            keyboardShouldPersistTaps="handled"
          >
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
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSelectedWs(ws);
                  }}
                >
                  <Text style={[styles.wsTxt, { color: active ? theme.text : theme.textMuted }]}>
                    {ws === "home" ? "Home" : `/${ws}`}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          {term ? (
            <View style={{ flexDirection: "row", gap: 6 }}>
              {(exited || wsDiffers) && (
                <Pressable
                  style={[styles.actionBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                  onPress={() => void startTerminal(selectedWs)}
                  disabled={starting}
                >
                  {starting ? (
                    <ActivityIndicator size="small" color={theme.accentText} />
                  ) : (
                    <Text style={[styles.actionTxt, { color: theme.accentText }]}>
                      {exited ? "Restart" : `Open /${selectedWs === "home" ? "Home" : selectedWs}`}
                    </Text>
                  )}
                </Pressable>
              )}
              <Pressable
                style={[styles.actionBtn, { borderColor: theme.err, backgroundColor: theme.errBg }]}
                onPress={() => void killTerminal()}
              >
                <Text style={[styles.actionTxt, { color: theme.err }]}>Close</Text>
              </Pressable>
            </View>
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

        {term && (
          <View style={[styles.statusRow, { borderBottomColor: theme.border, backgroundColor: theme.bgCard }]}>
            <View style={[styles.statusDot, { backgroundColor: statusDotColor }]} />
            <Text style={[styles.statusTxt, { color: theme.textSoft }]}>
              {shellName} · {statusLabel}
            </Text>
            <Text style={[styles.statusCwd, { color: theme.textDim }]} numberOfLines={1}>
              {term.cwd}
            </Text>
          </View>
        )}

        {errMsg ? (
          <Pressable
            style={[styles.errBanner, { backgroundColor: theme.errBg, borderBottomColor: theme.err }]}
            onPress={() => setErrMsg("")}
          >
            <Text style={[styles.errTxt, { color: theme.err }]}>{errMsg}</Text>
          </Pressable>
        ) : null}

        <ScrollView
          ref={scrollRef}
          style={[styles.termView, { backgroundColor: theme.bgCode }]}
          contentContainerStyle={styles.termContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          {term ? (
            <Text style={[styles.termText, { color: theme.text }]}>
              {output || `$ ${term.cwd}\n`}
            </Text>
          ) : (
            <View style={styles.empty}>
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                Tap Start Shell to open a live PTY on {host.name}
              </Text>
              {selectedWs !== "home" && workspaceDirs[selectedWs] ? (
                <Text style={[styles.emptyDir, { color: theme.textDim }]} numberOfLines={1}>
                  {workspaceDirs[selectedWs]}
                </Text>
              ) : null}
            </View>
          )}
        </ScrollView>

        {term && !exited && (
          <View style={[styles.inputArea, { borderTopColor: theme.border, backgroundColor: theme.bgCard }]}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.quickKeys}
              keyboardShouldPersistTaps="always"
            >
              {[
                { label: "Ctrl+C", data: "\x03" },
                { label: "Ctrl+D", data: "\x04" },
                { label: "Tab", data: "\t" },
                { label: "Esc", data: "\x1b" },
                { label: "↑", data: "\x1b[A" },
                { label: "↓", data: "\x1b[B" },
                { label: "Clear", data: "clear\r", clearLocal: true },
              ].map((k) => (
                <Pressable
                  key={k.label}
                  style={[styles.qKey, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  onPress={() => {
                    if (k.clearLocal) setOutput("");
                    void sendRaw(k.data);
                  }}
                >
                  <Text style={[styles.qKeyTxt, { color: theme.textSoft }]}>{k.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <View style={styles.cmdRow}>
              <TextInput
                ref={inputRef}
                style={[
                  styles.cmdInput,
                  { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                ]}
                placeholder="Run command…"
                placeholderTextColor={theme.textDim}
                value={cmdInput}
                onChangeText={setCmdInput}
                onSubmitEditing={() => void sendCommand()}
                submitBehavior="submit"
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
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
    </View>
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
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusTxt: { fontSize: 11, fontWeight: "600" },
  statusCwd: { fontSize: 11, fontFamily: "monospace", flex: 1, textAlign: "right" },
  errBanner: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  errTxt: { fontSize: 12, fontFamily: "monospace" },
  termView: { flex: 1 },
  termContent: { padding: 12, flexGrow: 1 },
  termText: { fontFamily: "monospace", fontSize: 12.5, lineHeight: 18 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 6 },
  emptyTxt: { fontSize: 13, textAlign: "center" },
  emptyDir: { fontSize: 11.5, fontFamily: "monospace", textAlign: "center" },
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
