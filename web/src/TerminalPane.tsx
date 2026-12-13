import { Show, createEffect, createSignal } from "solid-js";
import type { Terminal } from "@xterm/xterm";
import { api } from "./api";
import type { ColumnWidthPreset, TerminalInfo } from "./types";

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
  onClosePane: () => void;
  onExited: () => void;
}

export function TerminalPane(props: TerminalPaneProps) {
  const [exited, setExited] = createSignal(props.info.exited);
  let hostRef: HTMLDivElement | undefined;
  let termInstance: Terminal | null = null;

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
          lineHeight: 1.38,
          scrollback: 3000,
          allowProposedApi: false,
          theme: {
            background: "#0c0e13",
            foreground: "#e4e8f0",
            cursor: "#7dd3fc",
            cursorAccent: "#0c0e13",
            selectionBackground: "rgba(125, 211, 252, 0.24)",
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
          },
        });
        const fit = new XFit();
        term.loadAddon(fit);
        term.open(hostRef);
        termInstance = term;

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

        // Let Alt+... and Ctrl+Alt+... Niri compositor shortcuts pass through to window!
        term.attachCustomKeyEventHandler((ev) => {
          if (ev.altKey && !ev.metaKey) return false;
          if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") return false;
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
        const es = new EventSource(`/api/terminals/${encodeURIComponent(termId)}/stream`);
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
        if (!props.overviewMode) {
          setTimeout(() => termInstance?.focus(), 0);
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

      <div class="term-host-wrap">
        <div ref={hostRef} class="term-host" />
      </div>
    </article>
  );
}
