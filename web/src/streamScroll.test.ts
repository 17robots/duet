import { describe, expect, test } from "bun:test";
import {
  doesTextCaretArrowLeakToStrip,
  evaluateStreamScroll,
  shouldPreventStripArrowScroll,
} from "./streamScroll";

describe("evaluateStreamScroll", () => {
  test("immediately unsticks on small upward trackpad/wheel scroll even within bottom zone", () => {
    // User is at bottom (maxScroll = 1000) and wheels up 12px (dist = 12 < 24)
    const d = evaluateStreamScroll({
      now: 1000,
      scrollTop: 988,
      scrollHeight: 1600,
      clientHeight: 600,
      prevScrollTop: 1000,
      prevScrollHeight: 1600,
      lastProgrammaticScrollTop: 1000,
      programmaticScrollUntil: 1200, // even during active pin/glide while working
      userScrollIntentUntil: 1600,
      stickBottom: true,
      autoLoadingHistory: false,
    });
    expect(d.ignoreProgrammatic).toBe(false);
    expect(d.nextStickBottom).toBe(false);
    expect(d.unstickForUser).toBe(true);
    expect(d.repinToBottom).toBe(false);
  });

  test("unsticks on scrollbar/keyboard upward scroll without prior wheel event", () => {
    // No userScrollIntentUntil set (e.g. PageUp / scrollbar track click / middle-click drag)
    // and lastProgrammaticScrollTop is stale from earlier
    const d = evaluateStreamScroll({
      now: 2000,
      scrollTop: 960,
      scrollHeight: 1600,
      clientHeight: 600,
      prevScrollTop: 1000,
      prevScrollHeight: 1600,
      lastProgrammaticScrollTop: 500,
      programmaticScrollUntil: 0,
      userScrollIntentUntil: 0,
      stickBottom: true,
      autoLoadingHistory: false,
    });
    expect(d.nextStickBottom).toBe(false);
    expect(d.unstickForUser).toBe(true);
    expect(d.repinToBottom).toBe(false);
  });

  test("stays unstuck across multi-frame smooth scroll up even if first frames are near bottom", () => {
    const frames = [992, 978, 956, 920];
    let prevTop = 1000;
    let stickBottom = false;
    for (let i = 0; i < frames.length; i++) {
      const d = evaluateStreamScroll({
        now: 1000 + i * 16,
        scrollTop: frames[i],
        scrollHeight: 1600,
        clientHeight: 600,
        prevScrollTop: prevTop,
        prevScrollHeight: 1600,
        lastProgrammaticScrollTop: 1000,
        programmaticScrollUntil: 0,
        userScrollIntentUntil: 1600,
        stickBottom,
        autoLoadingHistory: false,
      });
      expect(d.nextStickBottom).toBe(false);
      expect(d.repinToBottom).toBe(false);
      stickBottom = d.nextStickBottom;
      prevTop = frames[i];
    }
  });

  test("re-attaches cleanly when user scrolls back down to bottom without snapping", () => {
    const d = evaluateStreamScroll({
      now: 3000,
      scrollTop: 990,
      scrollHeight: 1600,
      clientHeight: 600,
      prevScrollTop: 940,
      prevScrollHeight: 1600,
      lastProgrammaticScrollTop: 1000,
      programmaticScrollUntil: 0,
      userScrollIntentUntil: 0,
      stickBottom: false,
      autoLoadingHistory: false,
    });
    expect(d.nextStickBottom).toBe(true);
    expect(d.clearUnread).toBe(true);
    expect(d.repinToBottom).toBe(false);
  });

  test("keeps pinned when bottom tray grows and shrinks clientHeight passively", () => {
    // TaskProgressCard appeared: clientHeight shrank 600 -> 520, scrollTop stayed 1000
    const d = evaluateStreamScroll({
      now: 4000,
      scrollTop: 1000,
      scrollHeight: 1600,
      clientHeight: 520,
      prevScrollTop: 1000,
      prevScrollHeight: 1600,
      lastProgrammaticScrollTop: 1000,
      programmaticScrollUntil: 0,
      userScrollIntentUntil: 0,
      stickBottom: true,
      autoLoadingHistory: false,
    });
    expect(d.nextStickBottom).toBe(true);
    expect(d.repinToBottom).toBe(true);
  });

  test("does not falsely unstick when ActivityWindow collapses and clamps scrollTop downward", () => {
    // scrollHeight shrank 1600 -> 1480, browser clamped scrollTop 1000 -> 880 (dist === 0)
    const d = evaluateStreamScroll({
      now: 5000,
      scrollTop: 880,
      scrollHeight: 1480,
      clientHeight: 600,
      prevScrollTop: 1000,
      prevScrollHeight: 1600,
      lastProgrammaticScrollTop: 1000,
      programmaticScrollUntil: 0,
      userScrollIntentUntil: 0,
      stickBottom: true,
      autoLoadingHistory: false,
    });
    expect(d.nextStickBottom).toBe(true);
    expect(d.unstickForUser).toBe(false);
    expect(d.nextLastProgrammaticScrollTop).toBe(880);
  });

  test("ignores our own programmatic scroll downward while pinned", () => {
    const d = evaluateStreamScroll({
      now: 6000,
      scrollTop: 1050,
      scrollHeight: 1700,
      clientHeight: 600,
      prevScrollTop: 1000,
      prevScrollHeight: 1600,
      lastProgrammaticScrollTop: 1050,
      programmaticScrollUntil: 6200,
      userScrollIntentUntil: 0,
      stickBottom: true,
      autoLoadingHistory: false,
    });
    expect(d.ignoreProgrammatic).toBe(true);
    expect(d.nextStickBottom).toBe(true);
  });

  test("does not falsely unstick when oldest turn trims from top while new turn grows slightly", () => {
    // scrollHeight shrank 5120 -> 3640 (-1480px) while browser clamped scrollTop 4320 -> 2820 (dist = 20)
    const d = evaluateStreamScroll({
      now: 7000,
      scrollTop: 2820,
      scrollHeight: 3640,
      clientHeight: 800,
      prevScrollTop: 4320,
      prevScrollHeight: 5120,
      prevClientHeight: 800,
      lastProgrammaticScrollTop: 4320,
      programmaticScrollUntil: 0,
      userScrollIntentUntil: 0,
      stickBottom: true,
      autoLoadingHistory: false,
    });
    expect(d.unstickForUser).toBe(false);
    expect(d.nextStickBottom).toBe(true);
  });

  test("does not falsely unstick when multi-line composer clears and expands stream clientHeight on send", () => {
    // Composer shrank by 80px -> stream clientHeight grew 600 -> 680, clamping scrollTop 3000 -> 2920,
    // while optimistic bubble grew scrollHeight 3600 -> 3710 (maxScroll = 3030, dist = 110)
    const d = evaluateStreamScroll({
      now: 8000,
      scrollTop: 2920,
      scrollHeight: 3710,
      clientHeight: 680,
      prevScrollTop: 3000,
      prevScrollHeight: 3600,
      prevClientHeight: 600,
      lastProgrammaticScrollTop: 3000,
      programmaticScrollUntil: 8500,
      userScrollIntentUntil: 0,
      stickBottom: true,
      autoLoadingHistory: false,
    });
    expect(d.unstickForUser).toBe(false);
    expect(d.nextStickBottom).toBe(true);
  });

  test("does not falsely unstick when top turn trims during programmatic send while new turn streams >160px", () => {
    // Oldest turn (-1700px) trimmed from top (browser clamps scrollTop 9813 -> 8113),
    // and new turn grows +300px before async scroll fires (scrollHeight 10404 -> 9004, dist = 300).
    const d = evaluateStreamScroll({
      now: 9000,
      scrollTop: 8113,
      scrollHeight: 9004,
      clientHeight: 591,
      prevScrollTop: 9813,
      prevScrollHeight: 10404,
      prevClientHeight: 591,
      lastProgrammaticScrollTop: 9813,
      programmaticScrollUntil: 9400,
      userScrollIntentUntil: 0,
      stickBottom: true,
      autoLoadingHistory: false,
    });
    expect(d.unstickForUser).toBe(false);
    expect(d.nextStickBottom).toBe(true);
  });
});

describe("shouldPreventStripArrowScroll", () => {
  test("blocks plain ArrowRight and ArrowLeft on strip when outside inputs and inner scrollers", () => {
    expect(
      shouldPreventStripArrowScroll({
        key: "ArrowRight",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        inEditableOrWidget: false,
        hasScrollableInnerAncestor: false,
      }),
    ).toBe(true);
    expect(
      shouldPreventStripArrowScroll({
        key: "ArrowLeft",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        inEditableOrWidget: false,
        hasScrollableInnerAncestor: false,
      }),
    ).toBe(true);
  });

  test("allows ArrowRight inside editable fields, terminals, or inner horizontal scrollers", () => {
    expect(
      shouldPreventStripArrowScroll({
        key: "ArrowRight",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        inEditableOrWidget: true,
        hasScrollableInnerAncestor: false,
      }),
    ).toBe(false);
    expect(
      shouldPreventStripArrowScroll({
        key: "ArrowRight",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        inEditableOrWidget: false,
        hasScrollableInnerAncestor: true,
      }),
    ).toBe(false);
  });

  test("blocks modified horizontal arrows (Alt/Ctrl/Shift+Arrow) outside inputs and ignores vertical arrows", () => {
    expect(
      shouldPreventStripArrowScroll({
        key: "ArrowRight",
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        inEditableOrWidget: false,
        hasScrollableInnerAncestor: false,
      }),
    ).toBe(true);
    expect(
      shouldPreventStripArrowScroll({
        key: "ArrowLeft",
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        inEditableOrWidget: false,
        hasScrollableInnerAncestor: true,
      }),
    ).toBe(true);
    expect(
      shouldPreventStripArrowScroll({
        key: "ArrowRight",
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: true,
        inEditableOrWidget: false,
        hasScrollableInnerAncestor: false,
      }),
    ).toBe(false);
    expect(
      shouldPreventStripArrowScroll({
        key: "ArrowRight",
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        inEditableOrWidget: true,
        hasScrollableInnerAncestor: false,
      }),
    ).toBe(false);
    expect(
      shouldPreventStripArrowScroll({
        key: "ArrowRight",
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        inEditableOrWidget: true,
        editableArrowLeaksToStrip: true,
        hasScrollableInnerAncestor: false,
      }),
    ).toBe(true);
    expect(
      shouldPreventStripArrowScroll({
        key: "ArrowDown",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        inEditableOrWidget: false,
        hasScrollableInnerAncestor: false,
      }),
    ).toBe(false);
  });
});

describe("doesTextCaretArrowLeakToStrip", () => {
  test("blocks plain Left at start and plain Right at end (including empty inputs), allows mid-text caret movement", () => {
    // Empty input: both directions leak in WebKitGTK
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowLeft",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        isMac: false,
        atStart: true,
        atEnd: true,
      }),
    ).toBe(true);
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowRight",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        isMac: false,
        atStart: true,
        atEnd: true,
      }),
    ).toBe(true);
    // Caret in middle (or non-collapsed selection): neither leaks
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowLeft",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        isMac: false,
        atStart: false,
        atEnd: false,
      }),
    ).toBe(false);
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowRight",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        isMac: false,
        atStart: false,
        atEnd: false,
      }),
    ).toBe(false);
    // At start of non-empty text: Left leaks, Right moves caret
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowLeft",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        isMac: false,
        atStart: true,
        atEnd: false,
      }),
    ).toBe(true);
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowRight",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        isMac: false,
        atStart: true,
        atEnd: false,
      }),
    ).toBe(false);
  });

  test("blocks non-macOS Alt+Arrow (even mid-text) while preserving Ctrl/Shift+Arrow and macOS Option+Arrow", () => {
    // Linux/Windows Alt+Arrow always leaks in WebKitGTK even mid-text
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowLeft",
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        isMac: false,
        atStart: false,
        atEnd: false,
      }),
    ).toBe(true);
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowRight",
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: true,
        isMac: false,
        atStart: false,
        atEnd: false,
      }),
    ).toBe(true);
    // macOS Option+Arrow mid-text moves by word (allowed), at boundary leaks (blocked)
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowLeft",
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        isMac: true,
        atStart: false,
        atEnd: false,
      }),
    ).toBe(false);
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowLeft",
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        isMac: true,
        atStart: true,
        atEnd: false,
      }),
    ).toBe(true);
    // Ctrl+Arrow (word jump) and Shift+Arrow (selection) stay allowed
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowLeft",
        altKey: false,
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        isMac: false,
        atStart: true,
        atEnd: false,
      }),
    ).toBe(false);
    expect(
      doesTextCaretArrowLeakToStrip({
        direction: "ArrowLeft",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: true,
        isMac: false,
        atStart: true,
        atEnd: false,
      }),
    ).toBe(false);
  });
});
