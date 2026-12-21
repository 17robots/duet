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
const PR_CACHE_TTL_MS = 25_000;
const PR_CACHE_MAX_ENTRIES = 25;

function scopedPrCacheKey(hostId: string, refOrKey: Pick<PrReference, "repo" | "number"> | string): string {
  const base = typeof refOrKey === "string" ? refOrKey : prCacheKey(refOrKey);
  return `${hostId}:${base}`;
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
}

export function clearPrInspectCache(): void {
  prInspectCache.clear();
  inflightPrInspect.clear();
}

export function getCachedPr(
  hostId: string,
  refOrKey: Pick<PrReference, "repo" | "number"> | string,
): PrInspectResponse | null {
  const scopedKey = scopedPrCacheKey(hostId, refOrKey);
  const entry = prInspectCache.get(scopedKey);
  if (!entry) return null;
  // Refresh LRU recency
  prInspectCache.delete(scopedKey);
  prInspectCache.set(scopedKey, entry);
  return entry.data;
}

export async function fetchPrInspectCached(
  host: PairedHost,
  ref: PrReference,
  dir: string,
  opts?: { force?: boolean; diff?: boolean; logs?: boolean },
): Promise<PrInspectResponse | null> {
  const scopedKey = scopedPrCacheKey(host.id, ref);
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
