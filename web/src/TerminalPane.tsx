import { Show, createEffect, createSignal } from "solid-js";
import type { ITheme, Terminal } from "@xterm/xterm";
import { api, resolveStreamUrl } from "./api";
import { IconSearch } from "./icons";
import type { ColumnWidthPreset, TerminalInfo } from "./types";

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
}> | null = null;

function loadXterm() {
  if (!xtermLoader) {
    xtermLoader = Promise.all([
      import("@xterm/xterm"),
      import("@xterm/addon-fit"),
      import("@xterm/xterm/css/xterm.css"),
    ]).then(([xt, fit]) => ({ Terminal: xt.Terminal, FitAddon: fit.FitAddon }));
  }
  return xtermLoader;
}

const WIDTH_LABELS: Record<ColumnWidthPreset, string> = {
  narrow: "⅓",
  half: "½",
  wide: "⅔",
  full: "1",
};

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
  const [exited, setExited] = createSignal(props.info.exited);
  const [findOpen, setFindOpen] = createSignal(false);
  const [findQuery, setFindQuery] = createSignal("");
  const [findMatches, setFindMatches] = createSignal<number[]>([]);
  const [findIdx, setFindIdx] = createSignal(0);
  let hostRef: HTMLDivElement | undefined;
  let findInputRef: HTMLInputElement | undefined;
  let termInstance: Terminal | null = null;

  const extractBufferLines = (): string[] => {
    const term = termInstance;
    if (!term) return [];
    const buf = term.buffer.active;
    const out: string[] = [];
    for (let i = 0; i < buf.length; i++) {
      const ln = buf.getLine(i);
      out.push(ln ? ln.translateToString(true) : "");
    }
    return out;
  };

  const runTerminalSearch = (raw: string) => {
    setFindQuery(raw);
    const q = raw.trim().toLowerCase();
    if (!q || !termInstance) {
      setFindMatches([]);
      setFindIdx(0);
      return;
    }
    const lines = extractBufferLines();
    const hits: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(q)) hits.push(i);
    }
    setFindMatches(hits);
    if (hits.length > 0) {
      const last = hits.length - 1;
      setFindIdx(last);
      termInstance.scrollToLine(Math.max(0, hits[last] - 3));
    } else {
      setFindIdx(0);
    }
  };

  const stepTerminalSearch = (delta: -1 | 1) => {
    const hits = findMatches();
    if (hits.length === 0 || !termInstance) return;
    const next = (findIdx() + delta + hits.length) % hits.length;
    setFindIdx(next);
    termInstance.scrollToLine(Math.max(0, hits[next] - 3));
  };

  const captureForAgent = () => {
    const term = termInstance;
    if (!term || !props.onSendToAgent) return;
    const sel = term.getSelection().trim();
    if (sel) {
      props.onSendToAgent(sel);
      return;
    }
    const nonEmpty = extractBufferLines().filter((l) => l.trim().length > 0);
    const tail = nonEmpty.slice(-40).join("\n").trim();
    if (tail) props.onSendToAgent(tail);
  };

  const shellShort = () => {
    const parts = props.info.shell.split("/");
    return parts[parts.length - 1] || "shell";
  };

  createEffect(
    () => props.info.id,
    (termId) => {
      if (!hostRef) return;
      let disposed = false;
      let cleanupFn: (() => void) | null = null;

      void loadXterm().then(({ Terminal: XTerm, FitAddon: XFit }) => {
        if (disposed || !hostRef) return;
        const term = new XTerm({
          cursorBlink: !props.overviewMode,
          fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace',
          fontSize: 13,
          lineHeight: 1.0,
          letterSpacing: 0,
          customGlyphs: true,
          scrollback: 3000,
          allowProposedApi: false,
          theme: readXtermTheme(),
        });
        const fit = new XFit();
        term.loadAddon(fit);
        term.open(hostRef);
        termInstance = term;

        // Live-sync xterm palette whenever the user switches theme or accent in Settings
        const themeObs = new MutationObserver(() => {
          term.options.theme = readXtermTheme();
        });
        themeObs.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["data-theme", "data-accent"],
        });

        // Defer fit slightly so container layout is settled
        const syncSize = () => {
          if (props.overviewMode) return;
          try {
            fit.fit();
            if (term.cols > 0 && term.rows > 0) {
              void api.terminalResize(termId, term.cols, term.rows).catch(() => {});
            }
          } catch {
            // Ignore layout race
          }
        };
        requestAnimationFrame(syncSize);
        setTimeout(syncSize, 120);

        // Let Alt+... and Mod+K / Mod+O Niri compositor shortcuts pass through to window!
        term.attachCustomKeyEventHandler((ev) => {
          if (ev.altKey && !ev.metaKey) return false;
          if ((ev.metaKey || ev.ctrlKey) && (ev.key.toLowerCase() === "k" || ev.key.toLowerCase() === "o")) return false;
          return true;
        });

        const dataDisp = term.onData((data) => {
          if (props.overviewMode || exited()) return;
          void api.terminalInput(termId, data).catch(() => {});
        });

        const ro = new ResizeObserver(() => {
          syncSize();
        });
        ro.observe(hostRef);

        // Live SSE stream from native Dyn PTY (automatically replays recent ring buffer!)
        const es = new EventSource(
          resolveStreamUrl(`/api/terminals/${encodeURIComponent(termId)}/stream`),
        );
        es.addEventListener("data", (msg) => {
          try {
            const parsed = JSON.parse((msg as MessageEvent).data) as { data: string };
            if (parsed.data) term.write(parsed.data);
          } catch {
            // Ignore malformed chunk
          }
        });
        es.addEventListener("exit", () => {
          setExited(true);
          props.onExited();
          es.close();
        });

        if (props.focused && !props.overviewMode) {
          setTimeout(() => term.focus(), 60);
        }

        cleanupFn = () => {
          themeObs.disconnect();
          ro.disconnect();
          dataDisp.dispose();
          es.close();
          term.dispose();
          termInstance = null;
        };
      });

      return () => {
        disposed = true;
        cleanupFn?.();
      };
    },
  );

  return (
    <article
      class={`thread-pane terminal-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => {
        props.onFocus();
        if (!props.overviewMode && !findOpen()) {
          setTimeout(() => termInstance?.focus(), 0);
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
        } else if (e.key === "Escape" && findOpen()) {
          e.preventDefault();
          setFindOpen(false);
          termInstance?.focus();
        }
      }}
    >
      <header class="tp-header">
        <div class="tp-header-left">
          <span class={`status-pill ${exited() ? "st-muted" : "st-ok"}`}>
            <span class={exited() ? "t-dot" : "t-dot ok"} />
            <span>{exited() ? "Exited" : "Shell"}</span>
          </span>
          <span class="tp-title">Terminal · {shellShort()}</span>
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
              class={`icon-btn ${findOpen() ? "active" : ""}`}
              title="Search terminal output (Ctrl+Shift+F)"
              onClick={(e) => {
                e.stopPropagation();
                setFindOpen((v) => {
                  const next = !v;
                  if (next) requestAnimationFrame(() => findInputRef?.focus());
                  return next;
                });
              }}
            >
              <IconSearch size={12} />
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Clear terminal"
              onClick={(e) => {
                e.stopPropagation();
                termInstance?.clear();
                termInstance?.focus();
              }}
            >
              ⌫
            </button>
            <Show when={props.onRestart}>
              <button
                type="button"
                class="icon-btn"
                title="Restart fresh shell in this folder"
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
                onClick={(e) => {
                  e.stopPropagation();
                  props.onClosePane();
                }}
              >
                ×
              </button>
            </Show>
          </div>
        </Show>
      </header>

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
                setFindOpen(false);
                termInstance?.focus();
              }
            }}
          />
          <span class="tp-find-count">
            {findMatches().length > 0 ? `${findIdx() + 1}/${findMatches().length}` : findQuery().trim() ? "0" : ""}
          </span>
          <button type="button" class="icon-btn" title="Previous match" onClick={() => stepTerminalSearch(-1)}>
            ↑
          </button>
          <button type="button" class="icon-btn" title="Next match" onClick={() => stepTerminalSearch(1)}>
            ↓
          </button>
          <button
            type="button"
            class="icon-btn"
            title="Close search"
            onClick={() => {
              setFindOpen(false);
              termInstance?.focus();
            }}
          >
            ×
          </button>
        </div>
      </Show>

      <div class="term-host-wrap">
        <div ref={hostRef} class="term-host" />
      </div>
    </article>
  );
}
