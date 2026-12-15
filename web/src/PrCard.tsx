import { Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconGitPr } from "./icons";
import type { PrInspectResponse } from "./types";

export interface PrReference {
  url: string;
  repo: string;
  number: string;
  titleHint?: string;
  draftHint?: boolean;
}

const GH_PR_URL_RE =
  /https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)(?:\/[A-Za-z0-9_./-]*)?(?:#[A-Za-z0-9_.-]+)?/g;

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
  if (!text || !text.includes("github.com/") || !text.includes("/pull/")) return [];
  const seen = new Set<string>();
  const out: PrReference[] = [];
  GH_PR_URL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = GH_PR_URL_RE.exec(text)) !== null) {
    const repo = m[1];
    const number = m[2];
    const key = `${repo.toLowerCase()}#${number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      url: normalizePrUrl(repo, number),
      repo,
      number,
    });
    if (out.length >= 8) break;
  }
  return out;
}

export function openInExternalBrowser(url: string) {
  const target = (url || "").trim();
  if (!target) return;
  void api
    .openExternalUrl(target)
    .then((res) => {
      if (!res?.ok) {
        window.open(target, "_blank", "noopener,noreferrer");
      }
    })
    .catch(() => {
      window.open(target, "_blank", "noopener,noreferrer");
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

export function prCacheKey(ref: Pick<PrReference, "url" | "repo" | "number">): string {
  if (ref.repo && ref.number) return `${ref.repo.toLowerCase()}#${ref.number}`;
  return ref.url.toLowerCase();
}

export function getCachedPr(key: string): PrInspectResponse | null {
  void prCacheTick();
  return prCache.get(key)?.data ?? null;
}

export function primePrCache(key: string, data: PrInspectResponse) {
  prCache.set(key, { data, fetchedAt: Date.now() });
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
        prCache.set(key, { data: merged, fetchedAt: Date.now() });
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
  const reviewLabel = createMemo(() => {
    const rd = (info()?.review_decision || "").toUpperCase();
    if (rd === "APPROVED") return { tone: "pass", text: "Approved" };
    if (rd === "CHANGES_REQUESTED") return { tone: "fail", text: "Changes requested" };
    if (rd === "REVIEW_REQUIRED") return { tone: "muted", text: "Review required" };
    return null;
  });

  return (
    <div
      class={`pr-inline-card st-${kind()} ${props.active ? "is-peeking" : ""}`}
      role="button"
      tabindex={0}
      title="Peek Pull Request & CI checks"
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
      <div class={`pr-inline-icon st-${kind()}`} aria-hidden="true">
        <IconGitPr size={15} />
      </div>

      <div class="pr-inline-main">
        <div class="pr-inline-top">
          <span class="pr-inline-num">#{props.pr.number}</span>
          <span class="pr-inline-title">{titleText()}</span>
          <span class={`pr-state-pill st-${kind()}`}>{prStateLabel(kind())}</span>
        </div>

        <div class="pr-inline-meta">
          <span class="pr-inline-repo">{info()?.repo || props.pr.repo}</span>
          <Show when={info()?.head_ref}>
            <span class="pr-branch-pill" title={`${info()!.head_ref} → ${info()!.base_ref}`}>
              <span class="pr-branch-head">{info()!.head_ref}</span>
              <span class="pr-branch-arrow">→</span>
              <span class="pr-branch-base">{info()!.base_ref}</span>
            </span>
          </Show>
          <Show when={info() && (info()!.additions > 0 || info()!.deletions > 0)}>
            <span class="pr-diff-stat">
              <span class="add">+{info()!.additions}</span>
              <span class="del">-{info()!.deletions}</span>
              <Show when={info()!.changed_files > 0}>
                <span class="files">{info()!.changed_files}f</span>
              </Show>
            </span>
          </Show>
          <Show when={reviewLabel()}>
            {(rv) => <span class={`pr-review-pill tone-${rv().tone}`}>{rv().text}</span>}
          </Show>
          <Show when={checks().tone !== "none"}>
            <span class={`pr-checks-pill tone-${checks().tone}`}>
              <span class={`pr-chk-dot tone-${checks().tone}`} />
              <span>{checks().label}</span>
            </span>
          </Show>
          <Show when={loading() && !info()}>
            <span class="pr-inline-loading">Loading checks…</span>
          </Show>
        </div>
      </div>

      <div class="pr-inline-actions" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          class={`pr-inline-btn ${props.active ? "active" : ""}`}
          title="Inspect PR checks & details in side drawer"
          onClick={() => props.onPeek(props.pr)}
        >
          {props.active ? "Peeking" : "Checks"}
        </button>
        <button
          type="button"
          class="pr-inline-btn browser"
          title={`Open ${props.pr.url} in browser`}
          onClick={() => openInExternalBrowser(info()?.url || props.pr.url)}
        >
          ↗
        </button>
      </div>
    </div>
  );
}
