import {
  extractPrReferences,
  extractPrsFromDetail,
  normalizePrUrl,
  parsePrUrl,
  prCacheKey,
  prChecksSummary,
  prStateKind,
  prStateLabel,
  type PrReference,
  type PrStateKind,
} from "@duet/core/pr";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { duetApi } from "./api";
import type { PairedHost, PrInspectResponse } from "./types";

export {
  extractPrReferences,
  extractPrsFromDetail,
  normalizePrUrl,
  parsePrUrl,
  prCacheKey,
  prChecksSummary,
  prStateKind,
  prStateLabel,
  type PrReference,
  type PrStateKind,
};

const prInspectCache = new Map<string, { data: PrInspectResponse; fetchedAt: number }>();
const inflightPrInspect = new Map<string, Promise<PrInspectResponse | null>>();
const prCacheListeners = new Set<() => void>();
const PR_CACHE_TTL_MS = 25_000;
const PR_CACHE_MAX_ENTRIES = 25;
export const PR_PENDING_POLL_MS = 10_000;

function notifyPrCache(): void {
  for (const fn of prCacheListeners) {
    try {
      fn();
    } catch {}
  }
}

export function subscribePrCache(listener: () => void): () => void {
  prCacheListeners.add(listener);
  return () => {
    prCacheListeners.delete(listener);
  };
}

function scopedPrCacheKey(
  hostId: string,
  refOrKey: Pick<PrReference, "repo" | "number"> | string,
  dir = ".",
): string {
  const base = typeof refOrKey === "string" ? refOrKey : prCacheKey(refOrKey);
  const normDir = (dir || ".").trim() || ".";
  return `${hostId}:${normDir}:${base}`;
}

function setPrInspectCache(scopedKey: string, data: PrInspectResponse) {
  if (prInspectCache.has(scopedKey)) {
    prInspectCache.delete(scopedKey);
  }
  prInspectCache.set(scopedKey, { data, fetchedAt: Date.now() });
  while (prInspectCache.size > PR_CACHE_MAX_ENTRIES) {
    const oldest = prInspectCache.keys().next().value;
    if (oldest === undefined) break;
    prInspectCache.delete(oldest);
  }
  notifyPrCache();
}

export function clearPrInspectCache(): void {
  prInspectCache.clear();
  inflightPrInspect.clear();
  notifyPrCache();
}

export function getCachedPr(
  hostId: string,
  refOrKey: Pick<PrReference, "repo" | "number"> | string,
  dir = ".",
): PrInspectResponse | null {
  const scopedKey = scopedPrCacheKey(hostId, refOrKey, dir);
  const entry = prInspectCache.get(scopedKey);
  if (!entry) return null;
  // Refresh LRU recency
  prInspectCache.delete(scopedKey);
  prInspectCache.set(scopedKey, entry);
  return entry.data;
}

export function isCachedPrFresh(
  hostId: string,
  refOrKey: Pick<PrReference, "repo" | "number"> | string,
  dir = ".",
): boolean {
  const scopedKey = scopedPrCacheKey(hostId, refOrKey, dir);
  const entry = prInspectCache.get(scopedKey);
  return Boolean(entry && Date.now() - entry.fetchedAt < PR_CACHE_TTL_MS);
}

export async function fetchPrInspectCached(
  host: PairedHost,
  ref: PrReference,
  dir: string,
  opts?: { force?: boolean; diff?: boolean; logs?: boolean },
): Promise<PrInspectResponse | null> {
  const normDir = (dir || ".").trim() || ".";
  const scopedKey = scopedPrCacheKey(host.id, ref, normDir);
  const existing = prInspectCache.get(scopedKey);
  const needDiff = Boolean(opts?.diff && !existing?.data.diff);
  const needLogs = Boolean(opts?.logs && !existing?.data.failed_logs);
  if (
    !opts?.force &&
    !needDiff &&
    !needLogs &&
    existing &&
    Date.now() - existing.fetchedAt < PR_CACHE_TTL_MS
  ) {
    return existing.data;
  }
  const reqKey = `${scopedKey}:${opts?.diff ? "d" : ""}:${opts?.logs ? "l" : ""}`;
  const inflight = inflightPrInspect.get(reqKey);
  if (inflight) return inflight;

  const p = duetApi
    .prInspect(host, {
      url: ref.url,
      number: ref.number,
      dir: dir || ".",
      diff: opts?.diff,
      logs: opts?.logs,
    })
    .then((res) => {
      if (res && (res.ok || res.number)) {
        const merged: PrInspectResponse = {
          ...res,
          diff: res.diff || existing?.data.diff || "",
          failed_logs: res.failed_logs || existing?.data.failed_logs || "",
        };
        setPrInspectCache(scopedKey, merged);
        return merged;
      }
      return res;
    })
    .catch(() => null)
    .finally(() => {
      inflightPrInspect.delete(reqKey);
    });

  inflightPrInspect.set(reqKey, p);
  return p;
}

export interface UsePrInspectOptions {
  dir?: string;
  enabled?: boolean;
  pollIntervalMs?: number;
}

/**
 * Reactive PR inspection hook:
 * - Subscribes to `prInspectCache` updates across all components.
 * - Automatically fetches uncached or stale PRs.
 * - Auto-polls `fetchPrInspectCached(..., { force: true })` every 10s while `checks_pending > 0`,
 *   pausing when backgrounded via `AppState` and cleaning up on unmount.
 */
export function usePrInspect(
  host: PairedHost | null | undefined,
  pr: PrReference | null | undefined,
  opts?: UsePrInspectOptions,
): {
  data: PrInspectResponse | null;
  loading: boolean;
  refresh: (force?: boolean) => Promise<PrInspectResponse | null>;
} {
  const dir = opts?.dir || ".";
  const enabled = opts?.enabled !== false;
  const pollIntervalMs = opts?.pollIntervalMs ?? PR_PENDING_POLL_MS;
  const hostId = host?.id || "";
  const prKey = pr ? prCacheKey(pr) : "";
  const targetKey = hostId && prKey ? scopedPrCacheKey(hostId, prKey, dir) : "";

  const [data, setData] = useState<PrInspectResponse | null>(() =>
    hostId && pr ? getCachedPr(hostId, pr, dir) : null,
  );
  const [loading, setLoading] = useState(false);
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const mountedRef = useRef(true);
  const hostRef = useRef(host);
  hostRef.current = host;
  const prRef = useRef(pr);
  prRef.current = pr;
  const targetKeyRef = useRef(targetKey);
  targetKeyRef.current = targetKey;
  const refreshSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    setAppActive(AppState.currentState === "active");
    const sub = AppState.addEventListener("change", (next) => {
      setAppActive(next === "active");
    });
    return () => sub.remove();
  }, [enabled]);

  // Sync from reactive cache on key change or any cache update
  useEffect(() => {
    refreshSeqRef.current += 1;
    setLoading(false);
    if (!hostId || !prKey) {
      setData(null);
      return;
    }
    const sync = () => {
      const cur = prRef.current;
      if (!cur) return;
      const hit = getCachedPr(hostId, cur, dir);
      setData((prev) => (prev === hit ? prev : hit));
    };
    sync();
    return subscribePrCache(sync);
  }, [hostId, prKey, dir]);

  const refresh = useCallback(
    async (force = false): Promise<PrInspectResponse | null> => {
      const h = hostRef.current;
      const ref = prRef.current;
      if (!h || !ref) return null;
      const reqTargetKey = scopedPrCacheKey(h.id, ref, dir);
      const seq = ++refreshSeqRef.current;
      setLoading(true);
      try {
        const res = await fetchPrInspectCached(h, ref, dir, { force });
        if (
          mountedRef.current &&
          refreshSeqRef.current === seq &&
          targetKeyRef.current === reqTargetKey &&
          res
        ) {
          setData(res);
        }
        return res;
      } finally {
        if (
          mountedRef.current &&
          refreshSeqRef.current === seq &&
          targetKeyRef.current === reqTargetKey
        ) {
          setLoading(false);
        }
      }
    },
    [dir],
  );

  // Auto-fetch uncached or stale PR metadata
  useEffect(() => {
    if (!enabled || !hostId || !prKey || !appActive) return;
    const h = hostRef.current;
    const ref = prRef.current;
    if (!h || !ref) return;
    if (isCachedPrFresh(hostId, ref, dir)) return;
    const reqTargetKey = scopedPrCacheKey(hostId, ref, dir);
    const seq = ++refreshSeqRef.current;
    let alive = true;
    setLoading(true);
    void fetchPrInspectCached(h, ref, dir)
      .then((res) => {
        if (
          alive &&
          mountedRef.current &&
          refreshSeqRef.current === seq &&
          targetKeyRef.current === reqTargetKey &&
          res
        ) {
          setData(res);
        }
      })
      .finally(() => {
        if (
          alive &&
          mountedRef.current &&
          refreshSeqRef.current === seq &&
          targetKeyRef.current === reqTargetKey
        ) {
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [enabled, hostId, prKey, dir, appActive]);

  // Auto-poll every 10s while checks are pending and app is foregrounded
  const hasPendingChecks = (data?.checks_pending ?? 0) > 0;
  useEffect(() => {
    if (!enabled || !hostId || !prKey || !hasPendingChecks || !appActive) return;
    const timer = setInterval(() => {
      const h = hostRef.current;
      const ref = prRef.current;
      if (!h || !ref) return;
      void fetchPrInspectCached(h, ref, dir, { force: true });
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [enabled, hostId, prKey, dir, hasPendingChecks, appActive, pollIntervalMs]);

  return { data, loading, refresh };
}
