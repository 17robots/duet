import { describe, expect, test } from "bun:test";
import { evaluateStreamScroll, shouldPreventStripArrowScroll } from "./streamScroll";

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
