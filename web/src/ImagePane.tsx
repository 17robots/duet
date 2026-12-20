import { Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import {
  api,
  downloadAuthorizedAsset,
  fetchAuthorizedBlobUrl,
  getApiTarget,
  isRemoteApiTarget,
  needsAuthorizedFetch,
  resolveAssetUrl,
} from "./api";
import type { ColumnWidthPreset } from "./types";
import {
  isSafeRasterContentType,
  isSvgOrHtmlPath,
  safeExternalOpenUrl,
  safeImageUrl,
} from "./urlSafety";

export interface ImagePaneProps {
  url: string;
  name: string;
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
  onNotify?: (msg: string) => void;
}

const WIDTH_LABELS: Record<ColumnWidthPreset, string> = {
  narrow: "⅓",
  half: "½",
  wide: "⅔",
  full: "1",
};

export function ImagePane(props: ImagePaneProps) {
  const [naturalSize, setNaturalSize] = createSignal<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = createSignal<number | "fit">("fit");
  const [dragging, setDragging] = createSignal(false);
  const validatedImgUrl = createMemo(() => safeImageUrl(props.url));
  const [resolvedImgSrc, setResolvedImgSrc] = createSignal("");
  const [resolvedContentType, setResolvedContentType] = createSignal("");

  let activeRevoke: (() => void) | null = null;
  let activeBlobShared = false;
  const revokeActive = () => {
    if (activeRevoke) {
      activeRevoke();
      activeRevoke = null;
      activeBlobShared = false;
    }
    setResolvedContentType("");
  };
  onCleanup(revokeActive);

  createEffect(
    () => validatedImgUrl(),
    (safe) => {
      revokeActive();
      setNaturalSize(null);
      setZoom("fit");
      if (!safe) {
        setResolvedImgSrc("");
        return;
      }
      const isAlreadyInline = /^(?:blob:|data:)/i.test(safe);
      const isHttp = /^https?:\/\//i.test(safe);
      const activeTarget = getApiTarget();
      const isTargetAsset = !isHttp || Boolean(activeTarget && safe.startsWith(`${activeTarget.url}/`));
      const isSvg = /\.svg(?:[?#]|$)/i.test(safe);
      const needsBlob = !isAlreadyInline && isTargetAsset && (isRemoteApiTarget() || isSvg);
      if (!needsBlob) {
        setResolvedImgSrc(resolveAssetUrl(safe));
        return;
      }
      setResolvedImgSrc("");
      let cancelled = false;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      void fetchAuthorizedBlobUrl(safe, { signal: ctrl?.signal })
        .then((res) => {
          if (cancelled) {
            res.revoke();
            return;
          }
          activeRevoke = res.revoke;
          activeBlobShared = false;
          setResolvedContentType(res.contentType || "");
          setResolvedImgSrc(res.url);
        })
        .catch(() => {
          if (!cancelled) setResolvedImgSrc("");
        });
      return () => {
        cancelled = true;
        ctrl?.abort();
        revokeActive();
      };
    },
  );

  let stageRef: HTMLDivElement | undefined;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragScrollLeft = 0;
  let dragScrollTop = 0;

  const currentScale = () => {
    const z = zoom();
    return z === "fit" ? 1 : z;
  };

  const stepZoom = (delta: number) => {
    const base = zoom() === "fit" ? 1 : (zoom() as number);
    const next = Math.max(0.25, Math.min(4, Math.round((base + delta) * 100) / 100));
    setZoom(next);
  };

  const handleOpenExternal = async () => {
    const url = props.url;
    const downloadName = props.name || "image";
    const unsafeExt = isSvgOrHtmlPath(url) || isSvgOrHtmlPath(props.name);

    if (needsAuthorizedFetch(url)) {
      const cur = resolvedImgSrc();
      const ct = resolvedContentType();
      if (cur && cur.startsWith("blob:") && ct) {
        if (!unsafeExt && isSafeRasterContentType(ct)) {
          const prevRevoke = activeRevoke;
          if (prevRevoke && !activeBlobShared) {
            activeBlobShared = true;
            activeRevoke = () => {
              window.setTimeout(prevRevoke, 60_000);
            };
          }
          window.open(cur, "_blank", "noopener,noreferrer");
        } else {
          try {
            await downloadAuthorizedAsset(url, downloadName);
          } catch (err) {
            props.onNotify?.(err instanceof Error ? err.message : "Could not download image");
          }
        }
        return;
      }
      try {
        const res = await fetchAuthorizedBlobUrl(url);
        if (!unsafeExt && isSafeRasterContentType(res.contentType)) {
          window.open(res.url, "_blank", "noopener,noreferrer");
          window.setTimeout(res.revoke, 60_000);
        } else {
          res.revoke();
          await downloadAuthorizedAsset(url, downloadName);
        }
      } catch (err) {
        props.onNotify?.(err instanceof Error ? err.message : "Could not open image externally");
      }
      return;
    }
    if (url.startsWith("/api/uploads/")) {
      try {
        const res = await api.uploadOpen(url);
        if (!res.ok) {
          props.onNotify?.(res.error || "Could not open image externally");
        }
      } catch (err) {
        props.onNotify?.(err instanceof Error ? err.message : "Could not open image externally");
      }
    } else {
      if (unsafeExt) {
        if (url.startsWith("/api/")) {
          try {
            await downloadAuthorizedAsset(url, downloadName);
          } catch (err) {
            props.onNotify?.(err instanceof Error ? err.message : "Could not download file");
          }
          return;
        }
        props.onNotify?.("Blocked opening SVG/HTML directly in browser tab");
        return;
      }
      const safeUrl = safeExternalOpenUrl(url);
      if (!safeUrl || !/^https?:\/\//i.test(safeUrl)) {
        props.onNotify?.("Blocked opening unsupported image URL");
        return;
      }
      window.open(safeUrl, "_blank", "noopener,noreferrer");
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (zoom() === "fit" || !stageRef) return;
    if (e.button !== 0) return;
    setDragging(true);
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragScrollLeft = stageRef.scrollLeft;
    dragScrollTop = stageRef.scrollTop;
    stageRef.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging() || !stageRef) return;
    stageRef.scrollLeft = dragScrollLeft - (e.clientX - dragStartX);
    stageRef.scrollTop = dragScrollTop - (e.clientY - dragStartY);
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!dragging()) return;
    setDragging(false);
    stageRef?.releasePointerCapture?.(e.pointerId);
  };

  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    stepZoom(e.deltaY < 0 ? 0.25 : -0.25);
  };

  const imgStyle = () => {
    const z = zoom();
    const nat = naturalSize();
    if (z === "fit" || !nat) return undefined;
    return `width:${Math.round(nat.w * z)}px;height:${Math.round(nat.h * z)}px;max-width:none;max-height:none;`;
  };

  return (
    <article
      class={`thread-pane img-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => props.onFocus()}
    >
      <header class="tp-header">
        <div class="tp-header-left">
          <span class="tp-title" title={props.name}>
            {props.name || "Image"}
          </span>
          <Show when={naturalSize()}>
            {(sz) => (
              <span class="tp-tag mono">
                {sz().w}×{sz().h}
              </span>
            )}
          </Show>
        </div>
        <div class="tp-header-right">
          <div class="img-zoom-bar">
            <button
              type="button"
              class={`mini-btn ${zoom() === "fit" ? "active" : ""}`}
              onClick={() => setZoom("fit")}
              title="Fit image to pane"
            >
              Fit
            </button>
            <button
              type="button"
              class={`mini-btn ${zoom() === 1 ? "active" : ""}`}
              onClick={() => setZoom(1)}
              title="100% actual pixels"
            >
              100%
            </button>
            <button
              type="button"
              class="mini-btn"
              onClick={() => stepZoom(-0.25)}
              title="Zoom out"
            >
              −
            </button>
            <span class="img-zoom-pct">
              {zoom() === "fit" ? "Fit" : `${Math.round(currentScale() * 100)}%`}
            </span>
            <button
              type="button"
              class="mini-btn"
              onClick={() => stepZoom(0.25)}
              title="Zoom in"
            >
              +
            </button>
          </div>
          <button
            type="button"
            class="mini-btn"
            title="Open in system image viewer"
            onClick={() => void handleOpenExternal()}
          >
            Open ↗
          </button>
          <Show when={!props.overviewMode}>
            <button
              type="button"
              class="icon-btn"
              title={props.zenFocused ? "Return to strip (Alt+F)" : "Focus pane (Alt+F)"}
              onClick={() => props.onToggleZenFocus()}
            >
              {props.zenFocused ? "⤡" : "⤢"}
            </button>
          </Show>
          <Show when={!props.zenFocused && !props.overviewMode}>
            <button
              type="button"
              class="icon-btn width-btn"
              title="Cycle column width (Alt+R)"
              onClick={() => props.onCycleWidth()}
            >
              {WIDTH_LABELS[props.columnWidth]}
            </button>
            <Show when={props.isStacked}>
              <button
                type="button"
                class="icon-btn"
                title="Expel pane (Alt+E)"
                onClick={() => props.onExpel()}
              >
                ↗
              </button>
            </Show>
            <Show when={props.canConsumeRight}>
              <button
                type="button"
                class="icon-btn"
                title="Stack right column (Alt+C)"
                onClick={() => props.onConsumeRight()}
              >
                ⊞
              </button>
            </Show>
          </Show>
          <button
            type="button"
            class="icon-btn"
            title="Close image pane (Alt+W)"
            onClick={() => props.onClosePane()}
          >
            ×
          </button>
        </div>
      </header>

      <div
        ref={(el) => (stageRef = el)}
        class={`img-pane-stage ${zoom() === "fit" ? "is-fit" : "is-zoomed"} ${dragging() ? "dragging" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        onDblClick={() => setZoom((z) => (z === "fit" ? 1 : "fit"))}
      >
        <Show
          when={validatedImgUrl()}
          fallback={
            <div class="tinfo-empty" style="padding:24px;">
              Unsupported or unsafe image URL.
            </div>
          }
        >
          <Show
            when={resolvedImgSrc()}
            fallback={
              <div class="tinfo-empty" style="padding:24px;">
                Loading image…
              </div>
            }
          >
            {(src) => (
              <img
                src={src()}
                alt={props.name}
                class="img-pane-img"
                referrerpolicy="no-referrer"
                style={imgStyle()}
                draggable={false}
                onLoad={(e) => {
                  const el = e.currentTarget;
                  if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                    setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
                  }
                }}
              />
            )}
          </Show>
        </Show>
      </div>
    </article>
  );
}
