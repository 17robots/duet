import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { IconCheck, IconChevronDown } from "./icons";
import { WIDTH_LABELS } from "./paneWidths";
import {
  api,
  fetchAuthorizedBlobUrl,
  getApiTarget,
  needsAuthorizedFetch,
  resolveAssetUrl,
  stripAuthTokenFromUrl,
} from "./api";
import type { ColumnWidthPreset, DiscoveredPortItem } from "./types";
import { isDuetOriginUrl, isLoopbackHost, safeExternalOpenUrl, safeHttpUrl } from "./urlSafety";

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

interface DevicePreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

const DEVICE_PRESETS: DevicePreset[] = [
  { id: "full", label: "Full", width: 0, height: 0 },
  { id: "iphone-se", label: "iPhone SE", width: 375, height: 667 },
  { id: "iphone-12-pro", label: "iPhone 12 Pro", width: 390, height: 844 },
  { id: "iphone-14-pro-max", label: "iPhone 14 Pro Max", width: 430, height: 932 },
  { id: "iphone-16-pro", label: "iPhone 16 Pro", width: 402, height: 874 },
  { id: "pixel-7", label: "Pixel 7", width: 412, height: 915 },
  { id: "pixel-9-pro", label: "Pixel 9 Pro", width: 412, height: 924 },
  { id: "galaxy-s20-ultra", label: "Galaxy S20 Ultra", width: 412, height: 915 },
  { id: "galaxy-s24", label: "Galaxy S24", width: 360, height: 780 },
  { id: "galaxy-z-fold-5", label: "Galaxy Z Fold 5", width: 344, height: 882 },
  { id: "surface-duo", label: "Surface Duo", width: 540, height: 720 },
  { id: "ipad-mini", label: "iPad Mini", width: 768, height: 1024 },
  { id: "ipad-air", label: "iPad Air", width: 820, height: 1180 },
  { id: "ipad-pro", label: "iPad Pro", width: 1024, height: 1366 },
  { id: "surface-pro-7", label: "Surface Pro 7", width: 912, height: 1368 },
  { id: "nest-hub", label: "Nest Hub", width: 1024, height: 600 },
  { id: "nest-hub-max", label: "Nest Hub Max", width: 1280, height: 800 },
];

type AnnotTool = "select" | "marquee" | "draw" | "eraser";
type ColorSchemeOverride = "auto" | "light" | "dark";

interface DrawStroke {
  kind: "stroke";
  color: string;
  width: number;
  points: { x: number; y: number }[];
}

interface MarqueeBox {
  kind: "marquee";
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

type AnnotationItem = DrawStroke | MarqueeBox;

const ANNOT_COLORS = ["#f43f5e", "#f59e0b", "#38bdf8", "#34d399", "#a855f7"];

const QUICK_URLS = [
  { label: ":5173", url: "http://127.0.0.1:5173" },
  { label: ":3000", url: "http://127.0.0.1:3000" },
  { label: ":8080", url: "http://127.0.0.1:8080" },
];

const RECENT_URLS_KEY = "duet.preview.recentUrls";

function loadRecentUrls(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_URLS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const cleaned = arr
      .filter((x): x is string => typeof x === "string")
      .map((u) => stripAuthTokenFromUrl(u))
      .filter((u) => Boolean(u) && isSafePreviewUrl(u));
    return Array.from(new Set(cleaned)).slice(0, 6);
  } catch {
    return [];
  }
}

function saveRecentUrl(url: string): string[] {
  const cleanUrl = stripAuthTokenFromUrl(url);
  if (!cleanUrl || !isSafePreviewUrl(cleanUrl)) return loadRecentUrls();
  const prev = loadRecentUrls().filter((u) => u !== cleanUrl);
  const next = [cleanUrl, ...prev].slice(0, 6);
  try {
    localStorage.setItem(RECENT_URLS_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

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

function formatDuration(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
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
  hidden?: boolean;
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

export function isDuetOrigin(parsed: URL): boolean {
  return isDuetOriginUrl(
    parsed,
    typeof window !== "undefined" ? window.location.href : null,
    getApiTarget()?.url ?? null,
  );
}

function isSafePreviewUrl(u: string): boolean {
  const valid = safeHttpUrl(u);
  if (!valid) return false;
  try {
    const parsed = new URL(valid);
    parsed.pathname = parsed.pathname.replace(/\/{2,}/g, "/");
    if (isDuetOrigin(parsed)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function PreviewPane(props: PreviewPaneProps) {
  const rawStartUrl = props.initialUrl ? stripAuthTokenFromUrl(normalizeUrl(props.initialUrl)) : "";
  const startUrl = rawStartUrl && isSafePreviewUrl(rawStartUrl) ? rawStartUrl : "";
  const [inputUrl, setInputUrl] = createSignal(startUrl || "http://127.0.0.1:5173");
  const [activeUrl, setActiveUrl] = createSignal(startUrl);
  const [presetId, setPresetId] = createSignal<string>("full");
  const [customW, setCustomW] = createSignal<number>(390);
  const [customH, setCustomH] = createSignal<number>(844);
  const [zoomPct, setZoomPct] = createSignal<number>(100);
  const [schemeOverride, setSchemeOverride] = createSignal<ColorSchemeOverride>("auto");
  const [mode, setMode] = createSignal<"iframe" | "agent">("iframe");
  const [portsMenuOpen, setPortsMenuOpen] = createSignal(false);
  const [agentBusy, setAgentBusy] = createSignal(false);
  const [agentShotUrl, setAgentShotUrl] = createSignal("");
  const [agentShotDisplayUrl, setAgentShotDisplayUrl] = createSignal("");
  let agentShotRevoke: (() => void) | null = null;
  const swapAgentShotUrl = (nextUrl: string, nextRevoke: (() => void) | null) => {
    const prevRevoke = agentShotRevoke;
    agentShotRevoke = nextRevoke;
    setAgentShotDisplayUrl(nextUrl);
    if (prevRevoke && prevRevoke !== nextRevoke) {
      queueMicrotask(prevRevoke);
    }
  };
  onCleanup(() => {
    if (agentShotRevoke) {
      agentShotRevoke();
      agentShotRevoke = null;
    }
  });
  createEffect(
    () => agentShotUrl(),
    (raw) => {
      if (!raw) {
        swapAgentShotUrl("", null);
        return;
      }
      if (!needsAuthorizedFetch(raw)) {
        swapAgentShotUrl(resolveAssetUrl(raw), null);
        return;
      }
      let cancelled = false;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      void fetchAuthorizedBlobUrl(raw, { signal: ctrl?.signal })
        .then((res) => {
          if (cancelled) {
            res.revoke();
            return;
          }
          swapAgentShotUrl(res.url, res.revoke);
        })
        .catch(() => {
          if (!cancelled) swapAgentShotUrl("", null);
        });
      return () => {
        cancelled = true;
        ctrl?.abort();
      };
    },
  );
  const [agentTitle, setAgentTitle] = createSignal("");
  const [agentSnapshot, setAgentSnapshot] = createSignal("");
  const [agentErr, setAgentErr] = createSignal("");
  const [inspectMode, setInspectMode] = createSignal(false);
  const [inspectedEl, setInspectedEl] = createSignal<InspectedElementInfo | null>(null);
  const [consoleErrors, setConsoleErrors] = createSignal<BrowserConsoleError[]>([]);
  const [errorsOpen, setErrorsOpen] = createSignal(false);

  // PortScanner & recently used URLs
  const [scannedPorts, setScannedPorts] = createSignal<DiscoveredPortItem[]>([]);
  const [scanningPorts, setScanningPorts] = createSignal(false);
  const [recentUrls, setRecentUrls] = createSignal<string[]>(loadRecentUrls());

  // Multi-modal annotation overlay state
  const [annotateOpen, setAnnotateOpen] = createSignal(false);
  const [annotTool, setAnnotTool] = createSignal<AnnotTool>("marquee");
  const [annotColor, setAnnotColor] = createSignal<string>(ANNOT_COLORS[0]);
  const [annotations, setAnnotations] = createSignal<AnnotationItem[]>([]);
  const [annotComment, setAnnotComment] = createSignal("");
  const [annotSending, setAnnotSending] = createSignal(false);

  // Recording state
  const [recording, setRecording] = createSignal(false);
  const [recSecs, setRecSecs] = createSignal(0);
  const [recordedUrl, setRecordedUrl] = createSignal("");
  const [recNotice, setRecNotice] = createSignal("");

  let iframeRef: HTMLIFrameElement | undefined;
  let annotCanvasRef: HTMLCanvasElement | undefined;
  let stageRef: HTMLDivElement | undefined;
  let agentImgRef: HTMLImageElement | undefined;
  let drawingActive = false;
  let draftItem: AnnotationItem | null = null;
  let mediaRecorder: MediaRecorder | null = null;
  let recChunks: BlobPart[] = [];
  let recTimer = 0;
  let recFrameTimer = 0;
  let recCanvas: HTMLCanvasElement | null = null;
  let portScanTimer = 0;
  let reloadTimer = 0;
  let disposed = false;

  const safeScannedPorts = createMemo(() =>
    scannedPorts().filter((p) => isSafePreviewUrl(p.url)),
  );
  const safeQuickUrls = createMemo(() =>
    QUICK_URLS.filter((q) => isSafePreviewUrl(q.url)),
  );

  const isFullViewport = createMemo(() => presetId() === "full");

  const activeDimensions = createMemo(() => {
    if (presetId() === "full") return { width: 0, height: 0 };
    return { width: customW(), height: customH() };
  });

  const scanPorts = async () => {
    if (scanningPorts()) return;
    setScanningPorts(true);
    try {
      const res = await api.portsScan();
      setScannedPorts(res.ports ?? []);
    } catch {
      // Ignore transient port scan failure
    } finally {
      setScanningPorts(false);
    }
  };

  const applyPreset = (id: string) => {
    setPresetId(id);
    const found = DEVICE_PRESETS.find((p) => p.id === id);
    if (found && found.width > 0) {
      setCustomW(found.width);
      setCustomH(found.height);
    }
  };

  const rotateViewport = () => {
    if (presetId() === "full") {
      setPresetId("custom");
      setCustomW(844);
      setCustomH(390);
      return;
    }
    const w = customW();
    const h = customH();
    setCustomW(h);
    setCustomH(w);
  };

  const cycleScheme = () => {
    setSchemeOverride((s) => (s === "auto" ? "light" : s === "light" ? "dark" : "auto"));
  };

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

  const redrawAnnotations = (extra?: AnnotationItem | null) => {
    const canvas = annotCanvasRef;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const list = extra ? [...annotations(), extra] : annotations();
    for (const item of list) {
      if (item.kind === "stroke") {
        if (item.points.length < 2) continue;
        ctx.save();
        ctx.strokeStyle = item.color;
        ctx.lineWidth = item.width;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(item.points[0].x, item.points[0].y);
        for (let i = 1; i < item.points.length; i++) {
          ctx.lineTo(item.points[i].x, item.points[i].y);
        }
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.save();
        ctx.strokeStyle = item.color;
        ctx.fillStyle = `${item.color}22`;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.fillRect(item.x, item.y, item.w, item.h);
        ctx.strokeRect(item.x, item.y, item.w, item.h);
        ctx.setLineDash([]);
        const label = `${Math.abs(Math.round(item.w))}×${Math.abs(Math.round(item.h))}`;
        const lx = Math.min(item.x, item.x + item.w) + 4;
        const ly = Math.min(item.y, item.y + item.h) + 14;
        ctx.fillStyle = item.color;
        ctx.font = "600 11px monospace";
        ctx.fillText(label, lx, ly);
        ctx.restore();
      }
    }
  };

  const syncAnnotCanvasSize = () => {
    const canvas = annotCanvasRef;
    const host = stageRef;
    if (!canvas || !host) return;
    const rect = host.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      redrawAnnotations();
    }
  };

  const canvasCoords = (e: PointerEvent) => {
    const canvas = annotCanvasRef!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const eraseAt = (x: number, y: number) => {
    setAnnotations((prev) =>
      prev.filter((item) => {
        if (item.kind === "marquee") {
          const x0 = Math.min(item.x, item.x + item.w) - 10;
          const x1 = Math.max(item.x, item.x + item.w) + 10;
          const y0 = Math.min(item.y, item.y + item.h) - 10;
          const y1 = Math.max(item.y, item.y + item.h) + 10;
          return !(x >= x0 && x <= x1 && y >= y0 && y <= y1);
        }
        return !item.points.some((p) => Math.hypot(p.x - x, p.y - y) < 16);
      }),
    );
  };

  const onCanvasPointerDown = (e: PointerEvent) => {
    if (!annotateOpen() || annotTool() === "select" || !annotCanvasRef) return;
    e.preventDefault();
    e.stopPropagation();
    annotCanvasRef.setPointerCapture(e.pointerId);
    const pt = canvasCoords(e);
    drawingActive = true;
    if (annotTool() === "eraser") {
      eraseAt(pt.x, pt.y);
      return;
    }
    if (annotTool() === "draw") {
      draftItem = { kind: "stroke", color: annotColor(), width: 3, points: [pt] };
    } else if (annotTool() === "marquee") {
      draftItem = { kind: "marquee", color: annotColor(), x: pt.x, y: pt.y, w: 0, h: 0 };
    }
    redrawAnnotations(draftItem);
  };

  const onCanvasPointerMove = (e: PointerEvent) => {
    if (!drawingActive || !annotCanvasRef) return;
    const pt = canvasCoords(e);
    if (annotTool() === "eraser") {
      eraseAt(pt.x, pt.y);
      return;
    }
    if (!draftItem) return;
    if (draftItem.kind === "stroke") {
      draftItem.points.push(pt);
    } else {
      draftItem.w = pt.x - draftItem.x;
      draftItem.h = pt.y - draftItem.y;
    }
    redrawAnnotations(draftItem);
  };

  const onCanvasPointerUp = (e: PointerEvent) => {
    if (!drawingActive) return;
    drawingActive = false;
    if (annotCanvasRef) {
      try {
        annotCanvasRef.releasePointerCapture(e.pointerId);
      } catch {}
    }
    if (draftItem) {
      const finalized = draftItem;
      draftItem = null;
      if (
        finalized.kind === "stroke"
          ? finalized.points.length > 1
          : Math.abs(finalized.w) > 4 && Math.abs(finalized.h) > 4
      ) {
        setAnnotations((prev) => [...prev, finalized]);
      }
      redrawAnnotations();
    }
  };

  const compositeSnapshotBase64 = (): string => {
    const out = document.createElement("canvas");
    const annot = annotCanvasRef;
    const img = agentImgRef;
    const w = annot?.width || img?.naturalWidth || 960;
    const h = annot?.height || img?.naturalHeight || 600;
    out.width = w;
    out.height = h;
    const ctx = out.getContext("2d");
    if (!ctx) return "";
    ctx.fillStyle = "#111216";
    ctx.fillRect(0, 0, w, h);
    if (img && img.complete && img.naturalWidth > 0) {
      try {
        ctx.drawImage(img, 0, 0, w, h);
      } catch {}
    }
    if (annot && annot.width > 0 && annot.height > 0) {
      ctx.drawImage(annot, 0, 0, w, h);
    }
    try {
      return out.toDataURL("image/png").split(",")[1] || "";
    } catch {
      return "";
    }
  };

  const sendAnnotationToChat = async () => {
    if (!props.onSpawnChatWithPrompt || annotSending()) return;
    setAnnotSending(true);
    try {
      const items = annotations();
      const regions = items
        .filter((i): i is MarqueeBox => i.kind === "marquee")
        .map(
          (b, idx) =>
            `Region #${idx + 1}: (${Math.round(Math.min(b.x, b.x + b.w))}, ${Math.round(Math.min(b.y, b.y + b.h))}) ${Math.abs(Math.round(b.w))}×${Math.abs(Math.round(b.h))}px`,
        );
      const strokes = items.filter((i) => i.kind === "stroke").length;

      let imgMarkdown = "";
      const b64 = compositeSnapshotBase64();
      if (b64) {
        try {
          const up = await api.uploadImage(`preview-annotation-${Date.now()}.png`, b64);
          if (up.url) imgMarkdown = `\n![Preview annotation](${up.url})`;
        } catch {}
      }

      const vpLabel = isFullViewport()
        ? "Full"
        : `${activeDimensions().width}×${activeDimensions().height}`;
      const lines = [
        `Preview annotation on ${activeUrl() || inputUrl() || "preview"} (${vpLabel}, zoom ${zoomPct()}%):`,
        ...regions.map((r) => `- ${r}`),
        ...(strokes > 0 ? [`- ${strokes} freehand annotation stroke(s)`] : []),
        ...(annotComment().trim() ? ["", annotComment().trim()] : []),
      ];
      props.onSpawnChatWithPrompt(lines.join("\n") + imgMarkdown);
      setAnnotComment("");
      setAnnotations([]);
      setAnnotateOpen(false);
    } finally {
      setAnnotSending(false);
    }
  };

  const stopRecording = () => {
    if (recTimer) {
      window.clearInterval(recTimer);
      recTimer = 0;
    }
    if (recFrameTimer) {
      window.clearInterval(recFrameTimer);
      recFrameTimer = 0;
    }
    const mr = mediaRecorder;
    mediaRecorder = null;
    if (mr && mr.state !== "inactive") {
      try {
        mr.stop();
      } catch {}
    }
    recCanvas = null;
    setRecording(false);
  };

  const startRecording = () => {
    if (recording()) {
      stopRecording();
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setRecNotice("MediaRecorder unavailable in this browser.");
      return;
    }
    if (recordedUrl()) {
      URL.revokeObjectURL(recordedUrl());
      setRecordedUrl("");
    }
    setRecNotice("");
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 600;
    recCanvas = canvas;
    const ctx = canvas.getContext("2d");

    const drawFrame = () => {
      if (!ctx || !recCanvas) return;
      ctx.fillStyle = "#101114";
      ctx.fillRect(0, 0, recCanvas.width, recCanvas.height);
      if (agentImgRef && agentImgRef.complete && agentImgRef.naturalWidth > 0) {
        try {
          ctx.drawImage(agentImgRef, 0, 0, recCanvas.width, recCanvas.height);
        } catch {}
      } else {
        ctx.fillStyle = "#a1a1aa";
        ctx.font = "16px monospace";
        ctx.fillText(`Preview recording: ${activeUrl() || inputUrl()}`, 24, 42);
        ctx.fillText(new Date().toLocaleTimeString(), 24, 68);
      }
      if (annotCanvasRef && annotCanvasRef.width > 0) {
        ctx.drawImage(annotCanvasRef, 0, 0, recCanvas.width, recCanvas.height);
      }
    };

    drawFrame();
    const stream = canvas.captureStream(12);
    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
      ? "video/webm;codecs=vp9"
      : "video/webm";
    recChunks = [];
    try {
      const mr = new MediaRecorder(stream, { mimeType: mime });
      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunks.push(ev.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (mediaRecorder === mr) mediaRecorder = null;
        recCanvas = null;
        if (disposed) {
          recChunks = [];
          return;
        }
        const blob = new Blob(recChunks, { type: "video/webm" });
        recChunks = [];
        if (blob.size > 0) {
          setRecordedUrl(URL.createObjectURL(blob));
        }
      };
      mr.start(250);
      mediaRecorder = mr;
      setRecording(true);
      setRecSecs(0);
      recTimer = window.setInterval(() => setRecSecs((s) => s + 1), 1000);
      recFrameTimer = window.setInterval(() => {
        if (document.hidden) return;
        drawFrame();
        if (mode() === "agent" && !agentBusy()) {
          void captureSharedBrowser();
        }
      }, 400);
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      mediaRecorder = null;
      recCanvas = null;
      setRecNotice(err instanceof Error ? err.message : "Unable to start recording");
    }
  };

  const attachSnapshotToChat = async () => {
    if (!props.onSpawnChatWithPrompt) return;
    const b64 = compositeSnapshotBase64();
    let imgMd = "";
    if (b64) {
      try {
        const up = await api.uploadImage(`preview-snap-${Date.now()}.png`, b64);
        if (up.url) imgMd = `\n![Preview snapshot](${up.url})`;
      } catch {}
    }
    props.onSpawnChatWithPrompt(
      `Preview snapshot from ${activeUrl() || inputUrl() || "localhost"}:${imgMd}`,
    );
  };

  const openInSharedBrowser = async (raw: string) => {
    const normalized = stripAuthTokenFromUrl(normalizeUrl(raw));
    if (!normalized || !isSafePreviewUrl(normalized)) {
      setAgentErr("Blocked unsafe or same-origin URL in preview.");
      return;
    }
    setInputUrl(normalized);
    setActiveUrl(normalized);
    setRecentUrls(saveRecentUrl(normalized));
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

  const frameSrc = () => {
    const base = activeUrl();
    if (!base || !isSafePreviewUrl(base)) return "";
    return base;
  };

  const reloadFrame = () => {
    const current = frameSrc();
    if (!current || !isSafePreviewUrl(current)) {
      const candidate = stripAuthTokenFromUrl(normalizeUrl(inputUrl()));
      if (candidate && isSafePreviewUrl(candidate)) {
        navigate(candidate);
      }
      return;
    }
    if (mode() === "agent") {
      void openInSharedBrowser(current);
      return;
    }
    if (reloadTimer) {
      window.clearTimeout(reloadTimer);
      reloadTimer = 0;
    }
    if (iframeRef) {
      iframeRef.src = "about:blank";
      reloadTimer = window.setTimeout(() => {
        reloadTimer = 0;
        if (disposed) return;
        const nextSrc = frameSrc();
        if (iframeRef && nextSrc && isSafePreviewUrl(nextSrc)) {
          iframeRef.src = nextSrc;
        }
      }, 20);
    }
  };

  const navigate = (raw: string) => {
    if (mode() === "agent") {
      void openInSharedBrowser(raw);
      return;
    }
    const normalized = stripAuthTokenFromUrl(normalizeUrl(raw));
    if (!normalized || !isSafePreviewUrl(normalized)) return;
    setInputUrl(normalized);
    setRecentUrls(saveRecentUrl(normalized));
    if (normalized === activeUrl()) {
      reloadFrame();
      return;
    }
    setActiveUrl(normalized);
  };

  const popOutWindow = () => {
    const raw = stripAuthTokenFromUrl(activeUrl() || normalizeUrl(inputUrl()));
    const safeUrl = safeExternalOpenUrl(raw);
    if (!safeUrl || !isSafePreviewUrl(safeUrl)) return;
    window.open(safeUrl, "_blank", "width=1024,height=760,noopener,noreferrer");
  };

  createEffect(
    () => props.sharedBrowser,
    (sb) => {
      if (!sb) return;
      if (sb.url) {
        const safe = stripAuthTokenFromUrl(normalizeUrl(sb.url));
        if (safe && isSafePreviewUrl(safe)) {
          setInputUrl(safe);
          setActiveUrl(safe);
        }
      }
      if (sb.title) setAgentTitle(sb.title);
      if (sb.screenshot_url) {
        setAgentShotUrl(sb.screenshot_url);
        setMode("agent");
      }
    },
  );

  createEffect(
    () => !props.overviewMode && !props.hidden,
    (active) => {
      if (portScanTimer) {
        window.clearInterval(portScanTimer);
        portScanTimer = 0;
      }
      if (!active) return;
      void scanPorts();
      portScanTimer = window.setInterval(() => {
        if (document.hidden || props.hidden) return;
        void scanPorts();
      }, 15000);
    },
  );

  createEffect(
    () => annotateOpen(),
    (open) => {
      if (!open) return;
      requestAnimationFrame(() => {
        syncAnnotCanvasSize();
        redrawAnnotations();
      });
      if (typeof ResizeObserver === "undefined" || !stageRef) return;
      const ro = new ResizeObserver(() => {
        syncAnnotCanvasSize();
      });
      ro.observe(stageRef);
      return () => ro.disconnect();
    },
  );

  createEffect(
    () => ({ open: annotateOpen(), list: annotations() }),
    ({ open }) => {
      if (open) {
        requestAnimationFrame(() => {
          redrawAnnotations();
        });
      }
    },
  );

  onCleanup(() => {
    disposed = true;
    if (portScanTimer) window.clearInterval(portScanTimer);
    if (reloadTimer) window.clearTimeout(reloadTimer);
    stopRecording();
    if (recordedUrl()) URL.revokeObjectURL(recordedUrl());
  });

  const frameShellStyle = createMemo(() => {
    const zoom = zoomPct() / 100;
    const scheme = schemeOverride();
    const schemeFilter =
      scheme === "dark"
        ? "filter:invert(0.92) hue-rotate(180deg);"
        : scheme === "light"
          ? "color-scheme:light;background:#ffffff;"
          : "";
    if (isFullViewport()) {
      return `width:100%;height:100%;transform:${zoom === 1 ? "none" : `scale(${zoom})`};transform-origin:top center;${schemeFilter}`;
    }
    const { width, height } = activeDimensions();
    return `width:${width}px;height:${height}px;max-width:none;flex-shrink:0;border:1px solid var(--border-strong);border-radius:10px;overflow:hidden;box-shadow:0 10px 32px rgba(0,0,0,0.34);transform:scale(${zoom});transform-origin:top center;${schemeFilter}`;
  });

  return (
    <article
      class={`thread-pane preview-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => {
        props.onFocus();
        if (portsMenuOpen()) setPortsMenuOpen(false);
      }}
      onKeyDown={(e) => {
        if (!annotateOpen()) return;
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
        const k = e.key.toLowerCase();
        if (k === "v") setAnnotTool("select");
        else if (k === "r") setAnnotTool("marquee");
        else if (k === "d") setAnnotTool("draw");
        else if (k === "e") setAnnotTool("eraser");
        else if (k === "escape") setAnnotateOpen(false);
      }}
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
            <button
              type="button"
              class={`icon-btn ${annotateOpen() ? "active" : ""}`}
              title="Toggle annotation overlay (V/R/D/E)"
              onClick={(e) => {
                e.stopPropagation();
                setAnnotateOpen((v) => !v);
              }}
            >
              Annotate
            </button>
            <button
              type="button"
              class={`icon-btn ${recording() ? "active" : ""}`}
              title={recording() ? "Stop recording" : "Record preview to WebM"}
              style={recording() ? "color:var(--err);border-color:var(--err);" : undefined}
              onClick={(e) => {
                e.stopPropagation();
                startRecording();
              }}
            >
              {recording() ? `● ${formatDuration(recSecs())}` : "Rec"}
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Pop out preview window"
              aria-label="Pop out preview window"
              onClick={(e) => {
                e.stopPropagation();
                popOutWindow();
              }}
            >
              ↗
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Reload preview"
              aria-label="Reload preview"
              onClick={(e) => {
                e.stopPropagation();
                reloadFrame();
              }}
            >
              ↻
            </button>
            <button
              type="button"
              class={`icon-btn ${props.zenFocused ? "active" : ""}`}
              title="Focus preview (Alt+F)"
              aria-label={props.zenFocused ? "Unfocus preview" : "Focus preview"}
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
                title="Close preview (Alt+W)"
                aria-label="Close preview"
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

      {/* URL bar */}
      <form
        class="preview-bar"
        onSubmit={(e) => {
          e.preventDefault();
          setPortsMenuOpen(false);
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
        <Show when={!props.overviewMode}>
          <div class="menu-anchor" onMouseDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              class={`mini-btn ${portsMenuOpen() ? "active-pill" : ""}`}
              style="display:inline-flex;align-items:center;gap:4px;"
              title="Local dev servers and recent URLs"
              aria-haspopup="menu"
              aria-expanded={portsMenuOpen() ? "true" : "false"}
              onClick={() => {
                const next = !portsMenuOpen();
                setPortsMenuOpen(next);
                if (next && safeScannedPorts().length === 0 && !scanningPorts()) {
                  void scanPorts();
                }
              }}
            >
              <span>
                Servers
                {safeScannedPorts().length > 0 ? ` (${safeScannedPorts().length})` : ""}
              </span>
              <IconChevronDown size={11} />
            </button>
            <Show when={portsMenuOpen()}>
              <div
                class="glass-menu"
                role="menu"
                style="right:0;left:auto;top:calc(100% + 5px);width:280px;max-height:320px;overflow-y:auto;z-index:45;"
              >
                <div
                  class="menu-section-label"
                  style="display:flex;align-items:center;justify-content:space-between;gap:8px;"
                >
                  <span>Local servers</span>
                  <button
                    type="button"
                    class="mini-btn"
                    style="height:20px;padding:0 6px;font-size:10.5px;"
                    disabled={scanningPorts()}
                    onClick={() => void scanPorts()}
                  >
                    {scanningPorts() ? "Scanning…" : "↻ Rescan"}
                  </button>
                </div>
                <div class="menu-list">
                  <Show
                    when={safeScannedPorts().length > 0}
                    fallback={
                      <For each={safeQuickUrls()}>
                        {(q) => (
                          <button
                            type="button"
                            role="menuitem"
                            class={`menu-row ${activeUrl() === q.url ? "active" : ""}`}
                            onClick={() => {
                              setPortsMenuOpen(false);
                              navigate(q.url);
                            }}
                          >
                            <span class="menu-row-label">localhost{q.label}</span>
                            <span class="spacer" />
                            <Show when={activeUrl() === q.url}>
                              <IconCheck size={12} />
                            </Show>
                          </button>
                        )}
                      </For>
                    }
                  >
                    <For each={safeScannedPorts()}>
                      {(p) => (
                        <button
                          type="button"
                          role="menuitem"
                          class={`menu-row ${activeUrl() === p.url ? "active" : ""}`}
                          title={`${p.url}\nPID ${p.pid} · ${p.command}\n${p.cwd}`}
                          onClick={() => {
                            setPortsMenuOpen(false);
                            navigate(p.url);
                          }}
                        >
                          <span class="t-dot ok" />
                          <span class="menu-row-label">
                            :{p.port}
                            <Show when={p.label && p.label !== `:${p.port}`}>
                              <span style="opacity:0.75;margin-left:5px;">{p.label}</span>
                            </Show>
                          </span>
                          <span class="spacer" />
                          <Show when={activeUrl() === p.url}>
                            <IconCheck size={12} />
                          </Show>
                        </button>
                      )}
                    </For>
                  </Show>
                </div>

                <Show when={recentUrls().length > 0}>
                  <div class="menu-sep" />
                  <div class="menu-section-label">Recently used</div>
                  <div class="menu-list">
                    <For each={recentUrls().slice(0, 6)}>
                      {(u) => (
                        <button
                          type="button"
                          role="menuitem"
                          class={`menu-row ${activeUrl() === u ? "active" : ""}`}
                          title={u}
                          onClick={() => {
                            setPortsMenuOpen(false);
                            navigate(u);
                          }}
                        >
                          <span class="menu-row-label">{shortHost(u)}</span>
                          <span class="spacer" />
                          <Show when={activeUrl() === u}>
                            <IconCheck size={12} />
                          </Show>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </Show>
          </div>
        </Show>
      </form>

      {/* Viewport & Device Presets + Zoom + Light/Dark bar (Iframe mode only) */}
      <Show when={!props.overviewMode && mode() === "iframe"}>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:5px 10px;border-bottom:1px solid var(--border);background:var(--surface-2);font-size:11.5px;">
          <select
            class="files-filter"
            style="width:auto;min-width:130px;height:24px;margin:0;padding:0 6px;font-size:11.5px;"
            value={presetId()}
            onChange={(e) => applyPreset(e.currentTarget.value)}
          >
            <For each={DEVICE_PRESETS}>
              {(p) => (
                <option value={p.id}>
                  {p.width > 0 ? `${p.label} (${p.width}×${p.height})` : p.label}
                </option>
              )}
            </For>
            <option value="custom">Custom W×H</option>
          </select>

          <Show when={!isFullViewport()}>
            <div style="display:flex;align-items:center;gap:3px;">
              <input
                type="number"
                min={200}
                max={2560}
                class="files-filter"
                style="width:58px;height:24px;margin:0;padding:0 5px;font-family:var(--mono);font-size:11px;"
                value={customW()}
                onInput={(e) => {
                  setPresetId("custom");
                  setCustomW(Math.max(200, Number(e.currentTarget.value) || 390));
                }}
              />
              <span style="color:var(--text-dim);">×</span>
              <input
                type="number"
                min={200}
                max={2560}
                class="files-filter"
                style="width:58px;height:24px;margin:0;padding:0 5px;font-family:var(--mono);font-size:11px;"
                value={customH()}
                onInput={(e) => {
                  setPresetId("custom");
                  setCustomH(Math.max(200, Number(e.currentTarget.value) || 844));
                }}
              />
            </div>
          </Show>

          <button
            type="button"
            class="mini-btn"
            title="Rotate portrait / landscape"
            onClick={rotateViewport}
          >
            ⟳ Rotate
          </button>

          <div style="display:flex;align-items:center;gap:2px;">
            <button
              type="button"
              class="mini-btn"
              title="Zoom out"
              onClick={() => setZoomPct((z) => Math.max(50, z - 10))}
            >
              −
            </button>
            <span class="tp-tag" style="min-width:40px;text-align:center;">
              {zoomPct()}%
            </span>
            <button
              type="button"
              class="mini-btn"
              title="Zoom in"
              onClick={() => setZoomPct((z) => Math.min(150, z + 10))}
            >
              +
            </button>
          </div>

          <button
            type="button"
            class={`mini-btn ${schemeOverride() !== "auto" ? "primary" : ""}`}
            title="Toggle Light/Dark appearance override"
            onClick={cycleScheme}
          >
            {schemeOverride() === "auto"
              ? "Auto"
              : schemeOverride() === "light"
                ? "Light"
                : "Dark"}
          </button>
        </div>
      </Show>

      {/* Recording output / notice strip (only shown when a recording or notice exists) */}
      <Show when={!props.overviewMode && (recordedUrl() || recNotice())}>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:4px 10px;border-bottom:1px solid var(--border);background:var(--surface-2);font-size:11.5px;">
          <Show when={recordedUrl()}>
            {(url) => (
              <>
                <a
                  class="mini-btn primary"
                  href={url()}
                  download={`duet-preview-${Date.now()}.webm`}
                  style="text-decoration:none;"
                >
                  ⬇ WebM
                </a>
                <Show when={props.onSpawnChatWithPrompt}>
                  <button
                    type="button"
                    class="mini-btn"
                    onClick={() => void attachSnapshotToChat()}
                  >
                    Attach snap
                  </button>
                </Show>
              </>
            )}
          </Show>
          <Show when={recNotice()}>
            <span style="color:var(--warn);font-size:11px;">{recNotice()}</span>
          </Show>
        </div>
      </Show>

      {/* Annotation floating toolbar */}
      <Show when={annotateOpen() && !props.overviewMode}>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid var(--focus-border);background:var(--accent-soft);font-size:11.5px;">
          <button
            type="button"
            class={`mini-btn ${annotTool() === "select" ? "primary" : ""}`}
            onClick={() => setAnnotTool("select")}
          >
            Select (V)
          </button>
          <button
            type="button"
            class={`mini-btn ${annotTool() === "marquee" ? "primary" : ""}`}
            onClick={() => setAnnotTool("marquee")}
          >
            Marquee (R)
          </button>
          <button
            type="button"
            class={`mini-btn ${annotTool() === "draw" ? "primary" : ""}`}
            onClick={() => setAnnotTool("draw")}
          >
            Draw (D)
          </button>
          <button
            type="button"
            class={`mini-btn ${annotTool() === "eraser" ? "primary" : ""}`}
            onClick={() => setAnnotTool("eraser")}
          >
            Eraser (E)
          </button>
          <div style="display:flex;align-items:center;gap:4px;margin-left:4px;">
            <For each={ANNOT_COLORS}>
              {(c) => (
                <button
                  type="button"
                  title={`Color ${c}`}
                  style={`width:14px;height:14px;border-radius:999px;background:${c};border:${annotColor() === c ? "2px solid var(--text)" : "1px solid transparent"};cursor:pointer;padding:0;`}
                  onClick={() => setAnnotColor(c)}
                />
              )}
            </For>
          </div>
          <button
            type="button"
            class="mini-btn"
            disabled={annotations().length === 0}
            onClick={() => setAnnotations((prev) => prev.slice(0, -1))}
          >
            Undo
          </button>
          <button
            type="button"
            class="mini-btn"
            disabled={annotations().length === 0}
            onClick={() => setAnnotations([])}
          >
            Clear
          </button>
          <span class="spacer" />
          <input
            type="text"
            class="files-filter"
            style="width:200px;height:24px;margin:0;"
            placeholder="Comment on annotation…"
            value={annotComment()}
            onInput={(e) => setAnnotComment(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void sendAnnotationToChat();
              }
            }}
          />
          <Show when={props.onSpawnChatWithPrompt}>
            <button
              type="button"
              class="mini-btn primary"
              disabled={annotSending()}
              onClick={() => void sendAnnotationToChat()}
            >
              {annotSending() ? "Sending…" : "Attach to chat"}
            </button>
          </Show>
        </div>
      </Show>

      <div
        ref={stageRef}
        class={`preview-stage ${isFullViewport() ? "vp-desktop" : "vp-mobile"}`}
        style="position:relative;overflow:auto;display:flex;flex-direction:column;align-items:center;"
      >
        <Show
          when={mode() === "iframe"}
          fallback={
            <div class="shared-browser-stage" style="width:100%;height:100%;">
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
                  {inspectMode() ? "Inspecting" : "Inspect"}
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
                          Send to agent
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
                  <Show
                    when={
                      agentShotDisplayUrl() ||
                      (!needsAuthorizedFetch(agentShotUrl()) ? resolveAssetUrl(agentShotUrl()) : "")
                    }
                  >
                    {(src) => (
                      <img
                        ref={agentImgRef}
                        class="shared-browser-img"
                        src={src()}
                        alt={agentTitle() || "Shared Browser"}
                        referrerpolicy="no-referrer"
                        onClick={(e) => void handleInspectClick(e)}
                      />
                    )}
                  </Show>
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
                  Select an auto-detected local server above or enter any URL (e.g.{" "}
                  <code>:5173</code>, <code>:3000</code>) to preview beside your agent chat.
                </p>
                <div class="preview-empty-actions">
                  <For each={safeScannedPorts().length > 0 ? safeScannedPorts().map((p) => ({ label: `:${p.port} ${p.label}`, url: p.url })) : safeQuickUrls().map((q) => ({ label: `localhost${q.label}`, url: q.url }))}>
                    {(item) => (
                      <button
                        type="button"
                        class="chrome-btn"
                        onClick={() => navigate(item.url)}
                      >
                        {item.label}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            }
          >
            <div class="preview-frame-shell" style={frameShellStyle()}>
              <iframe
                ref={iframeRef}
                class="preview-iframe"
                src={frameSrc()}
                title="Live Dev Preview"
                referrerpolicy="no-referrer"
                sandbox={(() => {
                  const s = frameSrc();
                  try {
                    const p = new URL(s);
                    if (!isDuetOrigin(p) && isLoopbackHost(p.hostname)) {
                      return "allow-scripts allow-same-origin allow-forms allow-popups allow-modals";
                    }
                  } catch {}
                  return "allow-scripts allow-forms allow-popups allow-modals";
                })()}
              />
            </div>
          </Show>
        </Show>

        {/* Multi-Modal Annotation Canvas Overlay */}
        <Show when={annotateOpen()}>
          <canvas
            ref={annotCanvasRef}
            style={`position:absolute;inset:0;width:100%;height:100%;z-index:20;pointer-events:${annotTool() === "select" ? "none" : "auto"};cursor:${annotTool() === "marquee" || annotTool() === "draw" ? "crosshair" : annotTool() === "eraser" ? "cell" : "default"};`}
            onPointerDown={onCanvasPointerDown}
            onPointerMove={onCanvasPointerMove}
            onPointerUp={onCanvasPointerUp}
          />
        </Show>
      </div>
    </article>
  );
}
