import { describe, expect, test } from "bun:test";
import {
  clearInitialPtySize,
  disposeAllDetachedTerminals,
  disposeDetachedTerminal,
  getCachedCellMetrics,
  peekInitialPtySize,
  recordInitialPtySize,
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
});
