export type PointerDragSpec =
  | { kind: "ov-col"; colId: string; runId?: string; fromWs: string; label?: string; source?: "overview" | "sidebar" }
  | { kind: "ov-ws"; fromWs: string; label?: string; source?: "overview" | "sidebar" }
  | { kind: "strip-col"; colId: string; fromWs: string; label?: string; immediate?: boolean };

export interface PointerDragGhostState {
  kind: "ov-col" | "ov-ws" | "strip-col";
  label: string;
  fromWs: string;
  targetLabel: string;
  x: number;
  y: number;
}

export interface DesktopPointerDragDeps {
  homeWs: string;
  columnDragLabel: (colId: string, ws: string) => string;
  getSidebarScrollEl: () => HTMLElement | undefined;
  getOverviewScrollEl: () => HTMLElement | undefined;
  openVtabsHoverPeek: () => void;
  setVtabsHoverPeek: (open: boolean) => void;
  setPointerDrag: (
    next:
      | PointerDragGhostState
      | null
      | ((cur: PointerDragGhostState | null) => PointerDragGhostState | null),
  ) => void;
  setDragging: (next: { colId: string; fromWs: string } | null) => void;
  setDraggingWs: (next: string | null) => void;
  setDropTargetWs: (next: string) => void;
  setDropTargetCol: (next: string) => void;
  setDropWsTarget: (next: { ws: string; pos: "before" | "after" } | null) => void;
  setStripDragColId: (next: string | null) => void;
  setStripDropTargetId: (next: string | null) => void;
  dropColumnInto: (
    targetWs: string,
    beforeColId: string | undefined,
    payload: { colId: string; fromWs: string },
    keepFocus?: boolean,
  ) => void;
  moveRunToWorkspaceAction: (runId: string, colId: string, fromWs: string, targetWs: string) => void;
  moveWorkspaceTo: (fromWs: string, targetWs: string, pos: "before" | "after") => void;
  reorderColumnByDrop: (fromColId: string, toColId: string, ws: string) => void;
}

// Unified Pointer-Event Drag-and-Drop (100% reliable on Linux Wayland + WebKitGTK where HTML5 DnD fails)
export function createDesktopPointerDrag(deps: DesktopPointerDragDeps) {
  return (e: PointerEvent, spec: PointerDragSpec) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const threshold = spec.kind === "ov-ws" || (spec.kind === "strip-col" && spec.immediate) ? 4 : 6;
    let activated = false;
    let finished = false;
    let autoScrollRaf: number | null = null;
    let lastClientX = startX;
    let lastClientY = startY;

    const label =
      spec.label ||
      (spec.kind === "ov-col" || spec.kind === "strip-col"
        ? spec.colId
          ? deps.columnDragLabel(spec.colId, spec.fromWs)
          : "Thread"
        : spec.fromWs === deps.homeWs
          ? "Home"
          : `/${spec.fromWs}`);

    const findEl = (els: Element[], attr: string): Element | null => {
      for (const el of els) {
        const hit = el.closest?.(`[${attr}]`);
        if (hit) return hit;
      }
      return null;
    };

    const clearAllDragIndicators = () => {
      deps.setPointerDrag(null);
      deps.setDragging(null);
      deps.setDraggingWs(null);
      deps.setDropTargetWs("");
      deps.setDropTargetCol("");
      deps.setDropWsTarget(null);
      deps.setStripDragColId(null);
      deps.setStripDropTargetId(null);
      document.body.classList.remove("is-pointer-dragging");
    };

    const evaluateHit = (cx: number, cy: number) => {
      const els = document.elementsFromPoint(cx, cy);
      let targetLabel = "";

      if (spec.kind === "ov-col") {
        const colEl = findEl(els, "data-nav-drop-col") || findEl(els, "data-ov-drop-col");
        const wsEl =
          findEl(els, "data-nav-drop-ws") ||
          findEl(els, "data-ov-drop-ws") ||
          findEl(els, "data-vtabs-drop-ws");
        const colId =
          colEl?.getAttribute("data-nav-drop-col") || colEl?.getAttribute("data-ov-drop-col") || "";
        const colWs =
          colEl?.getAttribute("data-nav-drop-col-ws") ||
          colEl?.getAttribute("data-ov-drop-col-ws") ||
          "";
        const wsName =
          colWs ||
          wsEl?.getAttribute("data-nav-drop-ws") ||
          wsEl?.getAttribute("data-ov-drop-ws") ||
          wsEl?.getAttribute("data-vtabs-drop-ws") ||
          "";
        const validCol = spec.colId && colId && colId !== spec.colId ? colId : "";
        deps.setDropTargetWs(wsName);
        deps.setDropTargetCol(validCol);
        if (wsName && wsName !== spec.fromWs) {
          targetLabel = wsName === deps.homeWs ? "→ Home" : `→ /${wsName}`;
        } else if (validCol) {
          targetLabel = "Reorder";
        }
        return { wsName, validCol, targetLabel };
      }

      if (spec.kind === "ov-ws") {
        const wsEl =
          findEl(els, "data-nav-drop-ws") ||
          findEl(els, "data-ov-drop-ws") ||
          findEl(els, "data-vtabs-drop-ws");
        const wsName =
          wsEl?.getAttribute("data-nav-drop-ws") ||
          wsEl?.getAttribute("data-ov-drop-ws") ||
          wsEl?.getAttribute("data-vtabs-drop-ws") ||
          "";
        if (wsEl && wsName && wsName !== spec.fromWs) {
          const rect = wsEl.getBoundingClientRect();
          const pos: "before" | "after" =
            wsName === deps.homeWs ? "after" : cy < rect.top + rect.height / 2 ? "before" : "after";
          deps.setDropWsTarget({ ws: wsName, pos });
          targetLabel = `${pos === "before" ? "Above" : "Below"} ${wsName === deps.homeWs ? "Home" : `/${wsName}`}`;
          return { wsName, pos, targetLabel };
        }
        deps.setDropWsTarget(null);
        return { wsName: "", pos: "after" as const, targetLabel };
      }

      // strip-col
      if (cx <= 140 || findEl(els, "data-nav-drop-ws") || findEl(els, "data-vtabs-drop-ws")) {
        deps.openVtabsHoverPeek();
      }
      const vtabEl = findEl(els, "data-nav-drop-ws") || findEl(els, "data-vtabs-drop-ws");
      const vtabWs =
        vtabEl?.getAttribute("data-nav-drop-ws") || vtabEl?.getAttribute("data-vtabs-drop-ws") || "";
      if (vtabWs && vtabWs !== spec.fromWs) {
        deps.setDropTargetWs(vtabWs);
        deps.setStripDropTargetId(null);
        targetLabel = vtabWs === deps.homeWs ? "→ Home" : `→ /${vtabWs}`;
        return { vtabWs, stripCol: "", targetLabel };
      }
      deps.setDropTargetWs("");
      const colEl = findEl(els, "data-strip-drop-col");
      const stripCol = colEl?.getAttribute("data-strip-drop-col") || "";
      const stripWs = colEl?.getAttribute("data-strip-drop-ws") || "";
      if (stripCol && stripCol !== spec.colId && stripWs === spec.fromWs) {
        deps.setStripDropTargetId(stripCol);
        targetLabel = "Reorder";
        return { vtabWs: "", stripCol, targetLabel };
      }
      deps.setStripDropTargetId(null);
      return { vtabWs: "", stripCol: "", targetLabel };
    };

    const tickAutoScroll = () => {
      if (finished || !activated) return;
      const scrollEl =
        spec.kind === "ov-col" || spec.kind === "ov-ws"
          ? spec.source === "sidebar"
            ? deps.getSidebarScrollEl()
            : deps.getOverviewScrollEl()
          : undefined;
      if (scrollEl) {
        const rect = scrollEl.getBoundingClientRect();
        const edge = 56;
        let dy = 0;
        if (lastClientY < rect.top + edge) {
          dy = -Math.max(4, Math.round(((rect.top + edge - lastClientY) / edge) * 14));
        } else if (lastClientY > rect.bottom - edge) {
          dy = Math.max(4, Math.round(((lastClientY - (rect.bottom - edge)) / edge) * 14));
        }
        if (dy !== 0) {
          scrollEl.scrollTop += dy;
          const res = evaluateHit(lastClientX, lastClientY);
          deps.setPointerDrag((cur) => (cur ? { ...cur, targetLabel: res.targetLabel } : cur));
        }
      }
      autoScrollRaf = requestAnimationFrame(tickAutoScroll);
    };

    const onMove = (ev: PointerEvent) => {
      if (finished) return;
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      if (!activated) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < threshold) return;
        activated = true;
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("is-pointer-dragging");
        if (spec.kind === "ov-col") {
          deps.setDragging({ colId: spec.colId || spec.runId || "", fromWs: spec.fromWs });
        } else if (spec.kind === "ov-ws") {
          deps.setDraggingWs(spec.fromWs);
        } else if (spec.kind === "strip-col") {
          deps.setStripDragColId(spec.colId);
        }
        autoScrollRaf = requestAnimationFrame(tickAutoScroll);
      }
      ev.preventDefault();
      const hit = evaluateHit(ev.clientX, ev.clientY);
      deps.setPointerDrag({
        kind: spec.kind,
        label,
        fromWs: spec.fromWs,
        targetLabel: hit.targetLabel,
        x: ev.clientX,
        y: ev.clientY,
      });
    };

    const cleanup = (commit: boolean, cx: number, cy: number) => {
      if (finished) return;
      finished = true;
      if (autoScrollRaf !== null) cancelAnimationFrame(autoScrollRaf);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("keydown", onKey, true);

      if (!activated) return;

      // Suppress the synthetic trailing click event after releasing a drag
      const swallowClick = (ce: MouseEvent) => {
        ce.preventDefault();
        ce.stopPropagation();
      };
      window.addEventListener("click", swallowClick, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallowClick, true), 250);

      const finalHit = commit ? evaluateHit(cx, cy) : null;
      clearAllDragIndicators();
      if (spec.kind === "strip-col") {
        deps.setVtabsHoverPeek(false);
      }
      if (!commit || !finalHit) return;

      if (spec.kind === "ov-col") {
        const h = finalHit as { wsName: string; validCol: string };
        if (h.wsName) {
          if (spec.colId) {
            deps.dropColumnInto(
              h.wsName,
              h.validCol || undefined,
              { colId: spec.colId, fromWs: spec.fromWs },
              spec.source !== "sidebar",
            );
          } else if (spec.runId && h.wsName !== spec.fromWs) {
            deps.moveRunToWorkspaceAction(spec.runId, "", spec.fromWs, h.wsName);
          }
        }
      } else if (spec.kind === "ov-ws") {
        const h = finalHit as { wsName: string; pos: "before" | "after" };
        if (h.wsName && h.wsName !== spec.fromWs) {
          deps.moveWorkspaceTo(spec.fromWs, h.wsName, h.pos);
        }
      } else if (spec.kind === "strip-col") {
        const h = finalHit as { vtabWs: string; stripCol: string };
        if (h.vtabWs && h.vtabWs !== spec.fromWs) {
          deps.dropColumnInto(h.vtabWs, undefined, { colId: spec.colId, fromWs: spec.fromWs }, false);
        } else if (h.stripCol && h.stripCol !== spec.colId) {
          deps.reorderColumnByDrop(spec.colId, h.stripCol, spec.fromWs);
        }
      }
    };

    const onUp = (ev: PointerEvent) => cleanup(true, ev.clientX, ev.clientY);
    const onCancel = () => cleanup(false, lastClientX, lastClientY);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        cleanup(false, lastClientX, lastClientY);
      }
    };

    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("keydown", onKey, true);
  };
}
