import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  type AppStateStatus,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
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
import { useBackHandler } from "./backHandlerStack";
import { HORIZONTAL_SWIPE_LOCK_PROPS } from "./MarkdownView";
import {
  DARK_ANSI_PALETTE,
  LIGHT_ANSI_PALETTE,
  applyAnsiChunkLines,
  createAnsiParserState,
  shortCwdTail,
  type AnsiParserState,
  type AnsiTermLine,
} from "./terminalAnsi";
import { MONO_FONT, useTheme } from "./theme";
import type { PairedHost, SshHostItem, TerminalInfo } from "./types";

export interface TerminalScreenProps {
  host: PairedHost;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  initialWorkspace?: string;
  initialCwd?: string;
  initialTerminalId?: string;
  embedded?: boolean;
  mode?: "pane" | "drawer";
  drawerExpanded?: boolean;
  onToggleExpandDrawer?: () => void;
  onCloseDrawer?: () => void;
  onPopOutToPane?: (info: TerminalInfo) => void;
  onTerminalReady?: (info: TerminalInfo) => void;
  onTerminalClosed?: (termId: string) => void;
  onSendToChat?: (snippet: string) => void;
}

const MAX_TERMINAL_LINES = 600;
const MAX_CMD_HISTORY = 60;

export function TerminalScreen({
  host,
  workspaces,
  workspaceDirs,
  initialWorkspace,
  initialCwd,
  initialTerminalId,
  embedded = false,
  mode = "pane",
  drawerExpanded = false,
  onToggleExpandDrawer,
  onCloseDrawer,
  onPopOutToPane,
  onTerminalReady,
  onTerminalClosed,
  onSendToChat,
}: TerminalScreenProps) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const isDrawer = mode === "drawer";
  const [allTerms, setAllTerms] = useState<TerminalInfo[]>([]);
  const [sshHosts, setSshHosts] = useState<SshHostItem[]>([]);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [sshOpen, setSshOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [activeMatchPos, setActiveMatchPos] = useState(0);
  const [copiedBanner, setCopiedBanner] = useState("");
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [histCursor, setHistCursor] = useState(-1);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const winHeightRef = useRef(winHeight);
  winHeightRef.current = winHeight;

  const palette = useMemo(
    () => (theme.mode === "light" ? LIGHT_ANSI_PALETTE : DARK_ANSI_PALETTE),
    [theme.mode],
  );
  const paletteRef = useRef(palette);
  paletteRef.current = palette;

  const [selectedWs, setSelectedWs] = useState(
    initialWorkspace && workspaces.includes(initialWorkspace)
      ? initialWorkspace
      : workspaces[0] || "home",
  );
  const [term, setTerm] = useState<TerminalInfo | null>(null);
  const [termWs, setTermWs] = useState<string>("");
  const [outputLines, setOutputLines] = useState<AnsiTermLine[]>([]);
  const [cmdInput, setCmdInput] = useState("");
  const [starting, setStarting] = useState(false);
  const [exited, setExited] = useState(false);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [streamState, setStreamState] = useState<
    "idle" | "connecting" | "connected" | "polling" | "reconnecting"
  >("idle");
  const [errMsg, setErrMsg] = useState("");
  const [androidKbPad, setAndroidKbPad] = useState(0);
  const [appState, setAppState] = useState<AppStateStatus>(
    () => (AppState.currentState as AppStateStatus) || "active",
  );

  const subRef = useRef<TerminalStreamHandle | null>(null);
  const listRef = useRef<FlatList<AnsiTermLine>>(null);
  const wrapRef = useRef<React.ComponentRef<typeof View>>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const mountedRef = useRef(true);
  const startSeqRef = useRef(0);
  const nextLineIdRef = useRef(1);
  const parserRef = useRef<AnsiParserState>(createAnsiParserState());
  const pinnedToBottomRef = useRef(true);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCursorRef = useRef<{ termId: string; cursor: number }>({ termId: "", cursor: 0 });
  const pendingChunksRef = useRef("");
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const termRef = useRef<TerminalInfo | null>(null);
  termRef.current = term;
  const allTermsRef = useRef<TerminalInfo[]>([]);
  allTermsRef.current = allTerms;
  const lastResizeRef = useRef<{ id: string; cols: number; rows: number } | null>(null);
  const termWsRef = useRef("");
  termWsRef.current = termWs;
  const exitedRef = useRef(false);
  exitedRef.current = exited;
  const selectedWsRef = useRef(selectedWs);
  selectedWsRef.current = selectedWs;
  const workspaceDirsRef = useRef(workspaceDirs);
  workspaceDirsRef.current = workspaceDirs;
  const initialCwdRef = useRef(initialCwd);
  initialCwdRef.current = initialCwd;
  const initialTerminalIdRef = useRef(initialTerminalId);
  initialTerminalIdRef.current = initialTerminalId;
  const onCloseDrawerRef = useRef(onCloseDrawer);
  onCloseDrawerRef.current = onCloseDrawer;
  const onTerminalReadyRef = useRef(onTerminalReady);
  onTerminalReadyRef.current = onTerminalReady;
  const onTerminalClosedRef = useRef(onTerminalClosed);
  onTerminalClosedRef.current = onTerminalClosed;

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
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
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
    if (Platform.OS !== "android" || isDrawer) return;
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
      if (pinnedToBottomRef.current) {
        requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: false }));
      }
    });
    const subHide = Keyboard.addListener("keyboardDidHide", () => {
      setAndroidKbPad(0);
    });
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, [isDrawer]);

  const scheduleScrollBottom = useCallback((force = false) => {
    if (!force && !pinnedToBottomRef.current) return;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      if (mountedRef.current && (force || pinnedToBottomRef.current)) {
        listRef.current?.scrollToEnd({ animated: false });
      }
    }, 24);
  }, []);

  const allocLineId = useCallback(() => {
    const id = nextLineIdRef.current;
    nextLineIdRef.current += 1;
    return id;
  }, []);

  const flashCopied = useCallback((msg: string) => {
    setCopiedBanner(msg);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      if (mountedRef.current) setCopiedBanner("");
    }, 1500);
  }, []);

  const flushPendingChunks = useCallback(() => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const batch = pendingChunksRef.current;
    if (!batch || !mountedRef.current) return;
    pendingChunksRef.current = "";
    setOutputLines((prev) =>
      applyAnsiChunkLines(prev, batch, parserRef.current, paletteRef.current, allocLineId, MAX_TERMINAL_LINES),
    );
    scheduleScrollBottom(false);
  }, [allocLineId, scheduleScrollBottom]);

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
      if (resetOutput) {
        parserRef.current = createAnsiParserState();
        pinnedToBottomRef.current = true;
        setShowJumpBottom(false);
        setOutputLines([]);
        lastCursorRef.current = { termId: info.id, cursor: 0 };
      }
      const resumeCursor =
        !resetOutput && lastCursorRef.current.termId === info.id
          ? lastCursorRef.current.cursor
          : 0;
      if (AppState.currentState !== "active") {
        setStreamState("idle");
        return;
      }
      setStreamState("connecting");
      subRef.current = subscribeTerminalStream(host, info.id, {
        initialCursor: resumeCursor,
        onCursor: (c) => {
          if (lastCursorRef.current.termId === info.id) {
            if (c > lastCursorRef.current.cursor) lastCursorRef.current.cursor = c;
          } else {
            lastCursorRef.current = { termId: info.id, cursor: c };
          }
        },
        onChunk: (chunk) => {
          pendingChunksRef.current += chunk;
          if (pendingChunksRef.current.length >= 16_384) {
            flushPendingChunks();
          } else if (!flushTimerRef.current) {
            flushTimerRef.current = setTimeout(flushPendingChunks, 45);
          }
        },
        onExit: (code) => {
          flushPendingChunks();
          if (!mountedRef.current) return;
          setExited(true);
          setExitCode(code);
          setStreamState("idle");
          setAllTerms((prev) => prev.map((t) => (t.id === info.id ? { ...t, exited: true } : t)));
          const exitMsg = `[exited ${code}]`;
          setOutputLines((prev) =>
            [
              ...prev,
              {
                id: allocLineId(),
                plain: exitMsg,
                spans: [
                  {
                    text: exitMsg,
                    fg: code !== 0 ? theme.err : undefined,
                    dim: code === 0,
                    bold: code !== 0,
                  },
                ],
              },
            ].slice(-MAX_TERMINAL_LINES),
          );
          scheduleScrollBottom(false);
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
    [host, allocLineId, flushPendingChunks, scheduleScrollBottom, theme.err],
  );

  const attachTerminal = useCallback(
    (info: TerminalInfo, wsName: string) => {
      setTerm(info);
      setTermWs(wsName);
      setExited(Boolean(info.exited));
      setExitCode(null);
      setErrMsg("");
      openStreamForTerminal(info, true);
    },
    [openStreamForTerminal],
  );

  useEffect(() => {
    if (appState !== "active") {
      flushPendingChunks();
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
      const sameTerm = lastCursorRef.current.termId === termRef.current.id;
      openStreamForTerminal(termRef.current, !sameTerm);
    }
  }, [appState, flushPendingChunks, openStreamForTerminal]);

  const computePtySize = useCallback(() => {
    const cols = Math.max(40, Math.min(180, Math.floor((winWidth - 20) / 7.2)));
    const targetH = isDrawer ? (drawerExpanded ? winHeight * 0.65 : winHeight * 0.36) : winHeight - 220;
    const rows = Math.max(10, Math.min(60, Math.floor(targetH / 18)));
    return { cols, rows };
  }, [winWidth, winHeight, isDrawer, drawerExpanded]);
  const computePtySizeRef = useRef(computePtySize);
  computePtySizeRef.current = computePtySize;

  const startTerminal = useCallback(
    async (wsOverride?: string, sshTarget = "", cwdOverride?: string) => {
      const targetWs = wsOverride || selectedWsRef.current;
      const seq = ++startSeqRef.current;
      setStarting(true);
      setExited(false);
      setExitCode(null);
      setErrMsg("");
      parserRef.current = createAnsiParserState();
      pinnedToBottomRef.current = true;
      setShowJumpBottom(false);
      setOutputLines([]);
      subRef.current?.close();
      subRef.current = null;
      try {
        const cwd =
          (cwdOverride || "").trim() ||
          (targetWs === "home" ? "." : workspaceDirsRef.current[targetWs] || ".");
        const { cols, rows } = computePtySizeRef.current();
        const info = await duetApi.createTerminal(host, cwd, cols, rows, sshTarget);
        if (!mountedRef.current || startSeqRef.current !== seq) {
          void duetApi.deleteTerminal(host, info.id).catch(() => {});
          return;
        }
        lastResizeRef.current = { id: info.id, cols, rows };
        setAllTerms((prev) => [info, ...prev.filter((t) => t.id !== info.id)]);
        attachTerminal(info, targetWs);
        onTerminalReadyRef.current?.(info);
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
    },
    [host, attachTerminal],
  );

  // Reattach to existing live shell on this host, or auto-start immediately when embedded/drawer
  useEffect(() => {
    let cancelled = false;
    const seq = ++startSeqRef.current;
    const targetWs =
      initialWorkspace && workspaces.includes(initialWorkspace)
        ? initialWorkspace
        : selectedWsRef.current || "home";
    if ((embedded || isDrawer) && targetWs !== selectedWsRef.current) {
      setSelectedWs(targetWs);
    }
    setTerm(null);
    setTermWs("");
    parserRef.current = createAnsiParserState();
    pinnedToBottomRef.current = true;
    setShowJumpBottom(false);
    setOutputLines([]);
    setExited(false);
    setExitCode(null);
    setErrMsg("");
    setStreamState("idle");
    lastCursorRef.current = { termId: "", cursor: 0 };
    lastResizeRef.current = null;

    const wantDir =
      (initialCwdRef.current || "").trim() ||
      (targetWs === "home" ? "." : workspaceDirsRef.current[targetWs] || "");
    const wantTerminalId = initialTerminalIdRef.current;

    if (embedded && !isDrawer && !wantTerminalId) {
      void startTerminal(targetWs, "", wantDir);
    } else {
      void duetApi
        .listTerminals(host)
        .then((list) => {
          if (cancelled || !mountedRef.current || startSeqRef.current !== seq || !Array.isArray(list)) return;
          setAllTerms(list);
          const alive = list.filter((t) => !t.exited);
          const match =
            (wantTerminalId ? alive.find((t) => t.id === wantTerminalId) : undefined) ??
            (wantDir ? alive.find((t) => t.cwd === wantDir) : undefined) ??
            (!embedded && !isDrawer ? alive[alive.length - 1] : undefined);
          if (match) {
            const matchedWs = embedded || isDrawer
              ? targetWs
              : Object.entries(workspaceDirsRef.current).find(([, dir]) => dir === match.cwd)?.[0] ||
                (match.cwd === "." ? "home" : targetWs);
            setSelectedWs(matchedWs);
            attachTerminal(match, matchedWs);
            onTerminalReadyRef.current?.(match);
            return;
          }
          if (embedded || isDrawer) {
            void startTerminal(targetWs, "", wantDir);
          }
        })
        .catch(() => {
          if ((embedded || isDrawer) && !cancelled && mountedRef.current && startSeqRef.current === seq) {
            void startTerminal(targetWs, "", wantDir);
          }
        });
    }

    const sshTimer = setTimeout(() => {
      if (cancelled || !mountedRef.current) return;
      void duetApi
        .sshHostsList(host)
        .then((res) => {
          if (!cancelled) setSshHosts(res.hosts || []);
        })
        .catch(() => {});
    }, 600);

    return () => {
      cancelled = true;
      clearTimeout(sshTimer);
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
  }, [host, initialWorkspace, initialCwd, embedded, isDrawer, attachTerminal, startTerminal]);

  // Auto-resize host PTY to match viewport
  useEffect(() => {
    if (!term || exited) return;
    const { cols, rows } = computePtySize();
    if (
      lastResizeRef.current &&
      lastResizeRef.current.id === term.id &&
      lastResizeRef.current.cols === cols &&
      lastResizeRef.current.rows === rows
    ) {
      return;
    }
    lastResizeRef.current = { id: term.id, cols, rows };
    void duetApi.terminalResize(host, term.id, cols, rows).catch(() => {});
  }, [host, term?.id, exited, computePtySize]);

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
    const trimmed = line.trim();
    if (trimmed) {
      setCmdHistory((prev) => {
        const next = prev[0] === trimmed ? prev : [trimmed, ...prev];
        return next.slice(0, MAX_CMD_HISTORY);
      });
    }
    setHistCursor(-1);
    setCmdInput("");
    pinnedToBottomRef.current = true;
    setShowJumpBottom(false);
    await sendRaw(`${line}\r`);
    scheduleScrollBottom(true);
  };

  const cycleHistory = () => {
    if (cmdHistory.length === 0) return;
    void Haptics.selectionAsync();
    const nextIdx = (histCursor + 1) % cmdHistory.length;
    setHistCursor(nextIdx);
    setCmdInput(cmdHistory[nextIdx]);
    inputRef.current?.focus();
  };

  const killTerminal = async () => {
    if (!term) return;
    startSeqRef.current += 1;
    subRef.current?.close();
    subRef.current = null;
    const id = term.id;
    const remaining = allTermsRef.current.filter((t) => t.id !== id);
    const nextTerm = remaining.find((t) => !t.exited) ?? null;
    setActionsOpen(false);
    setAllTerms(remaining);
    if (nextTerm) {
      const matchedWs =
        workspaces.find((w) => workspaceDirsRef.current[w] && workspaceDirsRef.current[w] === nextTerm.cwd) ||
        selectedWsRef.current;
      attachTerminal(nextTerm, matchedWs);
      onTerminalReadyRef.current?.(nextTerm);
    } else {
      lastCursorRef.current = { termId: "", cursor: 0 };
      parserRef.current = createAnsiParserState();
      setTerm(null);
      setTermWs("");
      setOutputLines([]);
      setExited(false);
      setExitCode(null);
      setStreamState("idle");
      setErrMsg("");
      onTerminalClosedRef.current?.(id);
    }
    await duetApi.deleteTerminal(host, id).catch(() => {});
  };

  const confirmKillTerminal = () => {
    if (!term) return;
    if (exited) {
      void killTerminal();
      return;
    }
    Alert.alert(
      "Close Terminal Session?",
      `This will terminate the running shell in ${term.cwd} on ${host.name}.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Close Shell", style: "destructive", onPress: () => void killTerminal() },
      ],
    );
  };

  const executeRestartTerminal = useCallback(() => {
    setActionsOpen(false);
    const oldId = termRef.current?.id;
    const targetCwd = initialCwdRef.current || termRef.current?.cwd;
    if (oldId) {
      setAllTerms((prev) => prev.filter((t) => t.id !== oldId));
      void duetApi.deleteTerminal(host, oldId).catch(() => {});
    }
    void startTerminal(selectedWsRef.current, "", targetCwd);
  }, [host, startTerminal]);

  const confirmRestartTerminal = useCallback(() => {
    setActionsOpen(false);
    const cur = termRef.current;
    if (!cur || exitedRef.current) {
      executeRestartTerminal();
      return;
    }
    Alert.alert(
      "Restart Terminal Session?",
      `This will terminate the running shell in ${cur.cwd} on ${host.name} and start a fresh one.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Restart Shell", style: "destructive", onPress: executeRestartTerminal },
      ],
    );
  }, [executeRestartTerminal, host.name]);

  const handleCloseDrawer = useCallback(() => {
    void Haptics.selectionAsync();
    const cur = termRef.current;
    if (cur && exitedRef.current) {
      void duetApi.closeTerminal(host, cur.id).catch(() => {});
      onTerminalClosedRef.current?.(cur.id);
    }
    onCloseDrawerRef.current?.();
  }, [host]);

  useBackHandler(() => {
    setFindOpen(false);
    setFindQuery("");
    return true;
  }, findOpen);

  const handleScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const distFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    const atBottom = distFromBottom <= 44;
    if (pinnedToBottomRef.current !== atBottom) {
      pinnedToBottomRef.current = atBottom;
      setShowJumpBottom(!atBottom);
    }
  }, []);

  const jumpToBottom = useCallback(() => {
    pinnedToBottomRef.current = true;
    setShowJumpBottom(false);
    listRef.current?.scrollToEnd({ animated: true });
  }, []);

  const displayLines: AnsiTermLine[] = useMemo(
    () =>
      term && outputLines.length === 0
        ? [
            {
              id: 0,
              plain: `$ ${shortCwdTail(term.cwd)}`,
              spans: [{ text: `$ ${shortCwdTail(term.cwd)}`, dim: true }],
            },
          ]
        : outputLines,
    [term, outputLines],
  );

  const searchMatchIndices = useMemo(() => {
    if (!findOpen) return [] as number[];
    const q = findQuery.trim().toLowerCase();
    if (!q) return [] as number[];
    const hits: number[] = [];
    for (let i = 0; i < displayLines.length; i += 1) {
      if (displayLines[i].plain.toLowerCase().includes(q)) hits.push(i);
    }
    return hits;
  }, [findOpen, findQuery, displayLines]);

  const scrollToMatchLine = useCallback((lineIndex: number) => {
    if (lineIndex < 0) return;
    pinnedToBottomRef.current = false;
    setShowJumpBottom(true);
    try {
      listRef.current?.scrollToIndex({ index: lineIndex, animated: true, viewPosition: 0.5 });
    } catch {
      // handled by onScrollToIndexFailed
    }
  }, []);

  const lastScrolledQueryRef = useRef("");
  useEffect(() => {
    if (!findOpen) {
      lastScrolledQueryRef.current = "";
      setActiveMatchPos(0);
      return;
    }
    const q = findQuery.trim().toLowerCase();
    if (!q) {
      lastScrolledQueryRef.current = "";
      setActiveMatchPos(0);
      return;
    }
    if (q !== lastScrolledQueryRef.current) {
      lastScrolledQueryRef.current = q;
      setActiveMatchPos(0);
      if (searchMatchIndices.length > 0) {
        scrollToMatchLine(searchMatchIndices[0]);
      }
    } else if (searchMatchIndices.length > 0) {
      setActiveMatchPos((prev) => Math.min(prev, searchMatchIndices.length - 1));
    }
  }, [findOpen, findQuery, searchMatchIndices, scrollToMatchLine]);

  const jumpFindMatch = useCallback(
    (delta: -1 | 1) => {
      const total = searchMatchIndices.length;
      if (total === 0) return;
      void Haptics.selectionAsync();
      setActiveMatchPos((prev) => {
        const clamped = prev >= total ? 0 : prev;
        const next = (clamped + delta + total) % total;
        scrollToMatchLine(searchMatchIndices[next]);
        return next;
      });
    },
    [searchMatchIndices, scrollToMatchLine],
  );

  const clampedMatchPos =
    searchMatchIndices.length > 0 ? Math.min(activeMatchPos, searchMatchIndices.length - 1) : 0;
  const activeMatchLineIndex =
    searchMatchIndices.length > 0 ? searchMatchIndices[clampedMatchPos] : -1;

  const renderTermLine = useCallback(
    ({ item, index }: { item: AnsiTermLine; index: number }) => {
      const q = findOpen ? findQuery.trim().toLowerCase() : "";
      const hit = Boolean(q && item.plain.toLowerCase().includes(q));
      const isActiveHit = hit && activeMatchLineIndex === index;
      return (
        <Pressable
          onLongPress={() => {
            if (!item.plain.trim()) return;
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            void Clipboard.setStringAsync(item.plain);
            flashCopied("Line copied");
          }}
        >
          <Text
            selectable
            style={[
              styles.termText,
              { color: theme.text },
              hit && { backgroundColor: theme.warnBg },
              isActiveHit && {
                backgroundColor: theme.accentBg,
                borderLeftWidth: 2,
                borderLeftColor: theme.accent,
                paddingLeft: 4,
              },
            ]}
          >
            {item.spans.length === 0
              ? " "
              : item.spans.map((sp, idx) => (
                  <Text
                    key={idx}
                    style={{
                      color: sp.fg ?? theme.text,
                      backgroundColor: sp.bg,
                      fontWeight: sp.bold ? "700" : "400",
                      opacity: sp.dim ? 0.58 : 1,
                      fontStyle: sp.italic ? "italic" : "normal",
                      textDecorationLine:
                        sp.underline && sp.strike
                          ? "underline line-through"
                          : sp.underline
                            ? "underline"
                            : sp.strike
                              ? "line-through"
                              : "none",
                    }}
                  >
                    {sp.text}
                  </Text>
                ))}
          </Text>
        </Pressable>
      );
    },
    [
      theme.text,
      theme.warnBg,
      theme.accentBg,
      theme.accent,
      findOpen,
      findQuery,
      activeMatchLineIndex,
      flashCopied,
    ],
  );

  const statusDotColor = exited
    ? theme.err
    : streamState === "connected" || streamState === "polling"
      ? theme.ok
      : theme.warn;

  const visibleTabs = useMemo(() => {
    const aliveOrActive = allTerms.filter((t) => !t.exited || t.id === term?.id);
    if (term && !aliveOrActive.some((t) => t.id === term.id)) {
      return [term, ...aliveOrActive];
    }
    return aliveOrActive;
  }, [allTerms, term]);

  return (
    <View
      ref={wrapRef}
      style={[
        styles.wrap,
        {
          backgroundColor: theme.bg,
          paddingBottom: Platform.OS === "android" && !isDrawer ? androidKbPad : 0,
        },
      ]}
    >
      <KeyboardAvoidingView
        style={styles.wrap}
        behavior={Platform.OS === "ios" && !isDrawer ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" && !isDrawer ? insets.top + 48 : 0}
      >
        {/* Single-Row Calm T3 Terminal Bar */}
        <View
          style={[
            styles.t3Bar,
            {
              borderBottomColor: theme.border,
              backgroundColor: theme.bgCard,
            },
          ]}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.t3Tabs}
            keyboardShouldPersistTaps="handled"
            {...HORIZONTAL_SWIPE_LOCK_PROPS}
          >
            {visibleTabs.map((t, i) => {
              const active = term?.id === t.id;
              const tabShell = (t.shell || "sh").split("/").pop() || "sh";
              return (
                <Pressable
                  key={t.id}
                  onPress={() => {
                    if (active) return;
                    void Haptics.selectionAsync();
                    const matchedWs =
                      workspaces.find((w) => workspaceDirs[w] && workspaceDirs[w] === t.cwd) ||
                      selectedWs;
                    attachTerminal(t, matchedWs);
                    onTerminalReadyRef.current?.(t);
                  }}
                  style={[
                    styles.tabPill,
                    {
                      borderColor: active ? theme.borderStrong : "transparent",
                      backgroundColor: active ? theme.bg : "transparent",
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.tabDot,
                      {
                        backgroundColor: active
                          ? statusDotColor
                          : t.exited
                            ? theme.textDim
                            : theme.ok,
                      },
                    ]}
                  />
                  <Text
                    style={[
                      styles.tabTxt,
                      { color: active ? theme.text : theme.textMuted },
                    ]}
                    numberOfLines={1}
                  >
                    {visibleTabs.length > 1 ? `${tabShell} ${i + 1}` : tabShell}
                  </Text>
                </Pressable>
              );
            })}

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                void startTerminal(selectedWs, "", initialCwd || term?.cwd);
              }}
              disabled={starting}
              hitSlop={6}
              style={[styles.iconPill, { backgroundColor: theme.bgElevated }]}
            >
              {starting ? (
                <ActivityIndicator size="small" color={theme.textSoft} />
              ) : (
                <Text style={[styles.iconPillTxt, { color: theme.textSoft }]}>+</Text>
              )}
            </Pressable>

            {term && (
              <Text style={[styles.cwdTail, { color: theme.textDim }]} numberOfLines={1}>
                {shortCwdTail(term.cwd)}
              </Text>
            )}
          </ScrollView>

          <View style={styles.barRight}>
            {onSendToChat && outputLines.length > 0 && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  const tail = outputLines
                    .slice(-40)
                    .map((l) => l.plain)
                    .join("\n")
                    .trim();
                  if (tail) {
                    onSendToChat(`Terminal excerpt (${shortCwdTail(term?.cwd || ".")}):\n\n\`\`\`\n${tail}\n\`\`\``);
                  }
                }}
                style={[styles.miniPill, { borderColor: theme.border, backgroundColor: theme.bg }]}
              >
                <Text style={[styles.miniPillTxt, { color: theme.textSoft }]}>↗ Chat</Text>
              </Pressable>
            )}

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setActionsOpen((v) => !v);
                setSshOpen(false);
              }}
              hitSlop={6}
              style={[
                styles.iconPill,
                {
                  backgroundColor: actionsOpen ? theme.bgElevated : "transparent",
                  borderColor: actionsOpen ? theme.borderStrong : "transparent",
                  borderWidth: 1,
                },
              ]}
            >
              <Text style={[styles.iconPillTxt, { color: actionsOpen ? theme.text : theme.textSoft }]}>
                ⋯
              </Text>
            </Pressable>

            {isDrawer && onToggleExpandDrawer && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  onToggleExpandDrawer();
                }}
                hitSlop={6}
                style={styles.iconPill}
              >
                <Text style={[styles.iconPillTxt, { color: theme.textSoft }]}>
                  {drawerExpanded ? "⤡" : "⤢"}
                </Text>
              </Pressable>
            )}

            {isDrawer && onCloseDrawer && (
              <Pressable
                onPress={handleCloseDrawer}
                hitSlop={6}
                style={styles.iconPill}
              >
                <Text style={[styles.iconPillTxt, { color: theme.textSoft }]}>✕</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Quiet Collapsible Actions Tray (⋯) */}
        {actionsOpen && (
          <View style={[styles.actionTray, { borderBottomColor: theme.border, backgroundColor: theme.bgCard }]}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.actionTrayRow}
              keyboardShouldPersistTaps="handled"
              {...HORIZONTAL_SWIPE_LOCK_PROPS}
            >
              <Pressable
                onPress={() => {
                  setFindOpen((v) => !v);
                  setActionsOpen(false);
                }}
                style={[styles.trayChip, { borderColor: findOpen ? theme.accent : theme.border, backgroundColor: theme.bg }]}
              >
                <Text style={[styles.trayChipTxt, { color: findOpen ? theme.accent : theme.textSoft }]}>
                  Find
                </Text>
              </Pressable>

              {sshHosts.length > 0 && (
                <Pressable
                  onPress={() => {
                    setSshOpen((v) => !v);
                    setActionsOpen(false);
                  }}
                  style={[styles.trayChip, { borderColor: sshOpen ? theme.accent : theme.border, backgroundColor: theme.bg }]}
                >
                  <Text style={[styles.trayChipTxt, { color: sshOpen ? theme.accent : theme.textSoft }]}>
                    SSH ({sshHosts.length})
                  </Text>
                </Pressable>
              )}

              <Pressable
                onPress={() => {
                  setActionsOpen(false);
                  parserRef.current = createAnsiParserState();
                  setOutputLines([]);
                  void sendRaw("clear\r");
                }}
                style={[styles.trayChip, { borderColor: theme.border, backgroundColor: theme.bg }]}
              >
                <Text style={[styles.trayChipTxt, { color: theme.textSoft }]}>Clear</Text>
              </Pressable>

              <Pressable
                onPress={confirmRestartTerminal}
                style={[styles.trayChip, { borderColor: theme.border, backgroundColor: theme.bg }]}
              >
                <Text style={[styles.trayChipTxt, { color: theme.textSoft }]}>Restart</Text>
              </Pressable>

              {isDrawer && term && onPopOutToPane && (
                <Pressable
                  onPress={() => {
                    setActionsOpen(false);
                    onPopOutToPane(term);
                  }}
                  style={[styles.trayChip, { borderColor: theme.border, backgroundColor: theme.bg }]}
                >
                  <Text style={[styles.trayChipTxt, { color: theme.textSoft }]}>↗ Full Pane</Text>
                </Pressable>
              )}

              {term && (
                <Pressable
                  onPress={() => {
                    setActionsOpen(false);
                    confirmKillTerminal();
                  }}
                  style={[styles.trayChip, { borderColor: theme.err, backgroundColor: theme.errBg }]}
                >
                  <Text style={[styles.trayChipTxt, { color: theme.err }]}>Close Shell</Text>
                </Pressable>
              )}
            </ScrollView>

            {!embedded && !isDrawer && workspaces.length > 1 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.actionTrayRow}
                keyboardShouldPersistTaps="handled"
                {...HORIZONTAL_SWIPE_LOCK_PROPS}
              >
                {workspaces.map((ws) => {
                  const active = selectedWs === ws;
                  return (
                    <Pressable
                      key={ws}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedWs(ws);
                        setActionsOpen(false);
                        void startTerminal(ws);
                      }}
                      style={[
                        styles.trayChip,
                        {
                          borderColor: active ? theme.borderStrong : theme.border,
                          backgroundColor: active ? theme.bgElevated : theme.bg,
                        },
                      ]}
                    >
                      <Text style={[styles.trayChipTxt, { color: active ? theme.text : theme.textMuted }]}>
                        {ws === "home" ? "Home" : `/${ws}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        )}

        {sshOpen && sshHosts.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border, backgroundColor: theme.bgCard }}
            contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 6, gap: 6 }}
            {...HORIZONTAL_SWIPE_LOCK_PROPS}
          >
            {sshHosts.map((h, idx) => (
              <Pressable
                key={`${h.alias}-${idx}`}
                onPress={() => {
                  setSshOpen(false);
                  void startTerminal(selectedWs, h.alias);
                }}
                style={[styles.trayChip, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
              >
                <Text style={[styles.trayChipTxt, { color: theme.accent }]}>ssh {h.alias}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        {findOpen && (
          <View style={[styles.findRow, { borderBottomColor: theme.border, backgroundColor: theme.bgCard }]}>
            <TextInput
              style={[
                styles.cmdInput,
                {
                  flex: 1,
                  height: 32,
                  backgroundColor: theme.bgInput,
                  borderColor: theme.borderStrong,
                  color: theme.text,
                },
              ]}
              value={findQuery}
              onChangeText={setFindQuery}
              onSubmitEditing={() => jumpFindMatch(1)}
              returnKeyType="search"
              placeholder="Find in terminal…"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {findQuery.trim().length > 0 && (
              <Text style={[styles.findCnt, { color: theme.textMuted }]}>
                {searchMatchIndices.length > 0
                  ? `${clampedMatchPos + 1}/${searchMatchIndices.length}`
                  : "0/0"}
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous match"
              disabled={searchMatchIndices.length === 0}
              onPress={() => jumpFindMatch(-1)}
              hitSlop={4}
              style={[
                styles.findNavBtn,
                {
                  borderColor: theme.border,
                  backgroundColor: theme.bgElevated,
                  opacity: searchMatchIndices.length === 0 ? 0.4 : 1,
                },
              ]}
            >
              <Text style={[styles.findNavTxt, { color: theme.text }]}>↑</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next match"
              disabled={searchMatchIndices.length === 0}
              onPress={() => jumpFindMatch(1)}
              hitSlop={4}
              style={[
                styles.findNavBtn,
                {
                  borderColor: theme.border,
                  backgroundColor: theme.bgElevated,
                  opacity: searchMatchIndices.length === 0 ? 0.4 : 1,
                },
              ]}
            >
              <Text style={[styles.findNavTxt, { color: theme.text }]}>↓</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setFindOpen(false);
                setFindQuery("");
              }}
              hitSlop={8}
            >
              <Text style={{ color: theme.textMuted, paddingHorizontal: 6 }}>✕</Text>
            </Pressable>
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

        <View style={[styles.termContainer, { backgroundColor: theme.bgCode }]}>
          {term ? (
            <FlatList
              ref={listRef}
              data={displayLines}
              extraData={`${findOpen}:${findQuery}:${activeMatchLineIndex}`}
              keyExtractor={(item) => String(item.id)}
              renderItem={renderTermLine}
              style={styles.termView}
              contentContainerStyle={styles.termContent}
              onScroll={handleScroll}
              onScrollToIndexFailed={(info) => {
                listRef.current?.scrollToOffset({
                  offset: Math.max(0, info.averageItemLength * info.index - 80),
                  animated: false,
                });
                setTimeout(() => {
                  if (!mountedRef.current || displayLines.length === 0) return;
                  listRef.current?.scrollToIndex({
                    index: Math.min(info.index, displayLines.length - 1),
                    animated: true,
                    viewPosition: 0.5,
                  });
                }, 60);
              }}
              scrollEventThrottle={32}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              initialNumToRender={40}
              maxToRenderPerBatch={32}
              windowSize={9}
            />
          ) : (
            <View style={styles.empty}>
              {starting ? (
                <ActivityIndicator size="small" color={theme.accent} />
              ) : (
                <>
                  <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                    Start a live shell on {host.name}
                  </Text>
                  <Pressable
                    style={[styles.startBtn, { backgroundColor: theme.accent }]}
                    onPress={() => void startTerminal(selectedWs, "", initialCwd)}
                  >
                    <Text style={[styles.startBtnTxt, { color: theme.accentText }]}>Start Shell</Text>
                  </Pressable>
                </>
              )}
            </View>
          )}

          {/* Smart Scroll-Lock Floating Pill */}
          {showJumpBottom && term && (
            <Pressable
              onPress={jumpToBottom}
              style={[
                styles.jumpPill,
                {
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.borderStrong,
                },
              ]}
            >
              <Text style={[styles.jumpPillTxt, { color: theme.text }]}>↓ Latest</Text>
            </Pressable>
          )}

          {copiedBanner ? (
            <View
              pointerEvents="none"
              style={[
                styles.copiedToast,
                { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong },
              ]}
            >
              <Text style={[styles.copiedTxt, { color: theme.text }]}>{copiedBanner}</Text>
            </View>
          ) : null}
        </View>

        {term && exited && (
          <View
            style={[
              styles.exitedBar,
              { borderTopColor: theme.border, backgroundColor: theme.bgCard },
            ]}
          >
            <View style={styles.exitedInfo}>
              <View
                style={[
                  styles.tabDot,
                  { backgroundColor: exitCode === 0 ? theme.warn : theme.err },
                ]}
              />
              <Text
                style={[
                  styles.exitedTxt,
                  { color: exitCode === 0 ? theme.textSoft : theme.err },
                ]}
                numberOfLines={1}
              >
                {exitCode !== null ? `Process exited (code ${exitCode})` : "Shell session exited"}
              </Text>
            </View>
            <View style={styles.exitedActions}>
              <Pressable
                style={[styles.exitedRestartBtn, { backgroundColor: theme.accent }]}
                onPress={executeRestartTerminal}
              >
                <Text style={[styles.exitedRestartTxt, { color: theme.accentText }]}>
                  Restart Shell
                </Text>
              </Pressable>
              {isDrawer && onCloseDrawer && (
                <Pressable
                  style={[
                    styles.exitedCloseBtn,
                    { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                  ]}
                  onPress={handleCloseDrawer}
                >
                  <Text style={[styles.exitedCloseTxt, { color: theme.textSoft }]}>Close</Text>
                </Pressable>
              )}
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
              {...HORIZONTAL_SWIPE_LOCK_PROPS}
            >
              {cmdHistory.length > 0 && (
                <Pressable
                  style={[styles.qKey, { borderColor: theme.borderStrong, backgroundColor: theme.bg }]}
                  onPress={cycleHistory}
                >
                  <Text style={[styles.qKeyTxt, { color: theme.text }]}>↺</Text>
                </Pressable>
              )}
              {[
                { label: "Ctrl+C", data: "\x03" },
                { label: "Ctrl+D", data: "\x04" },
                { label: "Ctrl+Z", data: "\x1a" },
                { label: "Ctrl+R", data: "\x12" },
                { label: "Ctrl+L", data: "\x0c", clearLocal: true },
                { label: "Tab", data: "\t" },
                { label: "Esc", data: "\x1b" },
                { label: "←", data: "\x1b[D" },
                { label: "→", data: "\x1b[C" },
                { label: "↑", data: "\x1b[A" },
                { label: "↓", data: "\x1b[B" },
                { label: "/", insert: "/" },
                { label: "~", insert: "~" },
                { label: "|", insert: " | " },
              ].map((k) => (
                <Pressable
                  key={k.label}
                  style={[styles.qKey, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  onPress={() => {
                    if (k.insert) {
                      void Haptics.selectionAsync();
                      setCmdInput((prev) => `${prev}${k.insert}`);
                      inputRef.current?.focus();
                      return;
                    }
                    if (k.clearLocal) {
                      parserRef.current = createAnsiParserState();
                      setOutputLines([]);
                    }
                    if (k.data) void sendRaw(k.data);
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
                onChangeText={(txt) => {
                  setCmdInput(txt);
                  if (!txt) setHistCursor(-1);
                }}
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
  t3Bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    height: 38,
    paddingHorizontal: 8,
    gap: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  t3Tabs: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingRight: 8,
  },
  tabPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    height: 26,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 1,
  },
  tabDot: { width: 6, height: 6, borderRadius: 3 },
  tabTxt: { fontSize: 12, fontFamily: MONO_FONT, fontWeight: "500", maxWidth: 96 },
  cwdTail: { fontSize: 11, fontFamily: MONO_FONT, marginLeft: 4, maxWidth: 130 },
  barRight: { flexDirection: "row", alignItems: "center", gap: 4 },
  miniPill: {
    height: 26,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  miniPillTxt: { fontSize: 11.5, fontWeight: "600" },
  iconPill: {
    minWidth: 26,
    height: 26,
    paddingHorizontal: 6,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  iconPillTxt: { fontSize: 13, fontWeight: "600" },
  actionTray: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
    gap: 6,
  },
  actionTrayRow: {
    paddingHorizontal: 10,
    gap: 6,
    alignItems: "center",
  },
  trayChip: {
    height: 27,
    paddingHorizontal: 10,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  trayChipTxt: { fontSize: 12, fontWeight: "500" },
  findRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  findCnt: { fontSize: 11, fontFamily: MONO_FONT },
  findNavBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  findNavTxt: { fontSize: 13, fontWeight: "700" },
  exitedBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  exitedInfo: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 },
  exitedTxt: { flex: 1, fontSize: 12, fontFamily: MONO_FONT, fontWeight: "600" },
  exitedActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  exitedRestartBtn: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 7 },
  exitedRestartTxt: { fontSize: 12, fontWeight: "700" },
  exitedCloseBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7, borderWidth: 1 },
  exitedCloseTxt: { fontSize: 12, fontWeight: "600" },
  errBanner: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  errTxt: { fontSize: 12, fontFamily: MONO_FONT },
  termContainer: { flex: 1, position: "relative" },
  termView: { flex: 1 },
  termContent: { padding: 10, flexGrow: 1 },
  termText: { fontFamily: MONO_FONT, fontSize: 12.2, lineHeight: 17.5 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 10 },
  emptyTxt: { fontSize: 13, textAlign: "center" },
  startBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
  startBtnTxt: { fontSize: 12.5, fontWeight: "600" },
  jumpPill: {
    position: "absolute",
    right: 12,
    bottom: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  jumpPillTxt: { fontSize: 11.5, fontWeight: "600" },
  copiedToast: {
    position: "absolute",
    alignSelf: "center",
    top: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  copiedTxt: { fontSize: 11.5, fontWeight: "600" },
  inputArea: { padding: 8, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  quickKeys: { flexDirection: "row", gap: 5 },
  qKey: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 6, borderWidth: 1 },
  qKeyTxt: { fontSize: 11.5, fontFamily: MONO_FONT, fontWeight: "500" },
  cmdRow: { flexDirection: "row", gap: 7 },
  cmdInput: {
    flex: 1,
    height: 36,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontFamily: MONO_FONT,
    fontSize: 13,
  },
  runBtn: {
    width: 40,
    height: 36,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  runBtnTxt: { fontSize: 16, fontWeight: "700" },
});
