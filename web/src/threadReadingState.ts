export interface ThreadScrollMemoryEntry {
  scrollTop: number;
  atBottom: boolean;
  lastSeenStepId: string;
  updatedAt: number;
}

const SCROLL_MEMORY_KEY = "duet.threadScroll.v1";
const MAX_SCROLL_ENTRIES = 80;

function readScrollStore(): Record<string, ThreadScrollMemoryEntry> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(SCROLL_MEMORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, ThreadScrollMemoryEntry>;
  } catch {
    return {};
  }
}

export function loadThreadScrollState(runId: string): ThreadScrollMemoryEntry | null {
  if (!runId) return null;
  const store = readScrollStore();
  const entry = store[runId];
  if (!entry || typeof entry.scrollTop !== "number" || !Number.isFinite(entry.scrollTop)) {
    return null;
  }
  return {
    scrollTop: Math.max(0, entry.scrollTop),
    atBottom: Boolean(entry.atBottom),
    lastSeenStepId: typeof entry.lastSeenStepId === "string" ? entry.lastSeenStepId : "",
    updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
  };
}

export function saveThreadScrollState(
  runId: string,
  patch: { scrollTop: number; atBottom: boolean; lastSeenStepId?: string },
): void {
  if (!runId || typeof localStorage === "undefined") return;
  try {
    const store = readScrollStore();
    const prev = store[runId];
    store[runId] = {
      scrollTop: Math.max(0, Math.round(patch.scrollTop)),
      atBottom: Boolean(patch.atBottom),
      lastSeenStepId:
        patch.lastSeenStepId !== undefined
          ? patch.lastSeenStepId
          : prev?.lastSeenStepId ?? "",
      updatedAt: Date.now(),
    };
    const keys = Object.keys(store);
    if (keys.length > MAX_SCROLL_ENTRIES) {
      keys.sort((a, b) => (store[a]?.updatedAt ?? 0) - (store[b]?.updatedAt ?? 0));
      for (const k of keys.slice(0, keys.length - MAX_SCROLL_ENTRIES)) {
        delete store[k];
      }
    }
    localStorage.setItem(SCROLL_MEMORY_KEY, JSON.stringify(store));
  } catch {
    // ignore quota / storage errors
  }
}

/**
 * Resolves the first unseen step ID for rendering the "New" unread divider:
 * prefers an explicit unreadStartIndex from live session tracking, falling back to
 * the first step strictly after a previously persisted lastSeenStepId.
 */
export function resolveUnreadDividerStepId(
  steps: ReadonlyArray<{ step_id: string }>,
  explicitUnreadStartIndex?: number,
  savedLastSeenStepId?: string,
): string {
  if (explicitUnreadStartIndex !== undefined && explicitUnreadStartIndex > 0) {
    return steps[explicitUnreadStartIndex]?.step_id || "";
  }
  if (!savedLastSeenStepId || steps.length < 2) return "";
  const idx = steps.findIndex((s) => s.step_id === savedLastSeenStepId);
  if (idx < 0 || idx >= steps.length - 1) return "";
  return steps[idx + 1]?.step_id || "";
}

/** Strips markdown punctuation into a calm 1-line summary for collapsed older turns. */
export function summarizeTurnForOutline(
  prompt: string,
  output: string,
  fallbackPrompt = "Turn",
): { promptLine: string; outputLine: string } {
  const cleanLine = (raw: string, maxLen: number) =>
    raw
      .replace(/```[\s\S]*?```/g, " [code] ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[#>*_~]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);

  const promptLine = cleanLine(prompt || "", 72) || fallbackPrompt;
  const outputLine = cleanLine(output || "", 120) || "Completed";
  return { promptLine, outputLine };
}

export interface StepHeadingItem {
  level: 2 | 3;
  text: string;
  /** 0-based index among h2/h3 headings in this step's rendered markdown. */
  ordinal: number;
}

/**
 * Extracts ## and ### headings from markdown prose while ignoring fenced code blocks,
 * normalizing inline markdown syntax so TOC labels match the rendered heading text.
 */
export function extractStepHeadings(markdown: string): StepHeadingItem[] {
  if (!markdown) return [];
  const lines = markdown.split(/\r?\n/);
  const out: StepHeadingItem[] = [];
  let inFence = false;
  let fenceChar = "";
  let ordinal = 0;

  for (const raw of lines) {
    const trimmed = raw.trimStart();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;
    const h = trimmed.match(/^(#{2,3})\s+(.+?)\s*#*\s*$/);
    if (!h) continue;
    const level = h[1].length as 2 | 3;
    const text = h[2]
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/_([^_]+)_/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    out.push({ level, text: text.slice(0, 96), ordinal });
    ordinal += 1;
  }
  return out;
}

export interface ThreadHighlightEntry {
  id: string;
  stepId: string;
  text: string;
  createdAt: number;
}

const HIGHLIGHTS_KEY = "duet.threadHighlights.v1";
const MAX_HIGHLIGHT_THREADS = 80;
const MAX_HIGHLIGHTS_PER_THREAD = 40;

function readHighlightsStore(): Record<string, ThreadHighlightEntry[]> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(HIGHLIGHTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, ThreadHighlightEntry[]>;
  } catch {
    return {};
  }
}

export function loadThreadHighlights(runId: string): ThreadHighlightEntry[] {
  if (!runId) return [];
  const list = readHighlightsStore()[runId];
  if (!Array.isArray(list)) return [];
  return list.filter(
    (h): h is ThreadHighlightEntry =>
      Boolean(h) &&
      typeof h.id === "string" &&
      typeof h.stepId === "string" &&
      typeof h.text === "string" &&
      h.text.trim().length > 0,
  );
}

export function addThreadHighlight(
  runId: string,
  stepId: string,
  rawText: string,
): ThreadHighlightEntry[] {
  const text = rawText.replace(/\s+/g, " ").trim().slice(0, 320);
  if (!runId || !stepId || text.length < 3) return loadThreadHighlights(runId);
  try {
    const store = readHighlightsStore();
    const cur = Array.isArray(store[runId]) ? store[runId] : [];
    const exists = cur.some((h) => h.stepId === stepId && h.text === text);
    if (exists) return cur;
    const entry: ThreadHighlightEntry = {
      id: `hl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      stepId,
      text,
      createdAt: Date.now(),
    };
    const next = [...cur, entry].slice(-MAX_HIGHLIGHTS_PER_THREAD);
    store[runId] = next;
    const keys = Object.keys(store);
    if (keys.length > MAX_HIGHLIGHT_THREADS) {
      keys.sort((a, b) => {
        const aLast = store[a]?.[store[a].length - 1]?.createdAt ?? 0;
        const bLast = store[b]?.[store[b].length - 1]?.createdAt ?? 0;
        return aLast - bLast;
      });
      for (const k of keys.slice(0, keys.length - MAX_HIGHLIGHT_THREADS)) {
        delete store[k];
      }
    }
    localStorage.setItem(HIGHLIGHTS_KEY, JSON.stringify(store));
    return next;
  } catch {
    return loadThreadHighlights(runId);
  }
}

export function removeThreadHighlight(runId: string, highlightId: string): ThreadHighlightEntry[] {
  if (!runId || !highlightId) return loadThreadHighlights(runId);
  try {
    const store = readHighlightsStore();
    const cur = Array.isArray(store[runId]) ? store[runId] : [];
    const next = cur.filter((h) => h.id !== highlightId);
    if (next.length === 0) {
      delete store[runId];
    } else {
      store[runId] = next;
    }
    localStorage.setItem(HIGHLIGHTS_KEY, JSON.stringify(store));
    return next;
  } catch {
    return loadThreadHighlights(runId);
  }
}
