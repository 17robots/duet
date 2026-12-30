import { describe, expect, test } from "bun:test";
import {
  activeWebglRendererCount,
  attachWebglRenderer,
  clearInitialPtySize,
  clearTerminalDisposing,
  clearWebglRendererAtlas,
  detachWebglRenderer,
  disposeAllDetachedTerminals,
  disposeDetachedTerminal,
  getCachedCellMetrics,
  hasWebglRenderer,
  isTerminalDisposing,
  markTerminalDisposing,
  peekInitialPtySize,
  recordInitialPtySize,
  resetWebglRendererStateForTest,
  scheduleTerminalDispose,
  setCachedCellMetrics,
  stashDetachedTerminal,
  takeDetachedTerminal,
  type DetachedTerminalInstance,
} from "./xtermRuntime";

function makeFakeDetached(cursor: string, onDispose: () => void): DetachedTerminalInstance {
  return {
    term: {} as DetachedTerminalInstance["term"],
    fit: {} as DetachedTerminalInstance["fit"],
    containerEl: { parentNode: null } as unknown as HTMLDivElement,
    lastByteCursor: cursor,
    lastSentCols: 80,
    lastSentRows: 24,
    dispose: onDispose,
  };
}

describe("xtermRuntime", () => {
  test("tracks and clears initial PTY spawn sizes", () => {
    recordInitialPtySize("term-test-1", 62, 44);
    expect(peekInitialPtySize("term-test-1")).toEqual({ cols: 62, rows: 44 });
    clearInitialPtySize("term-test-1");
    expect(peekInitialPtySize("term-test-1")).toBeNull();
  });

  test("ignores invalid PTY spawn sizes", () => {
    recordInitialPtySize("term-test-bad", 0, 30);
    expect(peekInitialPtySize("term-test-bad")).toBeNull();
  });

  test("caches valid cell metrics per font key and ignores invalid metrics", () => {
    setCachedCellMetrics("JetBrains Mono|13|1", 7.8, 16.5);
    expect(getCachedCellMetrics("JetBrains Mono|13|1")).toEqual({ width: 7.8, height: 16.5 });
    expect(getCachedCellMetrics("Other|14|1")).toBeNull();

    // Invalid dimensions must not overwrite valid cached metrics
    setCachedCellMetrics("JetBrains Mono|13|1", 0, 0);
    expect(getCachedCellMetrics("JetBrains Mono|13|1")).toEqual({ width: 7.8, height: 16.5 });
  });

  test("stashes, reattaches, disposes, and LRU-evicts detached terminal instances", () => {
    disposeAllDetachedTerminals();
    const disposed: string[] = [];

    const first = makeFakeDetached("1024", () => disposed.push("t-1"));
    stashDetachedTerminal("t-1", first);
    const taken = takeDetachedTerminal("t-1");
    expect(taken?.lastByteCursor).toBe("1024");
    expect(takeDetachedTerminal("t-1")).toBeNull();
    expect(disposed).toEqual([]);

    // Explicit dispose invokes cleanup
    stashDetachedTerminal("t-2", makeFakeDetached("2048", () => disposed.push("t-2")));
    disposeDetachedTerminal("t-2");
    expect(disposed).toEqual(["t-2"]);
    expect(takeDetachedTerminal("t-2")).toBeNull();

    // LRU cap (6) evicts oldest when 7th is stashed
    for (let i = 1; i <= 7; i++) {
      stashDetachedTerminal(`lru-${i}`, makeFakeDetached(String(i * 100), () => disposed.push(`lru-${i}`)));
    }
    expect(disposed).toContain("lru-1");
    expect(takeDetachedTerminal("lru-1")).toBeNull();
    expect(takeDetachedTerminal("lru-7")?.lastByteCursor).toBe("700");

    disposeAllDetachedTerminals();
    expect(disposed).toContain("lru-2");
    expect(disposed).toContain("lru-6");
  });

  test("defers heavy terminal disposal after paint when requestAnimationFrame is available", () => {
    disposeAllDetachedTerminals();
    const prevWin = (globalThis as Record<string, unknown>).window;
    const rafQueue: Array<() => void> = [];
    const timerQueue: Array<() => void> = [];
    (globalThis as Record<string, unknown>).window = {
      requestAnimationFrame: (cb: () => void) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
      setTimeout: (cb: () => void) => {
        timerQueue.push(cb);
        return timerQueue.length;
      },
    };

    try {
      const disposed: string[] = [];

      // Case 1: marking a live terminal disposing before unmount prevents LRU stash and defers dispose
      markTerminalDisposing("term-live-close");
      expect(isTerminalDisposing("term-live-close")).toBe(true);
      stashDetachedTerminal(
        "term-live-close",
        makeFakeDetached("512", () => disposed.push("term-live-close")),
      );
      expect(isTerminalDisposing("term-live-close")).toBe(false);
      expect(takeDetachedTerminal("term-live-close")).toBeNull();
      expect(disposed).toEqual([]);

      // Case 2: marking an already-stashed terminal disposing removes it immediately and defers dispose
      stashDetachedTerminal(
        "term-stashed-close",
        makeFakeDetached("768", () => disposed.push("term-stashed-close")),
      );
      markTerminalDisposing("term-stashed-close");
      expect(takeDetachedTerminal("term-stashed-close")).toBeNull();
      expect(disposed).toEqual([]);

      // Case 3: direct scheduleTerminalDispose waits for rAF + timer flush
      scheduleTerminalDispose(() => disposed.push("direct-dispose"));
      expect(disposed).toEqual([]);

      // Flush rAFs -> queues post-paint timers (still not disposed before paint commits)
      while (rafQueue.length > 0) rafQueue.shift()!();
      expect(disposed).toEqual([]);

      // Flush post-paint timers -> all heavy teardowns execute cleanly
      while (timerQueue.length > 0) timerQueue.shift()!();
      expect(disposed).toEqual(["term-live-close", "term-stashed-close", "direct-dispose"]);

      // clearTerminalDisposing clears pending flag
      markTerminalDisposing("term-cancel");
      clearTerminalDisposing("term-cancel");
      expect(isTerminalDisposing("term-cancel")).toBe(false);
    } finally {
      (globalThis as Record<string, unknown>).window = prevWin;
      disposeAllDetachedTerminals();
    }
  });

  test("caps active WebGL renderers via LRU and falls back cleanly on context loss or error", () => {
    const prevWin = (globalThis as Record<string, unknown>).window;
    const prevDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).window = { WebGL2RenderingContext: function () {} };
    (globalThis as Record<string, unknown>).document = {};
    resetWebglRendererStateForTest();

    try {
      const disposed: string[] = [];
      const cleared: string[] = [];
      const lossHandlers = new Map<string, () => void>();
      let seq = 0;

      class FakeWebglAddon {
        id = `gl-${++seq}`;
        onContextLoss = (cb: () => void) => {
          lossHandlers.set(this.id, cb);
          return { dispose: () => lossHandlers.delete(this.id) };
        };
        dispose = () => {
          disposed.push(this.id);
        };
        clearTextureAtlas = () => {
          cleared.push(this.id);
        };
        activate() {}
      }

      const fakeTerm = { loadAddon: () => {} } as unknown as import("@xterm/xterm").Terminal;
      const ctor = FakeWebglAddon as unknown as typeof import("@xterm/addon-webgl").WebglAddon;

      // Attach 5 terminals -> LRU cap (4) evicts gl-1
      for (let i = 1; i <= 5; i++) {
        expect(attachWebglRenderer(`term-${i}`, fakeTerm, ctor)).toBe(true);
      }
      expect(activeWebglRendererCount()).toBe(4);
      expect(disposed).toEqual(["gl-1"]);
      expect(hasWebglRenderer("term-1")).toBe(false);
      expect(hasWebglRenderer("term-2")).toBe(true);

      // Clearing texture atlas delegates to the active addon
      clearWebglRendererAtlas("term-2");
      expect(cleared).toEqual(["gl-2"]);

      // Context loss automatically detaches & disposes that renderer so xterm uses DOM fallback
      lossHandlers.get("gl-2")?.();
      expect(disposed).toContain("gl-2");
      expect(hasWebglRenderer("term-2")).toBe(false);
      expect(activeWebglRendererCount()).toBe(3);

      // Explicit detach cleans up remaining renderers
      detachWebglRenderer("term-3");
      expect(activeWebglRendererCount()).toBe(2);

      // Throwing constructor disables WebGL cleanly when no active renderers remain
      resetWebglRendererStateForTest();
      class FailingWebglAddon {
        constructor() {
          throw new Error("no webgl2");
        }
      }
      expect(
        attachWebglRenderer(
          "term-fail",
          fakeTerm,
          FailingWebglAddon as unknown as typeof import("@xterm/addon-webgl").WebglAddon,
        ),
      ).toBe(false);
      expect(activeWebglRendererCount()).toBe(0);
    } finally {
      resetWebglRendererStateForTest();
      if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });
});
