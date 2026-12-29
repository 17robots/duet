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
