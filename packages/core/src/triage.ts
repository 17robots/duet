import type { RunRecord } from "./types";

export type RunLifecycleState = "working" | "input" | "failed" | "limited" | "woke" | "done" | "";
export type RunStatusTone = "warn" | "accent" | "err" | "ok" | "dim";
export type NavScopeFilter = "all" | "active" | "waiting";

export const TILE_JUMP_KEYS = "123456789abcdefghijklmnopqrstuvwxyz";

/** Unified settled check across Web and Mobile (honors both `archived` and `settled_at > 0`). */
export function isRunSettled(r: { archived?: boolean; settled_at?: number | null }): boolean {
  return Boolean(r.archived) || (r.settled_at ?? 0) > 0;
}

/** True when a run belongs on the active workspace stage / strip (not settled, subagent, snoozed, or vaulted). */
export function isRunActiveOnStage(
  r: Pick<RunRecord, "archived" | "settled_at" | "thread_kind" | "vault_archived_at" | "snoozed_until">,
  now = Date.now(),
): boolean {
  if (isRunSettled(r)) return false;
  if (r.thread_kind === "subagent") return false;
  if (r.vault_archived_at && r.vault_archived_at > 0) return false;
  if (r.snoozed_until && r.snoozed_until > now) return false;
  return true;
}

/** Unified run status classifier shared across Web Navigator, Mobile Drawer, Overview, and Badges. */
export function classifyRunState(
  run: { status?: string; woke_from_snooze?: boolean },
  liveStatus?: string,
  unread = false,
): RunLifecycleState {
  const st = (liveStatus || run.status || "").toLowerCase();
  if (st === "waiting_approval" || st === "waiting_input" || st === "needs_input" || st === "paused") {
    return "input";
  }
  if (st === "rate_limited") return "limited";
  if (st === "error" || st === "failed") return "failed";
  if (st === "running" || st === "starting" || st === "queued" || st === "pending") return "working";
  if (run.woke_from_snooze) return "woke";
  if (unread && (st === "completed" || st === "done" || st === "idle")) return "done";
  if (st === "completed" || st === "done") return "done";
  return "";
}

export function isRunActive(
  run: { status?: string; woke_from_snooze?: boolean },
  unread = false,
  liveStatus?: string,
): boolean {
  const st = classifyRunState(run, liveStatus, unread);
  return st === "working" || st === "input" || st === "woke" || st === "failed" || st === "limited" || unread;
}

export function isRunWaiting(
  run: { status?: string; woke_from_snooze?: boolean },
  unread = false,
  liveStatus?: string,
): boolean {
  const st = classifyRunState(run, liveStatus, unread);
  return st === "input" || st === "woke" || st === "failed" || st === "limited" || (unread && st === "done");
}

/** Unified status dot/badge tone so waiting_input, rate_limited, and woke never color green. */
export function computeRunStatusTone(
  run: { status?: string; woke_from_snooze?: boolean },
  liveStatus?: string,
  unread = false,
): RunStatusTone {
  const st = classifyRunState(run, liveStatus, unread);
  if (st === "input" || st === "woke" || st === "limited") return "warn";
  if (st === "working") return "accent";
  if (st === "failed") return "err";
  if (st === "done") return "ok";
  return "dim";
}

const SNIPPET_WRAPPER_RE =
  /<(?:duet_context|side_chat|file|git_diff|terminal_tail|open_prs|skill|command|pasted_snippet|project_rules|user_instructions|SYSTEM_MESSAGE|ADDITIONAL_METADATA)\b[^>]*>[\s\S]*?<\/(?:duet_context|side_chat|file|git_diff|terminal_tail|open_prs|skill|command|pasted_snippet|project_rules|user_instructions|SYSTEM_MESSAGE|ADDITIONAL_METADATA)>/gi;

export const CLEAN_SNIPPET_CACHE_MAX = 2048;
const cleanSnippetCache = new Map<string, string>();

/** Clear the cleanSnippet memoization cache (primarily for tests). */
export function clearCleanSnippetCache(): void {
  cleanSnippetCache.clear();
}

/** Current entry count in the cleanSnippet memoization cache (primarily for tests). */
export function cleanSnippetCacheSize(): number {
  return cleanSnippetCache.size;
}

export function cleanSnippet(raw: string): string {
  if (!raw) return "";
  const cached = cleanSnippetCache.get(raw);
  if (cached !== undefined) {
    // Promote hits to MRU once cache exceeds half capacity so hot prompts stay resident without mutating on small caches
    if (cleanSnippetCache.size > CLEAN_SNIPPET_CACHE_MAX >> 1) {
      cleanSnippetCache.delete(raw);
      cleanSnippetCache.set(raw, cached);
    }
    return cached;
  }
  let cleaned = raw
    .replace(SNIPPET_WRAPPER_RE, " ")
    .replace(/<\/?USER_REQUEST>/gi, " ")
    .replace(/\[Attached image "([^"]+)" saved at:\s*([^\]]+)\]/g, "")
    .replace(/\[Attached file "([^"]+)" \([^)]+\) saved at:\s*([^\]]+)\]/g, "")
    .replace(/!?\[Attached (?:image|file):[^\]]+\]\([^)]+\)/gi, "")
    .replace(/!\[[^\]]*\]\(t3-context:\/\/[^)]+\)/gi, "");
  // Strip leading unclosed context wrapper if a prompt snippet was truncated mid-tag
  if (/^\s*<(?:duet_context|side_chat)\b/i.test(cleaned)) {
    cleaned = "";
  }
  const result = cleaned
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleanSnippetCache.size >= CLEAN_SNIPPET_CACHE_MAX) {
    const oldestKey = cleanSnippetCache.keys().next().value;
    if (oldestKey !== undefined) {
      cleanSnippetCache.delete(oldestKey);
    }
  }
  cleanSnippetCache.set(raw, result);
  return result;
}

export function formatAgo(ts: number, now = Date.now()): string {
  if (!ts || ts <= 0) return "";
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 60) return "now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86400)}d`;
}

export function runDisplayTitle(
  r: { title?: string; prompt?: string },
  fallback = "Untitled thread",
): string {
  const t = (r.title || "").trim();
  if (t) return t;
  const cleaned = cleanSnippet(r.prompt || "");
  if (cleaned) return cleaned.slice(0, 72);
  return fallback;
}

export function normalizeWorkspaceSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function wsDigitForIndex(idx: number, hasHomeFirst = true): number | null {
  if (idx < 0) return null;
  if (hasHomeFirst) return idx <= 9 ? idx : null;
  return idx < 9 ? idx + 1 : null;
}
