import { Show, createEffect, createMemo, createSignal } from "solid-js";
import {
  extractPrReferences,
  extractPrsFromDetail,
  normalizePrUrl,
  parsePrUrl,
  prAuthorLogin,
  prCacheKey,
  prChecksSummary as corePrChecksSummary,
  prStateKind,
  prStateLabel,
  type PrReference,
  type PrStateKind,
} from "@duet/core/pr";
import { api, onApiTargetChange } from "./api";
import { IconGitPr } from "./icons";
import { Spinner } from "./PrShared";
import type { PrInspectResponse } from "./types";
import { safeHttpUrl } from "./urlSafety";

export {
  extractPrReferences,
  extractPrsFromDetail,
  normalizePrUrl,
  parsePrUrl,
  prAuthorLogin,
  prCacheKey,
  prStateKind,
  prStateLabel,
  type PrReference,
  type PrStateKind,
};

export function openInExternalBrowser(url: string) {
  const safe = safeHttpUrl(url);
  if (!safe) return;
  void api
    .openExternalUrl(safe)
    .then((res) => {
      if (!res?.ok) {
        window.open(safe, "_blank", "noopener,noreferrer");
      }
    })
    .catch(() => {
      window.open(safe, "_blank", "noopener,noreferrer");
    });
}

// Shared reactive PR inspect cache across all inline cards & the side Peek Drawer
interface PrCacheEntry {
  data: PrInspectResponse;
  fetchedAt: number;
}

const prCache = new Map<string, PrCacheEntry>();
const prInFlight = new Map<string, Promise<PrInspectResponse | null>>();
const [prCacheTick, setPrCacheTick] = createSignal(0);
let prCacheEpoch = 0;

onApiTargetChange(() => {
  prCacheEpoch += 1;
  prCache.clear();
  prInFlight.clear();
  setPrCacheTick((v) => v + 1);
});

const PR_CACHE_TTL_MS = 45_000;
const PR_CACHE_MAX_ENTRIES = 128;
const PR_LIVE_POLL_MS = 10_000;

interface MountedPrWatch {
  ref: PrReference;
  dir: string;
  count: number;
}

const mountedPrWatchers = new Map<string, MountedPrWatch>();
let prLivePollTimer: number | null = null;
let prFocusListenersAttached = false;

function isPrEntryOpenAndPending(key: string): boolean {
  const entry = prCache.get(key);
  if (!entry) return false;
  const d = entry.data;
  const st = (d.state || "").toUpperCase();
  if (st === "MERGED" || st === "CLOSED") return false;
  return (d.checks_pending ?? 0) > 0;
}

export function isPrCacheStale(key: string): boolean {
  const entry = prCache.get(key);
  if (!entry) return true;
  return Date.now() - entry.fetchedAt >= PR_CACHE_TTL_MS;
}

function pollActiveWatchers(refreshStale = false) {
  if (typeof document !== "undefined" && document.hidden) return;
  for (const [key, watch] of mountedPrWatchers.entries()) {
    const entry = prCache.get(key);
    const st = (entry?.data.state || "").toUpperCase();
    if (st === "MERGED" || st === "CLOSED") continue;
    if (isPrEntryOpenAndPending(key) || (refreshStale && isPrCacheStale(key))) {
      void fetchPrInspectCached(watch.ref, watch.dir, { force: true });
    }
  }
}

function onPrWindowWake() {
  if (typeof document !== "undefined" && document.hidden) return;
  pollActiveWatchers(true);
}

function ensureLiveCoordinator() {
  if (typeof window === "undefined") return;
  if (mountedPrWatchers.size > 0) {
    if (prLivePollTimer === null) {
      prLivePollTimer = window.setInterval(() => pollActiveWatchers(false), PR_LIVE_POLL_MS);
    }
    if (!prFocusListenersAttached) {
      prFocusListenersAttached = true;
      window.addEventListener("focus", onPrWindowWake);
      document.addEventListener("visibilitychange", onPrWindowWake);
    }
  } else {
    if (prLivePollTimer !== null) {
      window.clearInterval(prLivePollTimer);
      prLivePollTimer = null;
    }
    if (prFocusListenersAttached) {
      prFocusListenersAttached = false;
      window.removeEventListener("focus", onPrWindowWake);
      document.removeEventListener("visibilitychange", onPrWindowWake);
    }
  }
}

export function registerPrLiveWatch(ref: PrReference, dir: string): () => void {
  const key = prCacheKey(ref);
  const existing = mountedPrWatchers.get(key);
  if (existing) {
    existing.count += 1;
    existing.ref = ref;
    existing.dir = dir;
  } else {
    mountedPrWatchers.set(key, { ref, dir, count: 1 });
  }
  ensureLiveCoordinator();
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const cur = mountedPrWatchers.get(key);
    if (!cur) return;
    cur.count -= 1;
    if (cur.count <= 0) {
      mountedPrWatchers.delete(key);
    }
    ensureLiveCoordinator();
  };
}

function setPrCacheEntry(key: string, entry: PrCacheEntry) {
  if (prCache.has(key)) {
    prCache.delete(key);
  }
  prCache.set(key, entry);
  while (prCache.size > PR_CACHE_MAX_ENTRIES) {
    const oldestKey = prCache.keys().next().value;
    if (oldestKey === undefined) break;
    prCache.delete(oldestKey);
  }
}



export function getCachedPr(key: string): PrInspectResponse | null {
  void prCacheTick();
  return prCache.get(key)?.data ?? null;
}

export function peekCachedPr(key: string): PrInspectResponse | null {
  return prCache.get(key)?.data ?? null;
}

export function primePrCache(key: string, data: PrInspectResponse) {
  setPrCacheEntry(key, { data, fetchedAt: Date.now() });
  setPrCacheTick((v) => v + 1);
}

export async function fetchPrInspectCached(
  ref: PrReference,
  dir: string,
  opts?: { force?: boolean; diff?: boolean; logs?: boolean },
): Promise<PrInspectResponse | null> {
  const key = prCacheKey(ref);
  const wantDiff = Boolean(opts?.diff);
  const wantLogs = Boolean(opts?.logs);
  const existing = prCache.get(key);
  if (
    !opts?.force &&
    existing &&
    Date.now() - existing.fetchedAt < PR_CACHE_TTL_MS &&
    (!wantDiff || existing.data.diff.length > 0) &&
    (!wantLogs || existing.data.checks_fail === 0 || existing.data.failed_logs.length > 0)
  ) {
    // Refresh LRU recency on hit
    prCache.delete(key);
    prCache.set(key, existing);
    return existing.data;
  }

  const inflightKey = `${key}:${wantDiff ? "d" : ""}${wantLogs ? "l" : ""}`;
  const pending = prInFlight.get(inflightKey);
  if (pending) return pending;

  const epoch = prCacheEpoch;
  const p = api
    .prInspect({
      url: ref.url,
      number: ref.number,
      dir: dir || ".",
      diff: wantDiff,
      logs: wantLogs,
    })
    .then((res) => {
      if (epoch !== prCacheEpoch) return null;
      if (res && res.ok) {
        const prev = prCache.get(key)?.data;
        const merged: PrInspectResponse = {
          ...res,
          diff: res.diff || prev?.diff || "",
          failed_logs: res.failed_logs || (res.checks_fail > 0 ? prev?.failed_logs || "" : ""),
        };
        setPrCacheEntry(key, { data: merged, fetchedAt: Date.now() });
        setPrCacheTick((v) => v + 1);
        return merged;
      }
      return res;
    })
    .catch(() => null)
    .finally(() => {
      if (prInFlight.get(inflightKey) === p) {
        prInFlight.delete(inflightKey);
      }
    });

  prInFlight.set(inflightKey, p);
  return p;
}

export function prChecksSummary(info: PrInspectResponse | null): {
  tone: "pass" | "fail" | "pending" | "none";
  label: string;
} {
  return corePrChecksSummary(info, { includePassRatio: true });
}

export interface InlinePrCardProps {
  pr: PrReference;
  dir: string;
  active?: boolean;
  onPeek: (pr: PrReference) => void;
}

export function InlinePrCard(props: InlinePrCardProps) {
  const key = createMemo(() => prCacheKey(props.pr));
  const info = createMemo(() => getCachedPr(key()));
  const [loading, setLoading] = createSignal(false);
  const [refreshing, setRefreshing] = createSignal(false);

  createEffect(
    () => [props.pr.url, props.pr.number, props.dir] as const,
    ([, , dir]) => {
      const k = prCacheKey(props.pr);
      const unregister = registerPrLiveWatch(props.pr, dir);
      const cached = peekCachedPr(k);
      if (!cached || isPrCacheStale(k)) {
        if (!cached) setLoading(true);
        void fetchPrInspectCached(props.pr, dir, { force: Boolean(cached) }).finally(() =>
          setLoading(false),
        );
      }
      return unregister;
    },
  );

  const handleManualRefresh = async (e: MouseEvent) => {
    e.stopPropagation();
    if (refreshing()) return;
    setRefreshing(true);
    try {
      await fetchPrInspectCached(props.pr, props.dir, { force: true });
    } finally {
      setRefreshing(false);
    }
  };

  const kind = createMemo(() => prStateKind(info(), props.pr.draftHint));
  const checks = createMemo(() => prChecksSummary(info()));
  const titleText = createMemo(
    () => info()?.title || props.pr.titleHint || `Pull Request #${props.pr.number}`,
  );
  const compactChecks = createMemo(() => {
    const i = info();
    const total = i?.checks?.length ?? 0;
    if (!i || total === 0) return null;
    if (i.checks_fail > 0) return { tone: "fail" as const, text: `✕ ${i.checks_fail} failed` };
    if (i.checks_pending > 0) {
      return {
        tone: "pending" as const,
        text: `checks running (${i.checks_pass}/${total})`,
      };
    }
    return { tone: "pass" as const, text: `✓ ${i.checks_pass}/${total}` };
  });

  return (
    <div
      class={`pr-inline-card st-${kind()} ${props.active ? "is-peeking" : ""}`}
      role="button"
      tabindex={0}
      title={`${info()?.repo || props.pr.repo}#${props.pr.number} · ${titleText()} — click to inspect checks & details`}
      onClick={(e) => {
        e.stopPropagation();
        props.onPeek(props.pr);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          props.onPeek(props.pr);
        }
      }}
    >
      <span class={`pr-inline-glyph st-${kind()}`} aria-hidden="true">
        <Show when={loading() && !info()} fallback={<IconGitPr size={13} />}>
          <Spinner size={11} />
        </Show>
      </span>
      <span class="pr-inline-num">#{props.pr.number}</span>
      <span class="pr-inline-title">{titleText()}</span>
      <span class={`pr-inline-state st-${kind()}`}>{prStateLabel(kind())}</span>
      <Show when={compactChecks()}>
        {(ck) => (
          <span class={`pr-inline-chk tone-${ck().tone}`} title={checks().label}>
            <Show when={ck().tone === "pending"}>
              <Spinner size={11} />
            </Show>
            <span>{ck().text}</span>
          </span>
        )}
      </Show>
      <Show when={loading() && !info()}>
        <span class="pr-inline-loading" style="display:inline-flex;align-items:center;gap:4px;">
          <Spinner size={11} />
        </span>
      </Show>
      <button
        type="button"
        class={`pr-inline-refresh ${refreshing() ? "is-busy" : ""}`}
        title={`Refresh PR #${props.pr.number} status & checks`}
        aria-label={`Refresh PR #${props.pr.number}`}
        disabled={refreshing()}
        onClick={(e) => void handleManualRefresh(e)}
      >
        <Show when={refreshing()} fallback="↻">
          <Spinner size={10} />
        </Show>
      </button>
      <button
        type="button"
        class="pr-inline-ext"
        title={`Open ${props.pr.url} in browser`}
        aria-label={`Open PR #${props.pr.number} in browser`}
        onClick={(e) => {
          e.stopPropagation();
          openInExternalBrowser(info()?.url || props.pr.url);
        }}
      >
        ↗
      </button>
    </div>
  );
}
