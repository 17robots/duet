import { Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconGitPr } from "./icons";
import type { PrInspectResponse } from "./types";
import { safeHttpUrl } from "./urlSafety";

export interface PrReference {
  url: string;
  repo: string;
  number: string;
  titleHint?: string;
  draftHint?: boolean;
}

const GH_PR_URL_RE =
  /https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)(?:\/[A-Za-z0-9_./-]*)?(?:#[A-Za-z0-9_.-]+)?/g;

const GH_PR_CMD_RE =
  /\bgh\s+pr\s+(?:view|checks|merge|edit|comment|review|diff|ready|reopen|close|checkout)\b[^\n;&|]*/g;

export function normalizePrUrl(repo: string, number: string): string {
  return `https://github.com/${repo}/pull/${number}`;
}

export function parsePrUrl(rawUrl: string): PrReference | null {
  const m = rawUrl.match(
    /https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)/i,
  );
  if (!m) return null;
  const repo = m[1];
  const number = m[2];
  return {
    url: normalizePrUrl(repo, number),
    repo,
    number,
  };
}

export function extractPrReferences(text: string): PrReference[] {
  if (!text) return [];
  const hasUrl = text.includes("github.com/") && text.includes("/pull/");
  const hasGhCmd = text.includes("gh pr ");
  if (!hasUrl && !hasGhCmd) return [];

  const seen = new Set<string>();
  const out: PrReference[] = [];
  const push = (repo: string, number: string) => {
    const key = `${repo.toLowerCase()}#${number}`;
    if (seen.has(key) || out.length >= 8) return;
    seen.add(key);
    out.push({
      url: normalizePrUrl(repo, number),
      repo,
      number,
    });
  };

  if (hasUrl) {
    GH_PR_URL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = GH_PR_URL_RE.exec(text)) !== null) {
      push(m[1], m[2]);
      if (out.length >= 8) return out;
    }
  }

  if (hasGhCmd) {
    GH_PR_CMD_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = GH_PR_CMD_RE.exec(text)) !== null) {
      const seg = m[0];
      const repoMatch = seg.match(/(?:-R|--repo)(?:=|\s+)["']?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)["']?/);
      const numMatch = seg.match(
        /\bgh\s+pr\s+(?:view|checks|merge|edit|comment|review|diff|ready|reopen|close|checkout)\s+#?(\d+)\b/,
      );
      if (repoMatch && numMatch) {
        push(repoMatch[1], numMatch[1]);
        if (out.length >= 8) return out;
      }
    }
  }

  return out;
}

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

const PR_CACHE_TTL_MS = 45_000;
const PR_CACHE_MAX_ENTRIES = 128;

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

export function prCacheKey(ref: Pick<PrReference, "url" | "repo" | "number">): string {
  if (ref.repo && ref.number) return `${ref.repo.toLowerCase()}#${ref.number}`;
  return ref.url.toLowerCase();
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

  const p = api
    .prInspect({
      url: ref.url,
      number: ref.number,
      dir: dir || ".",
      diff: wantDiff,
      logs: wantLogs,
    })
    .then((res) => {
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
      prInFlight.delete(inflightKey);
    });

  prInFlight.set(inflightKey, p);
  return p;
}

export function prStateKind(
  info: PrInspectResponse | null,
  draftHint?: boolean,
): "open" | "draft" | "merged" | "closed" {
  if (!info) return draftHint ? "draft" : "open";
  const st = (info.state || "").toUpperCase();
  if (st === "MERGED") return "merged";
  if (st === "CLOSED") return "closed";
  if (info.is_draft) return "draft";
  return "open";
}

export function prStateLabel(kind: "open" | "draft" | "merged" | "closed"): string {
  if (kind === "merged") return "Merged";
  if (kind === "closed") return "Closed";
  if (kind === "draft") return "Draft";
  return "Open";
}

export function prChecksSummary(info: PrInspectResponse | null): {
  tone: "pass" | "fail" | "pending" | "none";
  label: string;
} {
  if (!info) return { tone: "none", label: "" };
  const total = info.checks?.length ?? 0;
  if (total === 0) return { tone: "none", label: "" };
  if (info.checks_fail > 0) {
    return {
      tone: "fail",
      label: `${info.checks_fail} failed · ${info.checks_pass}/${total}`,
    };
  }
  if (info.checks_pending > 0) {
    return {
      tone: "pending",
      label: `${info.checks_pending} running · ${info.checks_pass}/${total}`,
    };
  }
  return {
    tone: "pass",
    label: `${info.checks_pass}/${total} checks`,
  };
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

  createEffect(
    () => [props.pr.url, props.dir] as const,
    ([, dir]) => {
      if (getCachedPr(prCacheKey(props.pr))) return;
      setLoading(true);
      void fetchPrInspectCached(props.pr, dir).finally(() => setLoading(false));
    },
  );

  const kind = createMemo(() => prStateKind(info(), props.pr.draftHint));
  const checks = createMemo(() => prChecksSummary(info()));
  const titleText = createMemo(
    () => info()?.title || props.pr.titleHint || `Pull Request #${props.pr.number}`,
  );
  const compactChecks = createMemo(() => {
    const i = info();
    const total = i?.checks?.length ?? 0;
    if (!i || total === 0) return null;
    if (i.checks_fail > 0) return { tone: "fail" as const, text: `${i.checks_fail} failed` };
    if (i.checks_pending > 0) return { tone: "pending" as const, text: `${i.checks_pass}/${total}` };
    return { tone: "pass" as const, text: `${i.checks_pass}/${total}` };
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
        <IconGitPr size={13} />
      </span>
      <span class="pr-inline-num">#{props.pr.number}</span>
      <span class="pr-inline-title">{titleText()}</span>
      <span class={`pr-inline-state st-${kind()}`}>{prStateLabel(kind())}</span>
      <Show when={compactChecks()}>
        {(ck) => (
          <span class={`pr-inline-chk tone-${ck().tone}`} title={checks().label}>
            <span class={`pr-chk-dot tone-${ck().tone}`} />
            <span>{ck().text}</span>
          </span>
        )}
      </Show>
      <Show when={loading() && !info()}>
        <span class="pr-inline-loading">…</span>
      </Show>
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
