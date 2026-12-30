import type { KanbanCard } from "./homeKanban";
import type { DiffFileChunk } from "./PrShared";

export interface VirtualOffsets {
  /** Length = count + 1; offsets[i] = top px of item i (including prior gaps). */
  offsets: Float64Array;
  /** Total height in px of all items plus inter-item gaps. */
  totalHeight: number;
  count: number;
  gap: number;
}

export interface VirtualRange {
  startIdx: number;
  /** Exclusive upper bound. */
  endIdx: number;
  topPad: number;
  bottomPad: number;
  totalHeight: number;
  virtualized: boolean;
}

export interface VirtualRangeOptions {
  scrollTop: number;
  viewportH: number;
  overscanPx?: number;
  overscanItems?: number;
  /** Below or equal to this item count, render all items without spacers. */
  threshold?: number;
}

/**
 * Build prefix-sum offsets for a list of variable-height items separated by `gap` px.
 * `offsets[i]` is the top of item `i`; `offsets[i + 1]` is the top of item `i + 1`
 * (or `totalHeight` for `i === count - 1`).
 */
export function buildVirtualOffsets(heights: readonly number[], gap = 0): VirtualOffsets {
  const count = heights.length;
  const g = Math.max(0, gap);
  const offsets = new Float64Array(count + 1);
  let acc = 0;
  for (let i = 0; i < count; i++) {
    offsets[i] = acc;
    const h = Number.isFinite(heights[i]) && heights[i] > 1 ? heights[i] : 1;
    acc += h + (i < count - 1 ? g : 0);
  }
  offsets[count] = acc;
  return {
    offsets,
    totalHeight: acc,
    count,
    gap: g,
  };
}

/** Lower-bound binary search: first index `i` in [0, count) where `offsets[i + 1] > target`. */
function findFirstVisibleIndex(offsets: Float64Array, count: number, target: number): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid + 1] <= target) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(lo, Math.max(0, count - 1));
}

/** Upper-bound binary search: first index `i` in [0, count] where `offsets[i] >= target`. */
function findEndVisibleIndex(offsets: Float64Array, count: number, target: number): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Compute the visible slice `[startIdx, endIdx)` and spacer heights for a flex-column
 * container with CSS `gap = layout.gap`.
 *
 * Spacer heights account for the single inter-item `gap` that CSS flex inserts between
 * a rendered spacer element and the adjacent real item so total scrollHeight stays exact.
 */
export function computeVirtualRange(
  layout: VirtualOffsets,
  opts: VirtualRangeOptions,
): VirtualRange {
  const { count, offsets, totalHeight, gap } = layout;
  if (count === 0) {
    return {
      startIdx: 0,
      endIdx: 0,
      topPad: 0,
      bottomPad: 0,
      totalHeight: 0,
      virtualized: false,
    };
  }
  const threshold = Math.max(0, opts.threshold ?? 0);
  if (count <= threshold) {
    return {
      startIdx: 0,
      endIdx: count,
      topPad: 0,
      bottomPad: 0,
      totalHeight,
      virtualized: false,
    };
  }

  const top = Math.max(0, Number.isFinite(opts.scrollTop) ? opts.scrollTop : 0);
  const vh = Math.max(200, Number.isFinite(opts.viewportH) ? opts.viewportH : 600);
  const overscanPx = Math.max(0, opts.overscanPx ?? 0);
  const overscanItems = Math.max(0, opts.overscanItems ?? 0);

  const winStart = Math.max(0, top - overscanPx);
  const winEnd = top + vh + overscanPx;

  const rawStart = findFirstVisibleIndex(offsets, count, winStart);
  const rawEnd = findEndVisibleIndex(offsets, count, winEnd);

  const startIdx = Math.max(0, rawStart - overscanItems);
  const endIdx = Math.min(count, Math.max(startIdx + 1, rawEnd + overscanItems));

  const topPad = startIdx > 0 ? Math.max(0, Math.round(offsets[startIdx] - gap)) : 0;
  const bottomPad = endIdx < count ? Math.max(0, Math.round(totalHeight - offsets[endIdx])) : 0;

  return {
    startIdx,
    endIdx,
    topPad,
    bottomPad,
    totalHeight,
    virtualized: true,
  };
}

/**
 * Compute target `scrollTop` to bring `index` into view, or `null` when already visible
 * (for `align === "nearest"`).
 */
export function computeScrollTopForIndex(
  layout: VirtualOffsets,
  index: number,
  currentScrollTop: number,
  viewportH: number,
  align: "nearest" | "start" = "nearest",
  padding = 8,
): number | null {
  if (index < 0 || index >= layout.count) return null;
  const itemTop = layout.offsets[index];
  const itemBottom =
    layout.offsets[index + 1] - (index < layout.count - 1 ? layout.gap : 0);
  const vh = Math.max(120, viewportH);
  const cur = Math.max(0, currentScrollTop);

  if (align === "start") {
    return Math.max(0, Math.round(itemTop - padding));
  }

  if (itemTop >= cur && itemBottom <= cur + vh) {
    return null;
  }
  if (itemTop < cur) {
    return Math.max(0, Math.round(itemTop - padding));
  }
  return Math.max(0, Math.round(itemBottom - vh + padding));
}

/**
 * Pure vertical height estimator for a Home Kanban card (px, excluding column flex gap).
 */
export function estimateKanbanCardHeight(
  card: Pick<KanbanCard, "kind" | "status" | "isSnoozed" | "liveActivity" | "snippet" | "subItems">,
  compact: boolean,
  subsExpanded: boolean,
): number {
  let h = compact ? 58 : 74;
  if (card.liveActivity || card.snippet) {
    h += compact ? 28 : 38;
  }
  const subCount = card.subItems.length;
  if (subCount > 0) {
    const shown = subsExpanded ? subCount : Math.min(subCount, 3);
    h += 10 + shown * 24 + (subCount > 3 ? 22 : 0);
  }
  const isApproval = (card.status || "").toLowerCase() === "waiting_approval";
  if (card.kind === "draft" || isApproval || card.isSnoozed) {
    h += 28;
  }
  return h;
}

export interface DiffFileCardHeightOptions {
  collapsed: boolean;
  showAutoCollapsedNotice: boolean;
  hasFileComment: boolean;
  viewportH: number;
  rowPx?: number;
  innerWindowThreshold?: number;
  wrapLines?: boolean;
  wrapInitialLimit?: number;
}

/**
 * Pure vertical height estimator for a DiffPane `.pr-file-card` including its `6px 8px`
 * vertical margins (`12px`).
 */
export function estimateDiffFileCardHeight(
  chunk: Pick<DiffFileChunk, "lineCount">,
  opts: DiffFileCardHeightOptions,
): number {
  // Header (~38px) + borders (2px) + top/bottom margin (12px)
  let h = 52;
  if (opts.hasFileComment) h += 42;
  if (opts.collapsed) {
    if (opts.showAutoCollapsedNotice) h += 42;
    return h;
  }
  const rowPx = opts.rowPx ?? 20;
  const innerThreshold = opts.innerWindowThreshold ?? 80;
  const lines = Math.max(1, chunk.lineCount);
  if (opts.wrapLines) {
    const limit = opts.wrapInitialLimit ?? 150;
    const shown = Math.min(lines, limit);
    return h + shown * (rowPx + 4) + (lines > limit ? 44 : 12);
  }
  const rawBodyH = lines * rowPx + 12;
  if (lines > innerThreshold) {
    const maxInnerH = Math.max(240, Math.round(Math.max(360, opts.viewportH) * 0.7));
    return h + Math.min(rawBodyH, maxInnerH);
  }
  return h + rawBodyH;
}
