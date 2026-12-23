import type { ContextTag } from "./MentionMenu";

export const QUEUED_STORAGE_KEY = "duet.queuedByRun.v1";
export const MAX_PERSISTED_TAG_CHARS = 24_000;
export const PROMPT_TAG_CLIP_BYTES = 12_000;

export interface QueuedAttachment {
  name: string;
  url: string;
  path?: string;
}

export interface QueuedMessage {
  id: string;
  text: string;
  tags?: ContextTag[];
  attachments?: QueuedAttachment[];
  provider?: string;
  model?: string;
  effort?: string;
  mode?: string;
}

export type QueuedByRunMap = Record<string, QueuedMessage[]>;

export function queuedStorageKeyFor(machineId?: string | null): string {
  const id = (machineId || "").trim();
  if (!id || id === "local") return QUEUED_STORAGE_KEY;
  return `${QUEUED_STORAGE_KEY}.${id}`;
}

export function createQueuedMessage(
  input: Omit<QueuedMessage, "id"> & { id?: string },
): QueuedMessage {
  const tags = input.tags && input.tags.length > 0 ? input.tags : undefined;
  return {
    id: input.id || `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    text: input.text,
    ...(tags ? { tags } : {}),
    ...(input.provider ? { provider: input.provider } : {}),
    ...(input.model ? { model: input.model } : {}),
    ...(input.effort ? { effort: input.effort } : {}),
    ...(input.mode ? { mode: input.mode } : {}),
  };
}

function isValidContextTag(x: unknown): x is ContextTag {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  if (typeof o.kind !== "string" || typeof o.key !== "string" || !o.key) return false;
  switch (o.kind) {
    case "file":
      return typeof o.path === "string" && typeof o.label === "string";
    case "thread":
      return (
        typeof o.runId === "string" &&
        typeof o.title === "string" &&
        typeof o.workspace === "string"
      );
    case "context":
      return (
        (o.source === "diff" || o.source === "terminal" || o.source === "pr") &&
        typeof o.label === "string" &&
        typeof o.description === "string"
      );
    case "skill":
    case "command":
      return (
        typeof o.name === "string" &&
        typeof o.description === "string" &&
        typeof o.source === "string"
      );
    case "image":
      return (
        typeof o.name === "string" &&
        typeof o.path === "string" &&
        typeof o.url === "string"
      );
    case "attachment":
      return (
        typeof o.name === "string" &&
        typeof o.path === "string" &&
        typeof o.url === "string" &&
        typeof o.size === "number" &&
        typeof o.mime === "string"
      );
    case "paste":
      return (
        typeof o.label === "string" &&
        typeof o.lines === "number" &&
        typeof o.content === "string"
      );
    default:
      return false;
  }
}

/**
 * Filter out oversized inline tags (huge pastes or inline data-URL images) so localStorage
 * never blows past browser quota when persisting drafts or queued follow-ups.
 */
export function sanitizePersistedTags(
  tags: readonly ContextTag[] | undefined,
  maxTagChars = MAX_PERSISTED_TAG_CHARS,
): ContextTag[] {
  if (!Array.isArray(tags) || tags.length === 0) return [];
  const out: ContextTag[] = [];
  for (const raw of tags) {
    if (!isValidContextTag(raw)) continue;
    if (raw.kind === "paste" && raw.content.length > maxTagChars) continue;
    if (raw.kind === "image" && raw.url.startsWith("data:") && raw.url.length > maxTagChars) continue;
    out.push(raw);
  }
  return out;
}

function sanitizeQueuedAttachments(raw: unknown): QueuedAttachment[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const out: QueuedAttachment[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const url = typeof obj.url === "string" ? obj.url.trim() : "";
    if (!url) continue;
    const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : "image";
    const path = typeof obj.path === "string" && obj.path.trim() ? obj.path.trim() : undefined;
    out.push(path ? { name, url, path } : { name, url });
  }
  return out;
}

function parseQueuedEntries(list: readonly unknown[], runId: string): QueuedMessage[] {
  const items: QueuedMessage[] = [];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (typeof entry === "string") {
      if (entry.trim()) {
        items.push({ id: `q-mig-${runId}-${i}`, text: entry });
      }
      continue;
    }
    if (entry && typeof entry === "object") {
      const obj = entry as Record<string, unknown>;
      const text = typeof obj.text === "string" ? obj.text : "";
      const tags = Array.isArray(obj.tags) ? sanitizePersistedTags(obj.tags as ContextTag[]) : [];
      const attachments = sanitizeQueuedAttachments(obj.attachments);
      if (!text.trim() && tags.length === 0 && attachments.length === 0) continue;
      items.push({
        id:
          typeof obj.id === "string" && obj.id
            ? obj.id
            : `q-mig-${runId}-${i}`,
        text,
        ...(tags.length > 0 ? { tags } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(typeof obj.provider === "string" && obj.provider ? { provider: obj.provider } : {}),
        ...(typeof obj.model === "string" && obj.model ? { model: obj.model } : {}),
        ...(typeof obj.effort === "string" && obj.effort ? { effort: obj.effort } : {}),
        ...(typeof obj.mode === "string" && obj.mode ? { mode: obj.mode } : {}),
      });
    }
  }
  return items;
}

export function parseQueuedListRaw(raw: string | null | undefined, runId: string): QueuedMessage[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parseQueuedEntries(parsed, runId);
  } catch {
    return [];
  }
}

export function parseQueuedByRunRaw(raw: string | null): QueuedByRunMap {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: QueuedByRunMap = {};
    for (const [runId, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!runId || !Array.isArray(list)) continue;
      const items = parseQueuedEntries(list, runId);
      if (items.length > 0) {
        out[runId] = items;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadQueuedByRun(storageKey = QUEUED_STORAGE_KEY): QueuedByRunMap {
  try {
    if (typeof localStorage === "undefined") return {};
    return parseQueuedByRunRaw(localStorage.getItem(storageKey));
  } catch {
    return {};
  }
}

export function saveQueuedByRun(map: QueuedByRunMap, storageKey = QUEUED_STORAGE_KEY): void {
  try {
    if (typeof localStorage === "undefined") return;
    const compact: QueuedByRunMap = {};
    let hasAny = false;
    for (const [runId, list] of Object.entries(map)) {
      if (!runId || !Array.isArray(list) || list.length === 0) continue;
      const cleaned = list
        .map((item) => {
          const tags = sanitizePersistedTags(item.tags);
          const attachments = sanitizeQueuedAttachments(item.attachments);
          return {
            ...item,
            ...(tags.length > 0 ? { tags } : { tags: undefined }),
            ...(attachments.length > 0 ? { attachments } : { attachments: undefined }),
          };
        })
        .filter(
          (item) =>
            item.text.trim().length > 0 ||
            (item.tags?.length ?? 0) > 0 ||
            (item.attachments?.length ?? 0) > 0,
        );
      if (cleaned.length > 0) {
        compact[runId] = cleaned;
        hasAny = true;
      }
    }
    if (hasAny) {
      localStorage.setItem(storageKey, JSON.stringify(compact));
    } else {
      localStorage.removeItem(storageKey);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function reorderQueuedList<T>(list: readonly T[], fromIdx: number, toIdx: number): T[] {
  if (
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= list.length ||
    toIdx >= list.length ||
    fromIdx === toIdx
  ) {
    return [...list];
  }
  const next = [...list];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export async function expandQueuedMessagePrompt(msg: QueuedMessage, cwd: string): Promise<string> {
  const tags = msg.tags ?? [];
  const attachments = msg.attachments ?? [];
  let base = msg.text;
  if (tags.length > 0) {
    const { buildTaggedPrompt } = await import("./MentionMenu");
    base = await buildTaggedPrompt(base, tags, cwd || ".");
  }
  if (attachments.length > 0) {
    const existingUrls = new Set(
      tags
        .filter((t): t is Extract<ContextTag, { kind: "image" | "attachment" }> => t.kind === "image" || t.kind === "attachment")
        .map((t) => t.url),
    );
    const extraLines = attachments
      .filter((a) => !existingUrls.has(a.url))
      .map((a) => `[Attached image "${a.name}" saved at: ${a.path || a.url}]`);
    if (extraLines.length > 0) {
      base = base.trim() ? `${extraLines.join("\n")}\n\n${base}` : extraLines.join("\n");
    }
  }
  return base;
}

export function queuedMessagePreview(msg: QueuedMessage): string {
  const txt = msg.text.trim();
  const tagCount = msg.tags?.length ?? 0;
  const attCount = msg.attachments?.length ?? 0;
  if (txt) return txt;
  if (tagCount === 1 && msg.tags) {
    const t = msg.tags[0];
    if (t.kind === "file" || t.kind === "context" || t.kind === "paste") return t.label;
    if (t.kind === "thread") return t.title;
    return t.name;
  }
  if (tagCount > 0) return `${tagCount} attachments`;
  if (attCount === 1 && msg.attachments) return msg.attachments[0].name;
  if (attCount > 0) return `${attCount} attachments`;
  return "";
}

const THREAD_DRAFT_SENTINEL = "__duet_thread_draft_v1__";

export function serializeThreadDraft(text: string, tags: readonly ContextTag[]): string {
  const persistedTags = sanitizePersistedTags(tags);
  if (!text.trim() && persistedTags.length === 0) return "";
  if (persistedTags.length === 0) return text;
  return JSON.stringify({
    [THREAD_DRAFT_SENTINEL]: 1,
    text,
    tags: persistedTags,
  });
}

export function parseThreadDraft(raw: string | null): { text: string; tags: ContextTag[] } {
  if (!raw) return { text: "", tags: [] };
  if (raw.startsWith("{") && raw.includes(THREAD_DRAFT_SENTINEL)) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && parsed[THREAD_DRAFT_SENTINEL] === 1) {
        return {
          text: typeof parsed.text === "string" ? parsed.text : "",
          tags: Array.isArray(parsed.tags) ? sanitizePersistedTags(parsed.tags as ContextTag[]) : [],
        };
      }
    } catch {
      // Fall back to plain string
    }
  }
  return { text: raw, tags: [] };
}
