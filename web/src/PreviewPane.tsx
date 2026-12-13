import { Show, createSignal } from "solid-js";
import type { ColumnWidthPreset } from "./types";

const WIDTH_LABELS: Record<ColumnWidthPreset, string> = {
  narrow: "⅓",
  half: "½",
  wide: "⅔",
  full: "1",
};

const QUICK_URLS = [
  { label: ":5173", url: "http://127.0.0.1:5173" },
  { label: ":3000", url: "http://127.0.0.1:3000" },
  { label: ":8080", url: "http://127.0.0.1:8080" },
  { label: ":4321", url: "http://127.0.0.1:4321" },
];

type ViewportPreset = "desktop" | "tablet" | "mobile";

function normalizeUrl(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (s.startsWith(":")) return `http://127.0.0.1${s}`;
  if (/^\d{2,5}(\/|$)/.test(s)) return `http://127.0.0.1:${s}`;
  if (!/^https?:\/\//i.test(s)) return `http://${s}`;
  return s;
}

function shortHost(url: string): string {
  try {
    const u = new URL(url);
    return u.host + (u.pathname !== "/" ? u.pathname : "");
  } catch {
    return url || "Dev Preview";
  }
}

export interface PreviewPaneProps {
  initialUrl?: string;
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
  onClosePane: () => void;
}

export function PreviewPane(props: PreviewPaneProps) {
  const startUrl = props.initialUrl ? normalizeUrl(props.initialUrl) : "";
  const [inputUrl, setInputUrl] = createSignal(startUrl || "http://127.0.0.1:5173");
  const [activeUrl, setActiveUrl] = createSignal(startUrl);
  const [viewport, setViewport] = createSignal<ViewportPreset>("desktop");
  const [reloadNonce, setReloadNonce] = createSignal(0);

  const navigate = (raw: string) => {
    const normalized = normalizeUrl(raw);
    if (!normalized) return;
    setInputUrl(normalized);
    setActiveUrl(normalized);
    setReloadNonce((n) => n + 1);
  };

  const frameSrc = () => {
    const base = activeUrl();
    if (!base) return "";
    // Force clean reload when nonce increments without breaking hash routes
    const n = reloadNonce();
    return n >= 0 ? base : base;
  };

  let iframeRef: HTMLIFrameElement | undefined;

  const reloadFrame = () => {
    if (!activeUrl()) {
      navigate(inputUrl());
      return;
    }
    if (iframeRef) {
      const current = activeUrl();
      iframeRef.src = "about:blank";
      setTimeout(() => {
        if (iframeRef) iframeRef.src = current;
      }, 20);
    }
  };

  return (
    <article
      class={`thread-pane preview-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => props.onFocus()}
    >
      <header class="tp-header">
        <div class="tp-header-left">
          <span class={`status-pill ${activeUrl() ? "st-ok" : "st-muted"}`}>Preview</span>
          <span class="tp-title">{activeUrl() ? shortHost(activeUrl()) : "Localhost Preview"}</span>
        </div>

        <Show when={!props.overviewMode}>
          <div class="tp-actions">
            <div class="vp-group" title="Preview viewport">
              <button
                type="button"
                class={`icon-btn ${viewport() === "desktop" ? "active" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setViewport("desktop");
                }}
              >
                Full
              </button>
              <button
                type="button"
                class={`icon-btn ${viewport() === "tablet" ? "active" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setViewport("tablet");
                }}
              >
                768
              </button>
              <button
                type="button"
                class={`icon-btn ${viewport() === "mobile" ? "active" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setViewport("mobile");
                }}
              >
                390
              </button>
            </div>
            <button
              type="button"
              class="icon-btn"
              title="Reload preview"
              onClick={(e) => {
                e.stopPropagation();
                reloadFrame();
              }}
            >
              ↻
            </button>
            <Show when={activeUrl()}>
              <a
                class="icon-btn"
                href={activeUrl()}
                target="_blank"
                rel="noreferrer"
                title="Open in system browser"
                onClick={(e) => e.stopPropagation()}
              >
                ↗
              </a>
            </Show>
            <button
              type="button"
              class={`icon-btn ${props.zenFocused ? "active" : ""}`}
              title="Focus preview (Alt+F)"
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
                title="Close preview (Alt+W)"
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

      {/* Whisper-quiet URL bar + quick localhost ports */}
      <form
        class="preview-bar"
        onSubmit={(e) => {
          e.preventDefault();
          navigate(inputUrl());
        }}
      >
        <input
          class="preview-url-input"
          type="text"
          placeholder="http://localhost:5173 or :3000…"
          value={inputUrl()}
          onInput={(e) => setInputUrl(e.currentTarget.value)}
        />
        <button type="submit" class="mini-btn">
          Open
        </button>
        <div class="preview-quick-ports">
          {QUICK_URLS.map((q) => (
            <button
              type="button"
              class={`preview-port-chip ${activeUrl() === q.url ? "active" : ""}`}
              onClick={() => navigate(q.url)}
            >
              {q.label}
            </button>
          ))}
        </div>
      </form>

      <div class={`preview-stage vp-${viewport()}`}>
        <Show
          when={activeUrl()}
          fallback={
            <div class="preview-empty">
              <div class="preview-empty-title">Live Dev Preview</div>
              <p>
                Enter any local dev server URL (e.g. <code>:5173</code>, <code>:3000</code>, or an
                embeddable preview URL) to view your app right beside your agent chat and diff.
              </p>
              <div class="preview-empty-actions">
                {QUICK_URLS.map((q) => (
                  <button
                    type="button"
                    class="chrome-btn"
                    onClick={() => navigate(q.url)}
                  >
                    localhost{q.label}
                  </button>
                ))}
              </div>
            </div>
          }
        >
          <div class={`preview-frame-shell vp-${viewport()}`}>
            <iframe
              ref={iframeRef}
              class="preview-iframe"
              src={frameSrc()}
              title="Live Dev Preview"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
            />
          </div>
        </Show>
      </div>
    </article>
  );
}
