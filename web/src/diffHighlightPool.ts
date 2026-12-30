import { createSignal } from "solid-js";

const MAX_CACHE_ENTRIES = 4000;
const WORKER_POOL_SIZE = 2;

const cache = new Map<string, string>();
const inflight = new Set<string>();
const pendingQueue = new Map<string, { key: string; text: string; lang: string }>();

const [batchVersion, setBatchVersion] = createSignal(0);

let workers: Worker[] = [];
let workerInitFailed = false;
let rrIdx = 0;
let batchSeq = 0;
let flushRaf: number | null = null;

function setCacheBounded(key: string, html: string) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, html);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function ensureWorkers(): boolean {
  if (workers.length > 0) return true;
  if (workerInitFailed || typeof Worker === "undefined") return false;
  try {
    for (let i = 0; i < WORKER_POOL_SIZE; i++) {
      const w = new Worker(new URL("./diffHighlightWorker.ts", import.meta.url), {
        type: "module",
      });
      w.addEventListener("message", (ev: MessageEvent<{ batchId: number; results: Array<{ key: string; html: string }> }>) => {
        const res = ev.data?.results;
        if (!Array.isArray(res) || res.length === 0) return;
        for (const r of res) {
          inflight.delete(r.key);
          setCacheBounded(r.key, r.html);
        }
        setBatchVersion((v) => v + 1);
      });
      w.addEventListener("error", () => {
        workerInitFailed = true;
      });
      workers.push(w);
    }
    return true;
  } catch {
    workerInitFailed = true;
    return false;
  }
}

function flushQueue() {
  flushRaf = null;
  if (pendingQueue.size === 0) return;
  if (!ensureWorkers()) {
    pendingQueue.clear();
    return;
  }
  const items = Array.from(pendingQueue.values());
  pendingQueue.clear();
  // Shard across worker pool so large diffs highlight in parallel off the main thread
  const shardSize = Math.max(1, Math.ceil(items.length / workers.length));
  for (let i = 0; i < items.length; i += shardSize) {
    const slice = items.slice(i, i + shardSize);
    const worker = workers[rrIdx++ % workers.length];
    const batchId = ++batchSeq;
    for (const it of slice) inflight.add(it.key);
    worker.postMessage({ batchId, items: slice });
  }
}

function scheduleFlush() {
  if (flushRaf !== null) return;
  if (typeof requestAnimationFrame === "function") {
    flushRaf = requestAnimationFrame(flushQueue);
  } else {
    flushRaf = setTimeout(flushQueue, 0) as unknown as number;
  }
}

export function diffHighlightCacheKey(text: string, lang: string): string {
  return `${lang}\u0000${text}`;
}

/**
 * Reactive version counter incremented whenever off-thread worker highlight batches complete.
 */
export function diffHighlightWorkerVersion(): number {
  return batchVersion();
}

/**
 * Returns cached syntax-highlighted HTML for a diff line if available; otherwise queues
 * it for off-main-thread Web Worker highlighting and returns null so the caller can
 * paint escaped text immediately on frame 0 without blocking scroll.
 */
export function lookupOrQueueDiffHighlight(text: string, lang: string): string | null {
  if (!text || !lang || text.length > 2000) return null;
  const key = diffHighlightCacheKey(text, lang);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  if (!workerInitFailed && typeof Worker !== "undefined") {
    if (!inflight.has(key) && !pendingQueue.has(key)) {
      pendingQueue.set(key, { key, text, lang });
      scheduleFlush();
    }
    return null;
  }
  return null;
}

export function isDiffWorkerPoolAvailable(): boolean {
  return !workerInitFailed && typeof Worker !== "undefined";
}

export function seedDiffHighlightCacheForTest(text: string, lang: string, html: string): void {
  setCacheBounded(diffHighlightCacheKey(text, lang), html);
  setBatchVersion((v) => v + 1);
}

export function clearDiffHighlightCache(): void {
  cache.clear();
  inflight.clear();
  pendingQueue.clear();
}
