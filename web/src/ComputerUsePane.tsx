import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { IconRefresh, IconSparkles } from "./icons";
import type {
  ColumnWidthPreset,
  ComputerScreenshotResponse,
  ComputerStatusResponse,
} from "./types";

export interface ComputerUsePaneProps {
  paneId: string;
  focused: boolean;
  overviewMode: boolean;
  columnWidth: ColumnWidthPreset;
  onFocus: () => void;
  onCycleWidth: () => void;
  onClosePane: () => void;
  onPreviewImage?: (url: string, alt: string) => void;
  onAskAgent: (prefillPrompt: string) => void;
  onNotify?: (msg: string) => void;
}

export function ComputerUsePane(props: ComputerUsePaneProps) {
  const [status, setStatus] = createSignal<ComputerStatusResponse | null>(null);
  const [shot, setShot] = createSignal<ComputerScreenshotResponse | null>(null);
  const [selectedWindowId, setSelectedWindowId] = createSignal<number>(0);
  const [capturing, setCapturing] = createSignal(false);
  const [liveWatch, setLiveWatch] = createSignal(false);
  const [showGrid, setShowGrid] = createSignal(false);
  const [hoverCoord, setHoverCoord] = createSignal<{ x: number; y: number } | null>(null);
  const [pendingClick, setPendingClick] = createSignal<{ x: number; y: number } | null>(null);
  const [actionBusy, setActionBusy] = createSignal(false);
  const [actionMsg, setActionMsg] = createSignal("");
  const [errorMsg, setErrorMsg] = createSignal("");
  const [typeInput, setTypeInput] = createSignal("");
  const [launchInput, setLaunchInput] = createSignal("");
  const [agentTask, setAgentTask] = createSignal("");

  let imgRef: HTMLImageElement | undefined;
  let watchTimer = 0;

  const refreshStatus = async () => {
    try {
      const s = await api.computerStatus();
      setStatus(s);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed probing Computer Use status");
    }
  };

  const captureNow = async (winId = selectedWindowId()) => {
    if (capturing()) return;
    setCapturing(true);
    setErrorMsg("");
    try {
      const res = await api.computerScreenshot(winId, true);
      if (res.ok) {
        setShot(res);
      } else {
        setErrorMsg(res.error || "Screenshot failed");
      }
      await refreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Screenshot failed");
    } finally {
      setCapturing(false);
    }
  };

  // Initial load + automatic first capture
  createEffect(
    () => props.paneId,
    () => {
      void refreshStatus().then(() => {
        if (!shot()) void captureNow(0);
      });
    },
  );

  // Live watch loop (1.6s cadence when enabled)
  createEffect(
    () => liveWatch() && !props.overviewMode,
    (active) => {
      if (watchTimer) {
        window.clearInterval(watchTimer);
        watchTimer = 0;
      }
      if (!active) return;
      watchTimer = window.setInterval(() => {
        if (!capturing()) void captureNow(selectedWindowId());
      }, 1600);
    },
  );

  onCleanup(() => {
    if (watchTimer) window.clearInterval(watchTimer);
  });

  const primaryOutput = createMemo(() => status()?.outputs?.[0] ?? null);

  const runAction = async (payload: {
    action: string;
    window_id?: number;
    x?: number;
    y?: number;
    delta_y?: number;
    text?: string;
    key?: string;
    capture_after?: boolean;
  }) => {
    if (actionBusy()) return;
    setActionBusy(true);
    setErrorMsg("");
    setActionMsg("");
    try {
      const res = await api.computerAction(payload);
      if (res.ok) {
        setActionMsg(res.output ? `${res.detail}: ${res.output.slice(0, 140)}` : res.detail);
        if (res.screenshot_url) {
          setShot({
            ok: true,
            url: res.screenshot_url,
            path: res.screenshot_path,
            target: payload.window_id ? `window:${payload.window_id}` : "screen",
            ts: Date.now(),
            error: "",
          });
        }
      } else {
        setErrorMsg(res.error || "Action failed");
      }
      await refreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Action failed");
    } finally {
      setActionBusy(false);
      setPendingClick(null);
    }
  };

  const setSafety = async (mode: string, halted: boolean) => {
    try {
      const next = await api.computerSafety(mode, halted);
      setStatus(next);
      if (halted) {
        setLiveWatch(false);
        setPendingClick(null);
        props.onNotify?.("Computer Use Emergency Stop engaged");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed updating safety mode");
    }
  };

  const computeImageCoords = (e: MouseEvent): { x: number; y: number } | null => {
    if (!imgRef) return null;
    const rect = imgRef.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const natW = imgRef.naturalWidth || primaryOutput()?.width || 1920;
    const natH = imgRef.naturalHeight || primaryOutput()?.height || 1080;
    return {
      x: Math.round(relX * natW),
      y: Math.round(relY * natH),
    };
  };

  const handleViewportClick = (e: MouseEvent) => {
    const pt = computeImageCoords(e);
    if (!pt) return;
    const st = status();
    if (st?.halted) {
      setErrorMsg("Emergency Stop is active — click Resume first.");
      return;
    }
    const mode = st?.safety_mode || "confirm";
    if (mode === "observe") {
      setPendingClick(pt);
      setActionMsg(`Inspected coordinate (${pt.x}, ${pt.y})`);
      return;
    }
    if (mode === "confirm") {
      setPendingClick(pt);
      return;
    }
    void runAction({ action: "click", x: pt.x, y: pt.y, capture_after: true });
  };

  const sendToAgent = async () => {
    let curShot = shot();
    if (!curShot?.ok) {
      await captureNow(selectedWindowId());
      curShot = shot();
    }
    const st = status();
    const winSummary = (st?.windows ?? [])
      .slice(0, 12)
      .map((w) => `- id=${w.id} [${w.app_id}] "${w.title}"${w.is_focused ? " (focused)" : ""}`)
      .join("\n");
    const task = agentTask().trim() || "Inspect my screen and help me with what is currently open.";
    const imgLine = curShot?.path
      ? `[Attached image "desktop.png" saved at: .duet/uploads/${curShot.url.split("/").pop()}]\n\n`
      : "";
    const guide = [
      "You have Duet Computer Use available on http://127.0.0.1:4321:",
      "- GET /api/computer/status (windows, outputs, safety_mode)",
      "- POST /api/computer/screenshot {\"window_id\":0,\"show_pointer\":true}",
      "- POST /api/computer/action {\"action\":\"focus_window|launch_app|clipboard_get|clipboard_set|click|double_click|right_click|type|key|scroll\",\"window_id\":0,\"x\":0,\"y\":0,\"text\":\"\",\"key\":\"\",\"capture_after\":true}",
      winSummary ? `\nOpen Niri windows:\n${winSummary}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    props.onAskAgent(`${imgLine}${task}\n\n${guide}`);
    setAgentTask("");
  };

  return (
    <section
      class={`thread-pane tool-pane cu-pane ${props.focused ? "focused" : ""}`}
      onMouseDown={() => props.onFocus()}
    >
      {/* Sleek Header */}
      <header class="tp-head">
        <div class="tp-head-left">
          <span class={`t-dot ${status()?.halted ? "err" : liveWatch() ? "running" : "ok"}`} />
          <span class="tp-title">Computer Use</span>
          <Show when={primaryOutput()}>
            {(o) => (
              <span class="tp-tag mono">
                {o().name} · {o().width}×{o().height}
              </span>
            )}
          </Show>
          <Show when={status()?.screenshot_backend}>
            <span class="tp-tag">{status()!.screenshot_backend}</span>
          </Show>
          <Show when={status()?.input_backend}>
            <span class="tp-tag">{status()!.input_backend}</span>
          </Show>
        </div>

        <div class="tp-head-right">
          {/* Safety Mode Segmented Pill */}
          <div class="cu-safety-group" title="Computer Use safety level">
            {(["observe", "confirm", "auto"] as const).map((m) => (
              <button
                type="button"
                class={`cu-safety-btn ${(status()?.safety_mode || "confirm") === m ? "active" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void setSafety(m, Boolean(status()?.halted));
                }}
              >
                {m === "observe" ? "Observe" : m === "confirm" ? "Confirm" : "Auto"}
              </button>
            ))}
          </div>

          <button
            type="button"
            class={`cu-halt-btn ${status()?.halted ? "halted" : ""}`}
            title={status()?.halted ? "Resume Computer Use" : "Emergency Stop — immediately block all desktop actions"}
            onClick={(e) => {
              e.stopPropagation();
              void setSafety(status()?.safety_mode || "confirm", !status()?.halted);
            }}
          >
            {status()?.halted ? "▶ Resume" : "■ Stop"}
          </button>

          <button
            type="button"
            class="icon-btn"
            title="Cycle column width (Alt+R)"
            onClick={(e) => {
              e.stopPropagation();
              props.onCycleWidth();
            }}
          >
            ↔
          </button>
          <button
            type="button"
            class="icon-btn"
            title="Close Computer Use pane"
            onClick={(e) => {
              e.stopPropagation();
              props.onClosePane();
            }}
          >
            ×
          </button>
        </div>
      </header>

      {/* Capture & Window Controls */}
      <div class="cu-toolbar">
        <select
          class="cu-win-select"
          value={String(selectedWindowId())}
          onChange={(e) => {
            const id = Number(e.currentTarget.value) || 0;
            setSelectedWindowId(id);
            void captureNow(id);
          }}
        >
          <option value="0">Full Screen ({primaryOutput()?.name || "active monitor"})</option>
          <For each={status()?.windows ?? []} keyed={(w) => w.id}>
            {(w) => (
              <option value={String(w().id)}>
                [{w().app_id || "win"}] {(w().title || `Window ${w().id}`).slice(0, 52)}
              </option>
            )}
          </For>
        </select>

        <button
          type="button"
          class="cu-tool-btn primary"
          disabled={capturing()}
          onClick={() => void captureNow(selectedWindowId())}
        >
          <IconRefresh size={12} />
          <span>{capturing() ? "Capturing…" : "Capture"}</span>
        </button>

        <button
          type="button"
          class={`cu-tool-btn ${liveWatch() ? "active" : ""}`}
          title="Auto-refresh viewport every 1.6s"
          onClick={() => setLiveWatch((v) => !v)}
        >
          {liveWatch() ? "● Live" : "○ Watch"}
        </button>

        <button
          type="button"
          class={`cu-tool-btn ${showGrid() ? "active" : ""}`}
          title="Toggle coordinate grid overlay"
          onClick={() => setShowGrid((v) => !v)}
        >
          Grid
        </button>

        <Show when={selectedWindowId() > 0}>
          <button
            type="button"
            class="cu-tool-btn"
            title="Focus selected window in Niri"
            onClick={() =>
              void runAction({ action: "focus_window", window_id: selectedWindowId() })
            }
          >
            Focus
          </button>
        </Show>

        <button
          type="button"
          class="cu-tool-btn"
          title="Read system clipboard"
          onClick={() => void runAction({ action: "clipboard_get" })}
        >
          Clipboard
        </button>
      </div>

      {/* Missing input driver notice (non-blocking) */}
      <Show when={status()?.input_install_hint}>
        <div class="cu-hint-bar">{status()!.input_install_hint}</div>
      </Show>

      <Show when={errorMsg()}>
        <div class="cu-status-banner err">{errorMsg()}</div>
      </Show>
      <Show when={actionMsg() && !errorMsg()}>
        <div class="cu-status-banner ok">{actionMsg()}</div>
      </Show>

      {/* Main Live Viewport */}
      <div class="cu-viewport-wrap">
        <Show
          when={shot()?.url}
          fallback={
            <div class="cu-empty">
              <span>Capturing desktop…</span>
              <button type="button" class="cu-tool-btn primary" onClick={() => void captureNow(0)}>
                Capture Screen
              </button>
            </div>
          }
        >
          <div class="cu-stage">
            <img
              ref={(el) => {
                imgRef = el;
              }}
              src={shot()!.url}
              alt={`Computer Use capture (${shot()!.target})`}
              class="cu-stage-img"
              onMouseMove={(e) => setHoverCoord(computeImageCoords(e))}
              onMouseLeave={() => setHoverCoord(null)}
              onClick={handleViewportClick}
            />
            <Show when={showGrid()}>
              <div class="cu-grid-overlay" aria-hidden="true" />
            </Show>
            <Show when={hoverCoord()}>
              {(pt) => (
                <div class="cu-coord-hud">
                  x:{pt().x} · y:{pt().y}
                </div>
              )}
            </Show>
            <button
              type="button"
              class="cu-zoom-btn"
              title="Inspect full resolution in lightbox"
              onClick={() => {
                const s = shot();
                if (s?.url) props.onPreviewImage?.(s.url, `Desktop (${s.target})`);
              }}
            >
              Zoom
            </button>
          </div>
        </Show>

        {/* Confirm Click Overlay Bar */}
        <Show when={pendingClick()}>
          {(pt) => (
            <div class="cu-confirm-bar">
              <span class="mono">
                Target ({pt().x}, {pt().y})
              </span>
              <Show when={(status()?.safety_mode || "confirm") !== "observe"}>
                <button
                  type="button"
                  class="cu-tool-btn primary"
                  disabled={actionBusy()}
                  onClick={() =>
                    void runAction({ action: "click", x: pt().x, y: pt().y, capture_after: true })
                  }
                >
                  Click
                </button>
                <button
                  type="button"
                  class="cu-tool-btn"
                  disabled={actionBusy()}
                  onClick={() =>
                    void runAction({
                      action: "double_click",
                      x: pt().x,
                      y: pt().y,
                      capture_after: true,
                    })
                  }
                >
                  Double
                </button>
                <button
                  type="button"
                  class="cu-tool-btn"
                  disabled={actionBusy()}
                  onClick={() =>
                    void runAction({
                      action: "right_click",
                      x: pt().x,
                      y: pt().y,
                      capture_after: true,
                    })
                  }
                >
                  Right
                </button>
              </Show>
              <button
                type="button"
                class="cu-tool-btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(`${pt().x}, ${pt().y}`);
                  setPendingClick(null);
                }}
              >
                Copy coords
              </button>
              <button type="button" class="icon-btn" onClick={() => setPendingClick(null)}>
                ×
              </button>
            </div>
          )}
        </Show>
      </div>

      {/* Quick Action + Agent Drive Strip */}
      <div class="cu-footer">
        <div class="cu-quick-row">
          <form
            class="cu-inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!typeInput().trim()) return;
              void runAction({ action: "type", text: typeInput(), capture_after: true });
              setTypeInput("");
            }}
          >
            <input
              type="text"
              class="cu-input"
              placeholder="Type text on desktop…"
              value={typeInput()}
              onInput={(e) => setTypeInput(e.currentTarget.value)}
            />
            <button type="submit" class="cu-tool-btn" disabled={!typeInput().trim() || actionBusy()}>
              Type
            </button>
          </form>

          <form
            class="cu-inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!launchInput().trim()) return;
              void runAction({ action: "launch_app", text: launchInput(), capture_after: true });
              setLaunchInput("");
            }}
          >
            <input
              type="text"
              class="cu-input"
              placeholder="Launch app (e.g. firefox, zed)…"
              value={launchInput()}
              onInput={(e) => setLaunchInput(e.currentTarget.value)}
            />
            <button
              type="submit"
              class="cu-tool-btn"
              disabled={!launchInput().trim() || actionBusy()}
            >
              Launch
            </button>
          </form>
        </div>

        {/* Ask Agent to inspect / drive this screen */}
        <form
          class="cu-agent-row"
          onSubmit={(e) => {
            e.preventDefault();
            void sendToAgent();
          }}
        >
          <input
            type="text"
            class="cu-input agent"
            placeholder="Ask an agent to inspect or drive this screen…"
            value={agentTask()}
            onInput={(e) => setAgentTask(e.currentTarget.value)}
          />
          <button type="submit" class="primary-btn cu-send-agent-btn">
            <IconSparkles size={12} />
            <span>Drive with Agent</span>
          </button>
        </form>

        {/* Recent Action Audit Trail */}
        <Show when={(status()?.recent_actions?.length ?? 0) > 0}>
          <div class="cu-log-strip">
            <For each={(status()?.recent_actions ?? []).slice(0, 6)} keyed={(a) => `${a.id}-${a.action}`}>
              {(act) => (
                <button
                  type="button"
                  class={`cu-log-chip ${act().ok ? "ok" : "err"}`}
                  title={act().detail}
                  onClick={() => {
                    if (act().screenshot_url) {
                      props.onPreviewImage?.(act().screenshot_url, `${act().action} ${act().target}`);
                    }
                  }}
                >
                  <span class={`t-dot ${act().ok ? "ok" : "err"}`} />
                  <span>{act().action}</span>
                  <Show when={act().target}>
                    <span class="cu-log-target">{act().target}</span>
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </section>
  );
}
