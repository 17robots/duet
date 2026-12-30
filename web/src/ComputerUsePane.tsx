import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { api, fetchAuthorizedBlobUrl, needsAuthorizedFetch, resolveAssetUrl } from "./api";
import { IconAlertTriangle, IconCheck, IconChevronDown, IconRefresh, IconSparkles } from "./icons";
import type {
  ColumnWidthPreset,
  ComputerScreenshotResponse,
  ComputerStatusResponse,
} from "./types";

export interface ComputerUsePaneProps {
  paneId: string;
  hidden?: boolean;
  focused: boolean;
  zenFocused?: boolean;
  overviewMode: boolean;
  columnWidth: ColumnWidthPreset;
  isStacked?: boolean;
  canConsumeRight?: boolean;
  onFocus: () => void;
  onToggleZenFocus?: () => void;
  onCycleWidth: () => void;
  onConsumeRight?: () => void;
  onExpel?: () => void;
  onClosePane: () => void;
  onPreviewImage?: (url: string, alt: string, images?: string[], initialIndex?: number) => void;
  onAskAgent: (prefillPrompt: string) => void;
  onNotify?: (msg: string) => void;
}

type ActiveToolDrawer = null | "type" | "launch" | "log" | "setup";

export function ComputerUsePane(props: ComputerUsePaneProps) {
  const [status, setStatus] = createSignal<ComputerStatusResponse | null>(null);
  const [shot, setShot] = createSignal<ComputerScreenshotResponse | null>(null);
  const [shotDisplayUrl, setShotDisplayUrl] = createSignal("");
  let shotRevoke: (() => void) | null = null;
  const swapShotUrl = (nextUrl: string, nextRevoke: (() => void) | null) => {
    const prevRevoke = shotRevoke;
    shotRevoke = nextRevoke;
    setShotDisplayUrl(nextUrl);
    if (prevRevoke && prevRevoke !== nextRevoke) {
      queueMicrotask(prevRevoke);
    }
  };
  onCleanup(() => {
    if (shotRevoke) {
      shotRevoke();
      shotRevoke = null;
    }
  });

  createEffect(
    () => shot()?.url ?? "",
    (rawUrl) => {
      if (!rawUrl) {
        swapShotUrl("", null);
        return;
      }
      if (!needsAuthorizedFetch(rawUrl)) {
        swapShotUrl(resolveAssetUrl(rawUrl), null);
        return;
      }
      let cancelled = false;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      void fetchAuthorizedBlobUrl(rawUrl, { signal: ctrl?.signal })
        .then((res) => {
          if (cancelled) {
            res.revoke();
            return;
          }
          swapShotUrl(res.url, res.revoke);
        })
        .catch(() => {
          if (!cancelled) swapShotUrl("", null);
        });
      return () => {
        cancelled = true;
        ctrl?.abort();
      };
    },
  );
  const [selectedWindowId, setSelectedWindowId] = createSignal<number>(0);
  const [capturing, setCapturing] = createSignal(false);
  const [liveWatch, setLiveWatch] = createSignal(false);
  const [showGrid, setShowGrid] = createSignal(false);
  const [hoverCoord, setHoverCoord] = createSignal<{ x: number; y: number } | null>(null);
  const [pendingClick, setPendingClick] = createSignal<{ x: number; y: number } | null>(null);
  const [confirmAutoOpen, setConfirmAutoOpen] = createSignal(false);
  const [actionBusy, setActionBusy] = createSignal(false);
  const [actionMsg, setActionMsg] = createSignal("");
  const [errorMsg, setErrorMsg] = createSignal("");
  const [drawer, setDrawer] = createSignal<ActiveToolDrawer>(null);
  const [targetMenuOpen, setTargetMenuOpen] = createSignal(false);
  const [typeInput, setTypeInput] = createSignal("");
  const [launchInput, setLaunchInput] = createSignal("");
  const [agentTask, setAgentTask] = createSignal("");

  let imgRef: HTMLImageElement | undefined;
  let watchTimer = 0;
  let hoverRafId = 0;
  let pendingHoverCoord: { x: number; y: number } | null = null;

  const refreshStatus = async () => {
    try {
      const s = await api.computerStatus();
      setStatus(s);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed probing Computer Use status");
    }
  };

  let captureInFlight = false;

  const captureNow = async (winId = selectedWindowId()) => {
    if (captureInFlight || capturing()) return;
    captureInFlight = true;
    setCapturing(true);
    setErrorMsg("");
    try {
      const res = await api.computerScreenshot(winId, true);
      if (res.ok) setShot(res);
      else setErrorMsg(res.error || "Screenshot failed");
      await refreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Screenshot failed");
    } finally {
      captureInFlight = false;
      setCapturing(false);
    }
  };

  createEffect(
    () => props.paneId,
    () => {
      void refreshStatus().then(() => {
        if (!shot()) void captureNow(0);
      });
    },
  );

  createEffect(
    () => liveWatch() && !props.overviewMode && !props.hidden,
    (active) => {
      if (watchTimer) {
        window.clearInterval(watchTimer);
        watchTimer = 0;
      }
      if (!active) return;
      watchTimer = window.setInterval(() => {
        if ((typeof document !== "undefined" && document.hidden) || props.hidden) return;
        if (!captureInFlight && !capturing()) void captureNow(selectedWindowId());
      }, 1600);
    },
  );

  onCleanup(() => {
    if (watchTimer) window.clearInterval(watchTimer);
    if (hoverRafId) {
      cancelAnimationFrame(hoverRafId);
      hoverRafId = 0;
    }
  });

  const primaryOutput = createMemo(() => status()?.outputs?.[0] ?? null);
  const recentLogs = createMemo(() => status()?.recent_actions ?? []);
  const safetyMode = createMemo(() => status()?.safety_mode || "confirm");
  const selectedTargetLabel = createMemo(() => {
    const wid = selectedWindowId();
    if (wid === 0) {
      const o = primaryOutput();
      return o ? `Screen · ${o.width}×${o.height}` : "Full Screen";
    }
    const w = (status()?.windows ?? []).find((x) => x.id === wid);
    if (!w) return `Window #${wid}`;
    return w.app_id ? `${w.app_id} · ${(w.title || "").slice(0, 26)}` : (w.title || `Window #${wid}`).slice(0, 32);
  });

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
      const res = await api.computerAction({ ...payload, confirmed: true });
      if (res.ok) {
        const msg = res.output ? `${res.detail}: ${res.output.slice(0, 120)}` : res.detail;
        setActionMsg(msg);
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
        setConfirmAutoOpen(false);
        props.onNotify?.("Computer Use stopped");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed updating safety mode");
    }
  };

  const selectSafetyMode = (next: "observe" | "confirm" | "auto") => {
    if (next === safetyMode()) {
      setConfirmAutoOpen(false);
      return;
    }
    if (next === "auto") {
      setConfirmAutoOpen(true);
      return;
    }
    setConfirmAutoOpen(false);
    void setSafety(next, Boolean(status()?.halted));
  };

  const computeImageCoords = (e: MouseEvent): { x: number; y: number } | null => {
    if (!imgRef) return null;
    const rect = imgRef.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const natW = imgRef.naturalWidth || primaryOutput()?.width || 1920;
    const natH = imgRef.naturalHeight || primaryOutput()?.height || 1080;
    return { x: Math.round(relX * natW), y: Math.round(relY * natH) };
  };

  const handleViewportClick = (e: MouseEvent) => {
    const pt = computeImageCoords(e);
    if (!pt) return;
    const st = status();
    if (st?.halted) {
      setErrorMsg("Paused — click Resume to control the desktop.");
      return;
    }
    const mode = safetyMode();
    if (mode === "observe" || mode === "confirm") {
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
    const shotPath =
      curShot?.path || (curShot?.url ? `.duet/uploads/${curShot.url.split("/").pop()}` : "");
    const imgLine = shotPath
      ? `[Attached image "desktop.png" saved at: ${shotPath}]\n\n`
      : "";
    const guide = [
      "Duet Computer Use API (http://127.0.0.1:4321):",
      "- GET /api/computer/status",
      "- POST /api/computer/screenshot {\"window_id\":0,\"show_pointer\":true}",
      "- POST /api/computer/action {\"action\":\"focus_window|launch_app|clipboard_get|clipboard_set|click|double_click|right_click|type|key|scroll\",\"window_id\":0,\"x\":0,\"y\":0,\"text\":\"\",\"key\":\"\",\"capture_after\":true}",
      winSummary ? `\nOpen windows:\n${winSummary}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    props.onAskAgent(`${imgLine}${task}\n\n${guide}`);
    setAgentTask("");
  };

  const toggleDrawer = (next: ActiveToolDrawer) => {
    setDrawer((cur) => (cur === next ? null : next));
  };

  return (
    <section
      class={`thread-pane tool-pane cu-pane ${props.focused ? "focused" : ""}`}
      onMouseDown={() => {
        props.onFocus();
        if (targetMenuOpen()) setTargetMenuOpen(false);
      }}
    >
      {/* Whisper-Quiet Single-Row Header */}
      <header class="cu-head">
        <div class="cu-head-left">
          <span class={`t-dot ${status()?.halted ? "err" : liveWatch() ? "running" : "ok"}`} />
          <span class="cu-title">Computer</span>

          <div class="menu-anchor" onMouseDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              class={`cu-target-btn ${targetMenuOpen() ? "open" : ""}`}
              title="Choose screen or specific window to capture"
              onClick={() => setTargetMenuOpen((v) => !v)}
            >
              <span class="cu-target-lbl">{selectedTargetLabel()}</span>
              <IconChevronDown size={11} />
            </button>
            <Show when={targetMenuOpen()}>
              <div class="glass-menu cu-target-menu">
                <div class="menu-section-label">Capture Target</div>
                <div class="menu-list">
                  <button
                    type="button"
                    class={`menu-row ${selectedWindowId() === 0 ? "active" : ""}`}
                    onClick={() => {
                      setSelectedWindowId(0);
                      setTargetMenuOpen(false);
                      void captureNow(0);
                    }}
                  >
                    <span class="menu-row-label">
                      Full Screen
                      <Show when={primaryOutput()}>
                        {(o) => ` (${o().width}×${o().height})`}
                      </Show>
                    </span>
                    <span class="spacer" />
                    <Show when={selectedWindowId() === 0}>
                      <IconCheck size={12} />
                    </Show>
                  </button>
                  <For each={status()?.windows ?? []} keyed={(w) => w.id}>
                    {(w) => (
                      <button
                        type="button"
                        class={`menu-row ${selectedWindowId() === w().id ? "active" : ""}`}
                        onClick={() => {
                          setSelectedWindowId(w().id);
                          setTargetMenuOpen(false);
                          void captureNow(w().id);
                        }}
                      >
                        <Show when={w().app_id}>
                          <span class="tp-tag">{w().app_id}</span>
                        </Show>
                        <span class="menu-row-label">
                          {(w().title || `Window ${w().id}`).slice(0, 44)}
                        </span>
                        <span class="spacer" />
                        <Show when={selectedWindowId() === w().id}>
                          <IconCheck size={12} />
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>
        </div>

        <div class="cu-head-right">
          <div class="cu-mode-seg" role="radiogroup" aria-label="Computer Use safety mode">
            {(
              [
                {
                  id: "observe",
                  label: "Observe",
                  title: "Read-only: click to inspect coordinates without controlling desktop",
                },
                {
                  id: "confirm",
                  label: "Confirm",
                  title: "Ask before executing each click on the desktop",
                },
                {
                  id: "auto",
                  label: "Auto",
                  title: "Clicks execute immediately on the live OS desktop (requires confirmation to enable)",
                },
              ] as const
            ).map((opt) => (
              <button
                type="button"
                role="radio"
                aria-checked={safetyMode() === opt.id ? "true" : "false"}
                class={`cu-mode-seg-btn mode-${opt.id} ${safetyMode() === opt.id ? "active" : ""} ${
                  opt.id === "auto" && confirmAutoOpen() ? "pending" : ""
                }`}
                title={opt.title}
                onClick={(e) => {
                  e.stopPropagation();
                  selectSafetyMode(opt.id);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            class={`cu-pill halt ${status()?.halted ? "halted" : ""}`}
            title={status()?.halted ? "Resume Computer Use" : "Emergency Stop"}
            onClick={(e) => {
              e.stopPropagation();
              void setSafety(safetyMode(), !status()?.halted);
            }}
          >
            {status()?.halted ? "Resume" : "Stop"}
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
              ↔
            </button>
            <Show when={props.isStacked && props.onExpel}>
              <button
                type="button"
                class="icon-btn"
                title="Expel pane from stack (Alt+E)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onExpel?.();
                }}
              >
                ↗
              </button>
            </Show>
            <Show when={!props.isStacked && props.canConsumeRight && props.onConsumeRight}>
              <button
                type="button"
                class="icon-btn"
                title="Stack right column (Alt+C)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onConsumeRight?.();
                }}
              >
                ⇳
              </button>
            </Show>
          </Show>
          <Show when={props.onToggleZenFocus}>
            <button
              type="button"
              class={`icon-btn ${props.zenFocused ? "active" : ""}`}
              title={props.zenFocused ? "Return to workspace strip (Alt+F)" : "Focus on this pane (Alt+F)"}
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleZenFocus?.();
              }}
            >
              {props.zenFocused ? "⤡" : "⤢"}
            </button>
          </Show>
          <Show when={!props.zenFocused}>
            <button
              type="button"
              class="icon-btn"
              title="Close (Alt+W)"
              onClick={(e) => {
                e.stopPropagation();
                props.onClosePane();
              }}
            >
              ×
            </button>
          </Show>
        </div>
      </header>

      <Show when={confirmAutoOpen()}>
        <div
          class="cu-auto-confirm-bar"
          role="alertdialog"
          aria-label="Confirm Auto mode"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <IconAlertTriangle size={13} />
          <span class="cu-auto-confirm-text">
            <strong>Enable Auto mode?</strong> Clicks on the screenshot will immediately execute on
            your live OS desktop without confirmation.
          </span>
          <div class="cu-auto-confirm-actions">
            <button
              type="button"
              class="cu-pill"
              onClick={() => setConfirmAutoOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              class="cu-pill mode-auto-confirm"
              onClick={() => {
                setConfirmAutoOpen(false);
                void setSafety("auto", Boolean(status()?.halted));
              }}
            >
              Enable Auto
            </button>
          </div>
        </div>
      </Show>

      {/* Main Clean Viewport */}
      <div class="cu-viewport-wrap">
        {/* Quiet floating controls at top-right of canvas */}
        <div class="cu-float-bar">
          <button
            type="button"
            class="cu-float-btn"
            disabled={capturing()}
            title="Capture fresh screenshot"
            onClick={() => void captureNow(selectedWindowId())}
          >
            <IconRefresh size={11} />
            <span>{capturing() ? "…" : "Capture"}</span>
          </button>
          <button
            type="button"
            class={`cu-float-btn ${liveWatch() ? "active" : ""}`}
            title="Auto-refresh screen every 1.6s"
            onClick={() => setLiveWatch((v) => !v)}
          >
            {liveWatch() ? "● Live" : "Watch"}
          </button>
          <button
            type="button"
            class={`cu-float-btn ${showGrid() ? "active" : ""}`}
            title="Toggle 10% coordinate grid"
            onClick={() => setShowGrid((v) => !v)}
          >
            Grid
          </button>
          <Show when={shot()?.url}>
            <button
              type="button"
              class="cu-float-btn"
              title="Open full-resolution view"
              onClick={() => {
                const s = shot();
                if (s?.url) props.onPreviewImage?.(resolveAssetUrl(s.url), `Desktop (${s.target})`);
              }}
            >
              Zoom
            </button>
          </Show>
        </div>

        <Show
          when={shot()?.url}
          fallback={
            <div class="cu-empty">
              <span>{capturing() ? "Capturing desktop…" : "Ready to capture"}</span>
              <Show when={!capturing()}>
                <button type="button" class="cu-pill" onClick={() => void captureNow(0)}>
                  Capture Screen
                </button>
              </Show>
            </div>
          }
        >
          <div class="cu-stage">
            <Show
              when={
                shotDisplayUrl() ||
                (!needsAuthorizedFetch(shot()!.url) ? resolveAssetUrl(shot()!.url) : "")
              }
            >
              {(imgSrc) => (
                <img
                  ref={(el) => {
                    imgRef = el;
                  }}
                  src={imgSrc()}
                  alt={`Desktop (${shot()!.target})`}
                  referrerpolicy="no-referrer"
                  class="cu-stage-img"
                  onMouseMove={(e) => {
                    pendingHoverCoord = computeImageCoords(e);
                    if (hoverRafId) return;
                    hoverRafId = requestAnimationFrame(() => {
                      hoverRafId = 0;
                      const next = pendingHoverCoord;
                      setHoverCoord((prev) => {
                        if (!next) return null;
                        if (prev && prev.x === next.x && prev.y === next.y) return prev;
                        return next;
                      });
                    });
                  }}
                  onMouseLeave={() => {
                    pendingHoverCoord = null;
                    if (hoverRafId) {
                      cancelAnimationFrame(hoverRafId);
                      hoverRafId = 0;
                    }
                    setHoverCoord(null);
                  }}
                  onClick={handleViewportClick}
                />
              )}
            </Show>
            <Show when={showGrid()}>
              <div class="cu-grid-overlay" aria-hidden="true" />
            </Show>
            <Show when={hoverCoord()}>
              {(pt) => (
                <div class="cu-coord-hud">
                  {pt().x}, {pt().y}
                </div>
              )}
            </Show>
          </div>
        </Show>

        {/* Subtle inline feedback toast */}
        <Show when={errorMsg() || actionMsg()}>
          <div class={`cu-inline-toast ${errorMsg() ? "err" : "ok"}`}>
            <span>{errorMsg() || actionMsg()}</span>
            <button
              type="button"
              class="cu-toast-x"
              onClick={() => {
                setErrorMsg("");
                setActionMsg("");
              }}
            >
              ×
            </button>
          </div>
        </Show>

        {/* Click Confirmation Pill */}
        <Show when={pendingClick()}>
          {(pt) => (
            <div class="cu-confirm-bar">
              <span class="mono">
                {pt().x}, {pt().y}
              </span>
              <Show when={safetyMode() !== "observe"}>
                <button
                  type="button"
                  class="cu-pill accent"
                  disabled={actionBusy()}
                  onClick={() =>
                    void runAction({ action: "click", x: pt().x, y: pt().y, capture_after: true })
                  }
                >
                  Click
                </button>
                <button
                  type="button"
                  class="cu-pill"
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
                  class="cu-pill"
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
                class="cu-pill"
                onClick={() => {
                  void navigator.clipboard?.writeText(`${pt().x}, ${pt().y}`);
                  setActionMsg(`Copied ${pt().x}, ${pt().y}`);
                  setPendingClick(null);
                }}
              >
                Copy
              </button>
              <button type="button" class="cu-toast-x" onClick={() => setPendingClick(null)}>
                ×
              </button>
            </div>
          )}
        </Show>
      </div>

      {/* Expandable On-Demand Tool Tray (zero permanent clutter!) */}
      <Show when={drawer() !== null}>
        <div class="cu-tray">
          <Show when={drawer() === "type"}>
            <form
              class="cu-tray-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!typeInput().trim()) return;
                void runAction({ action: "type", text: typeInput(), capture_after: true });
                setTypeInput("");
                setDrawer(null);
              }}
            >
              <input
                type="text"
                class="cu-tray-input"
                placeholder="Type text onto the active desktop window…"
                autofocus
                value={typeInput()}
                onInput={(e) => setTypeInput(e.currentTarget.value)}
              />
              <button type="submit" class="cu-pill accent" disabled={!typeInput().trim() || actionBusy()}>
                Send
              </button>
            </form>
          </Show>

          <Show when={drawer() === "launch"}>
            <form
              class="cu-tray-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!launchInput().trim()) return;
                void runAction({ action: "launch_app", text: launchInput(), capture_after: true });
                setLaunchInput("");
                setDrawer(null);
              }}
            >
              <input
                type="text"
                class="cu-tray-input"
                placeholder="Launch app or command (e.g. firefox, zed, ghostty)…"
                autofocus
                value={launchInput()}
                onInput={(e) => setLaunchInput(e.currentTarget.value)}
              />
              <button
                type="submit"
                class="cu-pill accent"
                disabled={!launchInput().trim() || actionBusy()}
              >
                Launch
              </button>
            </form>
          </Show>

          <Show when={drawer() === "setup"}>
            <div class="cu-setup-row">
              <span>{status()?.input_install_hint}</span>
              <button
                type="button"
                class="cu-pill"
                onClick={() => {
                  void navigator.clipboard?.writeText(
                    "sudo pacman -S ydotool wtype && systemctl --user enable --now ydotool",
                  );
                  props.onNotify?.("Copied Wayland input setup command");
                }}
              >
                Copy install cmd
              </button>
            </div>
          </Show>

          <Show when={drawer() === "log"}>
            <div class="cu-log-strip">
              <Show
                when={recentLogs().length > 0}
                fallback={<span class="cu-log-empty">No actions recorded yet.</span>}
              >
                <For each={recentLogs().slice(0, 10)} keyed={(a) => `${a.id}-${a.action}`}>
                  {(act) => (
                    <button
                      type="button"
                      class={`cu-log-chip ${act().ok ? "ok" : "err"}`}
                      title={act().detail}
                      onClick={() => {
                        if (act().screenshot_url) {
                          props.onPreviewImage?.(
                            resolveAssetUrl(act().screenshot_url),
                            `${act().action} ${act().target}`,
                          );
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
              </Show>
            </div>
          </Show>
        </div>
      </Show>

      {/* Single Clean Codex-Style Bottom Composer */}
      <div class="cu-composer-wrap">
        <form
          class="cu-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void sendToAgent();
          }}
        >
          <input
            type="text"
            class="cu-composer-input"
            placeholder="Ask an agent to inspect or drive this screen…"
            value={agentTask()}
            onInput={(e) => setAgentTask(e.currentTarget.value)}
          />
          <button type="submit" class="primary-btn cu-drive-btn">
            <IconSparkles size={12} />
            <span>Drive</span>
          </button>
        </form>

        <div class="cu-foot-pills">
          <button
            type="button"
            class={`cu-foot-pill ${drawer() === "type" ? "active" : ""}`}
            onClick={() => toggleDrawer("type")}
          >
            Type
          </button>
          <button
            type="button"
            class={`cu-foot-pill ${drawer() === "launch" ? "active" : ""}`}
            onClick={() => toggleDrawer("launch")}
          >
            Launch
          </button>
          <button
            type="button"
            class="cu-foot-pill"
            onClick={() => void runAction({ action: "clipboard_get" })}
          >
            Clipboard
          </button>
          <Show when={selectedWindowId() > 0}>
            <button
              type="button"
              class="cu-foot-pill"
              onClick={() =>
                void runAction({ action: "focus_window", window_id: selectedWindowId() })
              }
            >
              Focus window
            </button>
          </Show>
          <button
            type="button"
            class={`cu-foot-pill ${drawer() === "log" ? "active" : ""}`}
            onClick={() => toggleDrawer("log")}
          >
            History ({recentLogs().length})
          </button>
          <span class="spacer" />
          <Show when={status()?.input_install_hint}>
            <button
              type="button"
              class={`cu-foot-pill warn ${drawer() === "setup" ? "active" : ""}`}
              title="Enable synthetic Wayland clicks & typing"
              onClick={() => toggleDrawer("setup")}
            >
              Input setup
            </button>
          </Show>
        </div>
      </div>
    </section>
  );
}
