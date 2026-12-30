import { Show, createEffect, createSignal, onCleanup } from "solid-js";
import { Portal } from "@solidjs/web";
import { api } from "./api";
import { attachModalFocusTrap } from "./modalFocus";

export type AnnotTool = "arrow" | "box" | "pen" | "callout";

interface AnnotShape {
  tool: AnnotTool;
  color: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  points?: Array<{ x: number; y: number }>;
  num?: number;
}

const ANNOT_COLORS = ["#ef4444", "#f59e0b", "#38bdf8", "#22c55e", "#ffffff"] as const;

export interface ImageAnnotatorModalProps {
  imageUrl: string;
  imageName: string;
  onSave: (uploaded: { name: string; path: string; url: string }) => void;
  onClose: () => void;
}

function drawShape(ctx: CanvasRenderingContext2D, s: AnnotShape, scale: number) {
  const lw = Math.max(2.5, 3.2 * scale);
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = lw;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (s.tool === "box") {
    const x = Math.min(s.x1, s.x2);
    const y = Math.min(s.y1, s.y2);
    const w = Math.abs(s.x2 - s.x1);
    const h = Math.abs(s.y2 - s.y1);
    ctx.strokeRect(x, y, w, h);
    ctx.globalAlpha = 0.12;
    ctx.fillRect(x, y, w, h);
  } else if (s.tool === "arrow") {
    ctx.beginPath();
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
    ctx.stroke();
    const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
    const head = Math.max(12, 14 * scale);
    ctx.beginPath();
    ctx.moveTo(s.x2, s.y2);
    ctx.lineTo(
      s.x2 - head * Math.cos(angle - Math.PI / 6),
      s.y2 - head * Math.sin(angle - Math.PI / 6),
    );
    ctx.lineTo(
      s.x2 - head * Math.cos(angle + Math.PI / 6),
      s.y2 - head * Math.sin(angle + Math.PI / 6),
    );
    ctx.closePath();
    ctx.fill();
  } else if (s.tool === "pen" && s.points && s.points.length > 1) {
    ctx.beginPath();
    ctx.moveTo(s.points[0].x, s.points[0].y);
    for (let i = 1; i < s.points.length; i++) {
      ctx.lineTo(s.points[i].x, s.points[i].y);
    }
    ctx.stroke();
  } else if (s.tool === "callout") {
    const r = Math.max(14, 15 * scale);
    ctx.beginPath();
    ctx.arc(s.x1, s.y1, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = Math.max(2, 2 * scale);
    ctx.strokeStyle = "#0b0d12";
    ctx.stroke();
    ctx.fillStyle = s.color === "#ffffff" ? "#0b0d12" : "#ffffff";
    ctx.font = `700 ${Math.round(r * 1.1)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(s.num ?? 1), s.x1, s.y1 + 0.5);
  }
  ctx.restore();
}

export function ImageAnnotatorModal(props: ImageAnnotatorModalProps) {
  const [tool, setTool] = createSignal<AnnotTool>("arrow");
  const [color, setColor] = createSignal<string>(ANNOT_COLORS[0]);
  const [shapes, setShapes] = createSignal<AnnotShape[]>([]);
  const [draftShape, setDraftShape] = createSignal<AnnotShape | null>(null);
  const [loadedImg, setLoadedImg] = createSignal<HTMLImageElement | null>(null);
  const [saving, setSaving] = createSignal(false);
  const [errMsg, setErrMsg] = createSignal("");

  let canvasRef: HTMLCanvasElement | undefined;
  let dialogRef: HTMLDivElement | undefined;
  let drawing = false;

  createEffect(
    () => props.imageUrl,
    (url) => {
      setErrMsg("");
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => setLoadedImg(img);
      img.onerror = () => setErrMsg("Could not load image for annotation");
      img.src = url;
    },
  );

  const repaint = () => {
    const canvas = canvasRef;
    const img = loadedImg();
    if (!canvas || !img) return;
    const w = img.naturalWidth || img.width || 800;
    const h = img.naturalHeight || img.height || 600;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const scale = Math.max(1, Math.min(w, h) / 720);
    for (const s of shapes()) drawShape(ctx, s, scale);
    const cur = draftShape();
    if (cur) drawShape(ctx, cur, scale);
  };

  createEffect(
    () => [loadedImg(), shapes(), draftShape()] as const,
    () => repaint(),
  );

  createEffect(
    () => true,
    () => {
      const cleanupTrap = attachModalFocusTrap(dialogRef);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
          e.preventDefault();
          setShapes((prev) => prev.slice(0, -1));
        }
      };
      window.addEventListener("keydown", onKey, true);
      onCleanup(() => {
        window.removeEventListener("keydown", onKey, true);
        cleanupTrap();
      });
    },
  );

  const toCanvasPoint = (e: PointerEvent) => {
    const canvas = canvasRef;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / Math.max(1, rect.width);
    const sy = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * sx,
      y: (e.clientY - rect.top) * sy,
    };
  };

  const handleSave = async () => {
    const canvas = canvasRef;
    if (!canvas || saving()) return;
    setSaving(true);
    setErrMsg("");
    try {
      repaint();
      const dataUrl = canvas.toDataURL("image/png");
      const baseName = (props.imageName || "screenshot.png").replace(/\.[^.]+$/, "");
      const res = await api.uploadFile(`${baseName}-annotated.png`, dataUrl);
      props.onSave({ name: res.name || `${baseName}-annotated.png`, path: res.path, url: res.url });
      props.onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed saving annotated image");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Portal mount={document.body}>
      <div
        class="annot-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div
          ref={(el) => (dialogRef = el)}
          class="annot-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="Annotate screenshot"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div class="annot-toolbar">
            <span class="annot-title">Annotate · {props.imageName}</span>
            <div class="annot-tools">
              {(["arrow", "box", "pen", "callout"] as const).map((t) => (
                <button
                  type="button"
                  class={`annot-btn ${tool() === t ? "active" : ""}`}
                  onClick={() => setTool(t)}
                >
                  {t === "arrow" ? "↗ Arrow" : t === "box" ? "▢ Box" : t === "pen" ? "✎ Pen" : "① Callout"}
                </button>
              ))}
            </div>
            <div class="annot-colors">
              {ANNOT_COLORS.map((c) => (
                <button
                  type="button"
                  class={`annot-swatch ${color() === c ? "active" : ""}`}
                  style={{ background: c }}
                  aria-label={`Color ${c}`}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
            <span class="spacer" />
            <button
              type="button"
              class="annot-btn"
              disabled={shapes().length === 0}
              onClick={() => setShapes((prev) => prev.slice(0, -1))}
              title="Undo (Ctrl+Z)"
            >
              Undo
            </button>
            <button
              type="button"
              class="annot-btn"
              disabled={shapes().length === 0}
              onClick={() => setShapes([])}
            >
              Clear
            </button>
            <button type="button" class="annot-btn" onClick={props.onClose}>
              Cancel
            </button>
            <button
              type="button"
              class="annot-btn primary"
              disabled={saving() || !loadedImg()}
              onClick={() => void handleSave()}
            >
              {saving() ? "Saving…" : "Save"}
            </button>
          </div>
          <Show when={errMsg()}>
            <div class="annot-err">{errMsg()}</div>
          </Show>
          <div class="annot-stage">
            <canvas
              ref={(el) => (canvasRef = el)}
              class="annot-canvas"
              onPointerDown={(e) => {
                if (!loadedImg()) return;
                const pt = toCanvasPoint(e);
                if (tool() === "callout") {
                  const nextNum = shapes().filter((s) => s.tool === "callout").length + 1;
                  setShapes((prev) => [
                    ...prev,
                    { tool: "callout", color: color(), x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, num: nextNum },
                  ]);
                  return;
                }
                drawing = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                setDraftShape({
                  tool: tool(),
                  color: color(),
                  x1: pt.x,
                  y1: pt.y,
                  x2: pt.x,
                  y2: pt.y,
                  points: tool() === "pen" ? [pt] : undefined,
                });
              }}
              onPointerMove={(e) => {
                if (!drawing) return;
                const pt = toCanvasPoint(e);
                setDraftShape((cur) => {
                  if (!cur) return cur;
                  if (cur.tool === "pen") {
                    return { ...cur, x2: pt.x, y2: pt.y, points: [...(cur.points ?? []), pt] };
                  }
                  return { ...cur, x2: pt.x, y2: pt.y };
                });
              }}
              onPointerUp={(e) => {
                if (!drawing) return;
                drawing = false;
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {}
                const cur = draftShape();
                setDraftShape(null);
                if (cur) {
                  const dist = Math.hypot(cur.x2 - cur.x1, cur.y2 - cur.y1);
                  if (dist >= 4 || (cur.points && cur.points.length > 2)) {
                    setShapes((prev) => [...prev, cur]);
                  }
                }
              }}
            />
          </div>
        </div>
      </div>
    </Portal>
  );
}
