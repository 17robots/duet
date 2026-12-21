import type { PrInspectResponse, RunDetailResponse } from "./types";

export interface PrReference {
  url: string;
  repo: string;
  number: string;
  titleHint?: string;
  draftHint?: boolean;
}

export type PrStateKind = "open" | "merged" | "draft" | "closed";

const PR_URL_RE =
  /https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#][^\s)\]`"'>]*)?/gi;

const GH_PR_CMD_SEG_RE =
  /\bgh\s+pr\s+(?:view|checks|merge|edit|comment|review|diff|ready|reopen|close|checkout)\b[^\n;&|`]*/gi;

export function normalizePrUrl(repo: string, number: string): string {
  return `https://github.com/${repo}/pull/${number}`;
}

export function parsePrUrl(rawUrl: string): PrReference | null {
  const m = /https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)/i.exec(
    rawUrl || "",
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

export function prCacheKey(ref: Pick<PrReference, "repo" | "number"> & { url?: string }): string {
  if (ref.repo && ref.number) return `${ref.repo.toLowerCase()}#${ref.number}`;
  return (ref.url || "").toLowerCase();
}

export function extractPrReferences(text: string, maxResults = 8): PrReference[] {
  if (!text) return [];
  const hasUrl = text.includes("github.com/") && text.includes("/pull/");
  const hasGhCmd = text.includes("gh pr ");
  if (!hasUrl && !hasGhCmd) return [];

  const seen = new Set<string>();
  const out: PrReference[] = [];
  const push = (repo: string, number: string) => {
    const key = `${repo.toLowerCase()}#${number}`;
    if (seen.has(key) || (maxResults > 0 && out.length >= maxResults)) return;
    seen.add(key);
    out.push({
      url: normalizePrUrl(repo, number),
      repo,
      number,
    });
  };

  if (hasUrl) {
    PR_URL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = PR_URL_RE.exec(text)) !== null) {
      push(m[1], m[2]);
      if (maxResults > 0 && out.length >= maxResults) return out;
    }
  }

  if (hasGhCmd) {
    GH_PR_CMD_SEG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = GH_PR_CMD_SEG_RE.exec(text)) !== null) {
      const seg = m[0];
      const repoMatch = seg.match(
        /(?:-R|--repo)(?:=|\s+)["']?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)["']?/i,
      );
      if (!repoMatch) continue;
      // Match either `gh pr <cmd> #123 ... -R owner/repo` or `gh pr <cmd> -R owner/repo #123`
      const numAfterCmd = seg.match(
        /\bgh\s+pr\s+(?:view|checks|merge|edit|comment|review|diff|ready|reopen|close|checkout)\s+#?(\d+)\b/i,
      );
      const numAfterRepo = seg.match(
        /(?:-R|--repo)(?:=|\s+)["']?[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+["']?[^\n]*?\s+#?(\d+)\b/i,
      );
      const num = numAfterCmd?.[1] || numAfterRepo?.[1];
      if (num) {
        push(repoMatch[1], num);
        if (maxResults > 0 && out.length >= maxResults) return out;
      }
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
          if (p) {
            ref = {
              ...p,
              titleHint: parsed.title || undefined,
              draftHint: Boolean(parsed.draft),
            };
          }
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

export function prAuthorLogin(author: { login?: string } | string | null | undefined): string {
  if (!author) return "";
  return typeof author === "string" ? author : author.login || "";
}

export function prStateKind(
  info: PrInspectResponse | null | undefined,
  draftHint?: boolean,
): PrStateKind {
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
  opts?: { includePassRatio?: boolean },
): { tone: "pass" | "fail" | "pending" | "none"; label: string } {
  if (!info || !info.checks || info.checks.length === 0) {
    return { tone: "none", label: "" };
  }
  const total = info.checks.length;
  const suffix = opts?.includePassRatio ? ` · ${info.checks_pass}/${total}` : "";
  if (info.checks_fail > 0) {
    return { tone: "fail", label: `${info.checks_fail} failed${suffix}` };
  }
  if (info.checks_pending > 0) {
    return { tone: "pending", label: `${info.checks_pending} running${suffix}` };
  }
  return { tone: "pass", label: `${info.checks_pass}/${total} checks` };
}
