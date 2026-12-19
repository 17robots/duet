import { duetApi } from "./api";
import type { PairedHost, PrInspectResponse, RunDetailResponse } from "./types";

export interface PrReference {
  url: string;
  repo: string;
  number: string;
  titleHint?: string;
  draftHint?: boolean;
}

const PR_URL_RE = /https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#][^\s)\]`"'>]*)?/gi;
const GH_PR_CMD_RE =
  /\bgh\s+pr\s+(?:view|checks|edit|merge|ready|review|comment|diff|close|reopen|checkout)\s+(?:#?(\d+))[^\n]*?(?:-R|--repo)\s+["']?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)["']?/gi;
const GH_PR_REPO_FIRST_RE =
  /\bgh\s+pr\s+(?:view|checks|edit|merge|ready|review|comment|diff|close|reopen|checkout)[^\n]*?(?:-R|--repo)\s+["']?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)["']?[^\n]*?\s+#?(\d+)\b/gi;

export function parsePrUrl(rawUrl: string): PrReference | null {
  const m = /https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)/i.exec(rawUrl || "");
  if (!m) return null;
  const repo = m[1];
  const number = m[2];
  return {
    url: `https://github.com/${repo}/pull/${number}`,
    repo,
    number,
  };
}

export function prCacheKey(ref: Pick<PrReference, "repo" | "number">): string {
  return `${ref.repo.toLowerCase()}#${ref.number}`;
}

export function extractPrReferences(text: string): PrReference[] {
  if (!text) return [];
  const hasUrl = text.includes("github.com/") && text.includes("/pull/");
  const hasGhCmd = text.includes("gh pr ");
  if (!hasUrl && !hasGhCmd) return [];
  const out: PrReference[] = [];
  const seen = new Set<string>();
  const pushRef = (repo: string, number: string) => {
    const key = `${repo.toLowerCase()}#${number}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      url: `https://github.com/${repo}/pull/${number}`,
      repo,
      number,
    });
  };
  if (hasUrl) {
    PR_URL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = PR_URL_RE.exec(text)) !== null) {
      pushRef(m[1], m[2]);
    }
  }
  if (hasGhCmd) {
    GH_PR_CMD_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = GH_PR_CMD_RE.exec(text)) !== null) {
      pushRef(m[2], m[1]);
    }
    GH_PR_REPO_FIRST_RE.lastIndex = 0;
    while ((m = GH_PR_REPO_FIRST_RE.exec(text)) !== null) {
      pushRef(m[1], m[2]);
    }
  }
  return out;
}

export function extractPrsFromDetail(detail: RunDetailResponse | null | undefined): PrReference[] {
  if (!detail) return [];
  const out: PrReference[] = [];
  const seen = new Set<string>();
  const push = (ref: PrReference) => {
    const k = prCacheKey(ref);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(ref);
  };
  for (const ev of detail.events ?? []) {
    if (!ev.text) continue;
    if (ev.kind === "pr_opened" || ev.kind === "pr_linked") {
      let ref: PrReference | null = null;
      try {
        const parsed = JSON.parse(ev.text) as { url?: string; title?: string; draft?: boolean };
        if (parsed?.url) {
          const p = parsePrUrl(parsed.url);
          if (p) ref = { ...p, titleHint: parsed.title || undefined, draftHint: Boolean(parsed.draft) };
        }
      } catch {}
      if (!ref) ref = parsePrUrl(ev.text);
      if (ref) push(ref);
    } else if (ev.kind === "command" || ev.kind === "tool" || ev.kind === "info") {
      for (const r of extractPrReferences(ev.text)) push(r);
    }
  }
  for (const st of detail.steps ?? []) {
    if (st.output) {
      for (const r of extractPrReferences(st.output)) push(r);
    }
  }
  return out;
}

export type PrStateKind = "open" | "merged" | "draft" | "closed";

export function prStateKind(info: PrInspectResponse | null | undefined, draftHint?: boolean): PrStateKind {
  if (!info) return draftHint ? "draft" : "open";
  const st = (info.state || "").toUpperCase();
  if (st === "MERGED") return "merged";
  if (st === "CLOSED") return "closed";
  if (info.is_draft) return "draft";
  return "open";
}

export function prStateLabel(kind: PrStateKind): string {
  if (kind === "merged") return "Merged";
  if (kind === "closed") return "Closed";
  if (kind === "draft") return "Draft";
  return "Open";
}

export function prChecksSummary(
  info: PrInspectResponse | null | undefined,
): { tone: "pass" | "fail" | "pending" | "none"; label: string } {
  if (!info || !info.checks || info.checks.length === 0) {
    return { tone: "none", label: "" };
  }
  if (info.checks_fail > 0) {
    return { tone: "fail", label: `${info.checks_fail} failed` };
  }
  if (info.checks_pending > 0) {
    return { tone: "pending", label: `${info.checks_pending} running` };
  }
  return { tone: "pass", label: `${info.checks_pass}/${info.checks.length} checks` };
}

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
