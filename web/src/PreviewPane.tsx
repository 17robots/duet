import { Show, createEffect, createSignal } from "solid-js";
import { api, resolveAssetUrl } from "./api";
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

export interface SharedBrowserUpdate {
  url: string;
  title: string;
  screenshot_url: string;
  ts: number;
}

export interface PreviewPaneProps {
  initialUrl?: string;
  sharedBrowser?: SharedBrowserUpdate | null;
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
  const [mode, setMode] = createSignal<"iframe" | "agent">("iframe");
  const [agentBusy, setAgentBusy] = createSignal(false);
  const [agentShotUrl, setAgentShotUrl] = createSignal("");
  const [agentTitle, setAgentTitle] = createSignal("");
  const [agentSnapshot, setAgentSnapshot] = createSignal("");
  const [agentErr, setAgentErr] = createSignal("");

  createEffect(
    () => props.sharedBrowser,
    (sb) => {
      if (!sb) return;
      if (sb.url) {
        setInputUrl(sb.url);
        setActiveUrl(sb.url);
      }
      if (sb.title) setAgentTitle(sb.title);
      if (sb.screenshot_url) {
        setAgentShotUrl(sb.screenshot_url);
        setMode("agent");
      }
    },
  );

  const openInSharedBrowser = async (raw: string) => {
    const normalized = normalizeUrl(raw);
    if (!normalized) return;
    setInputUrl(normalized);
    setActiveUrl(normalized);
    setMode("agent");
    setAgentBusy(true);
    setAgentErr("");
    try {
      const res = await api.browserCommand({ action: "open", url: normalized });
      if (!res.ok) {
        setAgentErr(res.error || "Failed opening shared browser");
      } else {
        if (res.title) setAgentTitle(res.title);
        if (res.screenshot_url) setAgentShotUrl(res.screenshot_url);
      }
    } catch (err) {
      setAgentErr(err instanceof Error ? err.message : "Shared browser unavailable");
    } finally {
      setAgentBusy(false);
    }
  };

  const snapSharedBrowser = async () => {
    setAgentBusy(true);
    setAgentErr("");
    try {
      const res = await api.browserCommand({ action: "snapshot" });
      if (!res.ok) setAgentErr(res.error || "Snapshot failed");
      else setAgentSnapshot(res.elements || res.text || "(No interactive elements)");
    } catch (err) {
      setAgentErr(err instanceof Error ? err.message : "Snapshot failed");
    } finally {
      setAgentBusy(false);
    }
  };

  const captureSharedBrowser = async () => {
    setAgentBusy(true);
    setAgentErr("");
    try {
      const res = await api.browserCommand({ action: "screenshot" });
      if (!res.ok) setAgentErr(res.error || "Screenshot failed");
      else if (res.screenshot_url) setAgentShotUrl(res.screenshot_url);
    } catch (err) {
      setAgentErr(err instanceof Error ? err.message : "Screenshot failed");
    } finally {
      setAgentBusy(false);
    }
  };

  const navigate = (raw: string) => {
    if (mode() === "agent") {
      void openInSharedBrowser(raw);
      return;
    }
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
          <span class={`status-pill ${activeUrl() ? "st-ok" : "st-muted"}`}>
            {mode() === "agent" ? "Shared Browser" : "Preview"}
          </span>
          <span class="tp-title">
            {mode() === "agent" && agentTitle()
              ? agentTitle()
              : activeUrl()
                ? shortHost(activeUrl())
                : "Localhost Preview"}
          </span>
        </div>

        <Show when={!props.overviewMode}>
          <div class="tp-actions">
            <div class="vp-group" title="Browser mode">
              <button
                type="button"
                class={`icon-btn ${mode() === "iframe" ? "active" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setMode("iframe");
                }}
              >
                Iframe
              </button>
              <button
                type="button"
                class={`icon-btn ${mode() === "agent" ? "active" : ""}`}
                title="Shared CDP browser automated by agents (preview_*)"
                onClick={(e) => {
                  e.stopPropagation();
                  setMode("agent");
                }}
              >
                Agent
              </button>
            </div>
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
          when={mode() === "iframe"}
          fallback={
            <div class="shared-browser-stage">
              <div class="shared-browser-toolbar">
                <button
                  type="button"
                  class="mini-btn"
                  disabled={agentBusy()}
                  onClick={() => void captureSharedBrowser()}
                >
                  {agentBusy() ? "Working…" : "↻ Capture"}
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  disabled={agentBusy()}
                  onClick={() => void snapSharedBrowser()}
                >
                  Snapshot @refs
                </button>
                <Show when={agentSnapshot()}>
                  <button
                    type="button"
                    class="mini-btn"
                    onClick={() => setAgentSnapshot("")}
                  >
                    Hide Refs
                  </button>
                </Show>
                <span class="spacer" />
                <span class="tp-tag">CDP · preview_* synced</span>
              </div>
              <Show when={agentErr()}>
                <div class="turn-error">{agentErr()}</div>
              </Show>
              <Show when={agentSnapshot()}>
                <pre class="shared-browser-snap">{agentSnapshot()}</pre>
              </Show>
              <Show
                when={agentShotUrl()}
                fallback={
                  <div class="preview-empty">
                    <div class="preview-empty-title">Shared Automated Browser</div>
                    <p>
                      Open any URL above or let an agent call <code>preview_open</code>,{" "}
                      <code>preview_snapshot</code>, <code>preview_click</code>, and{" "}
                      <code>preview_fill</code> to drive this tab live.
                    </p>
                  </div>
                }
              >
                <img
                  class="shared-browser-img"
                  src={resolveAssetUrl(agentShotUrl())}
                  alt={agentTitle() || "Shared Browser"}
                />
              </Show>
            </div>
          }
        >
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
        </Show>
      </div>
    </article>
  );
}
