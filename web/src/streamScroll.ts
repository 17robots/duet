export interface StreamScrollSample {
  now: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  prevScrollTop: number;
  prevScrollHeight: number;
  prevClientHeight?: number;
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
  const prevClientHeight = s.prevClientHeight && s.prevClientHeight > 0 ? s.prevClientHeight : s.clientHeight;
  const heightShrank = s.prevScrollHeight > 0 && s.scrollHeight < s.prevScrollHeight - 4;
  const clientHeightGrew = prevClientHeight > 0 && s.clientHeight > prevClientHeight + 1;
  const prevMaxScroll = s.prevScrollHeight > 0 ? Math.max(0, s.prevScrollHeight - prevClientHeight) : 0;
  const maxScroll = Math.max(0, s.scrollHeight - s.clientHeight);
  const maxScrollShrank = s.prevScrollHeight > 0 && maxScroll < prevMaxScroll - 2;
  // Layout changes that shrink scrollHeight (e.g. oldest turn trimmed off top, turn collapsed)
  // or grow clientHeight (e.g. multi-line composer clearing on send) cause the browser to clamp
  // scrollTop downward by up to clampDelta even when the user never scrolled upward.
  const clampDelta =
    (s.prevScrollHeight > 0 ? Math.max(0, s.prevScrollHeight - s.scrollHeight) : 0) +
    (prevClientHeight > 0 ? Math.max(0, s.clientHeight - prevClientHeight) : 0);

  const nextLastProgrammaticScrollTop =
    heightShrank || clientHeightGrew || maxScrollShrank
      ? Math.min(s.lastProgrammaticScrollTop, s.scrollTop)
      : s.lastProgrammaticScrollTop;

  const dist = Math.max(0, maxScroll - s.scrollTop);
  const userScrollingUpIntent = s.now < s.userScrollIntentUntil;
  const movedDown = !s.autoLoadingHistory && s.scrollTop > s.prevScrollTop + 1;
  // When height shrinks while pinned (e.g. oldest turn trimmed from top or old turn collapsed)
  // and a new turn grows slightly before the async scroll event fires, the browser's clamp
  // reduces scrollTop by ~clampDelta + growth without any user upward scroll.
  const shrinkClampGrace =
    s.stickBottom &&
    (heightShrank || maxScrollShrank) &&
    !userScrollingUpIntent &&
    (dist <= 160 || s.now < s.programmaticScrollUntil);
  const movedUpThreshold = clampDelta > 0 ? clampDelta + 2 : 1;
  const movedUp =
    !s.autoLoadingHistory &&
    !shrinkClampGrace &&
    s.scrollTop < s.prevScrollTop - movedUpThreshold &&
    dist > 2;
  const scrolledUpPastProgrammatic =
    s.stickBottom &&
    !s.autoLoadingHistory &&
    !movedDown &&
    dist > 2 &&
    !heightShrank &&
    !clientHeightGrew &&
    !maxScrollShrank &&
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
  /**
   * True when focus is inside a text input / textarea / contenteditable where this
   * horizontal arrow cannot move the caret (empty input, caret at start/end, or
   * non-macOS Alt+Arrow). In WebKitGTK, those unhandled arrows bubble out of the input
   * into `defaultArrowEventHandler` and natively scroll `.ws-strip`.
   */
  editableArrowLeaksToStrip?: boolean;
}

export interface TextCaretArrowLeakCheck {
  direction: "ArrowLeft" | "ArrowRight";
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  isMac: boolean;
  atStart: boolean;
  atEnd: boolean;
  isRtl?: boolean;
}

/**
 * Determines whether a Left/Right Arrow press inside a native text input, textarea,
 * or contenteditable will fail to move the caret and leak out to scroll `.ws-strip`
 * in WebKitGTK (where unhandled arrow keys inside inputs fall through to ancestor
 * horizontal scrolling).
 */
export function doesTextCaretArrowLeakToStrip(c: TextCaretArrowLeakCheck): boolean {
  // Ctrl+Arrow (GTK/Windows word jump) and Meta+Arrow never leak to ancestor strip scroll.
  if (c.ctrlKey || c.metaKey) return false;
  const movingTowardStart = c.isRtl ? c.direction === "ArrowRight" : c.direction === "ArrowLeft";
  const atBoundary = movingTowardStart ? c.atStart : c.atEnd;
  if (c.altKey) {
    // On Linux/Windows, Alt+Arrow (and Alt+Shift+Arrow) is not a text-editing command
    // in WebKitGTK and always falls through to scroll `.ws-strip`, even mid-text.
    if (!c.isMac) return true;
    // On macOS, Option+Arrow moves by word; only block plain Option+Arrow at boundary.
    return !c.shiftKey && atBoundary;
  }
  // Shift+Arrow selection extension never leaks to ancestor scroll.
  if (c.shiftKey) return false;
  return atBoundary;
}

/**
 * Left/Right Arrow keys (plain or modified when not already handled by a bound shortcut)
 * should never natively scroll the horizontal `.ws-strip` over to an adjacent chat column
 * (explicit horizontal navigation uses configured keybinds like Alt+H/L, Ctrl+1..9,
 * Shift+Wheel, or touch swipe). Allow arrows inside text inputs (when the caret can still
 * move), terminals, code editors, ARIA interactive arrow widgets, or (for unmodified arrows)
 * inner horizontally scrollable code/diff blocks that still have room to scroll in that direction.
 */
export function shouldPreventStripArrowScroll(c: StripArrowScrollCheck): boolean {
  if (c.defaultPrevented) return false;
  if (c.key !== "ArrowLeft" && c.key !== "ArrowRight") return false;
  if (c.inEditableOrWidget) return Boolean(c.editableArrowLeaksToStrip);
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

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const plat = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    "";
  return /mac|iphone|ipad|ipod/i.test(plat);
}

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

export function doesEditableArrowLeakToStrip(
  target: EventTarget | null,
  active: Element | null,
  e: Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey">,
  direction: "ArrowLeft" | "ArrowRight",
  isMac = isMacPlatform(),
): boolean {
  const el =
    active instanceof Element
      ? (active as HTMLElement)
      : target instanceof Element
        ? (target as HTMLElement)
        : null;
  if (!el) return false;
  // Never intercept arrows inside terminals, code editors, or Computer Use panes.
  if (el.closest(".xterm, .xterm-screen, .cm-editor, .monaco-editor, .cu-pane")) {
    return false;
  }
  const textField = el.closest("textarea, input") as HTMLTextAreaElement | HTMLInputElement | null;
  if (textField) {
    if (
      textField.tagName === "INPUT" &&
      NON_ARROW_INPUT_TYPES.has(((textField as HTMLInputElement).type || "text").toLowerCase())
    ) {
      return false;
    }
    let start: number | null = null;
    let end: number | null = null;
    try {
      start = textField.selectionStart;
      end = textField.selectionEnd;
    } catch {
      start = null;
      end = null;
    }
    const isRtl =
      typeof getComputedStyle === "function" && getComputedStyle(textField).direction === "rtl";
    if (typeof start === "number" && typeof end === "number") {
      const len = textField.value.length;
      return doesTextCaretArrowLeakToStrip({
        direction,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        isMac,
        atStart: start === 0 && end === 0,
        atEnd: start === len && end === len,
        isRtl,
      });
    }
    // Non-selectable input types (e.g. number/date/email): only block unhandled Alt+Arrow on non-macOS.
    return !isMac && e.altKey && !e.ctrlKey && !e.metaKey;
  }

  const ce = el.closest("[contenteditable=''], [contenteditable='true']") as HTMLElement | null;
  if (ce) {
    const isRtl =
      typeof getComputedStyle === "function" && getComputedStyle(ce).direction === "rtl";
    let atStart = false;
    let atEnd = false;
    if ((ce.textContent ?? "").length === 0) {
      atStart = true;
      atEnd = true;
    } else if (typeof window !== "undefined" && typeof window.getSelection === "function") {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && sel.isCollapsed && sel.anchorNode && ce.contains(sel.anchorNode)) {
        try {
          const rStart = document.createRange();
          rStart.selectNodeContents(ce);
          rStart.setEnd(sel.anchorNode, sel.anchorOffset);
          atStart = rStart.toString().length === 0;

          const rEnd = document.createRange();
          rEnd.selectNodeContents(ce);
          rEnd.setStart(sel.anchorNode, sel.anchorOffset);
          atEnd = rEnd.toString().length === 0;
        } catch {
          atStart = false;
          atEnd = false;
        }
      }
    }
    return doesTextCaretArrowLeakToStrip({
      direction,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
      isMac,
      atStart,
      atEnd,
      isRtl,
    });
  }
  return false;
}

export function shouldPreventStripArrowEvent(
  e: KeyboardEvent,
  stripEl: HTMLElement | null,
): boolean {
  const arrowKey = normalizeStripArrowKey(e);
  if (!arrowKey) return false;
  const target = e.target;
  const active = typeof document !== "undefined" ? document.activeElement : null;
  const inEditableOrWidget =
    isStripArrowEventInEditableOrWidget(target) ||
    isStripArrowEventInEditableOrWidget(active);
  return shouldPreventStripArrowScroll({
    key: arrowKey,
    altKey: e.altKey,
    ctrlKey: e.ctrlKey,
    metaKey: e.metaKey,
    shiftKey: e.shiftKey,
    defaultPrevented: e.defaultPrevented,
    inEditableOrWidget,
    editableArrowLeaksToStrip: inEditableOrWidget
      ? doesEditableArrowLeakToStrip(target, active, e, arrowKey)
      : false,
    hasScrollableInnerAncestor: inEditableOrWidget
      ? false
      : hasInnerHorizontalScrollRoom(target, stripEl, arrowKey) ||
        hasInnerHorizontalScrollRoom(active, stripEl, arrowKey),
  });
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
