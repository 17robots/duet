import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cancelSpringScroll, isSpringScrolling, springScrollTo } from "./spring";

describe("springScrollTo", () => {
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  let rafIdSeq = 1;
  let pendingRafs = new Map<number, FrameRequestCallback>();

  beforeEach(() => {
    rafIdSeq = 1;
    pendingRafs = new Map();
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = rafIdSeq++;
      pendingRafs.set(id, cb);
      return id;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      pendingRafs.delete(id);
    }) as typeof cancelAnimationFrame;
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
  });

  function makeScrollEl(opts: { scrollTop?: number; scrollHeight: number; clientHeight: number }) {
    return {
      scrollLeft: 0,
      scrollWidth: 0,
      clientWidth: 0,
      scrollTop: opts.scrollTop ?? 0,
      scrollHeight: opts.scrollHeight,
      clientHeight: opts.clientHeight,
    } as unknown as HTMLElement & { scrollTop: number; scrollHeight: number; clientHeight: number };
  }

  test("followBottom chases dynamically growing scrollHeight to exact bottom", () => {
    const el = makeScrollEl({ scrollTop: 0, scrollHeight: 1200, clientHeight: 600 });
    const frames: number[] = [];
    let completed = false;

    springScrollTo(el, "top", 600, {
      omega: 34,
      followBottom: true,
      onFrame: (pos) => frames.push(pos),
      onComplete: () => {
        completed = true;
      },
    });

    expect(isSpringScrolling(el, "top")).toBe(true);
    expect(frames.length).toBe(1);
    expect(el.scrollTop).toBeGreaterThan(0);

    // Simulate streaming tokens growing scrollHeight mid-spring
    let ts = performance.now();
    for (let i = 0; i < 60 && pendingRafs.size > 0; i++) {
      if (i === 3) {
        el.scrollHeight = 1600;
      }
      const next = [...pendingRafs.entries()][0];
      pendingRafs.delete(next[0]);
      ts += 16;
      next[1](ts);
    }

    expect(completed).toBe(true);
    expect(isSpringScrolling(el, "top")).toBe(false);
    expect(el.scrollTop).toBe(1000); // 1600 - 600
    expect(frames[frames.length - 1]).toBe(1000);
  });

  test("instant mode snaps immediately and invokes onFrame + onComplete", () => {
    const el = makeScrollEl({ scrollTop: 50, scrollHeight: 1500, clientHeight: 500 });
    const frames: number[] = [];
    let completed = false;

    springScrollTo(el, "top", 1000, {
      instant: true,
      followBottom: true,
      onFrame: (pos) => frames.push(pos),
      onComplete: () => {
        completed = true;
      },
    });

    expect(el.scrollTop).toBe(1000);
    expect(frames).toEqual([1000]);
    expect(completed).toBe(true);
    expect(isSpringScrolling(el, "top")).toBe(false);
    cancelSpringScroll(el, "top");
  });

  test("followBottom never slingshots upward when scrollHeight shrinks and spring redirects", () => {
    let curTop = 4200;
    const rawEl = {
      scrollLeft: 0,
      scrollWidth: 0,
      clientWidth: 0,
      scrollHeight: 5120,
      clientHeight: 800,
      get scrollTop() {
        return curTop;
      },
      set scrollTop(v: number) {
        const maxS = Math.max(0, rawEl.scrollHeight - rawEl.clientHeight);
        curTop = Math.max(0, Math.min(maxS, v));
      },
    };
    const el = rawEl as unknown as HTMLElement & {
      scrollTop: number;
      scrollHeight: number;
      clientHeight: number;
    };

    let completedCount = 0;
    springScrollTo(el, "top", 4320, {
      omega: 20,
      followBottom: true,
      onComplete: () => {
        completedCount++;
      },
    });

    let ts = performance.now();
    for (let i = 0; i < 4 && pendingRafs.size > 0; i++) {
      const next = [...pendingRafs.entries()][0];
      pendingRafs.delete(next[0]);
      ts += 16;
      next[1](ts);
    }

    // Oldest turn (2000px) trimmed from top -> browser clamps scrollTop to 2320
    el.scrollHeight = 3120;
    curTop = 2320;
    for (let i = 0; i < 2 && pendingRafs.size > 0; i++) {
      const next = [...pendingRafs.entries()][0];
      pendingRafs.delete(next[0]);
      ts += 16;
      next[1](ts);
    }
    expect(completedCount).toBe(1);
    expect(isSpringScrolling(el, "top")).toBe(false);
    expect(el.scrollTop).toBe(2320);

    // New turn grows slightly and triggers another followBottom spring: must stay monotonic downward
    el.scrollHeight = 3240;
    springScrollTo(el, "top", 2440, { omega: 20, followBottom: true });
    let prev = el.scrollTop;
    expect(prev).toBeGreaterThanOrEqual(2320);
    for (let i = 0; i < 30 && pendingRafs.size > 0; i++) {
      const next = [...pendingRafs.entries()][0];
      pendingRafs.delete(next[0]);
      ts += 16;
      next[1](ts);
      expect(el.scrollTop).toBeGreaterThanOrEqual(prev - 0.01);
      prev = el.scrollTop;
    }
    expect(el.scrollTop).toBe(2440);
  });
});
