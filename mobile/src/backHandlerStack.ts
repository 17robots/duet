import React, { createContext, useContext, useEffect, useRef } from "react";

export type BackPressHandler = () => boolean;

export interface BackHandlerStack {
  /** Register a back-press handler on top of the LIFO stack. Returns an unregister function. */
  push: (handler: BackPressHandler) => () => void;
  /** Invoke handlers in LIFO order; stops at the first handler returning true. */
  dispatch: () => boolean;
  /** Number of currently registered handlers (useful for tests/diagnostics). */
  size: () => number;
}

/**
 * Pure LIFO back-handler registry so nested non-<Modal> overlays (Find bar,
 * Terminal drawer, PR detail, dirty FilesScreen prompt, etc.) unwind in exact
 * reverse mount/open order before falling through to top-level navigation.
 */
export function createBackHandlerStack(): BackHandlerStack {
  let nextId = 1;
  const entries: Array<{ id: number; handler: BackPressHandler }> = [];

  return {
    push(handler: BackPressHandler): () => void {
      const id = nextId++;
      entries.push({ id, handler });
      return () => {
        const idx = entries.findIndex((e) => e.id === id);
        if (idx >= 0) entries.splice(idx, 1);
      };
    },
    dispatch(): boolean {
      // Snapshot from top (most recently registered) to bottom so handlers that
      // unregister during dispatch never skip sibling entries.
      const snapshot = entries.slice().reverse();
      for (const entry of snapshot) {
        if (entry.handler()) {
          return true;
        }
      }
      return false;
    },
    size(): number {
      return entries.length;
    },
  };
}

export const BackHandlerStackContext = createContext<BackHandlerStack | null>(null);

/**
 * Register a LIFO Android hardware-back handler while `enabled` is true.
 * Safe no-op if rendered outside a `BackHandlerStackContext.Provider`.
 */
export function useBackHandler(handler: BackPressHandler, enabled = true): void {
  const stack = useContext(BackHandlerStackContext);
  const handlerRef = useRef<BackPressHandler>(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!stack || !enabled) return;
    return stack.push(() => handlerRef.current());
  }, [stack, enabled]);
}
