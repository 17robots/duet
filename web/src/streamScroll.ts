export interface StreamScrollSample {
  now: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  prevScrollTop: number;
  prevScrollHeight: number;
  lastProgrammaticScrollTop: number;
  programmaticScrollUntil: number;
  userScrollIntentUntil: number;
  stickBottom: boolean;
  autoLoadingHistory: boolean;
}

export interface StreamScrollDecision {
  /** Ignore this scroll event completely (fired by our own programmatic pin/spring). */
  ignoreProgrammatic: boolean;
  /** Next value of stickBottom. */
  nextStickBottom: boolean;
  /** Whether to cancel active pin/spring and refresh user scroll-up intent. */
  unstickForUser: boolean;
  /** Whether to re-pin to bottom (passive layout/viewport shift while pinned). */
  repinToBottom: boolean;
  /** Whether to clear the "unread below" badge. */
  clearUnread: boolean;
  /** Updated lastProgrammaticScrollTop (clamped if content shrank). */
  nextLastProgrammaticScrollTop: number;
}

export const STREAM_REATTACH_PX = 24;

export function evaluateStreamScroll(s: StreamScrollSample): StreamScrollDecision {
  const heightShrank = s.prevScrollHeight > 0 && s.scrollHeight < s.prevScrollHeight - 4;
  const nextLastProgrammaticScrollTop = heightShrank
    ? Math.min(s.lastProgrammaticScrollTop, s.scrollTop)
    : s.lastProgrammaticScrollTop;

  const maxScroll = Math.max(0, s.scrollHeight - s.clientHeight);
  const dist = Math.max(0, maxScroll - s.scrollTop);
  const userScrollingUpIntent = s.now < s.userScrollIntentUntil;
  const movedDown = !s.autoLoadingHistory && s.scrollTop > s.prevScrollTop + 1;
  const movedUp = !s.autoLoadingHistory && s.scrollTop < s.prevScrollTop - 1 && dist > 2;
  const scrolledUpPastProgrammatic =
    s.stickBottom &&
    !s.autoLoadingHistory &&
    !movedDown &&
    dist > 2 &&
    !heightShrank &&
    s.scrollTop < nextLastProgrammaticScrollTop - 8;
  const userMovedUp =
    movedUp || scrolledUpPastProgrammatic || (userScrollingUpIntent && !movedDown && dist > 2);

  const inProgrammatic = s.now < s.programmaticScrollUntil && !userMovedUp;

  if (inProgrammatic && s.stickBottom) {
    return {
      ignoreProgrammatic: true,
      nextStickBottom: true,
      unstickForUser: false,
      repinToBottom: false,
      clearUnread: false,
      nextLastProgrammaticScrollTop,
    };
  }

  // Upward user scroll ALWAYS wins — even within the bottom zone (< STREAM_REATTACH_PX)
  // and even while the agent is working, running a followBottom glide, or emitting events.
  if (userMovedUp && !s.autoLoadingHistory) {
    return {
      ignoreProgrammatic: false,
      nextStickBottom: false,
      unstickForUser: true,
      repinToBottom: false,
      clearUnread: false,
      nextLastProgrammaticScrollTop,
    };
  }

  if (dist < STREAM_REATTACH_PX) {
    return {
      ignoreProgrammatic: false,
      nextStickBottom: true,
      unstickForUser: false,
      repinToBottom: false,
      clearUnread: true,
      nextLastProgrammaticScrollTop,
    };
  }

  if (s.stickBottom && !inProgrammatic && !s.autoLoadingHistory) {
    // Passive layout shift (e.g., ActivityWindow or TaskProgressCard height change) while pinned
    return {
      ignoreProgrammatic: false,
      nextStickBottom: true,
      unstickForUser: false,
      repinToBottom: true,
      clearUnread: false,
      nextLastProgrammaticScrollTop,
    };
  }

  return {
    ignoreProgrammatic: false,
    nextStickBottom: s.stickBottom,
    unstickForUser: false,
    repinToBottom: false,
    clearUnread: false,
    nextLastProgrammaticScrollTop,
  };
}

export interface StripArrowScrollCheck {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  defaultPrevented: boolean;
  inEditableOrWidget: boolean;
  hasScrollableInnerAncestor: boolean;
}

/**
 * Left/Right Arrow keys (plain or modified when not already handled by a bound shortcut)
 * should never natively scroll the horizontal `.ws-strip` over to an adjacent chat column
 * (explicit horizontal navigation uses configured keybinds like Alt+H/L, Ctrl+1..9,
 * Shift+Wheel, or touch swipe). Allow arrows inside text inputs, terminals, code editors,
 * ARIA interactive arrow widgets, or (for unmodified arrows) inner horizontally scrollable
 * code/diff blocks that still have room to scroll in that direction.
 */
export function shouldPreventStripArrowScroll(c: StripArrowScrollCheck): boolean {
  if (c.defaultPrevented) return false;
  if (c.key !== "ArrowLeft" && c.key !== "ArrowRight") return false;
  if (c.inEditableOrWidget) return false;
  const hasModifier = c.altKey || c.ctrlKey || c.metaKey || c.shiftKey;
  if (!hasModifier && c.hasScrollableInnerAncestor) return false;
  return true;
}

export function normalizeStripArrowKey(e: Pick<KeyboardEvent, "key" | "code">): "ArrowLeft" | "ArrowRight" | null {
  if (e.key === "ArrowLeft" || e.key === "Left" || e.code === "ArrowLeft") return "ArrowLeft";
  if (e.key === "ArrowRight" || e.key === "Right" || e.code === "ArrowRight") return "ArrowRight";
  return null;
}

const NON_ARROW_INPUT_TYPES = new Set(["checkbox", "button", "submit", "reset", "file", "image"]);

export function isStripArrowEventInEditableOrWidget(target: EventTarget | null): boolean {
  const el = target instanceof Element ? (target as HTMLElement) : null;
  if (!el) return false;
  if (
    el.closest(
      "textarea, select, [contenteditable=''], [contenteditable='true'], .xterm, .xterm-screen, .cm-editor, .monaco-editor, .cu-pane",
    )
  ) {
    return true;
  }
  const input = el.closest("input") as HTMLInputElement | null;
  if (input && !NON_ARROW_INPUT_TYPES.has((input.type || "text").toLowerCase())) {
    return true;
  }
  if (
    el.closest(
      '[role="slider"], [role="menu"], [role="menubar"], [role="radiogroup"], [role="listbox"], [role="tree"], [role="grid"], [data-arrow-nav="true"]',
    )
  ) {
    return true;
  }
  return false;
}

export function hasInnerHorizontalScrollRoom(
  target: EventTarget | null,
  stripEl: HTMLElement | null,
  direction: "ArrowLeft" | "ArrowRight",
): boolean {
  let cur: HTMLElement | null =
    target instanceof HTMLElement
      ? target
      : target instanceof Element
        ? target.parentElement
        : null;
  while (cur && cur !== stripEl && cur !== document.body && cur !== document.documentElement) {
    if (cur.classList.contains("ws-strip") || cur.classList.contains("ws-strip-warm")) {
      return false;
    }
    if (cur.scrollWidth > cur.clientWidth + 1) {
      const ox = getComputedStyle(cur).overflowX;
      if (ox === "auto" || ox === "scroll") {
        if (direction === "ArrowRight" && cur.scrollLeft + cur.clientWidth < cur.scrollWidth - 1) {
          return true;
        }
        if (direction === "ArrowLeft" && cur.scrollLeft > 1) {
          return true;
        }
      }
    }
    cur = cur.parentElement;
  }
  return false;
}
