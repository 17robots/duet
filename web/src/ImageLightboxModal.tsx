import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import {
  api,
  downloadAuthorizedAsset,
  fetchAuthorizedBlobUrl,
  getApiTarget,
  isRemoteApiTarget,
  needsAuthorizedFetch,
  resolveAssetUrl,
} from "./api";
import { IconDownload, IconEdit } from "./icons";
import { attachModalFocusTrap } from "./modalFocus";
import {
  isSafeRasterContentType,
  isSvgOrHtmlPath,
  safeExternalOpenUrl,
  safeImageUrl,
} from "./urlSafety";

export interface ImageLightboxModalProps {
  url: string;
  name: string;
  onClose: () => void;
  onOpenInPane: (url: string, name: string) => void;
  onError: (msg: string) => void;
  images?: string[];
  initialIndex?: number;
  onAttachAnnotated?: (dataUrl: string) => void;
}

type DrawTool = "freehand" | "arrow" | "text" | "erase";

type AnnotationOp =
  | { kind: "freehand"; color: string; width: number; points: Array<{ x: number; y: number }> }
  | { kind: "erase"; width: number; points: Array<{ x: number; y: number }> }
  | { kind: "arrow"; color: string; width: number; x1: number; y1: number; x2: number; y2: number }
  | { kind: "text"; color: string; size: number; x: number; y: number; text: string };

const STROKE_COLORS = [
  { hex: "#6366f1", name: "Indigo" },
  { hex: "#ef4444", name: "Red" },
  { hex: "#f97316", name: "Orange" },
  { hex: "#22c55e", name: "Green" },
  { hex: "#ffffff", name: "White" },
  { hex: "#111827", name: "Charcoal" },
];

const MIN_SCALE = 0.25;
const MAX_SCALE = 4;

function clampScale(s: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.round(s * 100) / 100));
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  headLen: number,
) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
  ctx.stroke();
}

function renderAnnotationOps(ctx: CanvasRenderingContext2D, ops: AnnotationOp[], w: number, h: number) {
  ctx.clearRect(0, 0, w, h);
  for (const op of ops) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (op.kind === "freehand") {
      if (op.points.length === 0) {
        ctx.restore();
        continue;
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.width;
      ctx.beginPath();
      ctx.moveTo(op.points[0].x, op.points[0].y);
      for (let i = 1; i < op.points.length; i++) {
        ctx.lineTo(op.points[i].x, op.points[i].y);
      }
      if (op.points.length === 1) {
        ctx.lineTo(op.points[0].x + 0.5, op.points[0].y + 0.5);
      }
      ctx.stroke();
    } else if (op.kind === "erase") {
      if (op.points.length === 0) {
        ctx.restore();
        continue;
      }
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
      ctx.lineWidth = op.width;
      ctx.beginPath();
      ctx.moveTo(op.points[0].x, op.points[0].y);
      for (let i = 1; i < op.points.length; i++) {
        ctx.lineTo(op.points[i].x, op.points[i].y);
      }
      ctx.stroke();
    } else if (op.kind === "arrow") {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.width;
      ctx.beginPath();
      ctx.moveTo(op.x1, op.y1);
      ctx.lineTo(op.x2, op.y2);
      ctx.stroke();
      drawArrowHead(ctx, op.x1, op.y1, op.x2, op.y2, Math.max(12, op.width * 4));
    } else if (op.kind === "text") {
      ctx.globalCompositeOperation = "source-over";
      ctx.font = `600 ${op.size}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textBaseline = "top";
      const metrics = ctx.measureText(op.text);
      const padX = Math.max(6, Math.round(op.size * 0.35));
      const padY = Math.max(4, Math.round(op.size * 0.2));
      const boxW = metrics.width + padX * 2;
      const boxH = op.size + padY * 2;
      ctx.fillStyle = op.color === "#111827" ? "rgba(255,255,255,0.9)" : "rgba(15,16,18,0.82)";
      ctx.beginPath();
      ctx.roundRect(op.x - padX, op.y - padY, boxW, boxH, 6);
      ctx.fill();
      ctx.strokeStyle = op.color;
      ctx.lineWidth = Math.max(1.5, op.size * 0.08);
      ctx.stroke();
      ctx.fillStyle = op.color;
      ctx.fillText(op.text, op.x, op.y);
    }
    ctx.restore();
  }
}

export function ImageLightboxModal(props: ImageLightboxModalProps) {
  const gallery = createMemo(() => {
    if (props.images && props.images.length > 0) return props.images;
    return [props.url];
  });

  const [galleryIdx, setGalleryIdx] = createSignal(
    Math.max(0, Math.min(props.initialIndex ?? 0, Math.max(0, (props.images?.length ?? 1) - 1))),
  );
  const [scale, setScale] = createSignal(1);
  const [pan, setPan] = createSignal({ x: 0, y: 0 });
  const [panning, setPanning] = createSignal(false);

  // Annotation state
  const [drawMode, setDrawMode] = createSignal(false);
  const [tool, setTool] = createSignal<DrawTool>("freehand");
  const [color, setColor] = createSignal(STROKE_COLORS[1].hex);
  const [ops, setOps] = createSignal<AnnotationOp[]>([]);
  const [imgSize, setImgSize] = createSignal({ w: 0, h: 0 });
  const [imgCrossOrigin, setImgCrossOrigin] = createSignal<"anonymous" | undefined>("anonymous");
  const [textDraft, setTextDraft] = createSignal<{ x: number; y: number; leftPct: number; topPct: number; value: string } | null>(null);
  const [attachBusy, setAttachBusy] = createSignal(false);

  let dialogRef: HTMLDivElement | undefined;
  let imgRef: HTMLImageElement | undefined;
  let canvasRef: HTMLCanvasElement | undefined;
  let textInputRef: HTMLInputElement | undefined;
  let panStart = { x: 0, y: 0, px: 0, py: 0 };
  const activePointers = new Map<number, { x: number; y: number }>();
  let pinchStartDist = 0;
  let pinchStartScale = 1;

  // Mutable ref for incremental canvas drawing without cloning points or replaying 4K canvas on every pointermove
  let activeDraft: AnnotationOp | null = null;
  let activeLastDrawnIdx = 0;
  let drawRafId: number | null = null;

  const cancelDrawRaf = () => {
    if (drawRafId !== null) {
      cancelAnimationFrame(drawRafId);
      drawRafId = null;
    }
  };
  onCleanup(cancelDrawRaf);

  // Sync galleryIdx when props.initialIndex changes
  createEffect(
    () => [props.initialIndex, props.images?.length ?? 1, props.url] as const,
    ([initIdx, len]) => {
      const clamped = Math.max(0, Math.min(initIdx ?? 0, Math.max(0, len - 1)));
      setGalleryIdx(clamped);
    },
  );

  const currentUrl = createMemo(() => {
    const list = gallery();
    const idx = Math.max(0, Math.min(galleryIdx(), list.length - 1));
    return list[idx] || props.url;
  });

  const [displayUrl, setDisplayUrl] = createSignal("");
  const [displayContentType, setDisplayContentType] = createSignal("");
  let activeBlobRevoke: (() => void) | null = null;
  let activeBlobShared = false;
  const revokeActiveBlob = () => {
    if (activeBlobRevoke) {
      activeBlobRevoke();
      activeBlobRevoke = null;
      activeBlobShared = false;
    }
    setDisplayContentType("");
  };
  onCleanup(revokeActiveBlob);

  createEffect(
    () => safeImageUrl(currentUrl()),
    (safe) => {
      revokeActiveBlob();
      if (!safe) {
        setDisplayUrl("");
        return;
      }
      const isAlreadyInline = /^(?:blob:|data:)/i.test(safe);
      const isHttp = /^https?:\/\//i.test(safe);
      const activeTarget = getApiTarget();
      const isTargetAsset = !isHttp || Boolean(activeTarget && safe.startsWith(`${activeTarget.url}/`));
      const isSvg = /\.svg(?:[?#]|$)/i.test(safe);
      const needsBlob = !isAlreadyInline && isTargetAsset && (isRemoteApiTarget() || isSvg);
      if (!needsBlob) {
        setDisplayUrl(resolveAssetUrl(safe));
        return;
      }
      setDisplayUrl("");
      let cancelled = false;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      void fetchAuthorizedBlobUrl(safe, { signal: ctrl?.signal })
        .then((res) => {
          if (cancelled) {
            res.revoke();
            return;
          }
          activeBlobRevoke = res.revoke;
          activeBlobShared = false;
          setDisplayContentType(res.contentType || "");
          setDisplayUrl(res.url);
        })
        .catch(() => {
          if (!cancelled) setDisplayUrl("");
        });
      return () => {
        cancelled = true;
        ctrl?.abort();
        revokeActiveBlob();
      };
    },
  );

  // Reset CORS fallback state whenever displayUrl changes
  createEffect(
    () => displayUrl(),
    (u) => {
      setImgCrossOrigin(/^https?:\/\//i.test(u) || u.startsWith("/") ? "anonymous" : undefined);
    },
  );

  const currentName = createMemo(() => {
    const list = gallery();
    if (list.length <= 1) return props.name;
    const u = currentUrl();
    const base = u.split("?")[0].split("/").pop() || props.name;
    return `${base} (${galleryIdx() + 1}/${list.length})`;
  });

  const resetView = () => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  };

  const goGallery = (delta: number) => {
    const list = gallery();
    if (list.length <= 1) return;
    cancelDrawRaf();
    activeDraft = null;
    activeLastDrawnIdx = 0;
    setGalleryIdx((i) => (i + delta + list.length) % list.length);
    resetView();
    setOps([]);
    setTextDraft(null);
  };

  const handleClose = () => {
    cancelDrawRaf();
    activeDraft = null;
    activeLastDrawnIdx = 0;
    resetView();
    setDrawMode(false);
    setTextDraft(null);
    props.onClose();
  };

  const flushIncrementalDraw = () => {
    drawRafId = null;
    const c = canvasRef;
    const d = activeDraft;
    const sz = imgSize();
    if (!c || !d || sz.w <= 0 || sz.h <= 0) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;

    if (d.kind === "freehand" || d.kind === "erase") {
      const pts = d.points;
      if (pts.length === 0) return;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (d.kind === "freehand") {
        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = d.color;
      } else {
        ctx.globalCompositeOperation = "destination-out";
        ctx.strokeStyle = "rgba(0,0,0,1)";
      }
      ctx.lineWidth = d.width;
      const startIdx = Math.max(0, activeLastDrawnIdx - 1);
      ctx.beginPath();
      ctx.moveTo(pts[startIdx].x, pts[startIdx].y);
      if (pts.length === 1) {
        ctx.lineTo(pts[0].x + 0.5, pts[0].y + 0.5);
      } else {
        for (let i = startIdx + 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
      }
      ctx.stroke();
      ctx.restore();
      activeLastDrawnIdx = pts.length;
    } else if (d.kind === "arrow") {
      renderAnnotationOps(ctx, [...ops(), d], sz.w, sz.h);
    }
  };

  const scheduleIncrementalDraw = () => {
    if (drawRafId !== null) return;
    drawRafId = requestAnimationFrame(flushIncrementalDraw);
  };

  // Redraw overlay canvas whenever committed ops or image natural size changes
  createEffect(
    () => ({ list: ops(), sz: imgSize(), open: drawMode() }),
    ({ list, sz }) => {
      const c = canvasRef;
      if (!c || sz.w <= 0 || sz.h <= 0) return;
      if (c.width !== sz.w || c.height !== sz.h) {
        c.width = sz.w;
        c.height = sz.h;
      }
      const ctx = c.getContext("2d");
      if (!ctx) return;
      renderAnnotationOps(ctx, list, sz.w, sz.h);
    },
  );

  // Keyboard shortcuts: Esc (capture phase), +, -, 0, gallery arrows, draw tools (D/A/T/E), Ctrl+Z undo
  createEffect(
    () => true,
    () => {
      const onKey = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        const inInput = tag === "INPUT" || tag === "TEXTAREA";
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (textDraft()) {
            setTextDraft(null);
            return;
          }
          handleClose();
          return;
        }
        if (inInput) return;

        if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          setScale((s) => clampScale(s * 1.2));
        } else if (e.key === "-") {
          e.preventDefault();
          setScale((s) => clampScale(s / 1.2));
        } else if (e.key === "0") {
          e.preventDefault();
          resetView();
        } else if (e.key === "ArrowLeft" && gallery().length > 1) {
          e.preventDefault();
          goGallery(-1);
        } else if (e.key === "ArrowRight" && gallery().length > 1) {
          e.preventDefault();
          goGallery(1);
        } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && drawMode()) {
          e.preventDefault();
          setOps((prev) => prev.slice(0, -1));
        } else if (drawMode() && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const k = e.key.toLowerCase();
          if (k === "d") setTool("freehand");
          else if (k === "a") setTool("arrow");
          else if (k === "t") setTool("text");
          else if (k === "e") setTool("erase");
        }
      };
      window.addEventListener("keydown", onKey, true);
      const cleanupTrap = attachModalFocusTrap(dialogRef);
      return () => {
        window.removeEventListener("keydown", onKey, true);
        cleanupTrap();
      };
    },
  );

  const canvasPointFromEvent = (e: PointerEvent): { x: number; y: number; leftPct: number; topPct: number } | null => {
    const c = canvasRef;
    const sz = imgSize();
    if (!c || sz.w <= 0 || sz.h <= 0) return null;
    const rect = c.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const rx = (e.clientX - rect.left) / rect.width;
    const ry = (e.clientY - rect.top) / rect.height;
    return {
      x: Math.max(0, Math.min(sz.w, rx * sz.w)),
      y: Math.max(0, Math.min(sz.h, ry * sz.h)),
      leftPct: Math.max(0, Math.min(100, rx * 100)),
      topPct: Math.max(0, Math.min(100, ry * 100)),
    };
  };

  const strokeWidthForImage = () => {
    const sz = imgSize();
    const base = Math.max(sz.w, sz.h);
    return Math.max(3, Math.round(base * 0.0045));
  };

  const commitTextDraft = () => {
    const td = textDraft();
    if (!td) return;
    const trimmed = td.value.trim();
    if (trimmed) {
      const sz = imgSize();
      const fontSize = Math.max(18, Math.round(Math.max(sz.w, sz.h) * 0.024));
      setOps((prev) => [
        ...prev,
        { kind: "text", color: color(), size: fontSize, x: td.x, y: td.y, text: trimmed },
      ]);
    }
    setTextDraft(null);
  };

  const compositeAnnotatedDataUrl = (): string | null => {
    const img = imgRef;
    const sz = imgSize();
    if (!img || sz.w <= 0 || sz.h <= 0) return null;
    const out = document.createElement("canvas");
    out.width = sz.w;
    out.height = sz.h;
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    try {
      ctx.drawImage(img, 0, 0, sz.w, sz.h);
      if (canvasRef) {
        ctx.drawImage(canvasRef, 0, 0, sz.w, sz.h);
      }
      return out.toDataURL("image/png");
    } catch {
      props.onError("Could not export annotated image (cross-origin restriction).");
      return null;
    }
  };

  const downloadAnnotated = () => {
    const dataUrl = compositeAnnotatedDataUrl();
    if (!dataUrl) return;
    const a = document.createElement("a");
    a.href = dataUrl;
    const stem = props.name.replace(/\.[^.]+$/, "") || "annotated";
    a.download = `${stem}-annotated.png`;
    a.click();
  };

  const attachAnnotated = () => {
    if (!props.onAttachAnnotated || attachBusy()) return;
    const dataUrl = compositeAnnotatedDataUrl();
    if (!dataUrl) return;
    setAttachBusy(true);
    try {
      props.onAttachAnnotated(dataUrl);
      handleClose();
    } finally {
      setAttachBusy(false);
    }
  };

  return (
    <div class="modal-backdrop lightbox-backdrop" onMouseDown={handleClose}>
      <div
        ref={(el) => (dialogRef = el)}
        class="lightbox-frame"
        role="dialog"
        aria-modal="true"
        aria-label={currentName() || "Image viewer"}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div class="lightbox-head" style="flex-wrap:wrap;gap:6px;">
          <span class="lightbox-title">{currentName()}</span>

          <Show when={gallery().length > 1}>
            <div style="display:inline-flex;align-items:center;gap:4px;">
              <button
                type="button"
                class="mini-btn"
                title="Previous image (←)"
                onClick={() => goGallery(-1)}
              >
                ←
              </button>
              <button
                type="button"
                class="mini-btn"
                title="Next image (→)"
                onClick={() => goGallery(1)}
              >
                →
              </button>
            </div>
          </Show>

          <div style="display:inline-flex;align-items:center;gap:3px;">
            <button
              type="button"
              class="mini-btn"
              title="Zoom out (-)"
              onClick={() => setScale((s) => clampScale(s / 1.2))}
            >
              −
            </button>
            <button
              type="button"
              class={`mini-btn ${scale() !== 1 ? "active" : ""}`}
              title="Reset zoom to 100% (0)"
              onClick={resetView}
              style="min-width:46px;"
            >
              {Math.round(scale() * 100)}%
            </button>
            <button
              type="button"
              class="mini-btn"
              title="Zoom in (+)"
              onClick={() => setScale((s) => clampScale(s * 1.2))}
            >
              +
            </button>
          </div>

          <button
            type="button"
            class={`mini-btn ${drawMode() ? "active" : ""}`}
            title="Annotate image with freehand, arrows, and labels"
            onClick={() => {
              setDrawMode((v) => !v);
              setTextDraft(null);
            }}
            style="display:inline-flex;align-items:center;gap:4px;"
          >
            <IconEdit size={11} />
            <span>{drawMode() ? "Done drawing" : "Draw on image"}</span>
          </button>

          <button
            type="button"
            class="mini-btn"
            title="Open this picture in a side-by-side column pane"
            onClick={() => {
              const url = currentUrl();
              const name = props.name;
              handleClose();
              props.onOpenInPane(url, name);
            }}
          >
            Open in Pane
          </button>
          <button
            type="button"
            class="mini-btn"
            title="Open in system image viewer"
            onClick={() => {
              const url = currentUrl();
              const downloadName = currentName() || props.name || "image";
              const unsafeExt = isSvgOrHtmlPath(url) || isSvgOrHtmlPath(props.name);
              if (needsAuthorizedFetch(url)) {
                const cur = displayUrl();
                const ct = displayContentType();
                if (cur && cur.startsWith("blob:") && ct) {
                  if (!unsafeExt && isSafeRasterContentType(ct)) {
                    const prevRevoke = activeBlobRevoke;
                    if (prevRevoke && !activeBlobShared) {
                      activeBlobShared = true;
                      activeBlobRevoke = () => {
                        window.setTimeout(prevRevoke, 60_000);
                      };
                    }
                    window.open(cur, "_blank", "noopener,noreferrer");
                  } else {
                    void downloadAuthorizedAsset(url, downloadName).catch((err) =>
                      props.onError(err instanceof Error ? err.message : "Could not download image"),
                    );
                  }
                  return;
                }
                void fetchAuthorizedBlobUrl(url)
                  .then((res) => {
                    if (!unsafeExt && isSafeRasterContentType(res.contentType)) {
                      window.open(res.url, "_blank", "noopener,noreferrer");
                      window.setTimeout(res.revoke, 60_000);
                    } else {
                      res.revoke();
                      return downloadAuthorizedAsset(url, downloadName);
                    }
                  })
                  .catch((err) =>
                    props.onError(err instanceof Error ? err.message : "Could not open image externally"),
                  );
                return;
              }
              if (url.startsWith("/api/uploads/")) {
                void api
                  .uploadOpen(url)
                  .then((res) => {
                    if (!res.ok) props.onError(res.error || "Could not open image externally");
                  })
                  .catch((err) =>
                    props.onError(err instanceof Error ? err.message : "Could not open image externally"),
                  );
              } else {
                if (unsafeExt) {
                  if (url.startsWith("/api/")) {
                    void downloadAuthorizedAsset(url, downloadName).catch((err) =>
                      props.onError(err instanceof Error ? err.message : "Could not download file"),
                    );
                    return;
                  }
                  props.onError("Blocked opening SVG/HTML directly in browser tab");
                  return;
                }
                const safeOpen = safeExternalOpenUrl(url);
                if (safeOpen) {
                  window.open(safeOpen, "_blank", "noopener,noreferrer");
                } else {
                  props.onError("Blocked opening non-HTTP(S) image URL");
                }
              }
            }}
          >
            Open ↗
          </button>
          <button type="button" class="settings-close-btn" onClick={handleClose} title="Close (Esc)">
            ×
          </button>
        </div>

        <Show when={drawMode()}>
          <div
            class="lightbox-annotate-bar"
            style="display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:7px 12px;border-bottom:1px solid var(--border);background:var(--surface-elevated);font-size:11.5px;"
          >
            <div style="display:inline-flex;align-items:center;gap:4px;">
              <button
                type="button"
                class={`mini-btn ${tool() === "freehand" ? "active" : ""}`}
                onClick={() => setTool("freehand")}
                title="Freehand draw (D)"
              >
                Freehand (D)
              </button>
              <button
                type="button"
                class={`mini-btn ${tool() === "arrow" ? "active" : ""}`}
                onClick={() => setTool("arrow")}
                title="Arrow pointer (A)"
              >
                Arrow (A)
              </button>
              <button
                type="button"
                class={`mini-btn ${tool() === "text" ? "active" : ""}`}
                onClick={() => setTool("text")}
                title="Text label (T)"
              >
                Text (T)
              </button>
              <button
                type="button"
                class={`mini-btn ${tool() === "erase" ? "active" : ""}`}
                onClick={() => setTool("erase")}
                title="Erase annotations (E)"
              >
                Erase (E)
              </button>
            </div>

            <span style="width:1px;height:16px;background:var(--border-strong);margin:0 2px;" />

            <div style="display:inline-flex;align-items:center;gap:5px;">
              <For each={STROKE_COLORS}>
                {(c) => (
                  <button
                    type="button"
                    title={c.name}
                    aria-label={c.name}
                    onClick={() => setColor(c.hex)}
                    style={`width:18px;height:18px;border-radius:999px;background:${c.hex};cursor:pointer;padding:0;border:${
                      color() === c.hex ? "2px solid var(--accent)" : "1px solid rgba(255,255,255,0.35)"
                    };box-shadow:${color() === c.hex ? "0 0 0 2px rgba(125,211,252,0.3)" : "none"};`}
                  />
                )}
              </For>
            </div>

            <span class="spacer" />

            <div style="display:inline-flex;align-items:center;gap:4px;">
              <button
                type="button"
                class="mini-btn"
                disabled={ops().length === 0}
                onClick={() => setOps((prev) => prev.slice(0, -1))}
                title="Undo last stroke (Ctrl+Z)"
              >
                Undo
              </button>
              <button
                type="button"
                class="mini-btn"
                disabled={ops().length === 0}
                onClick={() => {
                  cancelDrawRaf();
                  activeDraft = null;
                  activeLastDrawnIdx = 0;
                  setOps([]);
                  setTextDraft(null);
                }}
                title="Clear all annotations"
              >
                Clear
              </button>
              <button
                type="button"
                class="mini-btn"
                onClick={downloadAnnotated}
                title="Download annotated PNG"
                style="display:inline-flex;align-items:center;gap:4px;"
              >
                <IconDownload size={11} />
                <span>Download PNG</span>
              </button>
              <Show when={props.onAttachAnnotated}>
                <button
                  type="button"
                  class="mini-btn active"
                  disabled={attachBusy()}
                  onClick={attachAnnotated}
                  title="Attach annotated PNG directly to chat composer"
                >
                  Add to chat
                </button>
              </Show>
            </div>
          </div>
        </Show>

        <div
          class={`lightbox-stage ${scale() > 1 ? "is-zoomed" : "is-fit"}`}
          style={`overflow:hidden;position:relative;display:flex;align-items:center;justify-content:center;user-select:none;touch-action:none;cursor:${
            drawMode() ? "crosshair" : panning() ? "grabbing" : "grab"
          };`}
          onWheel={(e) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
            setScale((s) => clampScale(s * factor));
          }}
          onDblClick={() => {
            if (drawMode()) return;
            if (scale() > 1.05) resetView();
            else setScale(2);
          }}
          onPointerDown={(e) => {
            activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (activePointers.size === 2) {
              const pts = Array.from(activePointers.values());
              pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
              pinchStartScale = scale();
              setPanning(false);
              return;
            }
            if (drawMode()) return;
            setPanning(true);
            const cur = pan();
            panStart = { x: e.clientX, y: e.clientY, px: cur.x, py: cur.y };
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (activePointers.has(e.pointerId)) {
              activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            }
            if (activePointers.size === 2 && pinchStartDist > 0) {
              const pts = Array.from(activePointers.values());
              const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
              setScale(clampScale(pinchStartScale * (dist / pinchStartDist)));
              return;
            }
            if (!panning() || drawMode()) return;
            setPan({
              x: panStart.px + (e.clientX - panStart.x),
              y: panStart.py + (e.clientY - panStart.y),
            });
          }}
          onPointerUp={(e) => {
            activePointers.delete(e.pointerId);
            if (activePointers.size < 2) pinchStartDist = 0;
            if (panning()) {
              setPanning(false);
              try {
                (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
              } catch {}
            }
          }}
          onPointerCancel={(e) => {
            activePointers.delete(e.pointerId);
            pinchStartDist = 0;
            setPanning(false);
          }}
        >
          <div
            style={`position:relative;display:inline-flex;align-items:center;justify-content:center;transform:translate(${pan().x}px, ${pan().y}px) scale(${scale()});transform-origin:center center;`}
          >
            <Show
              when={displayUrl()}
              fallback={
                <div class="tinfo-empty" style="padding:24px;">
                  {safeImageUrl(currentUrl()) ? "Loading image…" : "Unsupported or unsafe image URL."}
                </div>
              }
            >
              {(src) => (
                <img
                  ref={imgRef}
                  class="lightbox-img"
                  crossorigin={imgCrossOrigin()}
                  referrerpolicy="no-referrer"
                  draggable="false"
                  src={src()}
                  alt={props.name}
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    setImgSize({ w: el.naturalWidth || el.width, h: el.naturalHeight || el.height });
                  }}
                  onError={(e) => {
                    if (imgCrossOrigin() !== undefined) {
                      const el = e.currentTarget;
                      const retryUrl = src();
                      setImgCrossOrigin(undefined);
                      el.removeAttribute("crossorigin");
                      el.src = "";
                      queueMicrotask(() => {
                        if (el.isConnected && retryUrl) el.src = retryUrl;
                      });
                    }
                  }}
                />
              )}
            </Show>

            <Show when={imgSize().w > 0 && (drawMode() || ops().length > 0)}>
              <canvas
                ref={canvasRef}
                width={imgSize().w}
                height={imgSize().h}
                style={`position:absolute;inset:0;width:100%;height:100%;pointer-events:${drawMode() ? "auto" : "none"};cursor:${
                  drawMode() ? (tool() === "text" ? "text" : "crosshair") : "default"
                };`}
                onPointerDown={(e) => {
                  if (!drawMode()) return;
                  e.stopPropagation();
                  const pt = canvasPointFromEvent(e);
                  if (!pt) return;
                  const t = tool();
                  if (t === "text") {
                    setTextDraft({ x: pt.x, y: pt.y, leftPct: pt.leftPct, topPct: pt.topPct, value: "" });
                    requestAnimationFrame(() => textInputRef?.focus());
                    return;
                  }
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  const w = strokeWidthForImage();
                  activeLastDrawnIdx = 0;
                  if (t === "freehand") {
                    activeDraft = { kind: "freehand", color: color(), width: w, points: [{ x: pt.x, y: pt.y }] };
                  } else if (t === "erase") {
                    activeDraft = { kind: "erase", width: w * 4, points: [{ x: pt.x, y: pt.y }] };
                  } else if (t === "arrow") {
                    activeDraft = { kind: "arrow", color: color(), width: w, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
                  }
                  scheduleIncrementalDraw();
                }}
                onPointerMove={(e) => {
                  const d = activeDraft;
                  if (!d) return;
                  e.stopPropagation();
                  const pt = canvasPointFromEvent(e);
                  if (!pt) return;
                  if (d.kind === "freehand" || d.kind === "erase") {
                    d.points.push({ x: pt.x, y: pt.y });
                  } else if (d.kind === "arrow") {
                    d.x2 = pt.x;
                    d.y2 = pt.y;
                  }
                  scheduleIncrementalDraw();
                }}
                onPointerUp={(e) => {
                  const d = activeDraft;
                  if (!d) return;
                  e.stopPropagation();
                  cancelDrawRaf();
                  activeDraft = null;
                  activeLastDrawnIdx = 0;
                  try {
                    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
                  } catch {}
                  setOps((prev) => [...prev, d]);
                }}
                onPointerCancel={(e) => {
                  if (!activeDraft) return;
                  e.stopPropagation();
                  cancelDrawRaf();
                  activeDraft = null;
                  activeLastDrawnIdx = 0;
                  try {
                    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
                  } catch {}
                  const c = canvasRef;
                  const sz = imgSize();
                  const ctx = c?.getContext("2d");
                  if (ctx && sz.w > 0 && sz.h > 0) {
                    renderAnnotationOps(ctx, ops(), sz.w, sz.h);
                  }
                }}
              />
            </Show>

            <Show when={textDraft()}>
              {(td) => (
                <div
                  style={`position:absolute;left:${td().leftPct}%;top:${td().topPct}%;transform:translate(-6px, -6px);z-index:10;`}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <input
                    ref={textInputRef}
                    type="text"
                    placeholder="Label…"
                    value={td().value}
                    style={`background:rgba(15,16,18,0.92);color:${color()};border:1.5px solid ${color()};border-radius:6px;padding:3px 7px;font-size:13px;font-weight:600;min-width:120px;outline:none;`}
                    onInput={(e) => {
                      const v = e.currentTarget.value;
                      setTextDraft((prev) => (prev ? { ...prev, value: v } : null));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitTextDraft();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setTextDraft(null);
                      }
                    }}
                    onBlur={commitTextDraft}
                  />
                </div>
              )}
            </Show>
          </div>
        </div>
      </div>
    </div>
  );
}
