import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { WIDTH_LABELS } from "./paneWidths";
import type { ColumnWidthPreset, DeviceInfo } from "./types";

interface GestureFeedback {
  kind: "tap" | "swipe";
  xPct: number;
  yPct: number;
  x2Pct?: number;
  y2Pct?: number;
}

export interface DevicePaneProps {
  hidden?: boolean;
  focused?: boolean;
  zenFocused?: boolean;
  overviewMode?: boolean;
  columnWidth?: ColumnWidthPreset;
  isStacked?: boolean;
  canConsumeRight?: boolean;
  onFocus?: () => void;
  onToggleZenFocus?: () => void;
  onCycleWidth?: () => void;
  onConsumeRight?: () => void;
  onExpel?: () => void;
  onClose: () => void;
  onSendPrompt: (prompt: string) => void;
  onFloatDevice?: (deviceId: string) => void;
}

export function DevicePane(props: DevicePaneProps) {
  const [devices, setDevices] = createSignal<DeviceInfo[]>([]);
  const [avds, setAvds] = createSignal<string[]>([]);
  const [adbAvailable, setAdbAvailable] = createSignal(true);
  const [emulatorAvailable, setEmulatorAvailable] = createSignal(false);
  const [selectedSerial, setSelectedSerial] = createSignal("");
  const [loadingList, setLoadingList] = createSignal(false);

  const [shotB64, setShotB64] = createSignal("");
  const [capturing, setCapturing] = createSignal(false);
  const [liveStream, setLiveStream] = createSignal(false);
  const [frameMode, setFrameMode] = createSignal<"flat" | "3d">("flat");
  const [actionBusy, setActionBusy] = createSignal(false);
  const [statusMsg, setStatusMsg] = createSignal("");
  const [errMsg, setErrMsg] = createSignal("");
  const [gestureFeedback, setGestureFeedback] = createSignal<GestureFeedback | null>(null);

  const [deepLinkUrl, setDeepLinkUrl] = createSignal("");
  const [packageId, setPackageId] = createSignal("");
  const [appearance, setAppearance] = createSignal<"light" | "dark">("dark");

  const [logcatOpen, setLogcatOpen] = createSignal(false);
  const [logcatText, setLogcatText] = createSignal("");
  const [logcatFilter, setLogcatFilter] = createSignal("");
  const [logcatBusy, setLogcatBusy] = createSignal(false);
  const [attachingShot, setAttachingShot] = createSignal(false);

  let imgRef: HTMLImageElement | undefined;
  let streamTimer = 0;
  let feedbackTimer = 0;
  let pointerStart: {
    clientX: number;
    clientY: number;
    devX: number;
    devY: number;
    xPct: number;
    yPct: number;
  } | null = null;

  const activeDevice = createMemo(
    () => devices().find((d) => d.id === selectedSerial()) ?? devices()[0] ?? null,
  );

  const filteredLogcat = createMemo(() => {
    const raw = logcatText();
    const q = logcatFilter().trim().toLowerCase();
    if (!q) return raw;
    return raw
      .split("\n")
      .filter((ln) => ln.toLowerCase().includes(q))
      .join("\n");
  });

  let flashTimer = 0;
  let captureAfterTimer = 0;
  let unmounted = false;
  const flashStatus = (msg: string) => {
    if (flashTimer) window.clearTimeout(flashTimer);
    setStatusMsg(msg);
    flashTimer = window.setTimeout(() => {
      flashTimer = 0;
      if (!unmounted && statusMsg() === msg) setStatusMsg("");
    }, 2400);
  };
  onCleanup(() => {
    unmounted = true;
    if (flashTimer) {
      window.clearTimeout(flashTimer);
      flashTimer = 0;
    }
    if (captureAfterTimer) {
      window.clearTimeout(captureAfterTimer);
      captureAfterTimer = 0;
    }
  });

  const captureScreen = async (serialOverride?: string) => {
    const serial = serialOverride ?? selectedSerial();
    if (!serial || capturing()) return;
    setCapturing(true);
    try {
      const res = await api.deviceAction({ serial, action: "screenshot" });
      if (unmounted || serial !== selectedSerial()) return;
      if (res.ok && res.image_b64) {
        setShotB64(res.image_b64);
        setErrMsg("");
      } else if (!res.ok) {
        setErrMsg(res.error || "Screenshot capture failed");
      }
    } catch (err) {
      if (unmounted || serial !== selectedSerial()) return;
      setErrMsg(err instanceof Error ? err.message : "Screenshot capture failed");
    } finally {
      if (!unmounted) setCapturing(false);
    }
  };

  const refreshDevices = async () => {
    setLoadingList(true);
    setErrMsg("");
    try {
      const res = await api.devicesList();
      const list = res.devices ?? [];
      setDevices(list);
      setAvds(res.avds ?? []);
      setAdbAvailable(Boolean(res.adb_available));
      setEmulatorAvailable(Boolean(res.emulator_available));
      const cur = selectedSerial();
      if (list.length > 0 && (!cur || !list.some((d) => d.id === cur))) {
        const firstRunning = list.find((d) => d.state === "running") ?? list[0];
        setSelectedSerial(firstRunning.id);
        void captureScreen(firstRunning.id);
      } else if (list.length === 0) {
        setSelectedSerial("");
        setShotB64("");
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed to list mobile devices");
    } finally {
      setLoadingList(false);
    }
  };

  const runDeviceAction = async (
    payload: {
      action: string;
      x?: number;
      y?: number;
      x2?: number;
      y2?: number;
      value?: string;
      package_id?: string;
    },
    label: string,
    refreshAfter = true,
  ) => {
    const serial = selectedSerial();
    if (!serial || actionBusy()) return;
    setActionBusy(true);
    setErrMsg("");
    try {
      const res = await api.deviceAction({ serial, ...payload });
      if (!res.ok) {
        setErrMsg(res.error || `${label} failed`);
      } else {
        flashStatus(res.output ? `${label}: ${res.output.slice(0, 64)}` : label);
        if (refreshAfter) {
          if (captureAfterTimer) window.clearTimeout(captureAfterTimer);
          captureAfterTimer = window.setTimeout(() => {
            captureAfterTimer = 0;
            if (!unmounted && serial === selectedSerial()) {
              void captureScreen(serial);
            }
          }, 320);
        }
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : `${label} failed`);
    } finally {
      setActionBusy(false);
    }
  };

  let logcatSeq = 0;

  const fetchLogcat = async () => {
    const serial = selectedSerial();
    if (!serial || logcatBusy()) return;
    const seq = ++logcatSeq;
    setLogcatBusy(true);
    try {
      const res = await api.deviceAction({ serial, action: "logcat" });
      if (unmounted || seq !== logcatSeq || selectedSerial() !== serial) return;
      if (res.ok) setLogcatText(res.output || "(No logcat entries)");
      else setErrMsg(res.error || "Failed to fetch logcat");
    } catch (err) {
      if (unmounted || seq !== logcatSeq || selectedSerial() !== serial) return;
      setErrMsg(err instanceof Error ? err.message : "Failed to fetch logcat");
    } finally {
      if (!unmounted && seq === logcatSeq) setLogcatBusy(false);
    }
  };

  const mapPointerToDevice = (ev: PointerEvent) => {
    const img = imgRef;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const xPct = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const yPct = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    const natW = img.naturalWidth || 1080;
    const natH = img.naturalHeight || 2400;
    return {
      clientX: ev.clientX,
      clientY: ev.clientY,
      devX: Math.round(xPct * natW),
      devY: Math.round(yPct * natH),
      xPct: xPct * 100,
      yPct: yPct * 100,
    };
  };

  const showGesture = (fb: GestureFeedback) => {
    if (feedbackTimer) window.clearTimeout(feedbackTimer);
    setGestureFeedback(fb);
    feedbackTimer = window.setTimeout(() => setGestureFeedback(null), 650);
  };

  const onScreenPointerDown = (ev: PointerEvent) => {
    if (!selectedSerial() || !imgRef) return;
    ev.preventDefault();
    imgRef.setPointerCapture(ev.pointerId);
    pointerStart = mapPointerToDevice(ev);
  };

  const onScreenPointerUp = (ev: PointerEvent) => {
    if (!pointerStart || !imgRef) return;
    try {
      imgRef.releasePointerCapture(ev.pointerId);
    } catch {}
    const start = pointerStart;
    pointerStart = null;
    const end = mapPointerToDevice(ev);
    if (!end) return;

    const dist = Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY);
    if (dist < 12) {
      showGesture({ kind: "tap", xPct: start.xPct, yPct: start.yPct });
      void runDeviceAction(
        { action: "tap", x: start.devX, y: start.devY },
        `Tap (${start.devX}, ${start.devY})`,
      );
    } else {
      showGesture({
        kind: "swipe",
        xPct: start.xPct,
        yPct: start.yPct,
        x2Pct: end.xPct,
        y2Pct: end.yPct,
      });
      void runDeviceAction(
        {
          action: "swipe",
          x: start.devX,
          y: start.devY,
          x2: end.devX,
          y2: end.devY,
        },
        `Swipe (${start.devX},${start.devY}) → (${end.devX},${end.devY})`,
      );
    }
  };

  const attachScreenshotToChat = async () => {
    const b64 = shotB64();
    if (!b64 || attachingShot()) return;
    setAttachingShot(true);
    try {
      const dev = activeDevice();
      const label = dev ? `${dev.name} (${dev.id})` : selectedSerial() || "Android Device";
      let imgMd = "";
      try {
        const up = await api.uploadImage(`device-${Date.now()}.png`, b64);
        if (up.url) imgMd = `\n![Device screenshot](${up.url})`;
      } catch {}
      props.onSendPrompt(
        `Inspect this screenshot from mobile device **${label}**:${imgMd}`,
      );
      flashStatus("Screenshot attached to chat");
    } finally {
      setAttachingShot(false);
    }
  };

  const sendLogsToChat = () => {
    const logs = filteredLogcat().trim();
    if (!logs) return;
    const dev = activeDevice();
    const label = dev ? `${dev.name} (${dev.id})` : selectedSerial() || "Android Device";
    props.onSendPrompt(
      `Inspect recent logcat output from **${label}**:\n\`\`\`\n${logs.slice(-6000)}\n\`\`\``,
    );
  };

  createEffect(
    () => true,
    () => {
      void refreshDevices();
    },
  );

  createEffect(
    () => ({
      live: liveStream(),
      serial: selectedSerial(),
      overview: Boolean(props.overviewMode),
      hidden: Boolean(props.hidden),
    }),
    ({ live, serial, overview, hidden }) => {
      if (streamTimer) {
        window.clearInterval(streamTimer);
        streamTimer = 0;
      }
      if (!live || !serial || overview || hidden) return;
      let inFlight = false;
      void captureScreen(serial);
      streamTimer = window.setInterval(() => {
        if ((typeof document !== "undefined" && document.hidden) || props.hidden) return;
        if (inFlight || capturing()) return;
        inFlight = true;
        void captureScreen(serial).finally(() => {
          inFlight = false;
        });
      }, 1200);
    },
  );

  onCleanup(() => {
    if (streamTimer) window.clearInterval(streamTimer);
    if (feedbackTimer) window.clearTimeout(feedbackTimer);
  });

  return (
    <article
      class={`thread-pane device-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => props.onFocus?.()}
    >
      <header class="tp-header">
        <div class="tp-header-left">
          <span class={`status-pill ${activeDevice() ? "st-ok" : "st-muted"}`}>
            <span class={activeDevice() ? "t-dot ok" : "t-dot"} />
            <span>Device Hub</span>
          </span>
          <span class="tp-title">
            {activeDevice() ? activeDevice()!.name : "Mobile Devices"}
          </span>
          <Show when={statusMsg()}>
            <span class="tp-tag">{statusMsg()}</span>
          </Show>
        </div>

        <Show when={!props.overviewMode}>
          <div class="tp-actions">
            <button
              type="button"
              class={`icon-btn ${liveStream() ? "active" : ""}`}
              disabled={!selectedSerial()}
              title="Toggle live screenshot streaming"
              onClick={(e) => {
                e.stopPropagation();
                setLiveStream((v) => !v);
              }}
            >
              {liveStream() ? "● Live" : "▶ Live"}
            </button>
            <button
              type="button"
              class="icon-btn"
              disabled={!selectedSerial() || capturing()}
              title="Capture single screenshot"
              onClick={(e) => {
                e.stopPropagation();
                void captureScreen();
              }}
            >
              {capturing() ? "…" : "↻ Snap"}
            </button>
            <div class="vp-group" title="Device frame perspective">
              <button
                type="button"
                class={`icon-btn ${frameMode() === "flat" ? "active" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setFrameMode("flat");
                }}
              >
                Flat
              </button>
              <button
                type="button"
                class={`icon-btn ${frameMode() === "3d" ? "active" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setFrameMode("3d");
                }}
              >
                3D
              </button>
            </div>
            <Show when={props.onFloatDevice && selectedSerial()}>
              <button
                type="button"
                class="icon-btn"
                title="Float device mini-view"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onFloatDevice?.(selectedSerial());
                }}
              >
                ⧉ Float
              </button>
            </Show>
            <Show when={props.onToggleZenFocus}>
              <button
                type="button"
                class={`icon-btn ${props.zenFocused ? "active" : ""}`}
                title="Focus device hub"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onToggleZenFocus?.();
                }}
              >
                {props.zenFocused ? "⤡" : "⤢"}
              </button>
            </Show>
            <Show when={!props.zenFocused && props.onCycleWidth && props.columnWidth}>
              <button
                type="button"
                class="icon-btn"
                title="Cycle column width"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCycleWidth?.();
                }}
              >
                {WIDTH_LABELS[props.columnWidth!]}
              </button>
            </Show>
            <Show when={!props.zenFocused && props.isStacked && props.onExpel}>
              <button
                type="button"
                class="icon-btn"
                title="Expel pane"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onExpel?.();
                }}
              >
                ↗
              </button>
            </Show>
            <Show when={!props.zenFocused && !props.isStacked && props.canConsumeRight && props.onConsumeRight}>
              <button
                type="button"
                class="icon-btn"
                title="Stack right column"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onConsumeRight?.();
                }}
              >
                ⇳
              </button>
            </Show>
            <button
              type="button"
              class="icon-btn"
              title="Close device hub"
              onClick={(e) => {
                e.stopPropagation();
                props.onClose();
              }}
            >
              ×
            </button>
          </div>
        </Show>
      </header>

      {/* Device selector & controls bar */}
      <Show when={!props.overviewMode}>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid var(--border);background:var(--surface-2);font-size:12px;">
          <select
            class="files-filter"
            style="width:auto;min-width:170px;height:26px;margin:0;padding:0 8px;"
            value={selectedSerial()}
            onChange={(e) => {
              const next = e.currentTarget.value;
              logcatSeq += 1;
              setLogcatBusy(false);
              setLogcatText("");
              setSelectedSerial(next);
              setShotB64("");
              if (next) void captureScreen(next);
            }}
          >
            <Show when={devices().length === 0}>
              <option value="">No connected devices</option>
            </Show>
            <For each={devices()}>
              {(d) => (
                <option value={d.id}>
                  {d.name} · {d.kind} ({d.state})
                </option>
              )}
            </For>
          </select>

          <button
            type="button"
            class="mini-btn"
            disabled={loadingList()}
            onClick={() => void refreshDevices()}
          >
            {loadingList() ? "Scanning…" : "↻ Scan"}
          </button>

          <div class="vp-group">
            <button
              type="button"
              class={`mini-btn ${appearance() === "light" ? "primary" : ""}`}
              disabled={!selectedSerial() || actionBusy()}
              title="Switch device to Light mode"
              onClick={() => {
                setAppearance("light");
                void runDeviceAction({ action: "light" }, "Light mode");
              }}
            >
              ☀ Light
            </button>
            <button
              type="button"
              class={`mini-btn ${appearance() === "dark" ? "primary" : ""}`}
              disabled={!selectedSerial() || actionBusy()}
              title="Switch device to Dark mode"
              onClick={() => {
                setAppearance("dark");
                void runDeviceAction({ action: "dark" }, "Dark mode");
              }}
            >
              ☾ Dark
            </button>
          </div>

          <button
            type="button"
            class={`mini-btn ${logcatOpen() ? "primary" : ""}`}
            disabled={!selectedSerial()}
            onClick={() => {
              const next = !logcatOpen();
              setLogcatOpen(next);
              if (next) void fetchLogcat();
            }}
          >
            Logcat
          </button>

          <span class="spacer" />

          <button
            type="button"
            class="mini-btn primary"
            disabled={!shotB64() || attachingShot()}
            onClick={() => void attachScreenshotToChat()}
          >
            {attachingShot() ? "Attaching…" : "Attach screenshot to chat"}
          </button>
        </div>

        {/* Deep-link URL & Package Launch/Stop bar */}
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid var(--border);background:var(--surface);font-size:11.5px;">
          <form
            style="display:flex;align-items:center;gap:4px;flex:1;min-width:210px;"
            onSubmit={(e) => {
              e.preventDefault();
              const url = deepLinkUrl().trim();
              if (!url) return;
              void runDeviceAction({ action: "url", value: url }, `Open ${url}`);
            }}
          >
            <input
              type="text"
              class="files-filter"
              style="flex:1;height:25px;margin:0;"
              placeholder="Deep link (myapp://... or https://...)"
              value={deepLinkUrl()}
              onInput={(e) => setDeepLinkUrl(e.currentTarget.value)}
            />
            <button
              type="submit"
              class="mini-btn"
              disabled={!selectedSerial() || !deepLinkUrl().trim() || actionBusy()}
            >
              Open URL
            </button>
          </form>

          <form
            style="display:flex;align-items:center;gap:4px;flex:1;min-width:220px;"
            onSubmit={(e) => {
              e.preventDefault();
              const pkg = packageId().trim();
              if (!pkg) return;
              void runDeviceAction({ action: "launch", package_id: pkg }, `Launch ${pkg}`);
            }}
          >
            <input
              type="text"
              class="files-filter"
              style="flex:1;height:25px;margin:0;font-family:var(--mono);font-size:11px;"
              placeholder="Package ID (com.example.app)"
              value={packageId()}
              onInput={(e) => setPackageId(e.currentTarget.value)}
            />
            <button
              type="submit"
              class="mini-btn"
              disabled={!selectedSerial() || !packageId().trim() || actionBusy()}
            >
              Launch
            </button>
            <button
              type="button"
              class="mini-btn danger-text"
              disabled={!selectedSerial() || !packageId().trim() || actionBusy()}
              onClick={() => {
                const pkg = packageId().trim();
                if (!pkg) return;
                void runDeviceAction({ action: "stop", package_id: pkg }, `Stopped ${pkg}`);
              }}
            >
              Stop
            </button>
          </form>
        </div>
      </Show>

      <Show when={errMsg()}>
        <div class="turn-error" style="margin:8px 10px 0;">
          {errMsg()}
        </div>
      </Show>

      {/* Main device screen stage */}
      <div style="flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden;">
        <div style="flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:18px;gap:14px;">
          <Show
            when={selectedSerial()}
            fallback={
              <div class="preview-empty" style="max-width:460px;">
                <div class="preview-empty-title">Mobile Device Hub</div>
                <Show
                  when={adbAvailable()}
                  fallback={
                    <p>
                      <code>adb</code> was not found in PATH. Install Android Platform Tools to
                      discover physical devices and emulators for live touch passthrough.
                    </p>
                  }
                >
                  <p>
                    No active Android devices or emulators detected. Connect a device with USB
                    debugging enabled or boot an emulator, then click <strong>Scan</strong>.
                  </p>
                </Show>
                <Show when={avds().length > 0}>
                  <div style="margin-top:8px;font-size:12px;color:var(--text-muted);">
                    Available AVDs ({emulatorAvailable() ? "emulator ready" : "AVD list"}):{" "}
                    <span style="font-family:var(--mono);color:var(--text-soft);">
                      {avds().join(", ")}
                    </span>
                  </div>
                </Show>
                <div class="preview-empty-actions">
                  <button
                    type="button"
                    class="chrome-btn"
                    disabled={loadingList()}
                    onClick={() => void refreshDevices()}
                  >
                    {loadingList() ? "Scanning…" : "↻ Scan Devices"}
                  </button>
                </div>
              </div>
            }
          >
            {/* Device bezel + interactive screenshot */}
            <div
              style={`transition:transform 220ms var(--ease);transform:${frameMode() === "3d" ? "perspective(1100px) rotateY(-12deg) rotateX(6deg)" : "none"};padding:12px 10px 14px;border-radius:26px;background:var(--surface-elevated);border:2px solid var(--border-strong);box-shadow:${frameMode() === "3d" ? "18px 22px 44px rgba(0,0,0,0.52)" : "0 8px 28px rgba(0,0,0,0.34)"};display:flex;flex-direction:column;align-items:center;gap:10px;max-height:100%;`}
            >
              {/* Top speaker pill */}
              <div style="width:46px;height:4px;border-radius:999px;background:var(--border-strong);" />

              <div style="position:relative;border-radius:16px;overflow:hidden;background:#000;max-height:calc(100vh - 340px);min-width:220px;min-height:360px;display:flex;align-items:center;justify-content:center;">
                <Show
                  when={shotB64()}
                  fallback={
                    <div style="padding:36px 24px;color:var(--text-muted);font-size:12px;text-align:center;">
                      {capturing() ? "Capturing screen…" : "Click Snap or Live to view screen"}
                    </div>
                  }
                >
                  <img
                    ref={imgRef}
                    src={`data:image/png;base64,${shotB64()}`}
                    alt={activeDevice()?.name || "Device screen"}
                    draggable={false}
                    style="display:block;max-height:calc(100vh - 340px);max-width:100%;width:auto;height:auto;cursor:pointer;user-select:none;touch-action:none;"
                    onPointerDown={onScreenPointerDown}
                    onPointerUp={onScreenPointerUp}
                  />
                </Show>

                {/* Tap / swipe visual indicator */}
                <Show when={gestureFeedback()}>
                  {(fb) => (
                    <div
                      style={`position:absolute;left:${fb().xPct}%;top:${fb().yPct}%;width:22px;height:22px;margin-left:-11px;margin-top:-11px;border-radius:999px;border:2px solid var(--accent);background:var(--accent-soft);pointer-events:none;`}
                    />
                  )}
                </Show>
              </div>

              {/* Hardware navigation bar */}
              <div style="display:flex;align-items:center;justify-content:center;gap:8px;width:100%;">
                <button
                  type="button"
                  class="mini-btn"
                  disabled={actionBusy()}
                  title="Android Back"
                  onClick={() => void runDeviceAction({ action: "key", value: "back" }, "Back")}
                >
                  ◁ Back
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  disabled={actionBusy()}
                  title="Android Home"
                  onClick={() => void runDeviceAction({ action: "key", value: "home" }, "Home")}
                >
                  ○ Home
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  disabled={actionBusy()}
                  title="Android Recents"
                  onClick={() =>
                    void runDeviceAction({ action: "key", value: "recents" }, "Recents")
                  }
                >
                  ▢ Recents
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  disabled={actionBusy()}
                  title="Rotate / Wake"
                  onClick={() =>
                    void runDeviceAction({ action: "key", value: "rotate" }, "Rotate")
                  }
                >
                  ⟳ Rotate
                </button>
              </div>
            </div>

            <div style="font-size:11px;color:var(--text-dim);">
              Click to tap · Drag to swipe · {activeDevice()?.id}
            </div>
          </Show>
        </div>

        {/* Logcat Drawer */}
        <Show when={logcatOpen()}>
          <div style="height:210px;flex-shrink:0;border-top:1px solid var(--border-strong);background:var(--surface-elevated);display:flex;flex-direction:column;">
            <div style="display:flex;align-items:center;gap:6px;padding:5px 10px;border-bottom:1px solid var(--border);font-size:11.5px;">
              <strong>Logcat</strong>
              <input
                type="text"
                class="files-filter"
                style="flex:1;max-width:240px;height:23px;margin:0;"
                placeholder="Filter logs…"
                value={logcatFilter()}
                onInput={(e) => setLogcatFilter(e.currentTarget.value)}
              />
              <span class="spacer" />
              <button
                type="button"
                class="mini-btn"
                disabled={logcatBusy()}
                onClick={() => void fetchLogcat()}
              >
                {logcatBusy() ? "…" : "↻ Refresh"}
              </button>
              <button
                type="button"
                class="mini-btn"
                disabled={!filteredLogcat()}
                onClick={() => void navigator.clipboard?.writeText(filteredLogcat())}
              >
                Copy
              </button>
              <button
                type="button"
                class="mini-btn primary"
                disabled={!filteredLogcat()}
                onClick={sendLogsToChat}
              >
                Send to chat
              </button>
              <button
                type="button"
                class="mini-btn"
                onClick={() => setLogcatOpen(false)}
              >
                ×
              </button>
            </div>
            <pre style="flex:1;min-height:0;overflow:auto;margin:0;padding:8px 10px;font-family:var(--mono);font-size:11px;line-height:1.45;color:var(--text-soft);white-space:pre-wrap;word-break:break-word;">
              {filteredLogcat() || (logcatBusy() ? "Loading logcat…" : "(No logs)")}
            </pre>
          </div>
        </Show>
      </div>
    </article>
  );
}
