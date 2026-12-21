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
