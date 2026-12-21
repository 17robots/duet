import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { ITheme, Terminal } from "@xterm/xterm";
import type { ISearchOptions, SearchAddon } from "@xterm/addon-search";
import { api, openEventStream } from "./api";
import { WIDTH_LABELS } from "./paneWidths";
import { ContextMenu, type ContextMenuItem, type ContextMenuState } from "./ContextMenu";
import { IconClose, IconPlus, IconSearch, IconTerminal } from "./icons";
import { isAltGraphOrComposing, matchesAnyBoundAction } from "./keybinds";
import { loadAppearance } from "./themes";
import { findTerminalFileLinks, resolveTerminalFilePath } from "./terminalLinks";
import {
  DEFAULT_TERMINAL_DRAWER_HEIGHT,
  MAX_SPLITS_PER_TAB,
  MAX_TABS_PER_SURFACE,
  addSplitToTab,
  addTabGroup,
  clampDrawerHeight,
  clampSplitRatio,
  closeSplitInTab,
  closeTabGroup,
  formatTabLabel,
  getCachedThreadDrawerState,
  makeTabGroup,
  markTerminalExitedInState,
  pruneDeadTerminals,
  replaceTerminalInState,
  selectTabGroup,
  setActiveSplitInTab,
  setCachedThreadDrawerState,
  setTabSplitRatio,
  shortCwdTail,
  shortShellName,
  type TerminalSplitEntry,
  type TerminalSurfaceState,
  type TerminalTabGroup,
} from "./terminalState";
import type { ColumnWidthPreset, TerminalInfo } from "./types";
import { safeExternalOpenUrl } from "./urlSafety";

// Shared module-level theme observer for all mounted TerminalSlots (PERF-4)
const xtermThemeSubscribers = new Set<() => void>();
let sharedXtermThemeObserver: MutationObserver | null = null;
let sharedXtermThemeListener: (() => void) | null = null;

function subscribeXtermThemeChange(cb: () => void): () => void {
  xtermThemeSubscribers.add(cb);
  if (typeof document !== "undefined" && !sharedXtermThemeObserver) {
    const notify = () => {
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

function readXtermTheme(): ITheme {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const themeId = root.getAttribute("data-theme") || "codex";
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
  return {
    background: bg,
    foreground: fg,
    cursor: accent,
    cursorAccent: bg,
    selectionBackground: isLight ? "rgba(2, 132, 199, 0.22)" : "rgba(255, 255, 255, 0.18)",
    ...ansi,
  };
}

let xtermLoader: Promise<{
  Terminal: typeof import("@xterm/xterm").Terminal;
  FitAddon: typeof import("@xterm/addon-fit").FitAddon;
  WebLinksAddon: typeof import("@xterm/addon-web-links").WebLinksAddon;
}> | null = null;

function loadXterm() {
  if (!xtermLoader) {
    xtermLoader = Promise.all([
      import("@xterm/xterm"),
      import("@xterm/addon-fit"),
      import("@xterm/addon-web-links"),
      import("@xterm/xterm/css/xterm.css"),
    ])
      .then(([xt, fit, webLinks]) => ({
        Terminal: xt.Terminal,
        FitAddon: fit.FitAddon,
        WebLinksAddon: webLinks.WebLinksAddon,
      }))
      .catch((err) => {
        xtermLoader = null;
        throw err;
      });
  }
  return xtermLoader;
}

let searchAddonLoader: Promise<typeof import("@xterm/addon-search").SearchAddon> | null = null;

function loadSearchAddon() {
  if (!searchAddonLoader) {
    searchAddonLoader = import("@xterm/addon-search")
      .then((m) => m.SearchAddon)
      .catch((err) => {
        searchAddonLoader = null;
        throw err;
      });
  }
  return searchAddonLoader;
}

/** Eagerly warms @xterm/xterm + core addons in the background or alongside POST /api/terminals. */
export function preloadTerminalRuntime(): Promise<void> {
  return loadXterm().then(
    () => undefined,
    () => undefined,
  );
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
  onRequestCloseSplit?: () => void;
  onRegister: (id: string, handle: TerminalSlotHandle | null) => void;
  onSearchResults: (id: string, idx: number, count: number) => void;
  onOpenContextMenu: (id: string, x: number, y: number) => void;
  onOpenFileRef?: (path: string, line?: number) => void;
  onError?: (msg: string) => void;
}) {
  let hostRef: HTMLDivElement | undefined;
  let termInstance: Terminal | null = null;
  let searchInstance: SearchAddon | null = null;
  let reconnectStreamFn: (() => void) | null = null;
  let syncSizeFn: ((immediate?: boolean) => void) | null = null;
  const [streamDisconnected, setStreamDisconnected] = createSignal(false);

  createEffect(
    () => props.split.info.id,
    (termId) => {
      if (!hostRef) return;
      let disposed = false;
      let cleanupFn: (() => void) | null = null;
      setStreamDisconnected(false);

      let pendingOut = "";
      let writeRafId = 0;
      let exitedEarly = false;
      const flushOutput = () => {
        if (writeRafId) {
          cancelAnimationFrame(writeRafId);
          writeRafId = 0;
        }
        if (disposed || !pendingOut || !termInstance) {
          if (disposed) pendingOut = "";
          return;
        }
        const chunk = pendingOut;
        pendingOut = "";
        termInstance.write(chunk);
      };

      let consecutiveErrors = 0;
      let activeStream: { close: () => void } | null = null;
      const connectStream = () => {
        if (disposed || props.split.exited) return;
        activeStream?.close();
        consecutiveErrors = 0;
        setStreamDisconnected(false);
        const stream = openEventStream(`/api/terminals/${encodeURIComponent(termId)}/stream`, {
          events: ["data", "exit"],
          onOpen: () => {
            consecutiveErrors = 0;
            if (!disposed) setStreamDisconnected(false);
          },
          onMessage: (event, data) => {
            consecutiveErrors = 0;
            if (!disposed && streamDisconnected()) setStreamDisconnected(false);
            if (event === "exit") {
              if (termInstance) {
                flushOutput();
                if (!disposed) setStreamDisconnected(false);
                props.onExited();
              } else {
                exitedEarly = true;
              }
              stream.close();
              return;
            }
            if (event === "data") {
              try {
                const parsed = JSON.parse(data) as { data: string };
                if (!parsed.data) return;
                pendingOut += parsed.data;
                if (!termInstance) return;
                if (pendingOut.length >= 32768) {
                  flushOutput();
                } else if (!writeRafId) {
                  writeRafId = requestAnimationFrame(flushOutput);
                }
              } catch {
                // Ignore malformed chunk
              }
            }
          },
          onError: () => {
            consecutiveErrors += 1;
            if (disposed || props.split.exited || consecutiveErrors >= 6) {
              stream.close();
              if (!disposed && !props.split.exited) {
                setStreamDisconnected(true);
              }
            }
          },
        });
        activeStream = stream;
      };
      reconnectStreamFn = connectStream;
      connectStream();

      void loadXterm()
        .then(({ Terminal: XTerm, FitAddon: XFit, WebLinksAddon: XWebLinks }) => {
          if (disposed || !hostRef) return;
          const fontPrefs = readTerminalFontPrefs();
          const term = new XTerm({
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
          term.open(hostRef);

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

          void loadSearchAddon()
            .then((XSearch) => {
              if (disposed || termInstance !== term) return;
              const search = new XSearch({ highlightLimit: 1000 });
              term.loadAddon(search);
              searchInstance = search;
              searchDisp = search.onDidChangeResults((ev) => {
                props.onSearchResults(termId, ev.resultIndex, ev.resultCount);
              });
            })
            .catch(() => {});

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
            findNext: (query: string, opts: ISearchOptions) => {
              if (!searchInstance || !query) return false;
              return searchInstance.findNext(query, {
                ...opts,
                decorations: SEARCH_DECORATIONS,
              });
            },
            findPrevious: (query: string, opts: ISearchOptions) => {
              if (!searchInstance || !query) return false;
              return searchInstance.findPrevious(query, {
                ...opts,
                decorations: SEARCH_DECORATIONS,
              });
            },
            clearSearch: () => {
              try {
                searchInstance?.clearDecorations();
              } catch {}
            },
          };
          props.onRegister(termId, handle);

          const syncXtermTheme = () => {
            term.options.theme = readXtermTheme();
            const nextFont = readTerminalFontPrefs();
            const fontChanged =
              term.options.fontFamily !== nextFont.fontFamily ||
              term.options.fontSize !== nextFont.fontSize;
            if (fontChanged) {
              term.options.fontFamily = nextFont.fontFamily;
              term.options.fontSize = nextFont.fontSize;
              try {
                fit.fit();
              } catch {}
            }
          };
          const unsubXtermTheme = subscribeXtermThemeChange(syncXtermTheme);

          let lastSentCols = 0;
          let lastSentRows = 0;
          let fitRafId = 0;
          let resizeTimerId = 0;
          let initTimerId = 0;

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
            if (hostRef.clientWidth < 40 || hostRef.clientHeight < 40) return;
            try {
              const proposed = fit.proposeDimensions();
              if (
                proposed &&
                proposed.cols >= 4 &&
                proposed.rows >= 2 &&
                (proposed.cols !== term.cols || proposed.rows !== term.rows)
              ) {
                fit.fit();
              }
              if (term.cols >= 4 && term.rows >= 2) {
                sendPtyResize(term.cols, term.rows, immediate);
              }
            } catch {
              // Ignore layout race
            }
          };
          syncSizeFn = syncSize;

          const scheduleSyncSize = () => {
            if (disposed || props.overviewMode || !props.visible || fitRafId) return;
            fitRafId = requestAnimationFrame(() => {
              fitRafId = 0;
              syncSize(false);
            });
          };

          if (pendingOut) flushOutput();
          if (exitedEarly) {
            setStreamDisconnected(false);
            props.onExited();
          }
          fitRafId = requestAnimationFrame(() => {
            fitRafId = 0;
            syncSize(true);
            if (!disposed && props.paneFocused && props.active && props.visible && !props.overviewMode) {
              term.focus();
            }
          });
          initTimerId = window.setTimeout(() => {
            initTimerId = 0;
            syncSize(true);
          }, 120);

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
            if (matchesAnyBoundAction(ev, undefined, { inTerminal: true, inInput: false })) {
              return false;
            }
            return true;
          });

          const dataDisp = term.onData((data) => {
            if (props.overviewMode || props.split.exited) return;
            enqueueInput(data);
          });

          const ro = new ResizeObserver(() => {
            scheduleSyncSize();
          });
          ro.observe(hostRef);

          cleanupFn = () => {
            if (fitRafId) cancelAnimationFrame(fitRafId);
            if (writeRafId) cancelAnimationFrame(writeRafId);
            if (resizeTimerId) window.clearTimeout(resizeTimerId);
            if (initTimerId) window.clearTimeout(initTimerId);
            pendingInput = "";
            pendingOut = "";
            reconnectStreamFn = null;
            syncSizeFn = null;
            props.onRegister(termId, null);
            fileLinkDisp.dispose();
            searchDisp?.dispose();
            unsubXtermTheme();
            ro.disconnect();
            dataDisp.dispose();
            activeStream?.close();
            activeStream = null;
            term.dispose();
            termInstance = null;
            searchInstance = null;
          };
        })
        .catch(() => {});

      return () => {
        disposed = true;
        if (cleanupFn) {
          cleanupFn();
        } else {
          if (writeRafId) cancelAnimationFrame(writeRafId);
          pendingOut = "";
          reconnectStreamFn = null;
          syncSizeFn = null;
          activeStream?.close();
          activeStream = null;
        }
      };
    },
  );

  // Refit cleanly whenever a tab becomes visible again
  createEffect(
    () => props.visible,
    (vis) => {
      if (vis) {
        requestAnimationFrame(() => syncSizeFn?.(true));
      }
    },
  );

  createEffect(
    () => props.paneFocused && props.active && props.visible && !props.overviewMode,
    (shouldBlink) => {
      if (termInstance && termInstance.options.cursorBlink !== shouldBlink) {
        termInstance.options.cursorBlink = shouldBlink;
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
      <Show when={streamDisconnected() && !props.split.exited}>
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
  mode: "pane" | "drawer";
  cwd: string;
  state: TerminalSurfaceState;
  onStateChange: (next: TerminalSurfaceState) => void;
  focused: boolean;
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
  onPopOutToColumn?: (info: TerminalInfo) => void;
  onCloseSurface: () => void;
  onAllTabsExited?: () => void;
  /** Optional external signal that requests closing the whole surface (e.g. Alt+W on strip column). */
  registerRequestClose?: (fn: (() => void) | null) => void;
  /** Optional external focus helper (e.g. Ctrl+J opening drawer). */
  registerFocusActive?: (fn: (() => void) | null) => void;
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

  createEffect(
    () => props.registerFocusActive,
    (reg) => {
      reg?.(focusActiveTerminal);
      return () => reg?.(null);
    },
  );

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

  const restartActiveSplit = async () => {
    const split = activeSplit();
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

  const finalizeCloseSurface = () => {
    setConfirmClose(null);
    props.onCloseSurface();
  };

  const finalizeCloseTab = (tabId: string) => {
    setConfirmClose(null);
    const res = closeTabGroup(props.state, tabId);
    for (const id of res.closedTermIds) {
      void api.closeTerminal(id).catch(() => {});
    }
    props.onStateChange(res.next);
    if (res.next.tabs.length === 0) {
      props.onCloseSurface();
    } else {
      focusActiveTerminal();
    }
  };

  const finalizeCloseSplit = (tabId: string, termId: string) => {
    setConfirmClose(null);
    const res = closeSplitInTab(props.state, tabId, termId);
    for (const id of res.closedTermIds) {
      void api.closeTerminal(id).catch(() => {});
    }
    props.onStateChange(res.next);
    if (res.next.tabs.length === 0) {
      props.onCloseSurface();
    } else {
      focusActiveTerminal();
    }
  };

  const requestCloseSurface = () => {
    if (props.mode === "pane" && anyRunningInSurface() && shouldConfirmTerminalClose()) {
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
    const clampedX = Math.min(x, Math.max(12, window.innerWidth - 220));
    const clampedY = Math.min(y, Math.max(12, window.innerHeight - 250));
    const items: ContextMenuItem[] = [];

    if (props.onSendToAgent) {
      items.push({
        label: props.mode === "drawer" ? "Insert excerpt in composer" : "Send excerpt to chat",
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
      label: "Clear",
      sep: true,
      onSelect: () => {
        h.clear();
        h.focus();
      },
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
      class={`t3-term-surface ${props.mode === "drawer" ? "is-drawer" : "is-pane"}`}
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
      {/* Calm T3 Code Single-Row Terminal Bar */}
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
                    <Show when={props.state.tabs.length > 1 || props.mode === "drawer"}>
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
                  <Show when={props.mode === "drawer" && props.onPopOutToColumn && activeSplit()}>
                    <div class="menu-sep" />
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setMoreOpen(false);
                        const tab = activeTab();
                        const sp = activeSplit();
                        if (!tab || !sp || !props.onPopOutToColumn) return;
                        const info = sp.info;
                        // Hand the live PTY to a full Alt+T strip column without killing it
                        const res = closeSplitInTab(props.state, tab.id, info.id);
                        props.onStateChange(res.next);
                        props.onPopOutToColumn(info);
                        if (res.next.tabs.length === 0) props.onCloseSurface();
                      }}
                    >
                      <span class="menu-glyph">↗</span>
                      <span class="menu-row-label">Pop out to strip column</span>
                    </button>
                  </Show>
                  <Show when={props.mode === "pane" && !props.zenFocused}>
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

            <Show when={props.mode === "pane" && props.onToggleZenFocus}>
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

            <Show when={props.mode === "drawer" || !props.zenFocused}>
              <button
                type="button"
                class="t3-term-ico-btn"
                title={props.mode === "drawer" ? "Hide terminal drawer (Ctrl+J)" : "Close terminal (Alt+W)"}
                aria-label={props.mode === "drawer" ? "Hide terminal drawer" : "Close terminal"}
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
                            visible={isTabVisible()}
                            overviewMode={props.overviewMode}
                            paneFocused={props.focused}
                            onActivate={() =>
                              props.onStateChange(setActiveSplitInTab(props.state, tab().id, split().info.id))
                            }
                            onExited={() => {
                              const next = markTerminalExitedInState(props.state, split().info.id);
                              props.onStateChange(next);
                              const allDead = next.tabs.every((t) => t.splits.every((s) => s.exited));
                              if (allDead) props.onAllTabsExited?.();
                            }}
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

      <ContextMenu menu={ctxMenu()} onClose={() => setCtxMenu(null)} />
    </div>
  );
}

export interface TerminalPaneProps {
  info: TerminalInfo;
  focused: boolean;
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
  const initialTab = makeTabGroup(props.info);
  const [surfaceState, setSurfaceState] = createSignal<TerminalSurfaceState>({
    tabs: [initialTab],
    activeTabId: initialTab.id,
  });

  let requestCloseFn: (() => void) | null = null;
  let closedCleanly = false;

  // Keep primary terminal in sync if the parent swaps props.info.id
  createEffect(
    () => props.info.id,
    (nextId) => {
      const cur = surfaceState();
      if (!cur.tabs.some((t) => t.splits.some((s) => s.info.id === nextId))) {
        const fresh = makeTabGroup(props.info);
        setSurfaceState({ tabs: [fresh], activeTabId: fresh.id });
      }
    },
  );

  // Listen for Alt+W close requests targeting this terminal column
  if (typeof window !== "undefined") {
    const onRequestCloseEvt = (ev: Event) => {
      const ce = ev as CustomEvent<{ termId?: string }>;
      if (ce.detail?.termId === props.info.id) {
        ev.preventDefault();
        requestCloseFn?.();
      }
    };
    window.addEventListener("duet:request-close-terminal", onRequestCloseEvt);
    onCleanup(() => window.removeEventListener("duet:request-close-terminal", onRequestCloseEvt));
  }

  const closeAllSecondaryTerminals = () => {
    for (const tab of surfaceState().tabs) {
      for (const s of tab.splits) {
        if (s.info.id !== props.info.id && !s.exited) {
          void api.closeTerminal(s.info.id).catch(() => {});
        }
      }
    }
  };

  onCleanup(() => {
    if (!closedCleanly) {
      closeAllSecondaryTerminals();
    }
  });

  return (
    <article
      class={`thread-pane terminal-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
    >
      <TerminalSurfaceCore
        mode="pane"
        cwd={props.info.cwd}
        state={surfaceState()}
        onStateChange={setSurfaceState}
        focused={props.focused}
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
          closedCleanly = true;
          closeAllSecondaryTerminals();
          props.onClosePane();
        }}
        onAllTabsExited={() => {
          // Only auto-close strip column when single tab exits cleanly (matches prior UX)
          if (surfaceState().tabs.length <= 1 && (surfaceState().tabs[0]?.splits.length ?? 0) <= 1) {
            closedCleanly = true;
            props.onExited();
          }
        }}
      />
    </article>
  );
}

export interface ThreadTerminalDrawerProps {
  threadId: string;
  cwd: string;
  focused: boolean;
  overviewMode: boolean;
  onClose: () => void;
  onSendToComposer?: (snippet: string) => void;
  onOpenFileRef?: (path: string, line?: number) => void;
  onPopOutToColumn?: (info: TerminalInfo) => void;
  onRunningCountChange?: (runningCount: number) => void;
}

export function ThreadTerminalDrawer(props: ThreadTerminalDrawerProps) {
  let drawerRef: HTMLDivElement | undefined;
  let focusActiveFn: (() => void) | null = null;

  const initial = getCachedThreadDrawerState(props.threadId);
  const [drawerHeight, setDrawerHeight] = createSignal(initial.height || DEFAULT_TERMINAL_DRAWER_HEIGHT);
  const [surfaceState, setSurfaceState] = createSignal<TerminalSurfaceState>({
    tabs: initial.tabs,
    activeTabId: initial.activeTabId,
  });
  const [booting, setBooting] = createSignal(false);
  const [bootError, setBootError] = createSignal("");

  const persistState = (nextSurface: TerminalSurfaceState, nextHeight = drawerHeight(), open = true) => {
    setCachedThreadDrawerState(props.threadId, {
      open,
      height: nextHeight,
      tabs: nextSurface.tabs,
      activeTabId: nextSurface.activeTabId,
    });
    const running = nextSurface.tabs.reduce(
      (sum, t) => sum + t.splits.filter((s) => !s.exited).length,
      0,
    );
    props.onRunningCountChange?.(running);
  };

  const updateSurface = (next: TerminalSurfaceState) => {
    setSurfaceState(next);
    persistState(next, drawerHeight(), true);
  };

  // Reconcile cached terminals against backend & auto-spawn first PTY when drawer opens
  createEffect(
    () => props.threadId,
    (tid) => {
      let cancelled = false;
      const cached = getCachedThreadDrawerState(tid);
      setDrawerHeight(cached.height || DEFAULT_TERMINAL_DRAWER_HEIGHT);
      setSurfaceState({ tabs: cached.tabs, activeTabId: cached.activeTabId });
      setBootError("");

      const ensureLiveTerminal = async () => {
        let cur: TerminalSurfaceState = { tabs: cached.tabs, activeTabId: cached.activeTabId };
        if (cur.tabs.length > 0) {
          try {
            const list = await api.listTerminals();
            if (cancelled) return;
            const alive = new Set(list.filter((t) => !t.exited).map((t) => t.id));
            const pruned = pruneDeadTerminals(cur, alive);
            if (pruned.tabs.length !== cur.tabs.length) {
              cur = pruned;
              setSurfaceState(cur);
              persistState(cur, cached.height, true);
            }
          } catch {
            // Keep existing cached tabs if list request momentarily failed
          }
        }
        if (cur.tabs.length === 0) {
          setBooting(true);
          try {
            const info = await api.createTerminal({ cwd: props.cwd || "." });
            if (cancelled) {
              void api.closeTerminal(info.id).catch(() => {});
              return;
            }
            const next = addTabGroup({ tabs: [], activeTabId: "" }, info);
            setSurfaceState(next);
            persistState(next, cached.height, true);
            requestAnimationFrame(() => focusActiveFn?.());
          } catch (err) {
            if (!cancelled) {
              setBootError(err instanceof Error ? err.message : "Could not start terminal");
            }
          } finally {
            if (!cancelled) setBooting(false);
          }
        } else {
          persistState(cur, cached.height, true);
          requestAnimationFrame(() => focusActiveFn?.());
        }
      };

      void ensureLiveTerminal();
      return () => {
        cancelled = true;
      };
    },
  );

  const startResizeDrag = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startH = drawerHeight();
    const parentH = drawerRef?.parentElement?.clientHeight || window.innerHeight || 800;

    const onMove = (ev: MouseEvent) => {
      const nextH = clampDrawerHeight(startH + (startY - ev.clientY), parentH);
      setDrawerHeight(nextH);
      persistState(surfaceState(), nextH, true);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "row-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <section
      ref={drawerRef}
      class="t3-term-drawer"
      style={{ height: `${drawerHeight()}px` }}
      aria-label="Thread terminal drawer"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        class="t3-term-drawer-resize"
        title="Drag to resize terminal · Double-click to reset"
        onMouseDown={startResizeDrag}
        onDblClick={(e) => {
          e.stopPropagation();
          setDrawerHeight(DEFAULT_TERMINAL_DRAWER_HEIGHT);
          persistState(surfaceState(), DEFAULT_TERMINAL_DRAWER_HEIGHT, true);
        }}
      >
        <span class="t3-term-drawer-grip" />
      </div>

      <Show
        when={surfaceState().tabs.length > 0}
        fallback={
          <div class="t3-term-drawer-empty">
            <Show
              when={!bootError()}
              fallback={
                <>
                  <span style="color:var(--err);">{bootError()}</span>
                  <button
                    type="button"
                    class="mini-btn"
                    onClick={() => {
                      setBootError("");
                      setBooting(true);
                      void api
                        .createTerminal({ cwd: props.cwd || "." })
                        .then((info) => {
                          updateSurface(addTabGroup({ tabs: [], activeTabId: "" }, info));
                        })
                        .catch((err) => setBootError(err instanceof Error ? err.message : "Failed"))
                        .finally(() => setBooting(false));
                    }}
                  >
                    Retry
                  </button>
                </>
              }
            >
              <span class="mini-spinner" />
              <span>{booting() ? "Starting shell…" : "Opening terminal…"}</span>
            </Show>
          </div>
        }
      >
        <TerminalSurfaceCore
          mode="drawer"
          cwd={props.cwd}
          state={surfaceState()}
          onStateChange={updateSurface}
          focused={props.focused}
          overviewMode={props.overviewMode}
          onSendToAgent={props.onSendToComposer}
          onOpenFileRef={props.onOpenFileRef}
          onPopOutToColumn={props.onPopOutToColumn}
          registerFocusActive={(fn) => {
            focusActiveFn = fn;
          }}
          onCloseSurface={() => {
            persistState(surfaceState(), drawerHeight(), false);
            props.onClose();
          }}
        />
      </Show>
    </section>
  );
}
