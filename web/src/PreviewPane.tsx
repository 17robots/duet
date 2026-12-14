import { For, Show, createEffect, createSignal } from "solid-js";
import { api, resolveAssetUrl } from "./api";
import type { ColumnWidthPreset } from "./types";

interface BrowserConsoleError {
  source: string;
  message: string;
  url?: string;
  ts?: number;
}

interface InspectedElementInfo {
  tag: string;
  id: string;
  selector: string;
  text: string;
  html: string;
  rect: {
    xPct: number;
    yPct: number;
    wPct: number;
    hPct: number;
    width: number;
    height: number;
  };
  styles: {
    display?: string;
    position?: string;
    fontSize?: string;
    color?: string;
    backgroundColor?: string;
    padding?: string;
    margin?: string;
    borderRadius?: string;
  };
}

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
  onSpawnChatWithPrompt?: (prompt: string) => void;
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
  const [inspectMode, setInspectMode] = createSignal(false);
  const [inspectedEl, setInspectedEl] = createSignal<InspectedElementInfo | null>(null);
  const [consoleErrors, setConsoleErrors] = createSignal<BrowserConsoleError[]>([]);
  const [errorsOpen, setErrorsOpen] = createSignal(false);

  const parseValueJson = (raw?: string) => {
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as {
        errors?: BrowserConsoleError[];
        element?: InspectedElementInfo;
      };
      if (Array.isArray(parsed.errors)) setConsoleErrors(parsed.errors);
      if (parsed.element) setInspectedEl(parsed.element);
    } catch {}
  };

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
        parseValueJson(res.value_json);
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
      else {
        if (res.screenshot_url) setAgentShotUrl(res.screenshot_url);
        parseValueJson(res.value_json);
      }
    } catch (err) {
      setAgentErr(err instanceof Error ? err.message : "Screenshot failed");
    } finally {
      setAgentBusy(false);
    }
  };

  const refreshBrowserErrors = async () => {
    setAgentBusy(true);
    try {
      const res = await api.browserCommand({ action: "errors" });
      if (res.ok) parseValueJson(res.value_json);
    } catch {} finally {
      setAgentBusy(false);
    }
  };

  const handleInspectClick = async (ev: MouseEvent) => {
    if (!inspectMode() || agentBusy()) return;
    const img = ev.currentTarget as HTMLImageElement;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPct = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const yPct = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    setAgentBusy(true);
    setAgentErr("");
    try {
      const res = await api.browserCommand({
        action: "inspect_at",
        target: `${xPct.toFixed(4)},${yPct.toFixed(4)}`,
      });
      if (!res.ok) setAgentErr(res.error || "Inspect failed");
      else {
        if (res.screenshot_url) setAgentShotUrl(res.screenshot_url);
        parseValueJson(res.value_json);
      }
    } catch (err) {
      setAgentErr(err instanceof Error ? err.message : "Inspect failed");
    } finally {
      setAgentBusy(false);
    }
  };

  const sendInspectedToAgent = () => {
    const el = inspectedEl();
    if (!el || !props.onSpawnChatWithPrompt) return;
    const styleLines = Object.entries(el.styles || {})
      .filter(([, v]) => v)
      .map(([k, v]) => `  ${k}: ${v}`)
      .join("\n");
    props.onSpawnChatWithPrompt(
      `Inspecting element on ${activeUrl() || "preview"}:\n- Selector: \`${el.selector}\` (<${el.tag}> ${el.rect.width}×${el.rect.height}px)\n${el.text ? `- Text: "${el.text}"\n` : ""}- Computed styles:\n\`\`\`css\n${styleLines}\n\`\`\`\n- HTML:\n\`\`\`html\n${el.html}\n\`\`\`\n\nPlease inspect/update this element:`,
    );
  };

  const sendErrorToAgent = (err: BrowserConsoleError) => {
    if (!props.onSpawnChatWithPrompt) return;
    props.onSpawnChatWithPrompt(
      `Fix this browser ${err.source} error on ${err.url || activeUrl() || "preview"}:\n\`\`\`\n${err.message}\n\`\`\``,
    );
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
                <button
                  type="button"
                  class={`mini-btn ${inspectMode() ? "primary" : ""}`}
                  title="Click any element on the preview screenshot to inspect its selector & styles and send to agent"
                  onClick={() => {
                    const next = !inspectMode();
                    setInspectMode(next);
                    if (!next) setInspectedEl(null);
                  }}
                >
                  ⌖ {inspectMode() ? "Inspecting" : "Inspect"}
                </button>
                <button
                  type="button"
                  class={`mini-btn ${consoleErrors().length > 0 ? "danger-text" : ""}`}
                  title="Show captured browser console, exception & HTTP >=400 errors"
                  onClick={() => {
                    const next = !errorsOpen();
                    setErrorsOpen(next);
                    if (next) void refreshBrowserErrors();
                  }}
                >
                  {consoleErrors().length > 0
                    ? `✕ ${consoleErrors().length} ${consoleErrors().length === 1 ? "error" : "errors"}`
                    : "Console"}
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
              <Show when={errorsOpen()}>
                <div class="browser-errors-tray">
                  <div class="browser-errors-head">
                    <strong>Browser Console &amp; Network Errors ({consoleErrors().length})</strong>
                    <span class="spacer" />
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => void refreshBrowserErrors()}
                    >
                      ↻ Refresh
                    </button>
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => setErrorsOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <Show
                    when={consoleErrors().length > 0}
                    fallback={<div class="browser-errors-empty">No console or network errors captured.</div>}
                  >
                    <For each={consoleErrors()}>
                      {(err) => (
                        <div class="browser-err-row">
                          <span class="browser-err-src">{err.source}</span>
                          <span class="browser-err-msg">{err.message}</span>
                          <Show when={props.onSpawnChatWithPrompt}>
                            <button
                              type="button"
                              class="mini-btn"
                              onClick={() => sendErrorToAgent(err)}
                            >
                              Fix error →
                            </button>
                          </Show>
                        </div>
                      )}
                    </For>
                  </Show>
                </div>
              </Show>
              <Show when={inspectedEl()}>
                {(el) => (
                  <div class="browser-inspect-card">
                    <div class="browser-inspect-top">
                      <code class="browser-inspect-sel">{el().selector}</code>
                      <span class="tp-tag">
                        {el().rect.width}×{el().rect.height}px
                      </span>
                      <span class="spacer" />
                      <Show when={props.onSpawnChatWithPrompt}>
                        <button
                          type="button"
                          class="primary-btn"
                          style="height:24px;padding:0 9px;font-size:11px;"
                          onClick={sendInspectedToAgent}
                        >
                          ✦ Send to agent
                        </button>
                      </Show>
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() => setInspectedEl(null)}
                      >
                        ×
                      </button>
                    </div>
                    <div class="browser-inspect-meta">
                      <Show when={el().styles.fontSize}>
                        <span class="tp-tag">font {el().styles.fontSize}</span>
                      </Show>
                      <Show when={el().styles.color}>
                        <span class="tp-tag">color {el().styles.color}</span>
                      </Show>
                      <Show when={el().styles.padding && el().styles.padding !== "0px"}>
                        <span class="tp-tag">pad {el().styles.padding}</span>
                      </Show>
                      <Show when={el().styles.borderRadius && el().styles.borderRadius !== "0px"}>
                        <span class="tp-tag">radius {el().styles.borderRadius}</span>
                      </Show>
                    </div>
                    <Show when={el().text}>
                      <div class="browser-inspect-text">"{el().text}"</div>
                    </Show>
                  </div>
                )}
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
                <div class={`browser-img-wrap ${inspectMode() ? "inspect-active" : ""}`}>
                  <img
                    class="shared-browser-img"
                    src={resolveAssetUrl(agentShotUrl())}
                    alt={agentTitle() || "Shared Browser"}
                    onClick={(e) => void handleInspectClick(e)}
                  />
                  <Show when={inspectedEl()}>
                    {(el) => (
                      <div
                        class="browser-inspect-box"
                        style={{
                          left: `${(el().rect.xPct * 100).toFixed(2)}%`,
                          top: `${(el().rect.yPct * 100).toFixed(2)}%`,
                          width: `${(el().rect.wPct * 100).toFixed(2)}%`,
                          height: `${(el().rect.hPct * 100).toFixed(2)}%`,
                        }}
                      />
                    )}
                  </Show>
                </div>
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
