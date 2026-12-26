export type TableAlign = "left" | "center" | "right";

export interface MarkdownTableData {
  headers: string[];
  aligns: TableAlign[];
  rows: string[][];
}

/**
 * Strip common inline Markdown syntax so column width measurement and CSV export
 * reflect the visible text rather than raw delimiters/URLs.
 */
export function stripInlineMarkdown(input: string): string {
  if (!input) return "";
  return input
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|[\s(])\*([^\s*][^*]*)\*(?=[\s).,!?:;]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

export interface ComputeColumnWidthsOptions {
  fontSize?: number;
  containerWidth?: number;
  minColWidth?: number;
  maxColWidth?: number;
  horizontalPadding?: number;
}

/**
 * Compute consistent pixel widths for every column so header cells and body cells
 * align vertically inside React Native Flexbox rows.
 *
 * - Estimates each column's natural width from header + body cells (using max and
 *   high-percentile lengths so a single huge paragraph wraps cleanly instead of
 *   stretching the column forever).
 * - If the natural total width is narrower than `containerWidth`, distributes the
 *   remaining space proportionally so the table fills the card cleanly.
 * - If wider than `containerWidth`, preserves comfortable widths for smooth
 *   horizontal scrolling.
 */
export function computeTableColumnWidths(
  headers: string[],
  rows: string[][],
  opts: ComputeColumnWidthsOptions = {},
): number[] {
  const colCount = headers.length;
  if (colCount === 0) return [];

  const fontSize = opts.fontSize ?? 12.5;
  const charW = fontSize * 0.62;
  const headerCharW = fontSize * 0.66;
  const pad = opts.horizontalPadding ?? 22;
  const minW = opts.minColWidth ?? 64;
  const maxW = opts.maxColWidth ?? 230;
  const containerWidth = opts.containerWidth ?? 0;

  const naturalWidths: number[] = [];

  for (let ci = 0; ci < colCount; ci++) {
    const headerPlain = stripInlineMarkdown(headers[ci] ?? "");
    let desired = headerPlain.length * headerCharW + pad;

    const cellWidths: number[] = [];
    for (let ri = 0; ri < rows.length; ri++) {
      const cellPlain = stripInlineMarkdown(rows[ri]?.[ci] ?? "");
      if (!cellPlain) continue;
      cellWidths.push(cellPlain.length * charW + pad);
    }

    if (cellWidths.length > 0) {
      cellWidths.sort((a, b) => a - b);
      const maxCell = cellWidths[cellWidths.length - 1];
      const p85Idx = Math.min(cellWidths.length - 1, Math.floor(cellWidths.length * 0.85));
      const p85Cell = cellWidths[p85Idx];
      // Blend p85 and max so outliers wrap nicely without crushing normal cells
      const targetCell = maxCell <= maxW ? maxCell : Math.max(p85Cell, maxW * 0.88);
      desired = Math.max(desired, targetCell);
    }

    naturalWidths.push(Math.round(Math.max(minW, Math.min(maxW, desired))));
  }

  const totalNatural = naturalWidths.reduce((sum, w) => sum + w, 0);
  if (containerWidth > 0 && totalNatural > 0 && totalNatural < containerWidth) {
    const extra = containerWidth - totalNatural;
    let remaining = extra;
    return naturalWidths.map((w, idx) => {
      if (idx === naturalWidths.length - 1) return Math.round(w + remaining);
      const share = Math.round((w / totalNatural) * extra);
      remaining -= share;
      return w + share;
    });
  }

  return naturalWidths;
}

function escapeMdCell(cell: string): string {
  return (cell ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function formatTableAsMarkdown(
  headers: string[],
  aligns: TableAlign[],
  rows: string[][],
): string {
  if (headers.length === 0) return "";
  const headLine = `| ${headers.map(escapeMdCell).join(" | ")} |`;
  const sepLine = `| ${headers
    .map((_h, i) => {
      const a = aligns[i] ?? "left";
      return a === "center" ? ":---:" : a === "right" ? "---:" : "---";
    })
    .join(" | ")} |`;
  const bodyLines = rows.map(
    (r) => `| ${headers.map((_h, ci) => escapeMdCell(r[ci] ?? "")).join(" | ")} |`,
  );
  return [headLine, sepLine, ...bodyLines].join("\n");
}

function escapeCsvCell(raw: string): string {
  const plain = stripInlineMarkdown(raw ?? "");
  if (/[",\r\n]/.test(plain)) {
    return `"${plain.replace(/"/g, '""')}"`;
  }
  return plain;
}

export function formatTableAsCsv(headers: string[], rows: string[][]): string {
  if (headers.length === 0) return "";
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => headers.map((_h, ci) => escapeCsvCell(r[ci] ?? "")).join(",")),
  ];
  return lines.join("\n");
}

export interface HorizontalSwipeLockController {
  onTouchStart: () => void;
  onTouchEnd: () => void;
  onTouchCancel: () => void;
  onScrollBeginDrag: () => void;
  onScrollEndDrag: () => void;
  onMomentumScrollBegin: () => void;
  onMomentumScrollEnd: () => void;
  setLocked: (locked: boolean) => void;
  isLocked: () => boolean;
  reset: () => void;
}

/**
 * Coordinates gesture locking between nested horizontal ScrollViews (tables, code blocks,
 * diffs, chip strips) and the parent column-switch PanResponder.
 *
 * Key detail on iOS/Android: when a native ScrollView takes over a drag, React Native
 * emits `onTouchCancel` right before/as `onScrollBeginDrag` fires. Instead of dropping
 * the lock immediately on `onTouchCancel`, we keep a short grace window so the parent
 * PanResponder never steals the horizontal scroll mid-gesture.
 */
export function createHorizontalSwipeLock(
  nowFn: () => number = () => Date.now(),
): HorizontalSwipeLockController {
  let touchLockUntil = 0;
  let activeScrollDrags = 0;
  let activeMomentum = 0;
  let scrollSafetyUntil = 0;
  let cooldownUntil = 0;

  const TOUCH_SAFETY_MS = 15_000;
  const SCROLL_SAFETY_MS = 12_000;
  const CANCEL_GRACE_MS = 420;
  const END_COOLDOWN_MS = 360;

  const isLocked = (): boolean => {
    const now = nowFn();
    if (now < touchLockUntil) return true;
    if ((activeScrollDrags > 0 || activeMomentum > 0) && now < scrollSafetyUntil) {
      return true;
    }
    if (now >= scrollSafetyUntil) {
      activeScrollDrags = 0;
      activeMomentum = 0;
    }
    return now < cooldownUntil;
  };

  return {
    onTouchStart: () => {
      touchLockUntil = nowFn() + TOUCH_SAFETY_MS;
    },
    onTouchEnd: () => {
      const now = nowFn();
      touchLockUntil = 0;
      cooldownUntil = Math.max(cooldownUntil, now + 120);
    },
    onTouchCancel: () => {
      // Native ScrollView often cancels JS touch right as scrolling starts — preserve lock!
      const now = nowFn();
      touchLockUntil = 0;
      cooldownUntil = Math.max(cooldownUntil, now + CANCEL_GRACE_MS);
    },
    onScrollBeginDrag: () => {
      const now = nowFn();
      activeScrollDrags += 1;
      scrollSafetyUntil = now + SCROLL_SAFETY_MS;
      touchLockUntil = 0;
    },
    onScrollEndDrag: () => {
      const now = nowFn();
      activeScrollDrags = Math.max(0, activeScrollDrags - 1);
      cooldownUntil = Math.max(cooldownUntil, now + END_COOLDOWN_MS);
    },
    onMomentumScrollBegin: () => {
      const now = nowFn();
      activeMomentum += 1;
      scrollSafetyUntil = now + SCROLL_SAFETY_MS;
    },
    onMomentumScrollEnd: () => {
      const now = nowFn();
      activeMomentum = Math.max(0, activeMomentum - 1);
      cooldownUntil = Math.max(cooldownUntil, now + END_COOLDOWN_MS);
    },
    setLocked: (locked: boolean) => {
      const now = nowFn();
      if (locked) {
        touchLockUntil = now + TOUCH_SAFETY_MS;
      } else {
        touchLockUntil = 0;
        cooldownUntil = Math.max(cooldownUntil, now + 180);
      }
    },
    isLocked,
    reset: () => {
      touchLockUntil = 0;
      activeScrollDrags = 0;
      activeMomentum = 0;
      scrollSafetyUntil = 0;
      cooldownUntil = 0;
    },
  };
}

const sharedHorizontalSwipeLock = createHorizontalSwipeLock();

export function lockHorizontalSwipe(locked: boolean) {
  sharedHorizontalSwipeLock.setLocked(locked);
}

export function isHorizontalSwipeLocked(): boolean {
  return sharedHorizontalSwipeLock.isLocked();
}

/** Shared gesture props for nested horizontal ScrollViews / interactive WebViews to suppress parent column swipe. */
export const HORIZONTAL_SWIPE_LOCK_PROPS = {
  onTouchStart: () => sharedHorizontalSwipeLock.onTouchStart(),
  onTouchEnd: () => sharedHorizontalSwipeLock.onTouchEnd(),
  onTouchCancel: () => sharedHorizontalSwipeLock.onTouchCancel(),
  onScrollBeginDrag: () => sharedHorizontalSwipeLock.onScrollBeginDrag(),
  onScrollEndDrag: () => sharedHorizontalSwipeLock.onScrollEndDrag(),
  onMomentumScrollBegin: () => sharedHorizontalSwipeLock.onMomentumScrollBegin(),
  onMomentumScrollEnd: () => sharedHorizontalSwipeLock.onMomentumScrollEnd(),
} as const;
