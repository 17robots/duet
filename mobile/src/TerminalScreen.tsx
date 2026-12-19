import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  type AppStateStatus,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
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
import { duetApi, subscribeTerminalStream, type TerminalStreamHandle } from "./api";
import { useTheme } from "./theme";
import type { PairedHost, TerminalInfo } from "./types";

interface TerminalScreenProps {
  host: PairedHost;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  initialWorkspace?: string;
}

const MAX_TERMINAL_LINES = 600;

/** Linear-time O(N) terminal escape sequence stripper (no backtracking regexes). */
function cleanTerminalEscapes(raw: string): string {
  const n = raw.length;
  if (n === 0) return "";
  let out = "";
  let i = 0;

  while (i < n) {
    const code = raw.charCodeAt(i);
    if (code === 0x00 || code === 0x07) {
      i += 1;
      continue;
    }
    if (code === 0x0d && i + 1 < n && raw.charCodeAt(i + 1) === 0x0a) {
      out += "\n";
      i += 2;
      continue;
    }
    if (code !== 0x1b) {
      out += raw[i];
      i += 1;
      continue;
    }

    // ESC sequence starting at i
    if (i + 1 >= n) {
      i += 1;
      break;
    }
    const next = raw[i + 1];

    // CSI: ESC [ ... final byte 0x40..0x7E (@-~)
    if (next === "[") {
      let j = i + 2;
      while (j < n) {
        const c = raw.charCodeAt(j);
        if (c >= 0x40 && c <= 0x7e) {
          j += 1;
          break;
        }
        j += 1;
      }
      i = j;
      continue;
    }

    // OSC (ESC ]) or DCS/APC/PM/SOS (ESC P, _, ^, X): terminated by BEL (0x07) or ST (ESC \)
    if (next === "]" || next === "P" || next === "_" || next === "^" || next === "X") {
      let j = i + 2;
      let terminated = false;
      while (j < n) {
        const c = raw.charCodeAt(j);
        if (c === 0x07) {
          j += 1;
          terminated = true;
          break;
        }
        if (c === 0x1b && j + 1 < n && raw.charCodeAt(j + 1) === 0x5c) {
          j += 2;
          terminated = true;
          break;
        }
        j += 1;
      }
      i = terminated ? j : n;
      continue;
    }

    // Charset designation: ESC ( ) * + - . / followed by 1 byte
    if ("()*+-./".includes(next)) {
      i = Math.min(n, i + 3);
      continue;
    }

    // 2-byte ESC sequences
    if ("=>78DEHMNOPVWXYZ\\^_c".includes(next)) {
      i += 2;
      continue;
    }

    // Unknown ESC — drop the ESC byte itself
    i += 1;
  }

  return out;
}

function applyTerminalChunkLines(prevLines: string[], raw: string): string[] {
  const clean = cleanTerminalEscapes(raw);
  if (!clean) return prevLines;

  const lines = prevLines.length > 0 ? prevLines.slice(0, -1) : [];
  let curLine = prevLines.length > 0 ? prevLines[prevLines.length - 1] : "";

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
  if (lines.length > MAX_TERMINAL_LINES) {
    return lines.slice(-MAX_TERMINAL_LINES);
  }
  return lines;
}

export function TerminalScreen({
  host,
  workspaces,
  workspaceDirs,
  initialWorkspace,
}: TerminalScreenProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: winHeight } = useWindowDimensions();
  const winHeightRef = useRef(winHeight);
  winHeightRef.current = winHeight;

  const [selectedWs, setSelectedWs] = useState(
    initialWorkspace && workspaces.includes(initialWorkspace)
      ? initialWorkspace
      : workspaces[0] || "home",
  );
  const [term, setTerm] = useState<TerminalInfo | null>(null);
  const [termWs, setTermWs] = useState<string>("");
  const [outputLines, setOutputLines] = useState<string[]>([]);
  const [cmdInput, setCmdInput] = useState("");
  const [starting, setStarting] = useState(false);
  const [exited, setExited] = useState(false);
  const [streamState, setStreamState] = useState<
    "idle" | "connecting" | "connected" | "polling" | "reconnecting"
  >("idle");
  const [errMsg, setErrMsg] = useState("");
  const [androidKbPad, setAndroidKbPad] = useState(0);
  const [appState, setAppState] = useState<AppStateStatus>(
    () => (AppState.currentState as AppStateStatus) || "active",
  );

  const subRef = useRef<TerminalStreamHandle | null>(null);
  const listRef = useRef<FlatList<string>>(null);
  const wrapRef = useRef<React.ComponentRef<typeof View>>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const mountedRef = useRef(true);
  const startSeqRef = useRef(0);
  const pendingChunksRef = useRef("");
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const termRef = useRef<TerminalInfo | null>(null);
  termRef.current = term;
  const termWsRef = useRef("");
  termWsRef.current = termWs;
  const exitedRef = useRef(false);
  exitedRef.current = exited;
  const selectedWsRef = useRef(selectedWs);
  selectedWsRef.current = selectedWs;
  const workspaceDirsRef = useRef(workspaceDirs);
  workspaceDirsRef.current = workspaceDirs;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      subRef.current?.close();
      subRef.current = null;
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
      pendingChunksRef.current = "";
    };
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      setAppState(next);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subShow = Keyboard.addListener("keyboardDidShow", (e) => {
      const kbTop = e.endCoordinates?.screenY ?? 0;
      const kbH = e.endCoordinates?.height ?? 0;
      const measure = () => {
        wrapRef.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
          if (!h || !mountedRef.current) return;
          const bottomEdge = y + h;
          let overlap = 0;
          if (kbTop > 0 && bottomEdge > kbTop + 2) {
            overlap = bottomEdge - kbTop;
          } else if (kbTop === 0 && kbH > 0) {
            const winH = winHeightRef.current;
            if (h > winH - kbH + 40) overlap = kbH;
          }
          setAndroidKbPad(Math.max(0, Math.round(overlap)));
        });
      };
      measure();
      requestAnimationFrame(measure);
      requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: false }));
    });
    const subHide = Keyboard.addListener("keyboardDidHide", () => {
      setAndroidKbPad(0);
    });
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

  const scheduleScrollBottom = useCallback(() => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      if (mountedRef.current) {
        listRef.current?.scrollToEnd({ animated: false });
      }
    }, 24);
  }, []);

  const flushPendingChunks = useCallback(() => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const batch = pendingChunksRef.current;
    if (!batch || !mountedRef.current) return;
    pendingChunksRef.current = "";
    setOutputLines((prev) => applyTerminalChunkLines(prev, batch));
    scheduleScrollBottom();
  }, [scheduleScrollBottom]);

  const openStreamForTerminal = useCallback(
    (info: TerminalInfo, resetOutput: boolean) => {
      subRef.current?.close();
      subRef.current = null;
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingChunksRef.current = "";
      if (!mountedRef.current) return;
      if (resetOutput) setOutputLines([]);
      if (AppState.currentState !== "active") {
        setStreamState("idle");
        return;
      }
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
          if (!mountedRef.current) return;
          setExited(true);
          setStreamState("idle");
          setOutputLines((prev) => [...prev, `[exited ${code}]`].slice(-MAX_TERMINAL_LINES));
          scheduleScrollBottom();
        },
        onStatus: (st) => {
          if (!mountedRef.current) return;
          setStreamState(st);
          if (st === "connected" || st === "polling") {
            setErrMsg("");
          }
        },
        onError: (msg) => {
          if (mountedRef.current) setErrMsg(msg);
        },
      });
    },
    [host, flushPendingChunks, scheduleScrollBottom],
  );

  const attachTerminal = useCallback(
    (info: TerminalInfo, wsName: string) => {
      setTerm(info);
      setTermWs(wsName);
      setExited(Boolean(info.exited));
      setErrMsg("");
      openStreamForTerminal(info, true);
    },
    [openStreamForTerminal],
  );

  // Suspend terminal streaming while app is backgrounded; reattach cleanly when active again
  useEffect(() => {
    if (appState !== "active") {
      subRef.current?.close();
      subRef.current = null;
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (termRef.current && !exitedRef.current) {
        setStreamState("idle");
      }
      return;
    }
    if (termRef.current && !exitedRef.current && !subRef.current) {
      openStreamForTerminal(termRef.current, true);
    }
  }, [appState, openStreamForTerminal]);

  // Reattach to an existing live shell on this host when returning to the Shell tool
  useEffect(() => {
    let cancelled = false;
    const seq = ++startSeqRef.current;
    void duetApi
      .listTerminals(host)
      .then((list) => {
        if (cancelled || !mountedRef.current || startSeqRef.current !== seq || !Array.isArray(list)) return;
        const alive = list.filter((t) => !t.exited);
        if (alive.length === 0) return;
        const wantDir =
          selectedWsRef.current === "home" ? "." : workspaceDirsRef.current[selectedWsRef.current] || "";
        const match =
          (wantDir ? alive.find((t) => t.cwd === wantDir) : undefined) ?? alive[alive.length - 1];
        if (!match) return;
        const matchedWs =
          Object.entries(workspaceDirsRef.current).find(([, dir]) => dir === match.cwd)?.[0] ||
          (match.cwd === "." ? "home" : selectedWsRef.current);
        setSelectedWs(matchedWs);
        attachTerminal(match, matchedWs);
      })
      .catch(() => {
        // Older host without GET /api/terminals — user can tap Start Shell normally
      });
    return () => {
      cancelled = true;
      subRef.current?.close();
      subRef.current = null;
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
      pendingChunksRef.current = "";
    };
  }, [host, attachTerminal]);

  const startTerminal = async (wsOverride?: string) => {
    const targetWs = wsOverride || selectedWs;
    const seq = ++startSeqRef.current;
    setStarting(true);
    setExited(false);
    setErrMsg("");
    setOutputLines([]);
    subRef.current?.close();
    subRef.current = null;
    try {
      const cwd = targetWs === "home" ? "." : workspaceDirs[targetWs] || ".";
      const info = await duetApi.createTerminal(host, cwd, 80, 24);
      if (!mountedRef.current || startSeqRef.current !== seq) {
        void duetApi.deleteTerminal(host, info.id).catch(() => {});
        return;
      }
      attachTerminal(info, targetWs);
    } catch (err) {
      if (!mountedRef.current || startSeqRef.current !== seq) return;
      setTerm(null);
      setTermWs("");
      setStreamState("idle");
      setErrMsg(`Failed starting shell: ${err instanceof Error ? err.message : "error"}`);
    } finally {
      if (mountedRef.current && startSeqRef.current === seq) {
        setStarting(false);
      }
    }
  };

  const sendRaw = async (data: string) => {
    if (!term || exited) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await duetApi.terminalInput(host, term.id, data);
      if (!mountedRef.current) return;
      setErrMsg("");
      subRef.current?.nudge();
    } catch (err) {
      if (!mountedRef.current) return;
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
    startSeqRef.current += 1;
    subRef.current?.close();
    subRef.current = null;
    const id = term.id;
    setTerm(null);
    setTermWs("");
    setOutputLines([]);
    setExited(false);
    setStreamState("idle");
    setErrMsg("");
    await duetApi.deleteTerminal(host, id).catch(() => {});
  };

  const renderTermLine = useCallback(
    ({ item }: { item: string }) => (
      <Text style={[styles.termText, { color: theme.text }]}>
        {item || " "}
      </Text>
    ),
    [theme.text],
  );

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
  const displayLines = term && outputLines.length === 0 ? [`$ ${term.cwd}`] : outputLines;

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

        {term ? (
          <FlatList
            ref={listRef}
            data={displayLines}
            keyExtractor={(_, idx) => String(idx)}
            renderItem={renderTermLine}
            style={[styles.termView, { backgroundColor: theme.bgCode }]}
            contentContainerStyle={styles.termContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            initialNumToRender={40}
            maxToRenderPerBatch={32}
            windowSize={9}
          />
        ) : (
          <View style={[styles.termView, { backgroundColor: theme.bgCode }]}>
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
          </View>
        )}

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
                    if (k.clearLocal) setOutputLines([]);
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
