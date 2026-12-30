import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { ITheme, Terminal } from "@xterm/xterm";
import type { ISearchOptions, SearchAddon } from "@xterm/addon-search";
import { api } from "./api";
import { terminalStreamHub, type TerminalSubscriptionHandle } from "./terminalStreamHub";
import {
  attachWebglRenderer,
  clearInitialPtySize,
  clearTerminalDisposing,
  clearWebglRendererAtlas,
  detachWebglRenderer,
  disposeDetachedTerminal,
  getCachedCellMetrics,
  getLoadedXterm,
  hasWebglRenderer,
  isTerminalDisposing,
  loadSearchAddon,
  loadXterm,
  markTerminalDisposing,
  peekInitialPtySize,
  preloadXtermRuntime,
  scheduleTerminalDispose,
  setCachedCellMetrics,
  stashDetachedTerminal,
  takeDetachedTerminal,
  touchWebglRenderer,
  type DetachedTerminalInstance,
  type XtermRuntimeModules,
} from "./xtermRuntime";
import { WIDTH_LABELS } from "./paneWidths";
import { ContextMenu, type ContextMenuItem, type ContextMenuState } from "./ContextMenu";
import { IconClose, IconPlus, IconSearch, IconTerminal } from "./icons";
import {
  isAltGraphOrComposing,
  isTerminalReadlineAltChord,
  isTerminalReadlinePassThroughEnabled,
  matchesAnyBoundAction,
} from "./keybinds";
import { loadAppearance } from "./themes";
import { findTerminalFileLinks, resolveTerminalFilePath } from "./terminalLinks";
import {
  MAX_SPLITS_PER_TAB,
  MAX_TABS_PER_SURFACE,
  addSplitToTab,
  addTabGroup,
  clampSplitRatio,
  closeSplitInTab,
  closeTabGroup,
  formatTabLabel,
  makeTabGroup,
  replaceTerminalInState,
  selectTabGroup,
  setActiveSplitInTab,
  setTabSplitRatio,
  shortCwdTail,
  shortShellName,
  type TerminalSplitEntry,
  type TerminalSurfaceState,
  type TerminalTabGroup,
} from "./terminalState";
import type { ColumnWidthPreset, TerminalInfo } from "./types";
import { safeExternalOpenUrl } from "./urlSafety";

// Shared module-level theme observer & cached ITheme for all mounted TerminalSlots (PERF-4)
const xtermThemeSubscribers = new Set<() => void>();
let sharedXtermThemeObserver: MutationObserver | null = null;
let sharedXtermThemeListener: (() => void) | null = null;
let cachedXtermTheme: ITheme | null = null;
let cachedXtermThemeKey = "";

function subscribeXtermThemeChange(cb: () => void): () => void {
  xtermThemeSubscribers.add(cb);
  if (typeof document !== "undefined" && !sharedXtermThemeObserver) {
    const notify = () => {
      cachedXtermTheme = null;
      cachedXtermThemeKey = "";
      for (const fn of xtermThemeSubscribers) {
        try {
          fn();
        } catch {}
      }
    };
    sharedXtermThemeObserver = new MutationObserver(notify);
    sharedXtermThemeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-accent", "style"],
    });
    sharedXtermThemeListener = notify;
    window.addEventListener("duet:theme-change", notify);
  }
  return () => {
    xtermThemeSubscribers.delete(cb);
    if (xtermThemeSubscribers.size === 0) {
      sharedXtermThemeObserver?.disconnect();
      sharedXtermThemeObserver = null;
      if (sharedXtermThemeListener) {
        window.removeEventListener("duet:theme-change", sharedXtermThemeListener);
        sharedXtermThemeListener = null;
      }
      cachedXtermTheme = null;
      cachedXtermThemeKey = "";
    }
  };
}

const THEME_ANSI: Record<string, Partial<ITheme>> = {
  codex: {
    black: "#18181b",
    red: "#f87171",
    green: "#4ade80",
    yellow: "#fbbf24",
    blue: "#93c5fd",
    magenta: "#c4b5fd",
    cyan: "#67e8f9",
    white: "#e4e4e7",
    brightBlack: "#52525b",
    brightRed: "#fca5a5",
    brightGreen: "#86efac",
    brightYellow: "#fde68a",
    brightBlue: "#bfdbfe",
    brightMagenta: "#ddd6fe",
    brightCyan: "#a5f3fc",
    brightWhite: "#fafafa",
  },
  "tokyo-night": {
    black: "#15161e",
    red: "#f7768e",
    green: "#9ece6a",
    yellow: "#e0af68",
    blue: "#7aa2f7",
    magenta: "#bb9af7",
    cyan: "#7dcfff",
    white: "#a9b1d6",
    brightBlack: "#414868",
    brightRed: "#ff899d",
    brightGreen: "#9fe044",
    brightYellow: "#faba4a",
    brightBlue: "#8db0ff",
    brightMagenta: "#c7a9ff",
    brightCyan: "#a4daff",
    brightWhite: "#c0caf5",
  },
  catppuccin: {
    black: "#45475a",
    red: "#f38ba8",
    green: "#a6e3a1",
    yellow: "#f9e2af",
    blue: "#89b4fa",
    magenta: "#f5c2e7",
    cyan: "#94e2d5",
    white: "#bac2de",
    brightBlack: "#585b70",
    brightRed: "#f38ba8",
    brightGreen: "#a6e3a1",
    brightYellow: "#f9e2af",
    brightBlue: "#89b4fa",
    brightMagenta: "#cba6f7",
    brightCyan: "#94e2d5",
    brightWhite: "#cdd6f4",
  },
  "rose-pine": {
    black: "#26233a",
    red: "#eb6f92",
    green: "#31748f",
    yellow: "#f6c177",
    blue: "#9ccfd8",
    magenta: "#c4a7e7",
    cyan: "#ebbcba",
    white: "#e0def4",
    brightBlack: "#6e6a86",
    brightRed: "#eb6f92",
    brightGreen: "#9ccfd8",
    brightYellow: "#f6c177",
    brightBlue: "#9ccfd8",
    brightMagenta: "#c4a7e7",
    brightCyan: "#ebbcba",
    brightWhite: "#e0def4",
  },
  nord: {
    black: "#3b4252",
    red: "#bf616a",
    green: "#a3be8c",
    yellow: "#ebcb8b",
    blue: "#81a1c1",
    magenta: "#b48ead",
    cyan: "#88c0d0",
    white: "#e5e9f0",
    brightBlack: "#4c566a",
    brightRed: "#bf616a",
    brightGreen: "#a3be8c",
    brightYellow: "#ebcb8b",
    brightBlue: "#81a1c1",
    brightMagenta: "#b48ead",
    brightCyan: "#8fbcbb",
    brightWhite: "#eceff4",
  },
  paper: {
    black: "#1e293b",
    red: "#dc2626",
    green: "#059669",
    yellow: "#b45309",
    blue: "#0284c7",
    magenta: "#7c3aed",
    cyan: "#0e7490",
    white: "#475569",
    brightBlack: "#64748b",
    brightRed: "#ef4444",
    brightGreen: "#10b981",
    brightYellow: "#d97706",
    brightBlue: "#0ea5e9",
    brightMagenta: "#8b5cf6",
    brightCyan: "#06b6d4",
    brightWhite: "#0f172a",
  },
};

function readXtermThemeKey(): string {
  const root = document.documentElement;
  const themeId = root.getAttribute("data-theme") || "codex";
  const accentAttr = root.getAttribute("data-accent") || "";
  const styleAttr = root.getAttribute("style") || "";
  return `${themeId}|${accentAttr}|${styleAttr}`;
}

function readXtermTheme(forceRefresh = false): ITheme {
  const root = document.documentElement;
  const themeId = root.getAttribute("data-theme") || "codex";
  const cacheKey = readXtermThemeKey();
  if (!forceRefresh && cachedXtermTheme && cachedXtermThemeKey === cacheKey) {
    return cachedXtermTheme;
  }
  const cs = getComputedStyle(root);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const isLight = themeId === "paper";
  const bg = v("--surface", isLight ? "#ffffff" : "#121214");
  const fg = v("--text", isLight ? "#14171f" : "#f2f2f3");
  const accent = v("--accent", isLight ? "#0284c7" : "#f4f4f5");
  const ansi = THEME_ANSI[themeId] ?? {
    black: "#181b22",
    red: "#fb7185",
    green: "#34d399",
    yellow: "#fbbf24",
    blue: "#60a5fa",
    magenta: "#c084fc",
    cyan: "#7dd3fc",
    white: "#e4e8f0",
    brightBlack: "#525b6e",
    brightRed: "#fda4af",
    brightGreen: "#6ee7b7",
    brightYellow: "#fcd34d",
    brightBlue: "#93c5fd",
    brightMagenta: "#d8b4fe",
    brightCyan: "#bae6fd",
    brightWhite: "#ffffff",
  };
  const resolved: ITheme = {
    background: bg,
    foreground: fg,
    cursor: accent,
    cursorAccent: bg,
    selectionBackground: isLight ? "rgba(2, 132, 199, 0.22)" : "rgba(255, 255, 255, 0.18)",
    ...ansi,
  };
  cachedXtermTheme = resolved;
  cachedXtermThemeKey = cacheKey;
  return resolved;
}

/** Eagerly warms @xterm/xterm + core addons in the background or alongside POST /api/terminals. */
export function preloadTerminalRuntime(): Promise<void> {
  return preloadXtermRuntime();
}

const SEARCH_DECORATIONS: NonNullable<ISearchOptions["decorations"]> = {
  matchBackground: "#3b4252",
  matchBorder: "#60a5fa",
  matchOverviewRuler: "#60a5fa",
  activeMatchBackground: "#f59e0b",
  activeMatchBorder: "#fef08a",
  activeMatchColorOverviewRuler: "#f59e0b",
};

interface TerminalSlotHandle {
  term: Terminal | null;
  search: SearchAddon | null;
  focus: () => void;
  clear: () => void;
  selectAll: () => void;
  scrollToBottom: () => void;
  getSelection: () => string;
  extractExcerpt: () => string;
  sendInput: (data: string) => void;
  paste: (data: string) => void;
  preloadSearch: () => void;
  findNext: (query: string, opts: ISearchOptions) => boolean;
  findPrevious: (query: string, opts: ISearchOptions) => boolean;
  clearSearch: () => void;
}

const DEFAULT_TERMINAL_FONT =
  '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace';

function readTerminalFontPrefs(): { fontFamily: string; fontSize: number } {
  const prefs = loadAppearance();
  const fontFamily = (prefs.terminalFont || "").trim() || DEFAULT_TERMINAL_FONT;
  const rawSize = prefs.terminalFontSize;
  const fontSize =
    typeof rawSize === "number" && Number.isFinite(rawSize)
      ? Math.min(18, Math.max(11, Math.round(rawSize)))
      : 13;
  return { fontFamily, fontSize };
}

export function shouldConfirmTerminalClose(): boolean {
  try {
    const prefs = loadAppearance();
    if (typeof prefs.confirmCloseTerminal === "boolean") {
      return prefs.confirmCloseTerminal;
    }
    return localStorage.getItem("duet.confirm.closeTerminal") !== "false";
  } catch {
    return true;
  }
}

function formatTerminalExcerpt(term: Terminal): string {
  const buf = term.buffer.active;
  const sel = term.getSelection().trim();
  if (sel) {
    const pos = term.getSelectionPosition();
    if (pos) {
      const startLine = Math.min(pos.start.y, pos.end.y) + 1;
      const endLine = Math.max(pos.start.y, pos.end.y) + 1;
      const range = startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
      return `[Terminal excerpt ${range}]\n\`\`\`\n${sel}\n\`\`\``;
    }
    return `[Terminal excerpt]\n\`\`\`\n${sel}\n\`\`\``;
  }

  const indexed: { ln: number; text: string }[] = [];
  for (let i = 0; i < buf.length; i++) {
    const ln = buf.getLine(i);
    const txt = ln ? ln.translateToString(true) : "";
    if (txt.trim().length > 0) {
      indexed.push({ ln: i + 1, text: txt });
    }
  }
  const tail = indexed.slice(-40);
  if (tail.length === 0) return "";
  const firstLn = tail[0].ln;
  const lastLn = tail[tail.length - 1].ln;
  const range = firstLn === lastLn ? `L${firstLn}` : `L${firstLn}-L${lastLn}`;
  return `[Terminal excerpt ${range}]\n\`\`\`\n${tail.map((x) => x.text).join("\n")}\n\`\`\``;
}

function TerminalSlot(props: {
  split: TerminalSplitEntry;
  active: boolean;
  multiSplit: boolean;
  visible: boolean;
  overviewMode: boolean;
  paneFocused: boolean;
  onActivate: () => void;
  onExited: () => void;
  onRestartSplit?: () => void;
  onRequestCloseSplit?: () => void;
  onRegister: (id: string, handle: TerminalSlotHandle | null) => void;
  onSearchResults: (id: string, idx: number, count: number) => void;
  onOpenContextMenu: (id: string, x: number, y: number) => void;
  onOpenFileRef?: (path: string, line?: number) => void;
  onError?: (msg: string) => void;
  transformInput?: (data: string) => string;
}) {
  let hostRef: HTMLDivElement | undefined;
  let termInstance: Terminal | null = null;
  let searchInstance: SearchAddon | null = null;
  let reconnectStreamFn: (() => void) | null = null;
  let ensureStreamFn: (() => void) | null = null;
  let disconnectStreamFn: (() => void) | null = null;
  let ensureMountedFn: (() => void) | null = null;
  let syncSizeFn: ((immediate?: boolean) => void) | null = null;
  let scheduleWebglAttachFn: (() => void) | null = null;
  let cancelWebglAttachFn: (() => void) | null = null;
  const [streamDisconnected, setStreamDisconnected] = createSignal(false);
  const [sessionLost, setSessionLost] = createSignal(false);

  createEffect(
    () => props.split.info.id,
    (termId) => {
      if (!hostRef) return;
      let disposed = false;
      let cleanupFn: (() => void) | null = null;
      let xtermMountStarted = false;
      setStreamDisconnected(false);
      setSessionLost(false);

      const WRITE_SLICE_MAX = 32768;
      const MAX_PENDING_OUT_CHARS = 2 * 1024 * 1024;
      const TRIM_KEEP_CHARS = 1536 * 1024;
      let pendingOut = "";
      let writeRafId = 0;
      let writeInFlight = false;
      let exitedEarly = false;
      let sessionLostEarly = false;
      let exitedInSession = false;
      let lastByteCursor = "";
      // Check if a live detached xterm instance exists for this terminal (e.g. reopening Board side-peek
      // or moving between Board peek and Strip) BEFORE connecting SSE so we resume from its saved cursor
      // with zero scrollback replay and zero XTerm re-initialization.
      let cachedEntry: DetachedTerminalInstance | null = props.visible ? takeDetachedTerminal(termId) : null;
      if (cachedEntry?.lastByteCursor) {
        lastByteCursor = cachedEntry.lastByteCursor;
      }
      const scheduleFlushOutput = () => {
        if (disposed || writeInFlight || writeRafId || !pendingOut || !termInstance) return;
        writeRafId = requestAnimationFrame(flushOutput);
      };
      const flushOutput = () => {
        if (writeRafId) {
          cancelAnimationFrame(writeRafId);
          writeRafId = 0;
        }
        if (disposed || !pendingOut || !termInstance) {
          if (disposed) pendingOut = "";
          return;
        }
        if (writeInFlight) return;
        let slice: string;
        if (pendingOut.length <= WRITE_SLICE_MAX) {
          slice = pendingOut;
          pendingOut = "";
        } else {
          slice = pendingOut.slice(0, WRITE_SLICE_MAX);
          pendingOut = pendingOut.slice(WRITE_SLICE_MAX);
        }
        writeInFlight = true;
        termInstance.write(slice, () => {
          writeInFlight = false;
          if (!disposed && pendingOut && termInstance) {
            scheduleFlushOutput();
          }
        });
      };

      let activeSub: TerminalSubscriptionHandle | null = null;
      const disconnectStream = () => {
        activeSub?.close();
        activeSub = null;
      };
      const connectStream = () => {
        if (disposed || props.split.exited || sessionLost() || !props.visible) return;
        activeSub?.close();
        setStreamDisconnected(false);
        const sub = terminalStreamHub.subscribe(termId, lastByteCursor, {
          onOpen: () => {
            if (!disposed) setStreamDisconnected(false);
          },
          onData: (chunk, cursor) => {
            if (cursor) lastByteCursor = cursor;
            if (!disposed && streamDisconnected()) setStreamDisconnected(false);
            if (!chunk) return;
            pendingOut += chunk;
            if (pendingOut.length > MAX_PENDING_OUT_CHARS) {
              pendingOut = `\r\n[...output truncated to keep terminal responsive...]\r\n${pendingOut.slice(pendingOut.length - TRIM_KEEP_CHARS)}`;
            }
            if (!termInstance) return;
            if (!writeInFlight && pendingOut.length >= WRITE_SLICE_MAX) {
              flushOutput();
            } else {
              scheduleFlushOutput();
            }
          },
          onExit: (_code, reason) => {
            exitedInSession = true;
            disposeDetachedTerminal(termId);
            const vanished = reason === "not_found";
            if (vanished) {
              if (termInstance) {
                flushOutput();
                if (!disposed) {
                  setStreamDisconnected(false);
                  setSessionLost(true);
                }
              } else {
                sessionLostEarly = true;
              }
            } else if (termInstance) {
              flushOutput();
              if (!disposed) setStreamDisconnected(false);
              props.onExited();
            } else {
              exitedEarly = true;
            }
            sub.close();
            if (activeSub === sub) activeSub = null;
          },
          onError: () => {
            if (!disposed && !props.split.exited && !sessionLost()) {
              setStreamDisconnected(true);
            }
          },
        });
        activeSub = sub;
      };

      reconnectStreamFn = () => {
        if (activeSub) activeSub.reconnect();
        else connectStream();
      };
      ensureStreamFn = () => {
        if (!activeSub) connectStream();
      };
      disconnectStreamFn = disconnectStream;

      let mountRafId = 0;
      const startXtermMount = () => {
        if (xtermMountStarted || disposed || !hostRef) return;
        xtermMountStarted = true;

        const wireTerm = (
          term: Terminal,
          fit: import("@xterm/addon-fit").FitAddon,
          containerEl: HTMLDivElement,
          fontKey: string,
          reused: boolean,
          initSentCols: number,
          initSentRows: number,
          cwInit: number,
          chInit: number,
          reusedThemeKey?: string,
          reusedHostW = 0,
          reusedHostH = 0,
        ) => {
          const recordCellMetricsFromTerm = () => {
            try {
              // Read xterm's already-measured render dimensions directly (zero DOM layout reflow).
              const coreDims = (
                term as unknown as {
                  _core?: { _renderService?: { dimensions?: { css?: { cell?: { width?: number; height?: number } } } } };
                }
              )._core?._renderService?.dimensions?.css?.cell;
              if (coreDims && typeof coreDims.width === "number" && typeof coreDims.height === "number") {
                setCachedCellMetrics(fontKey, coreDims.width, coreDims.height);
                return;
              }
            } catch {}
          };

          // Clickable file:line links opening directly inside Duet's Files pane
          const fileLinkDisp = term.registerLinkProvider({
            provideLinks(bufferLineNumber, callback) {
              if (!props.onOpenFileRef) {
                callback(undefined);
                return;
              }
              const line = term.buffer.active.getLine(bufferLineNumber - 1);
              if (!line) {
                callback(undefined);
                return;
              }
              const text = line.translateToString(true);
              const found = findTerminalFileLinks(text);
              if (found.length === 0) {
                callback(undefined);
                return;
              }
              callback(
                found.map((m) => ({
                  text: m.text,
                  range: {
                    start: { x: m.startIndex + 1, y: bufferLineNumber },
                    end: { x: m.endIndex, y: bufferLineNumber },
                  },
                  decorations: { pointerCursor: true, underline: true },
                  activate: () => {
                    const resolved = resolveTerminalFilePath(m.path, props.split.info.cwd);
                    props.onOpenFileRef?.(resolved, m.line);
                  },
                })),
              );
            },
          });

          termInstance = term;
          let searchDisp: { dispose: () => void } | null = null;
          let searchLoading: Promise<SearchAddon | null> | null = null;
          let pendingSearch: { dir: 1 | -1; query: string; opts: ISearchOptions } | null = null;

          // Load @xterm/addon-search lazily only when Find is opened (zero startup cost on normal terminal open)
          const ensureSearchAddon = (): Promise<SearchAddon | null> => {
            if (searchInstance) return Promise.resolve(searchInstance);
            if (!searchLoading) {
              searchLoading = loadSearchAddon()
                .then((XSearch) => {
                  if (disposed || termInstance !== term) return null;
                  const search = new XSearch({ highlightLimit: 1000 });
                  term.loadAddon(search);
                  searchInstance = search;
                  searchDisp = search.onDidChangeResults((ev) => {
                    props.onSearchResults(termId, ev.resultIndex, ev.resultCount);
                  });
                  if (pendingSearch) {
                    const req = pendingSearch;
                    pendingSearch = null;
                    if (req.dir > 0) {
                      search.findNext(req.query, { ...req.opts, decorations: SEARCH_DECORATIONS });
                    } else {
                      search.findPrevious(req.query, { ...req.opts, decorations: SEARCH_DECORATIONS });
                    }
                  }
                  return search;
                })
                .catch(() => {
                  searchLoading = null;
                  return null;
                });
            }
            return searchLoading;
          };

          let pendingInput = "";
          let inputInFlight = false;
          const flushInput = () => {
            if (disposed || inputInFlight || !pendingInput) return;
            const chunk = pendingInput;
            pendingInput = "";
            inputInFlight = true;
            void api
              .terminalInput(termId, chunk)
              .catch((err) => {
                if (!disposed) {
                  props.onError?.(
                    err instanceof Error ? `Terminal input failed: ${err.message}` : "Terminal input failed",
                  );
                }
              })
              .finally(() => {
                inputInFlight = false;
                if (!disposed && pendingInput) flushInput();
              });
          };
          const enqueueInput = (data: string) => {
            if (!data || props.split.exited) return;
            pendingInput += data;
            flushInput();
          };

          const handle: TerminalSlotHandle = {
            get term() {
              return termInstance;
            },
            get search() {
              return searchInstance;
            },
            focus: () => termInstance?.focus(),
            clear: () => termInstance?.clear(),
            selectAll: () => termInstance?.selectAll(),
            scrollToBottom: () => termInstance?.scrollToBottom(),
            getSelection: () => termInstance?.getSelection() ?? "",
            extractExcerpt: () => (termInstance ? formatTerminalExcerpt(termInstance) : ""),
            sendInput: (data: string) => enqueueInput(data),
            paste: (data: string) => {
              if (termInstance) termInstance.paste(data);
              else enqueueInput(data);
            },
            preloadSearch: () => {
              void ensureSearchAddon();
            },
            findNext: (query: string, opts: ISearchOptions) => {
              if (!query) return false;
              if (!searchInstance) {
                pendingSearch = { dir: 1, query, opts };
                void ensureSearchAddon();
                return false;
              }
              return searchInstance.findNext(query, {
                ...opts,
                decorations: SEARCH_DECORATIONS,
              });
            },
            findPrevious: (query: string, opts: ISearchOptions) => {
              if (!query) return false;
              if (!searchInstance) {
                pendingSearch = { dir: -1, query, opts };
                void ensureSearchAddon();
                return false;
              }
              return searchInstance.findPrevious(query, {
                ...opts,
                decorations: SEARCH_DECORATIONS,
              });
            },
            clearSearch: () => {
              pendingSearch = null;
              try {
                searchInstance?.clearDecorations();
              } catch {}
            },
          };
          props.onRegister(termId, handle);

          let appliedThemeKey = reused ? (reusedThemeKey ?? "") : readXtermThemeKey();
          const syncXtermTheme = () => {
            const nextKey = readXtermThemeKey();
            term.options.theme = readXtermTheme(true);
            appliedThemeKey = nextKey;
            clearWebglRendererAtlas(termId);
            const nextFont = readTerminalFontPrefs();
            const fontChanged =
              term.options.fontFamily !== nextFont.fontFamily ||
              term.options.fontSize !== nextFont.fontSize;
            if (fontChanged) {
              term.options.fontFamily = nextFont.fontFamily;
              term.options.fontSize = nextFont.fontSize;
              clearWebglRendererAtlas(termId);
              try {
                const proposed = fit.proposeDimensions();
                if (proposed && proposed.cols >= 4 && proposed.rows >= 2) {
                  term.resize(proposed.cols, proposed.rows);
                }
              } catch {}
            }
          };
          const unsubXtermTheme = subscribeXtermThemeChange(syncXtermTheme);
          if (reused) {
            const curThemeKey = readXtermThemeKey();
            if (curThemeKey !== appliedThemeKey) {
              term.options.theme = readXtermTheme();
              appliedThemeKey = curThemeKey;
            }
            const wantBlink = props.paneFocused && props.active && props.visible && !props.overviewMode;
            if (term.options.cursorBlink !== wantBlink) {
              term.options.cursorBlink = wantBlink;
            }
          }

          let lastSentCols = initSentCols;
          let lastSentRows = initSentRows;
          let lastHostW = reused ? reusedHostW : 0;
          let lastHostH = reused ? reusedHostH : 0;
          let fitRafId = 0;
          let roDebounceId = 0;
          let resizeTimerId = 0;
          let initTimerId = 0;
          let webglTimerId = 0;
          let webglIdleId = 0;

          const cancelWebglAttach = () => {
            if (webglTimerId) {
              window.clearTimeout(webglTimerId);
              webglTimerId = 0;
            }
            if (webglIdleId) {
              const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
              if (typeof cic === "function") cic(webglIdleId);
              webglIdleId = 0;
            }
          };

          // Upgrade from DOM renderer to hardware-accelerated WebGL2 strictly off the open/paint critical path
          // so first-ever WebGL2 context creation and glyph-atlas rasterization never freeze terminal open.
          const scheduleWebglAttach = () => {
            if (disposed || props.overviewMode || !props.visible) return;
            if (hasWebglRenderer(termId)) {
              touchWebglRenderer(termId);
              return;
            }
            const webglCtor = getLoadedXterm()?.WebglAddon ?? null;
            if (!webglCtor) return;
            if (webglTimerId || webglIdleId) return;
            webglTimerId = window.setTimeout(() => {
              webglTimerId = 0;
              if (disposed || props.overviewMode || !props.visible || hasWebglRenderer(termId)) return;
              const runUpgrade = () => {
                webglIdleId = 0;
                if (disposed || props.overviewMode || !props.visible || termInstance !== term) return;
                const ctor = getLoadedXterm()?.WebglAddon ?? null;
                if (ctor) attachWebglRenderer(termId, term, ctor);
              };
              const ric = (
                window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }
              ).requestIdleCallback;
              if (typeof ric === "function") {
                webglIdleId = ric(runUpgrade, { timeout: 600 });
              } else {
                runUpgrade();
              }
            }, 280);
          };
          scheduleWebglAttachFn = scheduleWebglAttach;
          cancelWebglAttachFn = cancelWebglAttach;

          const sendPtyResize = (cols: number, rows: number, immediate: boolean) => {
            if (cols <= 0 || rows <= 0) return;
            if (cols === lastSentCols && rows === lastSentRows) return;
            const commit = () => {
              resizeTimerId = 0;
              if (disposed || cols <= 0 || rows <= 0) return;
              if (cols === lastSentCols && rows === lastSentRows) return;
              lastSentCols = cols;
              lastSentRows = rows;
              void api.terminalResize(termId, cols, rows).catch(() => {});
            };
            if (resizeTimerId) {
              window.clearTimeout(resizeTimerId);
              resizeTimerId = 0;
            }
            if (immediate || lastSentCols === 0) {
              commit();
            } else {
              resizeTimerId = window.setTimeout(commit, 60);
            }
          };

          const syncSize = (immediate = false) => {
            if (disposed || props.overviewMode || !props.visible || !hostRef) return;
            const cw = Math.round(hostRef.clientWidth);
            const ch = Math.round(hostRef.clientHeight);
            if (cw < 40 || ch < 40) return;
            // Fast path: when reopening a stashed terminal into the exact same pixel dimensions,
            // skip fit.proposeDimensions() + term.resize() to avoid any layout reflow.
            if (
              reused &&
              cw === lastHostW &&
              ch === lastHostH &&
              term.cols >= 4 &&
              term.rows >= 2 &&
              term.cols === lastSentCols &&
              term.rows === lastSentRows
            ) {
              return;
            }
            lastHostW = cw;
            lastHostH = ch;
            try {
              const proposed = fit.proposeDimensions();
              if (
                proposed &&
                proposed.cols >= 4 &&
                proposed.rows >= 2 &&
                (proposed.cols !== term.cols || proposed.rows !== term.rows)
              ) {
                // Resize directly using already-proposed dimensions (avoids fit.fit()'s duplicate proposeDimensions reflow).
                term.resize(proposed.cols, proposed.rows);
              }
              recordCellMetricsFromTerm();
              if (term.cols >= 4 && term.rows >= 2) {
                sendPtyResize(term.cols, term.rows, immediate);
              }
            } catch {
              // Ignore layout race
            }
          };
          syncSizeFn = syncSize;

          const scheduleSyncSize = (immediate = false) => {
            if (disposed || props.overviewMode || !props.visible) return;
            if (immediate) {
              if (roDebounceId) {
                window.clearTimeout(roDebounceId);
                roDebounceId = 0;
              }
              if (fitRafId) return;
              fitRafId = requestAnimationFrame(() => {
                fitRafId = 0;
                syncSize(true);
              });
              return;
            }
            // Coalesce continuous drag / drawer resize bursts instead of calling fit every 16ms frame
            if (roDebounceId) window.clearTimeout(roDebounceId);
            roDebounceId = window.setTimeout(() => {
              roDebounceId = 0;
              if (disposed || props.overviewMode || !props.visible || fitRafId) return;
              fitRafId = requestAnimationFrame(() => {
                fitRafId = 0;
                syncSize(false);
              });
            }, 48);
          };

          if (pendingOut) flushOutput();
          if (sessionLostEarly) {
            setStreamDisconnected(false);
            setSessionLost(true);
          } else if (exitedEarly) {
            setStreamDisconnected(false);
            props.onExited();
          }

          // Fit & focus: on fresh mount with already-estimated dimensions, paint immediately and verify
          // fit on the next rAF to avoid a duplicate synchronous reflow right after term.open().
          if (!reused && cwInit >= 40 && chInit >= 40) {
            recordCellMetricsFromTerm();
            if (!disposed && props.paneFocused && props.active && props.visible && !props.overviewMode) {
              term.focus();
            }
            fitRafId = requestAnimationFrame(() => {
              fitRafId = 0;
              syncSize(true);
            });
          } else {
            fitRafId = requestAnimationFrame(() => {
              fitRafId = 0;
              syncSize(true);
              if (!disposed && props.paneFocused && props.active && props.visible && !props.overviewMode) {
                term.focus();
              }
            });
            initTimerId = window.setTimeout(() => {
              initTimerId = 0;
              if (lastHostW === 0) syncSize(true);
            }, 120);
          }
          scheduleWebglAttach();

          term.attachCustomKeyEventHandler((ev) => {
            if (isAltGraphOrComposing(ev)) return true;
            const lowKey = ev.key.toLowerCase();
            if (
              (((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey) ||
                (ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey)) &&
              (/^[1-9]$/.test(ev.key) || /^(?:Digit|Numpad)[1-9]$/.test(ev.code))
            ) {
              return false;
            }
            if (
              ev.altKey &&
              !ev.ctrlKey &&
              !ev.metaKey &&
              !ev.shiftKey &&
              (/^[0-9]$/.test(ev.key) || /^(?:Digit|Numpad)[0-9]$/.test(ev.code))
            ) {
              return false;
            }
            if (ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && (ev.code === "KeyA" || lowKey === "a")) {
              return false;
            }
            if (ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey && (lowKey === "k" || lowKey === "o")) {
              return true;
            }
            if (isTerminalReadlinePassThroughEnabled() && isTerminalReadlineAltChord(ev)) {
              return true;
            }
            if (matchesAnyBoundAction(ev, undefined, { inTerminal: true, inInput: false })) {
              return false;
            }
            return true;
          });

          const dataDisp = term.onData((data) => {
            if (props.overviewMode || props.split.exited || sessionLost()) return;
            enqueueInput(props.transformInput ? props.transformInput(data) : data);
          });

          const ro = new ResizeObserver(() => {
            if (disposed || props.overviewMode || !props.visible || !hostRef) return;
            const cw = Math.round(hostRef.clientWidth);
            const ch = Math.round(hostRef.clientHeight);
            if (cw < 40 || ch < 40) return;
            if (cw === lastHostW && ch === lastHostH) return;
            scheduleSyncSize(lastHostW === 0);
          });
          ro.observe(hostRef);

          cleanupFn = () => {
            if (mountRafId) cancelAnimationFrame(mountRafId);
            if (fitRafId) cancelAnimationFrame(fitRafId);
            if (writeRafId) cancelAnimationFrame(writeRafId);
            if (roDebounceId) window.clearTimeout(roDebounceId);
            if (resizeTimerId) window.clearTimeout(resizeTimerId);
            if (initTimerId) window.clearTimeout(initTimerId);
            cancelWebglAttach();
            pendingInput = "";
            pendingOut = "";
            pendingSearch = null;
            reconnectStreamFn = null;
            ensureStreamFn = null;
            disconnectStreamFn = null;
            ensureMountedFn = null;
            syncSizeFn = null;
            scheduleWebglAttachFn = null;
            cancelWebglAttachFn = null;
            props.onRegister(termId, null);
            fileLinkDisp.dispose();
            searchDisp?.dispose();
            unsubXtermTheme();
            ro.disconnect();
            dataDisp.dispose();
            activeSub?.close();
            activeSub = null;
            termInstance = null;
            searchInstance = null;
            const shouldDestroy = props.split.exited || exitedInSession || isTerminalDisposing(termId);
            if (!shouldDestroy) {
              // Keep WebGL2 renderer & glyph atlas warm inside the bounded 4-context LRU pool so
              // reopening this terminal reattaches in <1ms with zero shader/atlas rebuild.
              term.options.cursorBlink = false;
              stashDetachedTerminal(termId, {
                term,
                fit,
                containerEl,
                lastByteCursor,
                lastSentCols,
                lastSentRows,
                themeKey: appliedThemeKey,
                lastHostW,
                lastHostH,
                dispose: () => {
                  detachWebglRenderer(termId);
                  try {
                    term.dispose();
                  } catch {}
                  if (containerEl.parentNode) {
                    containerEl.parentNode.removeChild(containerEl);
                  }
                },
              });
            } else {
              clearTerminalDisposing(termId);
              if (containerEl.parentNode) {
                containerEl.parentNode.removeChild(containerEl);
              }
              scheduleTerminalDispose(() => {
                detachWebglRenderer(termId);
                try {
                  term.dispose();
                } catch {}
              });
            }
          };
        };

        const mountWithModules = ({
          Terminal: XTerm,
          FitAddon: XFit,
          WebLinksAddon: XWebLinks,
        }: XtermRuntimeModules) => {
          if (disposed || !hostRef) return;
          const fontPrefs = readTerminalFontPrefs();
          const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
          const fontKey = `${fontPrefs.fontFamily}|${fontPrefs.fontSize}|${dpr}`;
          const spawnSize = peekInitialPtySize(termId);
          const cwInit = Math.round(hostRef.clientWidth);
          const chInit = Math.round(hostRef.clientHeight);
          const cell = getCachedCellMetrics(fontKey);
          let initCols = spawnSize?.cols ?? 80;
          let initRows = spawnSize?.rows ?? 24;
          if (cwInit >= 40 && chInit >= 40) {
            const cellW = cell?.width ?? Math.max(6, fontPrefs.fontSize * 0.612);
            const cellH = cell?.height ?? Math.max(12, fontPrefs.fontSize * 1.385);
            initCols = Math.max(16, Math.min(260, Math.floor((cwInit - 15) / cellW)));
            initRows = Math.max(4, Math.min(120, Math.floor(chInit / cellH)));
          }

          const containerEl = document.createElement("div");
          containerEl.style.width = "100%";
          containerEl.style.height = "100%";
          hostRef.replaceChildren(containerEl);

          const term = new XTerm({
            cols: initCols,
            rows: initRows,
            cursorBlink: props.paneFocused && props.active && props.visible && !props.overviewMode,
            fontFamily: fontPrefs.fontFamily,
            fontSize: fontPrefs.fontSize,
            lineHeight: 1.05,
            letterSpacing: 0,
            customGlyphs: true,
            scrollback: 3000,
            allowProposedApi: true,
            theme: readXtermTheme(),
          });
          const fit = new XFit();
          const webLinks = new XWebLinks((_event, uri) => {
            const safe = safeExternalOpenUrl(uri);
            if (safe) window.open(safe, "_blank", "noopener,noreferrer");
          });

          term.loadAddon(fit);
          term.loadAddon(webLinks);
          term.open(containerEl);

          wireTerm(
            term,
            fit,
            containerEl,
            fontKey,
            false,
            spawnSize?.cols ?? 0,
            spawnSize?.rows ?? 0,
            cwInit,
            chInit,
          );
        };

        // Fast path: reattach an already-live detached XTerm instance with zero XTerm construction,
        // zero WebGL/atlas rebuild, zero _measure() reflows, and zero scrollback replay.
        const reused = cachedEntry ?? takeDetachedTerminal(termId);
        cachedEntry = null;
        if (reused) {
          if (reused.lastByteCursor && !lastByteCursor) {
            lastByteCursor = reused.lastByteCursor;
          }
          const fontPrefs = readTerminalFontPrefs();
          const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
          const fontKey = `${fontPrefs.fontFamily}|${fontPrefs.fontSize}|${dpr}`;
          hostRef.replaceChildren(reused.containerEl);
          // Defer size/focus sync onto the next rAF so drawer/strip layout settles first with zero forced reflow.
          wireTerm(
            reused.term,
            reused.fit,
            reused.containerEl,
            fontKey,
            true,
            reused.lastSentCols,
            reused.lastSentRows,
            0,
            0,
            reused.themeKey,
            reused.lastHostW ?? 0,
            reused.lastHostH ?? 0,
          );
          return;
        }

        const syncMods = getLoadedXterm();
        if (syncMods) {
          // Defer xterm open onto the next animation frame so drawer/strip expansion paints first
          // without forcing a synchronous layout reflow over sibling panes.
          mountRafId = requestAnimationFrame(() => {
            mountRafId = 0;
            mountWithModules(syncMods);
          });
        } else {
          void loadXterm()
            .then(mountWithModules)
            .catch(() => {
              xtermMountStarted = false;
            });
        }
      };

      ensureMountedFn = startXtermMount;
      if (props.visible) {
        connectStream();
        startXtermMount();
      }

      return () => {
        disposed = true;
        clearInitialPtySize(termId);
        if (cachedEntry) {
          stashDetachedTerminal(termId, cachedEntry);
          cachedEntry = null;
        }
        if (mountRafId) {
          cancelAnimationFrame(mountRafId);
          mountRafId = 0;
        }
        if (cleanupFn) {
          cleanupFn();
        } else {
          if (writeRafId) cancelAnimationFrame(writeRafId);
          pendingOut = "";
          reconnectStreamFn = null;
          ensureStreamFn = null;
          disconnectStreamFn = null;
          ensureMountedFn = null;
          syncSizeFn = null;
          scheduleWebglAttachFn = null;
          cancelWebglAttachFn = null;
          activeSub?.close();
          activeSub = null;
        }
      };
    },
  );

  // Open terminal SSE and mount xterm lazily only while visible (zero hidden warm-strip XTerm overhead,
  // and frees multiplexed slots across hidden tabs & warm workspaces).
  createEffect(
    () => props.visible && !props.split.exited,
    (vis) => {
      const id = props.split.info.id;
      if (vis) {
        ensureMountedFn?.();
        ensureStreamFn?.();
        if (termInstance) {
          if (hasWebglRenderer(id)) {
            touchWebglRenderer(id);
          } else {
            scheduleWebglAttachFn?.();
          }
          requestAnimationFrame(() => syncSizeFn?.(true));
        }
      } else {
        cancelWebglAttachFn?.();
        disconnectStreamFn?.();
      }
    },
  );

  createEffect(
    () => props.paneFocused && props.active && props.visible && !props.overviewMode,
    (shouldBlink) => {
      if (termInstance && termInstance.options.cursorBlink !== shouldBlink) {
        termInstance.options.cursorBlink = shouldBlink;
      }
      if (shouldBlink && termInstance) {
        const id = props.split.info.id;
        if (hasWebglRenderer(id)) {
          touchWebglRenderer(id);
        } else {
          scheduleWebglAttachFn?.();
        }
      }
      if (shouldBlink && termInstance && hostRef) {
        const rafId = requestAnimationFrame(() => {
          if (!termInstance || !hostRef || !props.paneFocused || !props.active || !props.visible || props.overviewMode) {
            return;
          }
          const ae = document.activeElement as HTMLElement | null;
          const paneRoot = hostRef.closest(".t3-term-surface");
          const inLocalInput = Boolean(
            ae &&
              paneRoot?.contains(ae) &&
              (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA") &&
              !ae.classList.contains("xterm-helper-textarea"),
          );
          if (!inLocalInput && !hostRef.contains(ae)) {
            termInstance.focus();
          }
        });
        return () => cancelAnimationFrame(rafId);
      }
    },
  );

  return (
    <div
      class={`t3-term-slot ${props.multiSplit && props.active ? "active" : ""}`}
      onMouseDown={() => props.onActivate()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        props.onActivate();
        props.onOpenContextMenu(props.split.info.id, e.clientX, e.clientY);
      }}
    >
      <Show when={props.multiSplit}>
        <div class="t3-term-split-bar">
          <span class={props.split.exited ? "t-dot" : "t-dot ok"} />
          <span class="t3-term-split-label">
            {shortShellName(props.split.info.shell)} · {shortCwdTail(props.split.info.cwd)}
          </span>
          <span class="spacer" />
          <Show when={props.onRequestCloseSplit}>
            <button
              type="button"
              class="t3-term-tab-close"
              title="Close split"
              aria-label="Close terminal split"
              onClick={(e) => {
                e.stopPropagation();
                props.onRequestCloseSplit?.();
              }}
            >
              ×
            </button>
          </Show>
        </div>
      </Show>
      <Show when={sessionLost() && !props.split.exited}>
        <div class="t3-term-warn-bar">
          <span>Shell session ended (server restarted). Scrollback preserved.</span>
          <div style="display:flex;align-items:center;gap:6px;">
            <Show when={props.onRestartSplit}>
              <button
                type="button"
                class="mini-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onRestartSplit?.();
                }}
              >
                New shell
              </button>
            </Show>
            <button
              type="button"
              class="mini-btn"
              onClick={(e) => {
                e.stopPropagation();
                props.onExited();
              }}
            >
              Close
            </button>
          </div>
        </div>
      </Show>
      <Show when={streamDisconnected() && !sessionLost() && !props.split.exited}>
        <div class="t3-term-warn-bar">
          <span>Terminal stream disconnected.</span>
          <button
            type="button"
            class="mini-btn"
            onClick={(e) => {
              e.stopPropagation();
              reconnectStreamFn?.();
            }}
          >
            Reconnect
          </button>
        </div>
      </Show>
      <div ref={hostRef} class="term-host" style="flex:1;min-height:0;" />
    </div>
  );
}

interface TerminalSurfaceCoreProps {
  cwd: string;
  state: TerminalSurfaceState;
  onStateChange: (next: TerminalSurfaceState) => void;
  focused: boolean;
  hidden?: boolean;
  overviewMode: boolean;
  zenFocused?: boolean;
  columnWidth?: ColumnWidthPreset;
  isStacked?: boolean;
  canConsumeRight?: boolean;
  onFocus?: () => void;
  onToggleZenFocus?: () => void;
  onCycleWidth?: () => void;
  onConsumeRight?: () => void;
  onExpel?: () => void;
  onSpawnChatRight?: () => void;
  onSendToAgent?: (snippet: string) => void;
  onOpenFileRef?: (path: string, line?: number) => void;
  onCloseSurface: () => void;
  /** Optional external signal that requests closing the whole surface (e.g. Alt+W on strip column). */
  registerRequestClose?: (fn: (() => void) | null) => void;
}

function TerminalSurfaceCore(props: TerminalSurfaceCoreProps) {
  const [findOpen, setFindOpen] = createSignal(false);
  const [findQuery, setFindQuery] = createSignal("");
  const [caseSensitive, setCaseSensitive] = createSignal(false);
  const [useRegex, setUseRegex] = createSignal(false);
  const [findIdx, setFindIdx] = createSignal(-1);
  const [findCount, setFindCount] = createSignal(0);
  const [busyAction, setBusyAction] = createSignal(false);
  const [paneError, setPaneError] = createSignal("");
  const [moreOpen, setMoreOpen] = createSignal(false);
  const [ctrlArmed, setCtrlArmed] = createSignal(false);

  const transformTouchInput = (data: string): string => {
    if (!ctrlArmed() || !data) return data;
    setCtrlArmed(false);
    if (data.length === 1) {
      const code = data.toUpperCase().charCodeAt(0);
      if (code >= 64 && code <= 95) {
        return String.fromCharCode(code - 64);
      }
    }
    return data;
  };

  const sendTouchKey = (seq: string, ctrlSeq?: string) => {
    const h = getActiveHandle();
    if (!h) return;
    if (ctrlArmed() && ctrlSeq) {
      setCtrlArmed(false);
      h.sendInput(ctrlSeq);
    } else {
      h.sendInput(seq);
    }
    focusActiveTerminal();
  };
  const [confirmClose, setConfirmClose] = createSignal<
    | { target: "surface" }
    | { target: "tab"; tabId: string }
    | { target: "split"; tabId: string; termId: string }
    | null
  >(null);
  const [ctxMenu, setCtxMenu] = createSignal<ContextMenuState | null>(null);

  let findInputRef: HTMLInputElement | undefined;
  const handles = new Map<string, TerminalSlotHandle>();

  const activeTab = createMemo<TerminalTabGroup | null>(() => {
    const st = props.state;
    return st.tabs.find((t) => t.id === st.activeTabId) ?? st.tabs[0] ?? null;
  });

  const activeSplit = createMemo<TerminalSplitEntry | null>(() => {
    const tab = activeTab();
    if (!tab) return null;
    return tab.splits.find((s) => s.info.id === tab.activeSplitId) ?? tab.splits[0] ?? null;
  });

  const anyRunningInSurface = createMemo(() =>
    props.state.tabs.some((t) => t.splits.some((s) => !s.exited)),
  );

  const registerHandle = (id: string, handle: TerminalSlotHandle | null) => {
    if (handle) handles.set(id, handle);
    else handles.delete(id);
  };

  const getActiveHandle = (): TerminalSlotHandle | null => {
    const sid = activeSplit()?.info.id;
    if (sid && handles.has(sid)) return handles.get(sid) ?? null;
    const first = handles.values().next();
    return first.done ? null : first.value;
  };

  const focusActiveTerminal = () => {
    requestAnimationFrame(() => {
      if (!props.overviewMode && !findOpen()) {
        getActiveHandle()?.focus();
      }
    });
  };

  const searchOpts = (overrides?: Partial<ISearchOptions>): ISearchOptions => ({
    caseSensitive: overrides?.caseSensitive ?? caseSensitive(),
    regex: overrides?.regex ?? useRegex(),
    incremental: overrides?.incremental ?? false,
  });

  const runTerminalSearch = (query: string, overrides?: Partial<ISearchOptions>) => {
    setFindQuery(query);
    const h = getActiveHandle();
    if (!h) return;
    if (!query.trim()) {
      h.clearSearch();
      setFindIdx(-1);
      setFindCount(0);
      return;
    }
    h.findNext(query, searchOpts({ ...overrides, incremental: true }));
  };

  const stepTerminalSearch = (dir: 1 | -1) => {
    const q = findQuery().trim();
    const h = getActiveHandle();
    if (!h || !q) return;
    if (dir > 0) h.findNext(q, searchOpts());
    else h.findPrevious(q, searchOpts());
  };

  const closeFindBar = () => {
    setFindOpen(false);
    getActiveHandle()?.clearSearch();
    focusActiveTerminal();
  };

  const captureForAgent = (termId?: string) => {
    if (!props.onSendToAgent) return;
    const h = (termId ? handles.get(termId) : getActiveHandle()) ?? getActiveHandle();
    if (!h) return;
    const excerpt = h.extractExcerpt();
    if (excerpt) props.onSendToAgent(excerpt);
  };

  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  const spawnNewTab = async () => {
    if (busyAction() || props.state.tabs.length >= MAX_TABS_PER_SURFACE || disposed) return;
    setBusyAction(true);
    setPaneError("");
    try {
      const targetCwd = activeSplit()?.info.cwd || props.cwd || ".";
      const info = await api.createTerminal({ cwd: targetCwd });
      if (disposed) {
        void api.closeTerminal(info.id).catch(() => {});
        return;
      }
      props.onStateChange(addTabGroup(props.state, info));
      focusActiveTerminal();
    } catch (err) {
      if (!disposed) {
        setPaneError(err instanceof Error ? `Could not open terminal tab: ${err.message}` : "Could not open terminal tab");
      }
    } finally {
      if (!disposed) setBusyAction(false);
    }
  };

  const spawnSplit = async (direction: "right" | "down") => {
    const tab = activeTab();
    if (!tab || busyAction() || tab.splits.length >= MAX_SPLITS_PER_TAB || disposed) return;
    setBusyAction(true);
    setPaneError("");
    try {
      const targetCwd = activeSplit()?.info.cwd || props.cwd || ".";
      const info = await api.createTerminal({ cwd: targetCwd });
      if (disposed) {
        void api.closeTerminal(info.id).catch(() => {});
        return;
      }
      props.onStateChange(addSplitToTab(props.state, tab.id, info, direction));
      focusActiveTerminal();
    } catch (err) {
      if (!disposed) {
        setPaneError(err instanceof Error ? `Could not split terminal: ${err.message}` : "Could not split terminal");
      }
    } finally {
      if (!disposed) setBusyAction(false);
    }
  };

  const restartSplitById = async (targetTermId?: string) => {
    const split = targetTermId
      ? props.state.tabs.flatMap((t) => t.splits).find((s) => s.info.id === targetTermId) ?? activeSplit()
      : activeSplit();
    if (!split || busyAction() || disposed) return;
    setBusyAction(true);
    setPaneError("");
    try {
      const oldId = split.info.id;
      const targetCwd = split.info.cwd || props.cwd || ".";
      const nextInfo = await api.createTerminal({ cwd: targetCwd });
      if (disposed) {
        void api.closeTerminal(nextInfo.id).catch(() => {});
        return;
      }
      markTerminalDisposing(oldId);
      props.onStateChange(replaceTerminalInState(props.state, oldId, nextInfo));
      void api.closeTerminal(oldId).catch(() => {});
      focusActiveTerminal();
    } catch (err) {
      if (!disposed) {
        setPaneError(err instanceof Error ? `Could not restart shell: ${err.message}` : "Could not restart shell");
      }
    } finally {
      if (!disposed) setBusyAction(false);
    }
  };
  const restartActiveSplit = () => restartSplitById();

  const finalizeCloseSurface = () => {
    setConfirmClose(null);
    props.onCloseSurface();
  };

  const finalizeCloseTab = (tabId: string) => {
    setConfirmClose(null);
    const res = closeTabGroup(props.state, tabId);
    for (const id of res.closedTermIds) {
      markTerminalDisposing(id);
    }
    props.onStateChange(res.next);
    for (const id of res.closedTermIds) {
      void api.closeTerminal(id).catch(() => {});
    }
    if (res.next.tabs.length === 0) {
      props.onCloseSurface();
    } else {
      focusActiveTerminal();
    }
  };

  const finalizeCloseSplit = (tabId: string, termId: string) => {
    setConfirmClose(null);
    const res = closeSplitInTab(props.state, tabId, termId);
    if (res.closedTermIds.length === 0) return;
    for (const id of res.closedTermIds) {
      markTerminalDisposing(id);
    }
    props.onStateChange(res.next);
    for (const id of res.closedTermIds) {
      void api.closeTerminal(id).catch(() => {});
    }
    if (res.next.tabs.length === 0) {
      props.onCloseSurface();
    } else {
      focusActiveTerminal();
    }
  };

  const requestCloseSurface = () => {
    if (anyRunningInSurface() && shouldConfirmTerminalClose()) {
      setConfirmClose({ target: "surface" });
      return;
    }
    finalizeCloseSurface();
  };

  const requestCloseTab = (tabId: string) => {
    const tab = props.state.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const running = tab.splits.some((s) => !s.exited);
    if (running && shouldConfirmTerminalClose()) {
      setConfirmClose({ target: "tab", tabId });
      return;
    }
    finalizeCloseTab(tabId);
  };

  const requestCloseSplit = (tabId: string, termId: string) => {
    const tab = props.state.tabs.find((t) => t.id === tabId);
    const split = tab?.splits.find((s) => s.info.id === termId);
    if (!tab || !split) return;
    if (!split.exited && shouldConfirmTerminalClose()) {
      setConfirmClose({ target: "split", tabId, termId });
      return;
    }
    finalizeCloseSplit(tabId, termId);
  };

  createEffect(
    () => props.registerRequestClose,
    (reg) => {
      reg?.(requestCloseSurface);
      return () => reg?.(null);
    },
  );

  const startSplitDividerDrag = (tab: TerminalTabGroup, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const container = (e.currentTarget as HTMLElement).parentElement;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const isVert = tab.splitDir === "down";
    const total = isVert ? rect.height : rect.width;
    if (total < 40) return;

    const onMove = (ev: MouseEvent) => {
      const pos = isVert ? ev.clientY - rect.top : ev.clientX - rect.left;
      const ratio = clampSplitRatio(pos / total);
      props.onStateChange(setTabSplitRatio(props.state, tab.id, ratio));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = isVert ? "row-resize" : "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const openContextMenu = (termId: string, x: number, y: number) => {
    const h = handles.get(termId);
    if (!h) return;
    const clampedX = Math.min(x, Math.max(12, window.innerWidth - 230));
    const clampedY = Math.min(y, Math.max(12, window.innerHeight - 330));
    const items: ContextMenuItem[] = [];

    if (props.onSendToAgent) {
      items.push({
        label: "Attach selection as context chip",
        hint: "⌘↗",
        onSelect: () => {
          const sel = h.getSelection().trim() || h.extractExcerpt().trim();
          if (!sel) return;
          const lines = sel.split(/\r?\n/).length;
          window.dispatchEvent(
            new CustomEvent("duet:attach-context-tag", {
              detail: {
                kind: "paste",
                key: `term-ctx:${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                label: `Terminal · ${lines} line${lines === 1 ? "" : "s"}`,
                lines,
                content: sel.slice(0, 12000),
              },
            }),
          );
        },
      });
      items.push({
        label: "Send excerpt to chat",
        hint: "↗",
        onSelect: () => captureForAgent(termId),
      });
    }
    items.push({
      label: "Copy",
      sep: Boolean(props.onSendToAgent),
      onSelect: () => {
        const sel = h.getSelection();
        if (sel) void navigator.clipboard?.writeText(sel).catch(() => {});
      },
    });
    items.push({
      label: "Paste",
      onSelect: () => {
        void navigator.clipboard
          ?.readText()
          .then((txt) => {
            if (txt) h.paste(txt);
          })
          .catch(() => {});
      },
    });
    items.push({
      label: "Select all",
      onSelect: () => h.selectAll(),
    });
    items.push({
      label: "Find…",
      hint: "Ctrl+Shift+F",
      sep: true,
      onSelect: () => {
        setFindOpen(true);
        getActiveHandle()?.preloadSearch();
        requestAnimationFrame(() => {
          findInputRef?.focus();
          findInputRef?.select();
        });
      },
    });
    if ((activeTab()?.splits.length ?? 0) < MAX_SPLITS_PER_TAB) {
      items.push({
        label: "Split right",
        onSelect: () => void spawnSplit("right"),
      });
      items.push({
        label: "Split down",
        onSelect: () => void spawnSplit("down"),
      });
    }
    if (props.state.tabs.length < MAX_TABS_PER_SURFACE) {
      items.push({
        label: "New tab",
        onSelect: () => void spawnNewTab(),
      });
    }
    items.push({
      label: "Clear",
      sep: true,
      onSelect: () => {
        h.clear();
        h.focus();
      },
    });
    items.push({
      label: "Restart shell",
      onSelect: () => void restartActiveSplit(),
    });
    items.push({
      label: "Jump to latest",
      onSelect: () => {
        h.scrollToBottom();
        h.focus();
      },
    });

    setCtxMenu({ x: clampedX, y: clampedY, title: "Terminal", items });
  };

  if (typeof window !== "undefined") {
    const closeMenus = () => {
      if (ctxMenu()) setCtxMenu(null);
      if (moreOpen()) setMoreOpen(false);
    };
    window.addEventListener("mousedown", closeMenus);
    onCleanup(() => window.removeEventListener("mousedown", closeMenus));
  }

  return (
    <div
      class="t3-term-surface is-pane"
      onMouseDown={() => {
        props.onFocus?.();
        if (!props.overviewMode && !findOpen()) {
          setTimeout(() => getActiveHandle()?.focus(), 0);
        }
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
          e.preventDefault();
          e.stopPropagation();
          setFindOpen(true);
          getActiveHandle()?.preloadSearch();
          requestAnimationFrame(() => {
            findInputRef?.focus();
            findInputRef?.select();
          });
        } else if (e.key === "Escape") {
          if (ctxMenu()) {
            setCtxMenu(null);
          } else if (moreOpen()) {
            setMoreOpen(false);
          } else if (confirmClose()) {
            setConfirmClose(null);
          } else if (findOpen()) {
            e.preventDefault();
            e.stopPropagation();
            closeFindBar();
          }
        }
      }}
    >
      {/* Calm Single-Row Terminal Bar */}
      <header class="t3-term-bar">
        <div class="t3-term-bar-left">
          <span class="t3-term-brand-ico" aria-hidden="true">
            <IconTerminal size={12} />
          </span>

          <div class="t3-term-tabs" role="tablist" aria-label="Terminal tabs">
            <For each={props.state.tabs} keyed={(t) => t.id}>
              {(tab, idx) => {
                const isActive = () => tab().id === activeTab()?.id;
                const tabExited = () => tab().splits.every((s) => s.exited);
                return (
                  <div
                    role="tab"
                    tabindex={0}
                    aria-selected={isActive() ? "true" : "false"}
                    class={`t3-term-tab ${isActive() ? "active" : ""} ${tabExited() ? "exited" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onStateChange(selectTabGroup(props.state, tab().id));
                      focusActiveTerminal();
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        e.stopPropagation();
                        requestCloseTab(tab().id);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        props.onStateChange(selectTabGroup(props.state, tab().id));
                        focusActiveTerminal();
                      }
                    }}
                  >
                    <span class={`t-dot ${tabExited() ? "" : "ok"}`} />
                    <span class="t3-term-tab-label">{formatTabLabel(tab(), idx())}</span>
                    <Show when={props.state.tabs.length > 1}>
                      <button
                        type="button"
                        class="t3-term-tab-close"
                        title="Close terminal tab"
                        aria-label="Close terminal tab"
                        onClick={(e) => {
                          e.stopPropagation();
                          requestCloseTab(tab().id);
                        }}
                      >
                        ×
                      </button>
                    </Show>
                  </div>
                );
              }}
            </For>

            <Show when={!props.overviewMode && props.state.tabs.length < MAX_TABS_PER_SURFACE}>
              <button
                type="button"
                class="t3-term-add-btn"
                disabled={busyAction()}
                title="New terminal tab"
                aria-label="New terminal tab"
                onClick={(e) => {
                  e.stopPropagation();
                  void spawnNewTab();
                }}
              >
                <IconPlus size={11} />
              </button>
            </Show>
          </div>

          <Show when={activeSplit()?.info.cwd}>
            <span class="t3-term-cwd" title={activeSplit()!.info.cwd}>
              {shortCwdTail(activeSplit()!.info.cwd)}
            </span>
          </Show>
        </div>

        <Show when={!props.overviewMode}>
          <div class="t3-term-bar-right" onMouseDown={(e) => e.stopPropagation()}>
            <Show when={props.onSendToAgent}>
              <button
                type="button"
                class="t3-term-pill-btn"
                title="Send selection (or last 40 lines) to chat"
                onClick={() => captureForAgent()}
              >
                ↗ Chat
              </button>
            </Show>

            <button
              type="button"
              class="t3-term-ico-btn"
              disabled={busyAction() || (activeTab()?.splits.length ?? 0) >= MAX_SPLITS_PER_TAB}
              title="Split right"
              aria-label="Split terminal right"
              onClick={() => void spawnSplit("right")}
            >
              ◫
            </button>
            <button
              type="button"
              class="t3-term-ico-btn"
              disabled={busyAction() || (activeTab()?.splits.length ?? 0) >= MAX_SPLITS_PER_TAB}
              title="Split down"
              aria-label="Split terminal down"
              onClick={() => void spawnSplit("down")}
            >
              ⬓
            </button>
            <button
              type="button"
              class={`t3-term-ico-btn ${findOpen() ? "active" : ""}`}
              title="Find in terminal (Ctrl+Shift+F)"
              aria-label="Find in terminal"
              onClick={() => {
                if (findOpen()) closeFindBar();
                else {
                  setFindOpen(true);
                  getActiveHandle()?.preloadSearch();
                  requestAnimationFrame(() => findInputRef?.focus());
                }
              }}
            >
              <IconSearch size={12} />
            </button>

            <div class="menu-anchor">
              <button
                type="button"
                class={`t3-term-ico-btn ${moreOpen() ? "active" : ""}`}
                title="Terminal actions"
                aria-label="More terminal actions"
                onClick={(e) => {
                  e.stopPropagation();
                  setMoreOpen((v) => !v);
                }}
              >
                ⋯
              </button>
              <Show when={moreOpen()}>
                <div class="glass-menu t3-term-more-menu" onMouseDown={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreOpen(false);
                      getActiveHandle()?.clear();
                      focusActiveTerminal();
                    }}
                  >
                    <span class="menu-glyph">⌫</span>
                    <span class="menu-row-label">Clear terminal</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    disabled={busyAction()}
                    onClick={() => {
                      setMoreOpen(false);
                      void restartActiveSplit();
                    }}
                  >
                    <span class="menu-glyph">↻</span>
                    <span class="menu-row-label">Restart shell</span>
                  </button>
                  <Show when={!props.zenFocused}>
                    <div class="menu-sep" />
                    <Show when={props.onCycleWidth && props.columnWidth}>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setMoreOpen(false);
                          props.onCycleWidth?.();
                        }}
                      >
                        <span class="menu-glyph">{WIDTH_LABELS[props.columnWidth!]}</span>
                        <span class="menu-row-label">Cycle column width</span>
                        <kbd>Alt+R</kbd>
                      </button>
                    </Show>
                    <Show when={props.isStacked && props.onExpel}>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setMoreOpen(false);
                          props.onExpel?.();
                        }}
                      >
                        <span class="menu-glyph">↗</span>
                        <span class="menu-row-label">Expel pane</span>
                        <kbd>Alt+E</kbd>
                      </button>
                    </Show>
                    <Show when={!props.isStacked && props.canConsumeRight && props.onConsumeRight}>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setMoreOpen(false);
                          props.onConsumeRight?.();
                        }}
                      >
                        <span class="menu-glyph">⇳</span>
                        <span class="menu-row-label">Stack right column</span>
                        <kbd>Alt+C</kbd>
                      </button>
                    </Show>
                    <Show when={props.onSpawnChatRight}>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setMoreOpen(false);
                          props.onSpawnChatRight?.();
                        }}
                      >
                        <span class="menu-glyph">+</span>
                        <span class="menu-row-label">New chat right</span>
                        <kbd>Alt+N</kbd>
                      </button>
                    </Show>
                  </Show>
                </div>
              </Show>
            </div>

            <Show when={props.onToggleZenFocus}>
              <button
                type="button"
                class={`t3-term-ico-btn ${props.zenFocused ? "active" : ""}`}
                title={props.zenFocused ? "Back to strip (Alt+F)" : "Focus terminal (Alt+F)"}
                aria-label={props.zenFocused ? "Unfocus terminal" : "Focus terminal"}
                onClick={() => props.onToggleZenFocus?.()}
              >
                {props.zenFocused ? "⤡" : "⤢"}
              </button>
            </Show>

            <Show when={!props.zenFocused}>
              <button
                type="button"
                class="t3-term-ico-btn"
                title="Close terminal (Alt+W)"
                aria-label="Close terminal"
                onClick={requestCloseSurface}
              >
                <IconClose size={12} />
              </button>
            </Show>
          </div>
        </Show>
      </header>

      <Show when={paneError()}>
        <div role="alert" class="t3-term-err-bar" onMouseDown={(e) => e.stopPropagation()}>
          <span style="flex:1;">{paneError()}</span>
          <button type="button" class="mini-btn" aria-label="Dismiss terminal error" onClick={() => setPaneError("")}>
            Dismiss
          </button>
        </div>
      </Show>

      <Show when={confirmClose()}>
        {(cc) => (
          <div class="t3-term-confirm-bar" onMouseDown={(e) => e.stopPropagation()}>
            <span style="color:var(--warn);font-weight:500;">
              {cc().target === "surface"
                ? "Terminal process is still running. Close terminal?"
                : cc().target === "tab"
                  ? "Shell in this tab is still running. Close tab?"
                  : "Split shell is still running. Close split?"}
            </span>
            <span class="spacer" />
            <button
              type="button"
              class="mini-btn"
              onClick={() => {
                try {
                  localStorage.setItem("duet.confirm.closeTerminal", "false");
                } catch {}
                const cur = cc();
                if (cur.target === "surface") finalizeCloseSurface();
                else if (cur.target === "tab") finalizeCloseTab(cur.tabId);
                else finalizeCloseSplit(cur.tabId, cur.termId);
              }}
            >
              Don't ask again
            </button>
            <button type="button" class="mini-btn" onClick={() => setConfirmClose(null)}>
              Cancel
            </button>
            <button
              type="button"
              class="mini-btn danger-text"
              onClick={() => {
                const cur = cc();
                if (cur.target === "surface") finalizeCloseSurface();
                else if (cur.target === "tab") finalizeCloseTab(cur.tabId);
                else finalizeCloseSplit(cur.tabId, cur.termId);
              }}
            >
              Close
            </button>
          </div>
        )}
      </Show>

      <Show when={findOpen() && !props.overviewMode}>
        <div class="tp-find-bar term-find-bar" onMouseDown={(e) => e.stopPropagation()}>
          <input
            ref={findInputRef}
            type="text"
            class="tp-find-input"
            placeholder="Find in terminal…"
            value={findQuery()}
            onInput={(e) => runTerminalSearch(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                stepTerminalSearch(e.shiftKey ? -1 : 1);
              } else if (e.key === "Escape") {
                e.stopPropagation();
                closeFindBar();
              }
            }}
          />
          <button
            type="button"
            class={`icon-btn ${caseSensitive() ? "active" : ""}`}
            title="Match case"
            aria-label="Match case"
            onClick={() => {
              const next = !caseSensitive();
              setCaseSensitive(next);
              if (findQuery()) runTerminalSearch(findQuery(), { caseSensitive: next });
            }}
          >
            Aa
          </button>
          <button
            type="button"
            class={`icon-btn ${useRegex() ? "active" : ""}`}
            title="Use regular expression"
            aria-label="Use regular expression"
            onClick={() => {
              const next = !useRegex();
              setUseRegex(next);
              if (findQuery()) runTerminalSearch(findQuery(), { regex: next });
            }}
          >
            .*
          </button>
          <span class="tp-find-count">
            {findCount() > 0 ? `${Math.max(0, findIdx()) + 1}/${findCount()}` : findQuery().trim() ? "0" : ""}
          </span>
          <button
            type="button"
            class="icon-btn"
            title="Previous match (Shift+Enter)"
            aria-label="Previous match"
            onClick={() => stepTerminalSearch(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            class="icon-btn"
            title="Next match (Enter)"
            aria-label="Next match"
            onClick={() => stepTerminalSearch(1)}
          >
            ↓
          </button>
          <button type="button" class="icon-btn" title="Close search" aria-label="Close search" onClick={closeFindBar}>
            ×
          </button>
        </div>
      </Show>

      {/* Keep mounted tabs alive in the DOM (hidden via display:none when inactive) so switching tabs preserves xterm buffers & scrollback */}
      <div class="term-host-wrap t3-term-body">
        <For each={props.state.tabs} keyed={(t) => t.id}>
          {(tab) => {
            const isTabVisible = () => tab().id === activeTab()?.id;
            const splitCount = () => tab().splits.length;
            const isTwoSplit = () => splitCount() === 2;
            const isVerticalTwo = () => isTwoSplit() && tab().splitDir === "down";
            const gridContainerStyle = () => {
              const vis = isTabVisible();
              const baseDisplay = vis ? (splitCount() <= 1 ? "flex" : isTwoSplit() ? "flex" : "grid") : "none";
              if (splitCount() <= 1) {
                return `display:${baseDisplay};flex:1;min-height:0;width:100%;height:100%;`;
              }
              if (isTwoSplit()) {
                return `display:${baseDisplay};flex-direction:${isVerticalTwo() ? "column" : "row"};flex:1;min-height:0;width:100%;height:100%;`;
              }
              return `display:${baseDisplay};grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:1px;background:var(--border-strong);flex:1;min-height:0;width:100%;height:100%;`;
            };

            return (
              <div style={gridContainerStyle()}>
                <For each={tab().splits} keyed={(s) => s.info.id}>
                  {(split, splitIdx) => {
                    const slotWrapStyle = () => {
                      if (!isTwoSplit()) return "display:flex;flex:1 1 0%;min-width:0;min-height:0;";
                      const pct = splitIdx() === 0 ? tab().splitRatio * 100 : (1 - tab().splitRatio) * 100;
                      return `display:flex;flex:0 0 calc(${pct.toFixed(3)}% - 2.5px);min-width:0;min-height:0;`;
                    };
                    return (
                      <>
                        <Show when={isTwoSplit() && splitIdx() === 1}>
                          <div
                            class={`t3-term-split-sash ${isVerticalTwo() ? "is-row" : "is-col"}`}
                            title="Drag to resize split · Double-click to reset"
                            onMouseDown={(e) => startSplitDividerDrag(tab(), e)}
                            onDblClick={(e) => {
                              e.stopPropagation();
                              props.onStateChange(setTabSplitRatio(props.state, tab().id, 0.5));
                            }}
                          />
                        </Show>
                        <div style={slotWrapStyle()}>
                          <TerminalSlot
                            split={split()}
                            active={tab().activeSplitId === split().info.id}
                            multiSplit={splitCount() > 1}
                            visible={isTabVisible() && !props.hidden}
                            overviewMode={props.overviewMode}
                            paneFocused={props.focused}
                            onActivate={() =>
                              props.onStateChange(setActiveSplitInTab(props.state, tab().id, split().info.id))
                            }
                            onExited={() => {
                              // Exiting a shell (exit / Ctrl+D) closes that split/tab immediately,
                              // and closes the terminal column once the last shell exits.
                              finalizeCloseSplit(tab().id, split().info.id);
                            }}
                            onRestartSplit={() => void restartSplitById(split().info.id)}
                            onRequestCloseSplit={
                              splitCount() > 1
                                ? () => requestCloseSplit(tab().id, split().info.id)
                                : undefined
                            }
                            onRegister={registerHandle}
                            onSearchResults={(id, idx, count) => {
                              if (id === activeSplit()?.info.id) {
                                setFindIdx(idx);
                                setFindCount(count);
                              }
                            }}
                            onOpenContextMenu={openContextMenu}
                            onOpenFileRef={props.onOpenFileRef}
                            onError={(msg) => setPaneError(msg)}
                            transformInput={transformTouchInput}
                          />
                        </div>
                      </>
                    );
                  }}
                </For>
              </div>
            );
          }}
        </For>
      </div>

      <Show when={!props.overviewMode}>
        <div
          class="t3-term-touch-bar"
          role="toolbar"
          aria-label="Terminal touch keys"
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            class="t3-term-touch-key"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => sendTouchKey("\x1b")}
          >
            Esc
          </button>
          <button
            type="button"
            class="t3-term-touch-key"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => sendTouchKey("\t")}
          >
            Tab
          </button>
          <button
            type="button"
            class={`t3-term-touch-key ${ctrlArmed() ? "active" : ""}`}
            aria-pressed={ctrlArmed() ? "true" : "false"}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              setCtrlArmed((v) => !v);
              focusActiveTerminal();
            }}
          >
            Ctrl
          </button>
          <button
            type="button"
            class="t3-term-touch-key"
            aria-label="Arrow Up"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => sendTouchKey("\x1b[A", "\x1b[1;5A")}
          >
            ↑
          </button>
          <button
            type="button"
            class="t3-term-touch-key"
            aria-label="Arrow Down"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => sendTouchKey("\x1b[B", "\x1b[1;5B")}
          >
            ↓
          </button>
          <button
            type="button"
            class="t3-term-touch-key"
            aria-label="Arrow Left"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => sendTouchKey("\x1b[D", "\x1b[1;5D")}
          >
            ←
          </button>
          <button
            type="button"
            class="t3-term-touch-key"
            aria-label="Arrow Right"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => sendTouchKey("\x1b[C", "\x1b[1;5C")}
          >
            →
          </button>
        </div>
      </Show>

      <ContextMenu menu={ctxMenu()} onClose={() => setCtxMenu(null)} />
    </div>
  );
}

export interface TerminalPaneProps {
  info: TerminalInfo;
  surfaceState?: TerminalSurfaceState;
  onSurfaceStateChange?: (next: TerminalSurfaceState) => void;
  focused: boolean;
  hidden?: boolean;
  zenFocused: boolean;
  overviewMode: boolean;
  columnWidth: ColumnWidthPreset;
  isStacked: boolean;
  canConsumeRight: boolean;
  onFocus: () => void;
  onToggleZenFocus: () => void;
  onCycleWidth: () => void;
  onConsumeRight: () => void;
  onExpel: () => void;
  onSpawnChatRight: () => void;
  onSendToAgent?: (snippet: string) => void;
  onOpenFileRef?: (path: string, line?: number) => void;
  onRestart?: () => void;
  onClosePane: () => void;
  onExited: () => void;
}

export function TerminalPane(props: TerminalPaneProps) {
  const buildDefaultSurface = (info: TerminalInfo): TerminalSurfaceState => {
    const initialTab = makeTabGroup(info);
    return {
      tabs: [initialTab],
      activeTabId: initialTab.id,
    };
  };

  const [localSurfaceState, setLocalSurfaceState] = createSignal<TerminalSurfaceState>(
    props.surfaceState && props.surfaceState.tabs.length > 0
      ? props.surfaceState
      : buildDefaultSurface(props.info),
  );

  const surfaceState = () => {
    const lifted = props.surfaceState;
    return lifted && lifted.tabs.length > 0 ? lifted : localSurfaceState();
  };

  const updateSurfaceState = (next: TerminalSurfaceState) => {
    setLocalSurfaceState(next);
    props.onSurfaceStateChange?.(next);
  };

  let requestCloseFn: (() => void) | null = null;
  let lastPaneKey = props.info.id;

  // Only reset local fallback state if the parent swaps this mounted component to a different pane ID;
  // never overwrite a lifted surface whose primary shell was restarted to a new terminal ID.
  createEffect(
    () => props.info.id,
    (nextId) => {
      if (nextId === lastPaneKey) return;
      lastPaneKey = nextId;
      if (props.surfaceState && props.surfaceState.tabs.length > 0) {
        setLocalSurfaceState(props.surfaceState);
      } else {
        setLocalSurfaceState(buildDefaultSurface(props.info));
      }
    },
  );

  // Listen for Alt+W close requests targeting this terminal column
  if (typeof window !== "undefined") {
    const onRequestCloseEvt = (ev: Event) => {
      if (props.hidden) return;
      const ce = ev as CustomEvent<{ termId?: string }>;
      const targetId = ce.detail?.termId;
      if (
        targetId &&
        (targetId === props.info.id ||
          surfaceState().tabs.some((t) => t.splits.some((s) => s.info.id === targetId)))
      ) {
        ev.preventDefault();
        requestCloseFn?.();
      }
    };
    window.addEventListener("duet:request-close-terminal", onRequestCloseEvt);
    onCleanup(() => window.removeEventListener("duet:request-close-terminal", onRequestCloseEvt));
  }

  return (
    <article
      class={`thread-pane terminal-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
    >
      <TerminalSurfaceCore
        cwd={props.info.cwd}
        state={surfaceState()}
        onStateChange={updateSurfaceState}
        focused={props.focused}
        hidden={props.hidden}
        overviewMode={props.overviewMode}
        zenFocused={props.zenFocused}
        columnWidth={props.columnWidth}
        isStacked={props.isStacked}
        canConsumeRight={props.canConsumeRight}
        onFocus={props.onFocus}
        onToggleZenFocus={props.onToggleZenFocus}
        onCycleWidth={props.onCycleWidth}
        onConsumeRight={props.onConsumeRight}
        onExpel={props.onExpel}
        onSpawnChatRight={props.onSpawnChatRight}
        onSendToAgent={props.onSendToAgent}
        onOpenFileRef={props.onOpenFileRef}
        registerRequestClose={(fn) => {
          requestCloseFn = fn;
        }}
        onCloseSurface={() => {
          if (!props.onSurfaceStateChange) {
            for (const tab of surfaceState().tabs) {
              for (const s of tab.splits) {
                if (s.info.id !== props.info.id && !s.exited) {
                  void api.closeTerminal(s.info.id).catch(() => {});
                }
              }
            }
          }
          props.onClosePane();
        }}
      />
    </article>
  );
}
