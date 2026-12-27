import { onApiTargetChange, openEventStream } from "./api";

export interface TerminalStreamCallbacks {
  onOpen?: () => void;
  onData: (data: string, cursor: string) => void;
  onExit: (code: number) => void;
  onError: () => void;
}

export interface TerminalSubscriptionHandle {
  close: () => void;
  reconnect: () => void;
}

type StreamHandle = { close: () => void };
type OpenStreamFn = typeof openEventStream;

interface SubEntry {
  key: symbol;
  termId: string;
  cursor: string;
  callbacks: TerminalStreamCallbacks;
  fallbackStream: StreamHandle | null;
  fallbackErrors: number;
}

export function createTerminalStreamHub(openStream: OpenStreamFn = openEventStream) {
  const subs = new Map<symbol, SubEntry>();
  let muxStream: StreamHandle | null = null;
  let muxSignature = "";
  let muxOpenedOnce = false;
  let muxPreOpenErrors = 0;
  let muxConsecutiveErrors = 0;
  let muxSupported: boolean | null = null;
  let reconcileQueued = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const closeMux = () => {
    clearRetryTimer();
    muxStream?.close();
    muxStream = null;
    muxSignature = "";
  };

  const buildMuxSubsParam = (): string => {
    const byTerm = new Map<string, string>();
    for (const sub of subs.values()) {
      const prev = byTerm.get(sub.termId);
      if (prev === undefined) {
        byTerm.set(sub.termId, sub.cursor || "0");
      } else {
        const a = Number(prev) || 0;
        const b = Number(sub.cursor) || 0;
        byTerm.set(sub.termId, String(Math.min(a, b)));
      }
    }
    const parts: string[] = [];
    for (const [id, cur] of byTerm.entries()) {
      parts.push(`${id}:${cur}`);
    }
    parts.sort();
    return parts.join(",");
  };

  const openFallbackFor = (entry: SubEntry) => {
    entry.fallbackStream?.close();
    entry.fallbackErrors = 0;
    const afterQs = entry.cursor && entry.cursor !== "0" ? `?after=${encodeURIComponent(entry.cursor)}` : "";
    const stream = openStream(`/api/terminals/${encodeURIComponent(entry.termId)}/stream${afterQs}`, {
      events: ["data", "exit"],
      onOpen: () => {
        entry.fallbackErrors = 0;
        entry.callbacks.onOpen?.();
      },
      onMessage: (event, data, evId) => {
        entry.fallbackErrors = 0;
        if (evId) entry.cursor = evId;
        if (event === "exit") {
          let code = 0;
          try {
            const parsed = JSON.parse(data) as { code?: number };
            if (typeof parsed.code === "number") code = parsed.code;
          } catch {}
          stream.close();
          entry.fallbackStream = null;
          subs.delete(entry.key);
          entry.callbacks.onExit(code);
          return;
        }
        if (event === "data") {
          try {
            const parsed = JSON.parse(data) as { data?: string };
            if (parsed.data) {
              entry.callbacks.onData(parsed.data, entry.cursor);
            }
          } catch {}
        }
      },
      onError: () => {
        entry.fallbackErrors += 1;
        if (!subs.has(entry.key) || entry.fallbackErrors >= 6) {
          stream.close();
          entry.fallbackStream = null;
          if (subs.has(entry.key)) {
            entry.callbacks.onError();
          }
        }
      },
    });
    entry.fallbackStream = stream;
  };

  const switchAllToFallback = () => {
    muxSupported = false;
    closeMux();
    for (const entry of subs.values()) {
      if (!entry.fallbackStream) {
        openFallbackFor(entry);
      }
    }
  };

  const reconcileMux = (forceReconnect = false) => {
    reconcileQueued = false;
    if (subs.size === 0) {
      closeMux();
      return;
    }
    if (muxSupported === false) {
      for (const entry of subs.values()) {
        if (forceReconnect || !entry.fallbackStream) {
          openFallbackFor(entry);
        }
      }
      return;
    }

    const subsParam = buildMuxSubsParam();
    if (!forceReconnect && muxStream && muxSignature === subsParam) {
      return;
    }

    clearRetryTimer();
    muxStream?.close();
    muxSignature = subsParam;
    muxConsecutiveErrors = 0;
    let openedThisConn = false;

    const stream = openStream(`/api/terminals/stream?subs=${encodeURIComponent(subsParam)}`, {
      events: ["ready", "data", "exit"],
      onOpen: () => {
        openedThisConn = true;
        muxOpenedOnce = true;
        muxSupported = true;
        muxPreOpenErrors = 0;
        muxConsecutiveErrors = 0;
        for (const entry of subs.values()) {
          entry.callbacks.onOpen?.();
        }
      },
      onMessage: (event, data) => {
        openedThisConn = true;
        muxOpenedOnce = true;
        muxSupported = true;
        muxPreOpenErrors = 0;
        muxConsecutiveErrors = 0;
        if (event === "ready") {
          for (const entry of subs.values()) {
            entry.callbacks.onOpen?.();
          }
          return;
        }
        if (event === "data") {
          try {
            const parsed = JSON.parse(data) as { id?: string; cursor?: number; data?: string };
            if (!parsed.id || !parsed.data) return;
            const nextCursor =
              typeof parsed.cursor === "number" && Number.isFinite(parsed.cursor)
                ? String(parsed.cursor)
                : "";
            for (const entry of subs.values()) {
              if (entry.termId !== parsed.id) continue;
              // Skip duplicate chunks if another subscriber requested an earlier cursor
              if (nextCursor && entry.cursor) {
                const prevNum = Number(entry.cursor);
                const nextNum = Number(nextCursor);
                if (Number.isFinite(prevNum) && Number.isFinite(nextNum) && nextNum <= prevNum) {
                  continue;
                }
              }
              if (nextCursor) entry.cursor = nextCursor;
              entry.callbacks.onData(parsed.data, entry.cursor);
            }
          } catch {}
          return;
        }
        if (event === "exit") {
          try {
            const parsed = JSON.parse(data) as { id?: string; code?: number };
            if (!parsed.id) return;
            const code = typeof parsed.code === "number" ? parsed.code : 0;
            const matching: SubEntry[] = [];
            for (const entry of subs.values()) {
              if (entry.termId === parsed.id) matching.push(entry);
            }
            for (const entry of matching) {
              subs.delete(entry.key);
              entry.callbacks.onExit(code);
            }
            if (subs.size === 0) {
              closeMux();
            }
          } catch {}
        }
      },
      onError: () => {
        if (muxStream !== stream) return;
        // If the server never accepted /api/terminals/stream (e.g. older remote duet host returning 404),
        // fall back cleanly to individual /api/terminals/:id/stream connections.
        if (!openedThisConn && !muxOpenedOnce) {
          muxPreOpenErrors += 1;
          if (muxPreOpenErrors >= 2) {
            switchAllToFallback();
            return;
          }
        }
        muxConsecutiveErrors += 1;
        if (subs.size === 0 || muxConsecutiveErrors >= 6) {
          closeMux();
          for (const entry of subs.values()) {
            entry.callbacks.onError();
          }
          if (subs.size > 0 && retryTimer === null) {
            retryTimer = setTimeout(() => {
              retryTimer = null;
              if (subs.size > 0 && !muxStream) {
                reconcileMux(true);
              }
            }, 10_000);
          }
        }
      },
    });
    muxStream = stream;
  };

  const scheduleReconcile = () => {
    if (reconcileQueued) return;
    reconcileQueued = true;
    queueMicrotask(() => {
      if (reconcileQueued) reconcileMux(false);
    });
  };

  return {
    subscribe(
      termId: string,
      initialCursor: string,
      callbacks: TerminalStreamCallbacks,
    ): TerminalSubscriptionHandle {
      const key = Symbol(termId);
      const entry: SubEntry = {
        key,
        termId,
        cursor: initialCursor || "0",
        callbacks,
        fallbackStream: null,
        fallbackErrors: 0,
      };
      subs.set(key, entry);
      if (muxSupported === false) {
        openFallbackFor(entry);
      } else {
        scheduleReconcile();
      }
      return {
        close: () => {
          if (!subs.has(key)) return;
          subs.delete(key);
          entry.fallbackStream?.close();
          entry.fallbackStream = null;
          if (muxSupported !== false) {
            if (subs.size === 0) {
              reconcileQueued = false;
              closeMux();
            } else {
              scheduleReconcile();
            }
          }
        },
        reconnect: () => {
          if (!subs.has(key)) return;
          if (muxSupported === false) {
            openFallbackFor(entry);
          } else {
            reconcileMux(true);
          }
        },
      };
    },
    reconnectAll() {
      if (subs.size === 0) return;
      reconcileMux(true);
    },
    resetHostCapabilities() {
      muxSupported = null;
      muxOpenedOnce = false;
      muxPreOpenErrors = 0;
    },
    activeCount() {
      return subs.size;
    },
  };
}

export const terminalStreamHub = createTerminalStreamHub(openEventStream);

if (typeof window !== "undefined") {
  window.addEventListener("duet:sse-reconnected", () => {
    terminalStreamHub.reconnectAll();
  });
  onApiTargetChange(() => {
    terminalStreamHub.resetHostCapabilities();
  });
}
