import { validateWorkspaceFilePath, type ParsedAttachment } from "./threadUtils";

export type FollowUpMode = "queue" | "steer";
export const DEFAULT_FOLLOW_UP_MODE: FollowUpMode = "queue";

export interface QueuedFollowUpItem {
  id: string;
  text: string;
  attachments?: ParsedAttachment[];
  /** Preserved desktop ContextTag[] payloads for lossless cross-device sync. */
  tags?: unknown[];
  provider?: string;
  model?: string;
  effort?: string;
  mode?: string;
}

export interface PersistedComposerState {
  version: 1;
  draftsByRun: Record<string, string>;
  attachmentsByRun: Record<string, ParsedAttachment[]>;
  queuedMsgsByRun: Record<string, QueuedFollowUpItem[]>;
  followUpMode: FollowUpMode;
}

export interface ComposerContextToken {
  kind: "diff" | "terminal" | "pr" | "file";
  /** Full token including leading `@`, e.g. `@diff` or `@src/App.tsx`. */
  token: string;
  /** Compact chip label, e.g. `@diff` or `App.tsx`. */
  label: string;
  /** Workspace-relative file path when `kind === "file"`. */
  path?: string;
}

export const FILE_MENTION_MAX_BYTES = 12 * 1024;
const MAX_PERSISTED_RUNS = 80;
const MAX_FILE_MENTIONS = 8;

let queuedSeq = 0;

export function makeQueuedItem(
  text: string,
  opts?: {
    id?: string;
    attachments?: ParsedAttachment[];
    provider?: string;
    model?: string;
    effort?: string;
    mode?: string;
  },
): QueuedFollowUpItem {
  queuedSeq += 1;
  const item: QueuedFollowUpItem = {
    id: opts?.id || `q-${Date.now().toString(36)}-${queuedSeq.toString(36)}`,
    text,
  };
  if (opts?.attachments && opts.attachments.length > 0) {
    item.attachments = opts.attachments.map((a) => ({ ...a }));
  }
  if (opts?.provider) item.provider = opts.provider;
  if (opts?.model) item.model = opts.model;
  if (opts?.effort) item.effort = opts.effort;
  if (opts?.mode) item.mode = opts.mode;
  return item;
}

function sanitizeAttachment(raw: unknown): ParsedAttachment | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  const url = typeof obj.url === "string" ? obj.url.trim() : "";
  const path = typeof obj.path === "string" && obj.path.trim() ? obj.path.trim() : undefined;
  if (!url) return null;
  return path ? { name: name || "image", url, path } : { name: name || "image", url };
}

/** Extract image/file attachments from desktop ContextTag[] entries if mobile attachments aren't already present. */
function extractTagAttachments(rawTags: unknown): ParsedAttachment[] {
  if (!Array.isArray(rawTags) || rawTags.length === 0) return [];
  const out: ParsedAttachment[] = [];
  for (const t of rawTags) {
    if (!t || typeof t !== "object") continue;
    const obj = t as Record<string, unknown>;
    if (obj.kind !== "image" && obj.kind !== "attachment") continue;
    const url = typeof obj.url === "string" ? obj.url.trim() : "";
    if (!url) continue;
    const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : "image";
    const path = typeof obj.path === "string" && obj.path.trim() ? obj.path.trim() : undefined;
    out.push(path ? { name, url, path } : { name, url });
  }
  return out;
}

/** Normalize either a legacy string queue entry or a structured QueuedFollowUpItem. */
export function normalizeQueuedItem(raw: unknown, fallbackId: string): QueuedFollowUpItem | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed ? { id: fallbackId, text: raw } : null;
  }
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const text = typeof obj.text === "string" ? obj.text : "";
  const rawTags = Array.isArray(obj.tags) && obj.tags.length > 0 ? obj.tags : undefined;
  let attachments = Array.isArray(obj.attachments)
    ? obj.attachments.map(sanitizeAttachment).filter((a): a is ParsedAttachment => a !== null)
    : undefined;
  if ((!attachments || attachments.length === 0) && rawTags) {
    const fromTags = extractTagAttachments(rawTags);
    if (fromTags.length > 0) attachments = fromTags;
  }
  if (!text.trim() && (!attachments || attachments.length === 0) && !rawTags) return null;
  const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : fallbackId;
  const item: QueuedFollowUpItem = { id, text };
  if (attachments && attachments.length > 0) item.attachments = attachments;
  if (rawTags) item.tags = rawTags;
  if (typeof obj.provider === "string" && obj.provider) item.provider = obj.provider;
  if (typeof obj.model === "string" && obj.model) item.model = obj.model;
  if (typeof obj.effort === "string" && obj.effort) item.effort = obj.effort;
  if (typeof obj.mode === "string" && obj.mode) item.mode = obj.mode;
  return item;
}

export function parseQueuedListJson(
  raw: string | null | undefined,
  runId: string,
): QueuedFollowUpItem[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry, idx) => normalizeQueuedItem(entry, `q-sync-${runId}-${idx}`))
      .filter((it): it is QueuedFollowUpItem => it !== null);
  } catch {
    return [];
  }
}

export function parseQueuedByRunJson(
  raw: string | null | undefined,
): Record<string, QueuedFollowUpItem[]> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, QueuedFollowUpItem[]> = {};
    for (const [runId, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!runId || !Array.isArray(list)) continue;
      const items = list
        .map((entry, idx) => normalizeQueuedItem(entry, `q-sync-${runId}-${idx}`))
        .filter((it): it is QueuedFollowUpItem => it !== null);
      if (items.length > 0) out[runId] = items;
    }
    return out;
  } catch {
    return {};
  }
}

export function createEmptyComposerState(): PersistedComposerState {
  return {
    version: 1,
    draftsByRun: {},
    attachmentsByRun: {},
    queuedMsgsByRun: {},
    followUpMode: DEFAULT_FOLLOW_UP_MODE,
  };
}

export function parsePersistedComposerState(raw: string | null | undefined): PersistedComposerState {
  const empty = createEmptyComposerState();
  if (!raw || !raw.trim()) return empty;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return empty;

    const draftsByRun: Record<string, string> = {};
    if (parsed.draftsByRun && typeof parsed.draftsByRun === "object") {
      const entries = Object.entries(parsed.draftsByRun as Record<string, unknown>).slice(
        -MAX_PERSISTED_RUNS,
      );
      for (const [k, v] of entries) {
        if (typeof v === "string" && v.length > 0) {
          draftsByRun[k] = v;
        }
      }
    }

    const attachmentsByRun: Record<string, ParsedAttachment[]> = {};
    if (parsed.attachmentsByRun && typeof parsed.attachmentsByRun === "object") {
      const entries = Object.entries(parsed.attachmentsByRun as Record<string, unknown>).slice(
        -MAX_PERSISTED_RUNS,
      );
      for (const [k, v] of entries) {
        if (Array.isArray(v)) {
          const clean = v
            .map(sanitizeAttachment)
            .filter((a): a is ParsedAttachment => a !== null);
          if (clean.length > 0) attachmentsByRun[k] = clean;
        }
      }
    }

    const queuedMsgsByRun: Record<string, QueuedFollowUpItem[]> = {};
    if (parsed.queuedMsgsByRun && typeof parsed.queuedMsgsByRun === "object") {
      const entries = Object.entries(parsed.queuedMsgsByRun as Record<string, unknown>).slice(
        -MAX_PERSISTED_RUNS,
      );
      for (const [k, v] of entries) {
        if (Array.isArray(v)) {
          const items = v
            .map((entry, idx) => normalizeQueuedItem(entry, `q-mig-${k}-${idx}`))
            .filter((it): it is QueuedFollowUpItem => it !== null);
          if (items.length > 0) queuedMsgsByRun[k] = items;
        }
      }
    }

    const followUpMode: FollowUpMode =
      parsed.followUpMode === "steer" || parsed.followUpMode === "queue"
        ? parsed.followUpMode
        : DEFAULT_FOLLOW_UP_MODE;

    return {
      version: 1,
      draftsByRun,
      attachmentsByRun,
      queuedMsgsByRun,
      followUpMode,
    };
  } catch {
    return empty;
  }
}

export function serializePersistedComposerState(state: {
  draftsByRun: Record<string, string>;
  attachmentsByRun: Record<string, ParsedAttachment[]>;
  queuedMsgsByRun: Record<string, QueuedFollowUpItem[]>;
  followUpMode: FollowUpMode;
}): string {
  const draftsByRun: Record<string, string> = {};
  for (const [k, v] of Object.entries(state.draftsByRun).slice(-MAX_PERSISTED_RUNS)) {
    if (v && v.length > 0) draftsByRun[k] = v;
  }
  const attachmentsByRun: Record<string, ParsedAttachment[]> = {};
  for (const [k, v] of Object.entries(state.attachmentsByRun).slice(-MAX_PERSISTED_RUNS)) {
    if (Array.isArray(v) && v.length > 0) attachmentsByRun[k] = v;
  }
  const queuedMsgsByRun: Record<string, QueuedFollowUpItem[]> = {};
  for (const [k, v] of Object.entries(state.queuedMsgsByRun).slice(-MAX_PERSISTED_RUNS)) {
    if (Array.isArray(v) && v.length > 0) queuedMsgsByRun[k] = v;
  }
  const payload: PersistedComposerState = {
    version: 1,
    draftsByRun,
    attachmentsByRun,
    queuedMsgsByRun,
    followUpMode: state.followUpMode,
  };
  return JSON.stringify(payload);
}

/**
 * Swap per-run draft text and attachments cleanly when switching threads so attachments
 * from Thread A never leak into Thread B.
 */
export function swapComposerRunState(
  prevKey: string,
  nextKey: string,
  currentReply: string,
  currentAttachments: ParsedAttachment[],
  draftsByRun: Record<string, string>,
  attachmentsByRun: Record<string, ParsedAttachment[]>,
): { reply: string; attachments: ParsedAttachment[] } {
  if (prevKey) {
    if (currentReply) draftsByRun[prevKey] = currentReply;
    else delete draftsByRun[prevKey];
    if (currentAttachments.length > 0) {
      attachmentsByRun[prevKey] = currentAttachments.map((a) => ({ ...a }));
    } else {
      delete attachmentsByRun[prevKey];
    }
  }
  const nextReply = draftsByRun[nextKey] ?? "";
  const nextAttachments = (attachmentsByRun[nextKey] ?? []).map((a) => ({ ...a }));
  return { reply: nextReply, attachments: nextAttachments };
}

/** Reorder a queued follow-up item up (-1) or down (+1). */
export function reorderQueuedItem(
  queue: QueuedFollowUpItem[],
  idx: number,
  delta: -1 | 1,
): QueuedFollowUpItem[] {
  const target = idx + delta;
  if (idx < 0 || idx >= queue.length || target < 0 || target >= queue.length) {
    return queue;
  }
  const copy = [...queue];
  const [moved] = copy.splice(idx, 1);
  copy.splice(target, 0, moved);
  return copy;
}

/**
 * Load a queued follow-up item back into the composer for editing.
 * If the composer currently has non-empty text or attachments, stash them back into
 * the queue at the same slot so the user's in-progress draft is never lost.
 */
export function editQueuedItem(
  queue: QueuedFollowUpItem[],
  idx: number,
  currentDraft: string,
  currentAttachments: ParsedAttachment[],
  stashMeta?: { provider?: string; model?: string; effort?: string; mode?: string },
): {
  nextQueue: QueuedFollowUpItem[];
  editedText: string;
  editedAttachments: ParsedAttachment[];
  stashed: boolean;
} | null {
  if (idx < 0 || idx >= queue.length) return null;
  const target = queue[idx];
  const nextQueue = [...queue];
  const hasCurrent = Boolean(currentDraft.trim()) || currentAttachments.length > 0;
  if (hasCurrent) {
    const stashedItem = makeQueuedItem(currentDraft, {
      attachments: currentAttachments,
      provider: stashMeta?.provider,
      model: stashMeta?.model,
      effort: stashMeta?.effort,
      mode: stashMeta?.mode,
    });
    nextQueue.splice(idx, 1, stashedItem);
  } else {
    nextQueue.splice(idx, 1);
  }
  return {
    nextQueue,
    editedText: target.text,
    editedAttachments: (target.attachments ?? []).map((a) => ({ ...a })),
    stashed: hasCurrent,
  };
}

const DYNAMIC_TOKENS = new Set(["diff", "terminal", "pr"]);

function looksLikeFilePath(candidate: string): boolean {
  if (!candidate || candidate.length > 260) return false;
  if (candidate.startsWith("/") || candidate.startsWith("http:") || candidate.startsWith("https:")) {
    return false;
  }
  if (candidate.includes("..")) return false;
  // Require either a path separator (`src/app.ts`, `Makefile` via `./Makefile`) or a file extension (`README.md`, `package.json`)
  if (candidate.includes("/")) {
    return /[a-z0-9_.-]/i.test(candidate) && !candidate.endsWith("/");
  }
  const dot = candidate.lastIndexOf(".");
  return dot > 0 && dot < candidate.length - 1 && /^[a-z0-9_-]+$/i.test(candidate.slice(dot + 1));
}

function stripTrailingPunctuation(raw: string): string {
  return raw.replace(/[,;:!?)\]}]+$/, "").replace(/\.+$/, "");
}

/**
 * Extract unique `@diff`, `@terminal`, `@pr`, and `@file` mention tokens from composer text,
 * ignoring anything inside triple-backtick fenced code blocks.
 */
export function extractContextTokens(text: string): ComposerContextToken[] {
  if (!text || !text.includes("@")) return [];
  const lines = text.split("\n");
  let inFence = false;
  const seen = new Set<string>();
  const tokens: ComposerContextToken[] = [];
  let fileCount = 0;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const re = /(?:^|[\s([{"'])@([^\s@"'`<>]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      const cleaned = stripTrailingPunctuation(m[1]);
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (DYNAMIC_TOKENS.has(lower)) {
        const tok = `@${lower}`;
        if (!seen.has(tok)) {
          seen.add(tok);
          tokens.push({
            kind: lower as "diff" | "terminal" | "pr",
            token: tok,
            label: tok,
          });
        }
        continue;
      }
      if (fileCount < MAX_FILE_MENTIONS && looksLikeFilePath(cleaned)) {
        const safePath = validateWorkspaceFilePath(cleaned, ".");
        if (!safePath) continue;
        const tok = `@${cleaned}`;
        if (!seen.has(tok)) {
          seen.add(tok);
          fileCount += 1;
          const base = safePath.split("/").pop() || safePath;
          tokens.push({
            kind: "file",
            token: tok,
            label: base,
            path: safePath,
          });
        }
      }
    }
  }
  return tokens;
}

/** Remove all occurrences of a `@token` (outside fenced code blocks) from composer text. */
export function removeContextToken(text: string, token: string): string {
  if (!text || !token) return text;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const lines = text.split("\n");
  let inFence = false;
  const out = lines.map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;
    const re = new RegExp(`(^|[\\s([{"'])${escaped}(?=$|[\\s,;:!?)\\]}"'.])`, "gi");
    if (!re.test(line)) return line;
    re.lastIndex = 0;
    return line
      .replace(re, "$1")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]+$/, "");
  });
  return out.join("\n").replace(/^\s+|\s+$/g, (m) => (m.includes("\n") ? m : ""));
}

/** Wrap a resolved `@file` content in an XML tag capped at 12KB. */
export function formatResolvedFileContext(path: string, content: string): string {
  const safePath = path.replace(/"/g, "&quot;");
  const truncated = content.length > FILE_MENTION_MAX_BYTES;
  const body = truncated
    ? `${content.slice(0, FILE_MENTION_MAX_BYTES)}\n... [truncated to 12KB]`
    : content;
  return `<file path="${safePath}">\n${body}\n</file>`;
}

export function formatAttachmentLines(attachments: ParsedAttachment[]): string {
  return attachments
    .map((a) =>
      a.path
        ? `[Attached image "${a.name}" saved at: ${a.path}]`
        : `[Attached image: ${a.name}](${a.url})`,
    )
    .join("\n");
}

/**
 * Only auto-dispatch queued follow-ups when the run is idle and finished cleanly.
 * Cancelled, failed, or rate-limited runs pause automatic queue dispatch until
 * the user resumes or sends a queued item manually.
 */
export function canAutoDispatchQueuedFollowUp(runStatus: string, isBusy: boolean): boolean {
  if (isBusy) return false;
  return runStatus === "completed";
}

/**
 * Resolve the effective directory for @mention / /slash autocomplete and
 * send-time context resolution (falling back to draftWorkspace's directory on blank chats).
 */
export function resolveComposerContextDir(
  runWorktreePath?: string | null,
  runCwd?: string | null,
  draftDir?: string | null,
): string {
  return (runWorktreePath || "").trim() || (runCwd || "").trim() || (draftDir || "").trim() || ".";
}
