export interface OverviewTileBox {
  key: string;
  ws: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export type OverviewNavDirection =
  | "left"
  | "right"
  | "up"
  | "down"
  | "pageUp"
  | "pageDown"
  | "rowStart"
  | "rowEnd"
  | "next"
  | "prev"
  | "home"
  | "end";

export interface OverviewNavResult {
  key: string;
  preferredX: number | null;
}

interface VisualRow {
  ws: string;
  top: number;
  centerY: number;
  height: number;
  tiles: OverviewTileBox[];
}

function centerX(b: OverviewTileBox): number {
  return (b.left + b.right) * 0.5;
}

function centerY(b: OverviewTileBox): number {
  return (b.top + b.bottom) * 0.5;
}

function horizDistToSpan(x: number, left: number, right: number): number {
  if (x < left) return left - x;
  if (x > right) return x - right;
  return 0;
}

/**
 * Group rendered overview tiles into visual rows (top-to-bottom, left-to-right),
 * never merging tiles from different workspace shelves into the same visual row.
 */
export function groupOverviewVisualRows(boxes: readonly OverviewTileBox[]): OverviewTileBox[][] {
  if (boxes.length === 0) return [];
  const sorted = [...boxes].sort((a, b) => {
    const dy = a.top - b.top;
    if (Math.abs(dy) > 8) return dy;
    return a.left - b.left;
  });

  const rows: VisualRow[] = [];
  for (const box of sorted) {
    const cy = centerY(box);
    const bh = Math.max(1, box.bottom - box.top);
    let matched: VisualRow | null = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      if (r.ws !== box.ws) continue;
      const tol = Math.max(12, Math.min(bh, r.height) * 0.55);
      if (Math.abs(cy - r.centerY) <= tol) {
        matched = r;
        break;
      }
    }
    if (matched) {
      matched.tiles.push(box);
      const n = matched.tiles.length;
      matched.centerY = (matched.centerY * (n - 1) + cy) / n;
      matched.top = Math.min(matched.top, box.top);
      matched.height = Math.max(matched.height, bh);
    } else {
      rows.push({
        ws: box.ws,
        top: box.top,
        centerY: cy,
        height: bh,
        tiles: [box],
      });
    }
  }

  rows.sort((a, b) => a.top - b.top);
  return rows.map((r) => r.tiles.sort((a, b) => a.left - b.left));
}

/**
 * 2D spatial keyboard navigation for the Expanded Overview matrix.
 * - Left / Right (and Prev / Next): step cleanly through visual reading order.
 * - Up / Down: move vertically between visual rows (including wrapped grid lines
 *   within a workspace AND across workspace shelves), choosing the closest horizontal
 *   tile while preserving sticky column memory (`preferredX`) across shorter rows.
 */
export function stepOverviewSelection(
  boxes: readonly OverviewTileBox[],
  currentKey: string,
  direction: OverviewNavDirection,
  preferredX: number | null,
): OverviewNavResult | null {
  const vRows = groupOverviewVisualRows(boxes);
  if (vRows.length === 0) return null;

  const readingOrder: OverviewTileBox[] = [];
  let curRowIdx = -1;
  let curColIdx = -1;
  for (let r = 0; r < vRows.length; r++) {
    const row = vRows[r];
    for (let c = 0; c < row.length; c++) {
      readingOrder.push(row[c]);
      if (row[c].key === currentKey) {
        curRowIdx = r;
        curColIdx = c;
      }
    }
  }

  if (readingOrder.length === 0) return null;

  if (direction === "home") {
    return { key: readingOrder[0].key, preferredX: null };
  }
  if (direction === "end") {
    return { key: readingOrder[readingOrder.length - 1].key, preferredX: null };
  }

  if (curRowIdx < 0) {
    const fallback =
      direction === "left" || direction === "prev" || direction === "up"
        ? readingOrder[readingOrder.length - 1]
        : readingOrder[0];
    return { key: fallback.key, preferredX: null };
  }

  if (direction === "right" || direction === "next") {
    const flatIdx = readingOrder.findIndex((t) => t.key === currentKey);
    const nextIdx = (flatIdx + 1) % readingOrder.length;
    return { key: readingOrder[nextIdx].key, preferredX: null };
  }

  if (direction === "left" || direction === "prev") {
    const flatIdx = readingOrder.findIndex((t) => t.key === currentKey);
    const prevIdx = flatIdx <= 0 ? readingOrder.length - 1 : flatIdx - 1;
    return { key: readingOrder[prevIdx].key, preferredX: null };
  }

  if (direction === "rowStart") {
    return { key: vRows[curRowIdx][0].key, preferredX: null };
  }

  if (direction === "rowEnd") {
    const row = vRows[curRowIdx];
    return { key: row[row.length - 1].key, preferredX: null };
  }

  // Vertical movement ("up" | "down" | "pageUp" | "pageDown")
  const curBox = vRows[curRowIdx][curColIdx];
  const targetX = preferredX ?? centerX(curBox);

  if (vRows.length === 1) {
    return { key: curBox.key, preferredX: targetX };
  }

  const nextRowIdx =
    direction === "down"
      ? (curRowIdx + 1) % vRows.length
      : direction === "up"
        ? (curRowIdx - 1 + vRows.length) % vRows.length
        : direction === "pageDown"
          ? Math.min(vRows.length - 1, curRowIdx + 4)
          : Math.max(0, curRowIdx - 4);
  const targetRow = vRows[nextRowIdx];

  let best = targetRow[0];
  let bestSpanDist = horizDistToSpan(targetX, best.left, best.right);
  let bestCenterDist = Math.abs(centerX(best) - targetX);

  for (let i = 1; i < targetRow.length; i++) {
    const cand = targetRow[i];
    const spanDist = horizDistToSpan(targetX, cand.left, cand.right);
    const cDist = Math.abs(centerX(cand) - targetX);
    if (
      spanDist < bestSpanDist - 0.5 ||
      (Math.abs(spanDist - bestSpanDist) <= 0.5 && cDist < bestCenterDist)
    ) {
      best = cand;
      bestSpanDist = spanDist;
      bestCenterDist = cDist;
    }
  }

  return { key: best.key, preferredX: targetX };
}

export type OverviewEscapeAction = "clear_jump" | "blur_search" | "clear_filters" | "close";

export interface OverviewEscapeState {
  hasJumpRow: boolean;
  inSearch: boolean;
  hasActiveFilters: boolean;
}

/**
 * Staged Escape progression in Expanded Overview:
 * 1. Cancel locked workspace jump row
 * 2. Exit `/` search input back to Normal mode (even when query is empty)
 * 3. Clear active search text or state/kind filters
 * 4. Close Overview
 */
export function resolveOverviewEscapeAction(state: OverviewEscapeState): OverviewEscapeAction {
  if (state.hasJumpRow) return "clear_jump";
  if (state.inSearch) return "blur_search";
  if (state.hasActiveFilters) return "clear_filters";
  return "close";
}
