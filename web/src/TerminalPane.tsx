import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { ITheme, Terminal } from "@xterm/xterm";
import type { ISearchOptions, SearchAddon } from "@xterm/addon-search";
import { api, openEventStream } from "./api";
import { ContextMenu, type ContextMenuItem, type ContextMenuState } from "./ContextMenu";
import { IconSearch } from "./icons";
import { isAltGraphOrComposing, matchesAnyBoundAction } from "./keybinds";
import { loadAppearance } from "./themes";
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

const WIDTH_LABELS: Record<ColumnWidthPreset, string> = {
  narrow: "⅓",
  half: "½",
  wide: "⅔",
  full: "1",
};

const SEARCH_DECORATIONS: NonNullable<ISearchOptions["decorations"]> = {
  matchBackground: "#3b4252",
  matchBorder: "#60a5fa",
  matchOverviewRuler: "#60a5fa",
  activeMatchBackground: "#f59e0b",
  activeMatchBorder: "#fef08a",
  activeMatchColorOverviewRuler: "#f59e0b",
};

interface TerminalSplitItem {
  info: TerminalInfo;
  isPrimary: boolean;
  exited: boolean;
}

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

function shortShellName(shell: string): string {
  const parts = (shell || "").split("/");
  return parts[parts.length - 1] || "shell";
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
  split: TerminalSplitItem;
  active: boolean;
  multiSplit: boolean;
  overviewMode: boolean;
  paneFocused: boolean;
  onActivate: () => void;
  onExited: () => void;
  onRequestCloseSplit?: () => void;
  onRegister: (id: string, handle: TerminalSlotHandle | null) => void;
  onSearchResults: (id: string, idx: number, count: number) => void;
  onOpenContextMenu: (id: string, x: number, y: number) => void;
  onError?: (msg: string) => void;
}) {
  let hostRef: HTMLDivElement | undefined;
  let termInstance: Terminal | null = null;
  let searchInstance: SearchAddon | null = null;
  let reconnectStreamFn: (() => void) | null = null;
  const [streamDisconnected, setStreamDisconnected] = createSignal(false);

  createEffect(
    () => props.split.info.id,
    (termId) => {
      if (!hostRef) return;
      let disposed = false;
      let cleanupFn: (() => void) | null = null;
      setStreamDisconnected(false);

      // Start SSE stream immediately in parallel with loadXterm() so initial shell output is
      // already buffered by the time xterm finishes mounting.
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
        .then(
          ({ Terminal: XTerm, FitAddon: XFit, WebLinksAddon: XWebLinks }) => {
            if (disposed || !hostRef) return;
            const fontPrefs = readTerminalFontPrefs();
            const term = new XTerm({
              cursorBlink: props.paneFocused && props.active && !props.overviewMode,
              fontFamily: fontPrefs.fontFamily,
              fontSize: fontPrefs.fontSize,
              lineHeight: 1.0,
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

            termInstance = term;
            let searchDisp: { dispose: () => void } | null = null;

            // Load SearchAddon asynchronously after initial paint so it never delays terminal open.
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

          // Serialized + coalesced input queue: first keystroke sends immediately (0ms delay),
          // while rapid key-repeat or pastes coalesce into at most 1 in-flight HTTP POST in strict FIFO order.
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
            sendInput: (data: string) => {
              enqueueInput(data);
            },
            paste: (data: string) => {
              if (termInstance) {
                termInstance.paste(data);
              } else {
                enqueueInput(data);
              }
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

          // Coalesce ResizeObserver bursts via rAF and deduplicate/debounce PTY SIGWINCH resizes.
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
            if (disposed || props.overviewMode || !hostRef) return;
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

          const scheduleSyncSize = () => {
            if (disposed || props.overviewMode || fitRafId) return;
            fitRafId = requestAnimationFrame(() => {
              fitRafId = 0;
              syncSize(false);
            });
          };

          // Flush any SSE data buffered while xterm was loading, fit immediately, and focus without artificial delay.
          if (pendingOut) {
            flushOutput();
          }
          if (exitedEarly) {
            setStreamDisconnected(false);
            props.onExited();
          }
          fitRafId = requestAnimationFrame(() => {
            fitRafId = 0;
            syncSize(true);
            if (!disposed && props.paneFocused && props.active && !props.overviewMode) {
              term.focus();
            }
          });
          initTimerId = window.setTimeout(() => {
            initTimerId = 0;
            syncSize(true);
          }, 120);

          // Let explicitly bound Duet chords pass through while preserving AltGr, IME, and terminal readline chords (KB-2)
          term.attachCustomKeyEventHandler((ev) => {
            if (isAltGraphOrComposing(ev)) return true;
            const lowKey = ev.key.toLowerCase();
            // Let Duet's global Ctrl+1..9 / Alt+Shift+1..9 (pane jump), Alt+0..9 (workspace jump),
            // and Alt+Shift+A (active threads filter) pass through cleanly without leaking into the PTY
            if (
              ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey ||
                (ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey)) &&
              (/^[1-9]$/.test(ev.key) || /^(?:Digit|Numpad)[1-9]$/.test(ev.code))
            ) {
              return false;
            }
            if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && (/^[0-9]$/.test(ev.key) || /^(?:Digit|Numpad)[0-9]$/.test(ev.code))) {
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
            props.onRegister(termId, null);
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
        },
        )
        .catch(() => {});

      return () => {
        disposed = true;
        if (cleanupFn) {
          cleanupFn();
        } else {
          if (writeRafId) cancelAnimationFrame(writeRafId);
          pendingOut = "";
          reconnectStreamFn = null;
          activeStream?.close();
          activeStream = null;
        }
      };
    },
  );

  // Only blink the cursor when this terminal slot is actively focused and not in Overview
  createEffect(
    () => props.paneFocused && props.active && !props.overviewMode,
    (shouldBlink) => {
      if (termInstance && termInstance.options.cursorBlink !== shouldBlink) {
        termInstance.options.cursorBlink = shouldBlink;
      }
    },
  );

  return (
    <div
      style={`position:relative;flex:1 1 0%;width:100%;height:100%;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;background:var(--surface);${props.multiSplit && props.active ? "outline:1px solid var(--focus-border);outline-offset:-1px;" : ""}`}
      onMouseDown={() => {
        props.onActivate();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        props.onActivate();
        props.onOpenContextMenu(props.split.info.id, e.clientX, e.clientY);
      }}
    >
      <Show when={props.multiSplit}>
        <div style="display:flex;align-items:center;gap:6px;padding:2px 8px;height:22px;border-bottom:1px solid var(--border);background:var(--surface-2);font-size:11px;color:var(--text-muted);flex-shrink:0;">
          <span class={props.split.exited ? "t-dot" : "t-dot ok"} />
          <span style="font-family:var(--mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            {shortShellName(props.split.info.shell)} · {props.split.info.cwd}
          </span>
          <span class="spacer" />
          <Show when={!props.split.isPrimary && props.onRequestCloseSplit}>
            <button
              type="button"
              class="mini-btn"
              title="Close split"
              aria-label="Close terminal split"
              style="height:16px;padding:0 5px;font-size:11px;line-height:1;"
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
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 10px;border-bottom:1px solid var(--warn-border);background:var(--warn-soft);color:var(--warn);font-size:11.5px;flex-shrink:0;">
          <span>Terminal stream disconnected after repeated errors.</span>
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
  onRestart?: () => void;
  onClosePane: () => void;
  onExited: () => void;
}

export function TerminalPane(props: TerminalPaneProps) {
  const [splits, setSplits] = createSignal<TerminalSplitItem[]>([
    { info: props.info, isPrimary: true, exited: props.info.exited },
  ]);
  const [activeSplitId, setActiveSplitId] = createSignal<string>(props.info.id);
  const [splitDir, setSplitDir] = createSignal<"right" | "down">("right");
  const [splitting, setSplitting] = createSignal(false);
  const [findOpen, setFindOpen] = createSignal(false);
  const [findQuery, setFindQuery] = createSignal("");
  const [caseSensitive, setCaseSensitive] = createSignal(false);
  const [useRegex, setUseRegex] = createSignal(false);
  const [findIdx, setFindIdx] = createSignal(-1);
  const [findCount, setFindCount] = createSignal(0);
  const [ctxMenu, setCtxMenu] = createSignal<ContextMenuState | null>(null);
  const [confirmClose, setConfirmClose] = createSignal<null | { target: "pane" } | { target: "split"; splitId: string }>(null);
  const [paneError, setPaneError] = createSignal("");

  let findInputRef: HTMLInputElement | undefined;
  const handles = new Map<string, TerminalSlotHandle>();

  const primarySplit = createMemo(
    () => splits().find((s) => s.isPrimary) ?? splits()[0],
  );
  const anyRunning = createMemo(() => splits().some((s) => !s.exited));
  const exited = createMemo(() => Boolean(primarySplit()?.exited));

  const getActiveHandle = (): TerminalSlotHandle | undefined =>
    handles.get(activeSplitId()) ?? handles.get(props.info.id);

  const registerHandle = (id: string, handle: TerminalSlotHandle | null) => {
    if (handle) handles.set(id, handle);
    else handles.delete(id);
  };

  createEffect(
    () => props.info.id,
    (newId) => {
      setSplits((prev) => {
        if (prev[0]?.isPrimary && prev[0].info.id === newId) return prev;
        const rest = prev.filter((s) => !s.isPrimary);
        return [{ info: props.info, isPrimary: true, exited: props.info.exited }, ...rest];
      });
      setActiveSplitId(newId);
    },
  );

  const searchOpts = (): ISearchOptions => ({
    caseSensitive: caseSensitive(),
    regex: useRegex(),
    incremental: true,
  });

  const runTerminalSearch = (raw: string, optsOverride?: Partial<ISearchOptions>) => {
    setFindQuery(raw);
    const h = getActiveHandle();
    if (!h) return;
    if (!raw) {
      h.clearSearch();
      setFindIdx(-1);
      setFindCount(0);
      return;
    }
    const opts: ISearchOptions = { ...searchOpts(), ...(optsOverride ?? {}) };
    const matched = h.findNext(raw, opts);
    if (!matched) {
      setFindIdx(-1);
      setFindCount(0);
    }
  };

  const stepTerminalSearch = (delta: -1 | 1) => {
    const q = findQuery();
    const h = getActiveHandle();
    if (!q || !h) return;
    const opts: ISearchOptions = {
      caseSensitive: caseSensitive(),
      regex: useRegex(),
      incremental: false,
    };
    if (delta > 0) h.findNext(q, opts);
    else h.findPrevious(q, opts);
  };

  const closeFindBar = () => {
    setFindOpen(false);
    getActiveHandle()?.clearSearch();
    getActiveHandle()?.focus();
  };

  const captureForAgent = (splitId?: string) => {
    if (!props.onSendToAgent) return;
    const h = (splitId ? handles.get(splitId) : getActiveHandle()) ?? getActiveHandle();
    if (!h) return;
    const excerpt = h.extractExcerpt();
    if (excerpt) props.onSendToAgent(excerpt);
  };

  let paneDisposed = false;
  const spawnSplit = async (direction: "right" | "down") => {
    if (splitting() || splits().length >= 4 || paneDisposed) return;
    setSplitting(true);
    try {
      const info = await api.createTerminal({ cwd: props.info.cwd });
      if (paneDisposed || paneClosedCleanly) {
        void api.closeTerminal(info.id).catch(() => {});
        return;
      }
      setSplitDir(direction);
      setSplits((prev) => [...prev, { info, isPrimary: false, exited: info.exited }]);
      setActiveSplitId(info.id);
    } catch (err) {
      if (!paneDisposed) {
        setPaneError(err instanceof Error ? `Could not split terminal: ${err.message}` : "Could not split terminal");
      }
    } finally {
      if (!paneDisposed) setSplitting(false);
    }
  };

  const finalizeCloseSplit = (splitId: string) => {
    setConfirmClose(null);
    void api.closeTerminal(splitId).catch(() => {});
    setSplits((prev) => prev.filter((s) => s.info.id !== splitId));
    if (activeSplitId() === splitId) {
      setActiveSplitId(props.info.id);
    }
  };

  const requestCloseSplit = (splitId: string) => {
    const target = splits().find((s) => s.info.id === splitId);
    if (!target || target.isPrimary) return;
    if (!target.exited && shouldConfirmTerminalClose()) {
      setConfirmClose({ target: "split", splitId });
      return;
    }
    finalizeCloseSplit(splitId);
  };

  let paneClosedCleanly = false;
  const finalizeClosePane = () => {
    paneClosedCleanly = true;
    setConfirmClose(null);
    for (const s of splits()) {
      if (!s.isPrimary) {
        void api.closeTerminal(s.info.id).catch(() => {});
      }
    }
    props.onClosePane();
  };

  onCleanup(() => {
    paneDisposed = true;
    if (paneClosedCleanly) return;
    for (const s of splits()) {
      if (!s.isPrimary && !s.exited) {
        void api.closeTerminal(s.info.id).catch(() => {});
      }
    }
  });

  const requestClosePane = () => {
    if (anyRunning() && shouldConfirmTerminalClose()) {
      setConfirmClose({ target: "pane" });
      return;
    }
    finalizeClosePane();
  };

  // Listen for keyboard close requests (Alt+W) so running shells show the same inline confirmation bar (FS-1)
  if (typeof window !== "undefined") {
    const onRequestCloseEvt = (ev: Event) => {
      const ce = ev as CustomEvent<{ termId?: string }>;
      if (ce.detail?.termId === props.info.id) {
        ev.preventDefault();
        requestClosePane();
      }
    };
    window.addEventListener("duet:request-close-terminal", onRequestCloseEvt);
    onCleanup(() => window.removeEventListener("duet:request-close-terminal", onRequestCloseEvt));
  }

  const openContextMenu = (splitId: string, x: number, y: number) => {
    const h = handles.get(splitId);
    if (!h) return;
    const clampedX = Math.min(x, Math.max(12, window.innerWidth - 220));
    const clampedY = Math.min(y, Math.max(12, window.innerHeight - 250));
    const items: ContextMenuItem[] = [];

    if (props.onSendToAgent) {
      items.push({
        label: "Add excerpt to chat",
        hint: "↗",
        onSelect: () => captureForAgent(splitId),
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

    setCtxMenu({
      x: clampedX,
      y: clampedY,
      title: "Terminal",
      items,
    });
  };

  const handleGlobalCloseMenu = () => {
    if (ctxMenu()) setCtxMenu(null);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("mousedown", handleGlobalCloseMenu);
    onCleanup(() => window.removeEventListener("mousedown", handleGlobalCloseMenu));
  }

  const shellShort = () => shortShellName(props.info.shell);

  const gridStyle = createMemo(() => {
    const count = splits().length;
    if (count <= 1) return "display:flex;flex:1;min-height:0;width:100%;height:100%;";
    if (count === 2) {
      return splitDir() === "down"
        ? "display:grid;grid-template-rows:1fr 1fr;gap:1px;background:var(--border-strong);flex:1;min-height:0;width:100%;height:100%;"
        : "display:grid;grid-template-columns:1fr 1fr;gap:1px;background:var(--border-strong);flex:1;min-height:0;width:100%;height:100%;";
    }
    return "display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:1px;background:var(--border-strong);flex:1;min-height:0;width:100%;height:100%;";
  });

  return (
    <article
      class={`thread-pane terminal-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => {
        props.onFocus();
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
          } else if (confirmClose()) {
            setConfirmClose(null);
          } else if (findOpen()) {
            e.preventDefault();
            closeFindBar();
          }
        }
      }}
    >
      <header class="tp-header">
        <div class="tp-header-left">
          <span class={`status-pill ${exited() ? "st-muted" : "st-ok"}`}>
            <span class={exited() ? "t-dot" : "t-dot ok"} />
            <span>{exited() ? "Exited" : "Shell"}</span>
          </span>
          <span class="tp-title">
            Terminal · {shellShort()}
            <Show when={splits().length > 1}> ({splits().length})</Show>
          </span>
          <span class="tp-tag">{props.info.cwd}</span>
        </div>

        <Show when={!props.overviewMode}>
          <div class="tp-actions">
            <Show when={props.onSendToAgent}>
              <button
                type="button"
                class="icon-btn term-agent-btn"
                title="Send terminal selection (or last 40 lines) to an agent chat"
                onClick={(e) => {
                  e.stopPropagation();
                  captureForAgent();
                }}
              >
                ↗ Agent
              </button>
            </Show>
            <button
              type="button"
              class="icon-btn"
              disabled={splitting() || splits().length >= 4}
              title="Split terminal right (up to 4 panes)"
              aria-label="Split terminal right"
              onClick={(e) => {
                e.stopPropagation();
                void spawnSplit("right");
              }}
            >
              ◫
            </button>
            <button
              type="button"
              class="icon-btn"
              disabled={splitting() || splits().length >= 4}
              title="Split terminal down (up to 4 panes)"
              aria-label="Split terminal down"
              onClick={(e) => {
                e.stopPropagation();
                void spawnSplit("down");
              }}
            >
              ⬓
            </button>
            <button
              type="button"
              class={`icon-btn ${findOpen() ? "active" : ""}`}
              title="Search terminal output (Ctrl+Shift+F)"
              aria-label="Search terminal output"
              onClick={(e) => {
                e.stopPropagation();
                if (findOpen()) {
                  closeFindBar();
                } else {
                  setFindOpen(true);
                  requestAnimationFrame(() => findInputRef?.focus());
                }
              }}
            >
              <IconSearch size={12} />
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Clear active terminal"
              aria-label="Clear active terminal"
              onClick={(e) => {
                e.stopPropagation();
                getActiveHandle()?.clear();
                getActiveHandle()?.focus();
              }}
            >
              ⌫
            </button>
            <Show when={props.onRestart}>
              <button
                type="button"
                class="icon-btn"
                title="Restart fresh shell in this folder"
                aria-label="Restart shell"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onRestart?.();
                }}
              >
                ↻
              </button>
            </Show>
            <button
              type="button"
              class={`icon-btn ${props.zenFocused ? "active" : ""}`}
              title={props.zenFocused ? "Back to strip (Alt+F)" : "Focus terminal (Alt+F)"}
              aria-label={props.zenFocused ? "Unfocus terminal" : "Focus terminal"}
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleZenFocus();
              }}
            >
              {props.zenFocused ? "⤡" : "⤢"}
            </button>
            <Show when={!props.zenFocused}>
              <button
                type="button"
                class="icon-btn"
                title="Cycle column width (Alt+R)"
                aria-label="Cycle column width"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCycleWidth();
                }}
              >
                {WIDTH_LABELS[props.columnWidth]}
              </button>
              <Show when={props.isStacked}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Expel pane (Alt+E)"
                  aria-label="Expel pane"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onExpel();
                  }}
                >
                  ↗
                </button>
              </Show>
              <Show when={!props.isStacked && props.canConsumeRight}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Stack right column (Alt+C)"
                  aria-label="Stack right column"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onConsumeRight();
                  }}
                >
                  ⇳
                </button>
              </Show>
              <button
                type="button"
                class="icon-btn"
                title="New chat right (Alt+N)"
                aria-label="New chat right"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onSpawnChatRight();
                }}
              >
                +
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Close terminal (Alt+W)"
                aria-label="Close terminal"
                onClick={(e) => {
                  e.stopPropagation();
                  requestClosePane();
                }}
              >
                ×
              </button>
            </Show>
          </div>
        </Show>
      </header>

      <Show when={paneError()}>
        <div
          role="alert"
          style="display:flex;align-items:center;gap:8px;padding:5px 10px;border-bottom:1px solid rgba(251,113,133,0.35);background:rgba(251,113,133,0.1);color:var(--err);font-size:11.5px;flex-shrink:0;"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <span style="flex:1;">{paneError()}</span>
          <button type="button" class="mini-btn" aria-label="Dismiss terminal error" onClick={() => setPaneError("")}>
            Dismiss
          </button>
        </div>
      </Show>

      <Show when={confirmClose()}>
        {(cc) => (
          <div
            style="display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid var(--warn-border);background:var(--warn-soft);font-size:12px;"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <span style="color:var(--warn);font-weight:500;">
              {cc().target === "pane"
                ? "Terminal process is still running. Close terminal?"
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
                if (cur.target === "pane") finalizeClosePane();
                else finalizeCloseSplit(cur.splitId);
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
                if (cur.target === "pane") finalizeClosePane();
                else finalizeCloseSplit(cur.splitId);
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
            placeholder="Find in terminal buffer…"
            value={findQuery()}
            onInput={(e) => runTerminalSearch(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                stepTerminalSearch(e.shiftKey ? -1 : 1);
              } else if (e.key === "Escape") {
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
            {findCount() > 0
              ? `${Math.max(0, findIdx()) + 1}/${findCount()}`
              : findQuery().trim()
                ? "0"
                : ""}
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

      <div class="term-host-wrap" style="display:flex;flex-direction:column;min-height:0;">
        <div style={gridStyle()}>
          <For each={splits()} keyed={(s) => s.info.id}>
            {(split) => (
              <TerminalSlot
                split={split()}
                active={activeSplitId() === split().info.id}
                multiSplit={splits().length > 1}
                overviewMode={props.overviewMode}
                paneFocused={props.focused}
                onActivate={() => setActiveSplitId(split().info.id)}
                onExited={() => {
                  const sid = split().info.id;
                  setSplits((prev) =>
                    prev.map((item) =>
                      item.info.id === sid ? { ...item, exited: true } : item,
                    ),
                  );
                  if (split().isPrimary) {
                    props.onExited();
                  }
                }}
                onRequestCloseSplit={
                  split().isPrimary ? undefined : () => requestCloseSplit(split().info.id)
                }
                onRegister={registerHandle}
                onSearchResults={(id, idx, count) => {
                  if (id === activeSplitId()) {
                    setFindIdx(idx);
                    setFindCount(count);
                  }
                }}
                onOpenContextMenu={openContextMenu}
                onError={(msg) => setPaneError(msg)}
              />
            )}
          </For>
        </div>
      </div>

      <ContextMenu menu={ctxMenu()} onClose={() => setCtxMenu(null)} />
    </article>
  );
}
