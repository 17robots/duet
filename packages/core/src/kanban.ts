import {
  classifyRunState,
  cleanSnippet,
  computeRunStatusTone,
  isRunSettled,
  runDisplayTitle,
  type RunLifecycleState,
  type RunStatusTone,
} from "./triage";
import type { RunDetailResponse, RunRecord } from "./types";

export const HOME_WORKSPACE = "home";

export type HomeViewMode = "strip" | "board";

export const HOME_VIEW_MODE_STORAGE_KEY = "duet.home.viewMode";
export const HOME_BOARD_SHOW_DONE_KEY = "duet.home.board.showDone";
export const HOME_BOARD_GROUP_WS_KEY = "duet.home.board.groupByWs";

export type KanbanColumnId = "queued" | "working" | "needs_you" | "ready" | "done";

export interface KanbanColumnMeta {
  id: KanbanColumnId;
  label: string;
  emptyText: string;
  dropHint: string;
}

export const KANBAN_COLUMNS: readonly KanbanColumnMeta[] = [
  {
    id: "queued",
    label: "Queued",
    emptyText: "No queued drafts or snoozed threads",
    dropHint: "Drop to snooze",
  },
  {
    id: "working",
    label: "Working",
    emptyText: "No agents actively running",
    dropHint: "Drop to launch / wake",
  },
  {
    id: "needs_you",
    label: "Needs You",
    emptyText: "All clear — nothing waiting on you",
    dropHint: "Drop to restore",
  },
  {
    id: "ready",
    label: "Idle",
    emptyText: "No open idle threads",
    dropHint: "Drop to wake / restore",
  },
  {
    id: "done",
    label: "Done",
    emptyText: "No archived threads yet",
    dropHint: "Drop to archive",
  },
] as const;

export type KanbanSubItemKind = "subagent" | "side" | "side_draft" | "term" | "diff" | "files" | "pr";

export interface KanbanDraftLike {
  prompt: string;
  tags: readonly unknown[];
  workspace?: string;
  workflow?: string;
  provider?: string;
  model?: string;
  useWorktree?: boolean;
  launching?: boolean;
  queued?: boolean;
  createdAt?: number;
  sideOf?: { parentRunId: string };
}

export interface KanbanStripColumnLike {
  id: string;
  runIds: readonly string[];
}

export interface KanbanSubItem<TDraft extends KanbanDraftLike = KanbanDraftLike> {
  kind: KanbanSubItemKind;
  id: string;
  parentId: string;
  label: string;
  status: string;
  tone: RunStatusTone;
  isLive: boolean;
  unread: boolean;
  closable: boolean;
  run?: RunRecord;
  draft?: TDraft;
}

export interface AttachedCompanionEntry {
  kind: "term" | "diff" | "files" | "pr";
  id: string;
  label: string;
}

export interface KanbanCard<TDraft extends KanbanDraftLike = KanbanDraftLike> {
  kind: "draft" | "run";
  id: string;
  column: KanbanColumnId;
  /** Real column when the card is temporarily anchored while peeked (e.g. unread -> ready). */
  naturalColumn: KanbanColumnId;
  workspace: string;
  title: string;
  snippet: string;
  provider: string;
  model: string;
  status: string;
  lifecycle: RunLifecycleState;
  tone: RunStatusTone;
  unread: boolean;
  pinned: boolean;
  isSnoozed: boolean;
  snoozedUntil: number;
  useWorktree: boolean;
  branch: string;
  createdAt: number;
  updatedAt: number;
  liveActivity: string;
  subItems: KanbanSubItem<TDraft>[];
  run?: RunRecord;
  draft?: TDraft;
  draftColId?: string;
}

export type KanbanSearchTokenKey = "in" | "is" | "by";

export interface KanbanSearchToken {
  key: KanbanSearchTokenKey;
  value: string;
  raw: string;
}

export interface ParsedKanbanSearch {
  tokens: KanbanSearchToken[];
  workspaces: string[];
  states: string[];
  providers: string[];
  text: string;
  hasStructuredFilter: boolean;
}

export interface KanbanSearchSuggestion {
  id: string;
  label: string;
  desc: string;
  insert: string;
}

const KANBAN_STATE_ALIASES: Record<string, string> = {
  queued: "queued",
  working: "working",
  running: "working",
  active: "active",
  waiting: "waiting",
  input: "waiting",
  approval: "approval",
  approve: "approval",
  unread: "unread",
  failed: "failed",
  error: "failed",
  limited: "limited",
  idle: "ready",
  ready: "ready",
  done: "done",
  archived: "done",
  draft: "draft",
  snoozed: "snoozed",
  pinned: "pinned",
};

const KANBAN_STATE_SUGGESTIONS: ReadonlyArray<{ value: string; desc: string }> = [
  { value: "waiting", desc: "Needs You (input/approval/unread)" },
  { value: "working", desc: "Actively running agents" },
  { value: "approval", desc: "Waiting on approval" },
  { value: "unread", desc: "Unread replies" },
  { value: "draft", desc: "Queued unsent drafts" },
  { value: "snoozed", desc: "Snoozed threads" },
  { value: "pinned", desc: "Pinned threads" },
  { value: "failed", desc: "Failed threads" },
  { value: "idle", desc: "Open idle threads" },
  { value: "done", desc: "Archived / settled" },
];

function parseKanbanSingleToken(part: string): KanbanSearchToken | null {
  const m = /^([a-zA-Z]+):(.*)$/.exec(part);
  if (!m) return null;
  const rawKey = m[1].toLowerCase();
  const rawVal = m[2].toLowerCase();
  if (!rawVal) return null;
  if (rawKey === "in" || rawKey === "ws") {
    return { key: "in", value: rawVal, raw: `in:${rawVal}` };
  }
  if (rawKey === "is" || rawKey === "status" || rawKey === "state") {
    const norm = KANBAN_STATE_ALIASES[rawVal];
    if (norm) return { key: "is", value: norm, raw: `is:${norm}` };
  }
  if (rawKey === "by" || rawKey === "provider" || rawKey === "model") {
    return { key: "by", value: rawVal, raw: `by:${rawVal}` };
  }
  return null;
}

function isIncompleteKanbanPrefix(part: string): boolean {
  const m = /^([a-zA-Z]+):$/.exec(part);
  if (!m) return false;
  const k = m[1].toLowerCase();
  return (
    k === "in" ||
    k === "ws" ||
    k === "is" ||
    k === "status" ||
    k === "state" ||
    k === "by" ||
    k === "provider" ||
    k === "model"
  );
}

function mergeKanbanTokens(
  existing: readonly KanbanSearchToken[],
  incoming: readonly KanbanSearchToken[],
): KanbanSearchToken[] {
  const out = [...existing];
  const seen = new Set(out.map((t) => `${t.key}:${t.value}`));
  for (const tok of incoming) {
    const id = `${tok.key}:${tok.value}`;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(tok);
    }
  }
  return out;
}

export function extractKanbanSearchTokens(
  rawInput: string,
  existing: readonly KanbanSearchToken[] = [],
): { tokens: KanbanSearchToken[]; remainingText: string } {
  const trailingSpace = /\s$/.test(rawInput);
  const parts = rawInput.split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return { tokens: [...existing], remainingText: "" };
  }
  const commitLimit = trailingSpace ? parts.length : parts.length - 1;
  const newlyCommitted: KanbanSearchToken[] = [];
  const kept: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (i < commitLimit) {
      const tok = parseKanbanSingleToken(part);
      if (tok) {
        newlyCommitted.push(tok);
        continue;
      }
    }
    kept.push(part);
  }

  const remainingText =
    kept.length === 0 ? "" : trailingSpace ? `${kept.join(" ")} ` : kept.join(" ");
  return {
    tokens: mergeKanbanTokens(existing, newlyCommitted),
    remainingText,
  };
}

export function parseKanbanSearch(
  rawQuery: string,
  committedTokens: readonly KanbanSearchToken[] = [],
): ParsedKanbanSearch {
  const tokens: KanbanSearchToken[] = [...committedTokens];
  const seen = new Set(tokens.map((t) => `${t.key}:${t.value}`));
  const workspaces: string[] = [];
  const states: string[] = [];
  const providers: string[] = [];
  const freeParts: string[] = [];

  for (const tok of tokens) {
    if (tok.key === "in" && !workspaces.includes(tok.value)) workspaces.push(tok.value);
    else if (tok.key === "is" && !states.includes(tok.value)) states.push(tok.value);
    else if (tok.key === "by" && !providers.includes(tok.value)) providers.push(tok.value);
  }

  const parts = rawQuery.trim().split(/\s+/).filter(Boolean);
  for (const part of parts) {
    const tok = parseKanbanSingleToken(part);
    if (tok) {
      const id = `${tok.key}:${tok.value}`;
      if (!seen.has(id)) {
        seen.add(id);
        tokens.push(tok);
      }
      if (tok.key === "in" && !workspaces.includes(tok.value)) workspaces.push(tok.value);
      else if (tok.key === "is" && !states.includes(tok.value)) states.push(tok.value);
      else if (tok.key === "by" && !providers.includes(tok.value)) providers.push(tok.value);
      continue;
    }
    if (isIncompleteKanbanPrefix(part)) continue;
    freeParts.push(part);
  }

  return {
    tokens,
    workspaces,
    states,
    providers,
    text: freeParts.join(" ").toLowerCase(),
    hasStructuredFilter: workspaces.length > 0 || states.length > 0 || providers.length > 0,
  };
}

export function getKanbanSearchSuggestions(
  rawInput: string,
  workspaces: readonly string[],
  committedTokens: readonly KanbanSearchToken[] = [],
  providers: readonly string[] = [],
): KanbanSearchSuggestion[] {
  const trailingSpace = /\s$/.test(rawInput);
  const fragment = trailingSpace ? "" : rawInput.split(/\s+/).pop() || "";
  const lower = fragment.toLowerCase();
  const committedSet = new Set(committedTokens.map((t) => `${t.key}:${t.value}`));

  const colonIdx = lower.indexOf(":");
  if (colonIdx > 0) {
    const key = lower.slice(0, colonIdx);
    const val = lower.slice(colonIdx + 1);
    if (key === "is" || key === "status" || key === "state") {
      return KANBAN_STATE_SUGGESTIONS.filter(
        (s) =>
          (!val || s.value.includes(val) || s.desc.toLowerCase().includes(val)) &&
          !committedSet.has(`is:${KANBAN_STATE_ALIASES[s.value] ?? s.value}`),
      )
        .slice(0, 7)
        .map((s) => ({
          id: `is:${s.value}`,
          label: `is:${s.value}`,
          desc: s.desc,
          insert: `is:${s.value} `,
        }));
    }
    if (key === "in" || key === "ws") {
      return workspaces
        .filter((w) => {
          const slug = w.toLowerCase();
          return (!val || slug.includes(val)) && !committedSet.has(`in:${slug}`);
        })
        .slice(0, 7)
        .map((w) => ({
          id: `in:${w}`,
          label: `in:${w === HOME_WORKSPACE ? "home" : w}`,
          desc: w === HOME_WORKSPACE ? "Home threads" : `Workspace /${w}`,
          insert: `in:${w} `,
        }));
    }
    if (key === "by" || key === "provider" || key === "model") {
      const uniq = Array.from(new Set(providers.map((p) => p.toLowerCase()).filter(Boolean)));
      return uniq
        .filter((p) => (!val || p.includes(val)) && !committedSet.has(`by:${p}`))
        .slice(0, 6)
        .map((p) => ({
          id: `by:${p}`,
          label: `by:${p}`,
          desc: `Provider ${p}`,
          insert: `by:${p} `,
        }));
    }
    return [];
  }

  const rootKeys: KanbanSearchSuggestion[] = [
    { id: "k-is", label: "is:", desc: "status (waiting, working, draft, unread…)", insert: "is:" },
    { id: "k-in", label: "in:", desc: "workspace", insert: "in:" },
    { id: "k-by", label: "by:", desc: "provider / model", insert: "by:" },
  ];
  if (!lower) {
    return [
      ...rootKeys,
      { id: "is:waiting", label: "is:waiting", desc: "Needs You", insert: "is:waiting " },
      { id: "is:working", label: "is:working", desc: "Running agents", insert: "is:working " },
      { id: "is:draft", label: "is:draft", desc: "Queued drafts", insert: "is:draft " },
    ].filter((s) => !committedSet.has(s.id));
  }
  return rootKeys.filter((k) => k.label.startsWith(lower));
}

export interface BuildKanbanBoardInput<TDraft extends KanbanDraftLike = KanbanDraftLike> {
  runs: readonly RunRecord[];
  drafts?: Readonly<Record<string, TDraft>>;
  columnsByWs?: Readonly<Record<string, readonly KanbanStripColumnLike[]>>;
  unreadRunIds: ReadonlySet<string> | Readonly<Record<string, boolean>>;
  liveStatusById?: Readonly<Record<string, string>>;
  liveActivityById?: Readonly<Record<string, string>>;
  detailsMap?: Readonly<Record<string, RunDetailResponse>>;
  attachedCompanionsByParent?: Readonly<Record<string, readonly AttachedCompanionEntry[]>>;
  /**
   * If a card is currently open in the side-peek drawer, keeping its opened column
   * prevents an unread card in `needs_you` from jumping away the moment `markRunRead` fires.
   */
  pinnedPeekCard?: { id: string; column: KanbanColumnId } | null;
  workspaceFilter?: string | null;
  searchQuery?: string;
  searchTokens?: readonly KanbanSearchToken[];
  showDone?: boolean;
  doneLimit?: number;
  nowMs?: number;
}

export interface KanbanBoardSnapshot<TDraft extends KanbanDraftLike = KanbanDraftLike> {
  byColumn: Record<KanbanColumnId, KanbanCard<TDraft>[]>;
  totalCounts: Record<KanbanColumnId, number>;
  allWorkspaces: string[];
  workspaceCounts: Record<string, number>;
  visibleCount: number;
  doneTotal: number;
}

export function classifyRunKanbanColumn(
  run: Pick<RunRecord, "status" | "archived" | "settled_at" | "snoozed_until" | "woke_from_snooze">,
  liveStatus: string | undefined,
  unread: boolean,
  nowMs = Date.now(),
): KanbanColumnId {
  if (isRunSettled(run)) return "done";
  if (run.snoozed_until && run.snoozed_until > nowMs) return "queued";
  const st = classifyRunState(run, liveStatus, unread);
  if (st === "working") return "working";
  if (st === "input" || st === "failed" || st === "limited" || st === "woke") return "needs_you";
  if (unread && st === "done") return "needs_you";
  return "ready";
}

function needsYouUrgency<TDraft extends KanbanDraftLike>(card: KanbanCard<TDraft>): number {
  const st = (card.status || "").toLowerCase();
  if (st === "waiting_approval") return 0;
  if (st === "waiting_input" || st === "needs_input" || st === "paused") return 1;
  if (card.lifecycle === "failed") return 2;
  if (card.lifecycle === "limited") return 3;
  if (card.lifecycle === "woke") return 4;
  return 5; // unread finished thread
}

function subItemRank<TDraft extends KanbanDraftLike>(item: KanbanSubItem<TDraft>): number {
  const st = (item.status || "").toLowerCase();
  if (st === "waiting_approval" || st === "waiting_input") return 0;
  if (item.kind !== "term" && item.isLive) return 1;
  if (item.kind === "side_draft" || item.kind === "side") return 2;
  if (item.kind === "term") return 3;
  if (item.kind === "diff" || item.kind === "files" || item.kind === "pr") return 4;
  return 5;
}

function matchesStateFilter<TDraft extends KanbanDraftLike>(
  card: KanbanCard<TDraft>,
  stateVal: string,
): boolean {
  const st = (card.status || "").toLowerCase();
  switch (stateVal) {
    case "queued":
      return card.column === "queued";
    case "working":
      return card.column === "working" || card.lifecycle === "working";
    case "active":
      return card.column === "working" || card.column === "needs_you";
    case "waiting":
      return card.column === "needs_you";
    case "approval":
      return st === "waiting_approval";
    case "unread":
      return card.unread;
    case "failed":
      return card.lifecycle === "failed";
    case "limited":
      return card.lifecycle === "limited";
    case "ready":
      return card.column === "ready";
    case "done":
      return card.column === "done";
    case "draft":
      return card.kind === "draft";
    case "snoozed":
      return card.isSnoozed;
    case "pinned":
      return card.pinned;
    default:
      return true;
  }
}

export function workspaceAccentIndex(ws: string): number {
  const slug = (ws || HOME_WORKSPACE).trim().toLowerCase();
  if (slug === HOME_WORKSPACE) return 0;
  let hash = 0;
  for (let i = 0; i < slug.length; i++) {
    hash = (hash * 31 + slug.charCodeAt(i)) >>> 0;
  }
  return (hash % 6) + 1;
}

export function formatWakeCountdown(snoozedUntil: number, nowMs = Date.now()): string {
  const remSec = Math.max(0, Math.ceil((snoozedUntil - nowMs) / 1000));
  if (remSec < 60) return "<1m";
  const mins = Math.ceil(remSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 24) return remM > 0 ? `${hrs}h ${remM}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

function isRunIdUnread(
  unreadRunIds: ReadonlySet<string> | Readonly<Record<string, boolean>>,
  runId: string,
): boolean {
  if (unreadRunIds instanceof Set) return unreadRunIds.has(runId);
  return Boolean((unreadRunIds as Readonly<Record<string, boolean>>)[runId]);
}

export function buildKanbanBoard<TDraft extends KanbanDraftLike = KanbanDraftLike>(
  input: BuildKanbanBoardInput<TDraft>,
): KanbanBoardSnapshot<TDraft> {
  const now = input.nowMs ?? Date.now();
  const parsedSearch = parseKanbanSearch(input.searchQuery || "", input.searchTokens ?? []);
  const wsFilter = input.workspaceFilter ? input.workspaceFilter.trim() : null;
  const showDone = input.showDone ?? true;
  const doneLimit = input.doneLimit ?? 25;
  const liveStatusMap = input.liveStatusById ?? {};
  const activityMap = input.liveActivityById ?? {};
  const attachedMap = input.attachedCompanionsByParent ?? {};
  const drafts = input.drafts ?? ({} as Readonly<Record<string, TDraft>>);
  const columnsByWs = input.columnsByWs ?? {};

  // Locate where each draft currently lives in columnsByWs (if any)
  const draftStripInfo = new Map<string, { ws: string; colId: string }>();
  for (const [ws, cols] of Object.entries(columnsByWs)) {
    for (const c of cols) {
      for (const rid of c.runIds) {
        if (rid.startsWith("draft-") && !draftStripInfo.has(rid)) {
          draftStripInfo.set(rid, { ws, colId: c.id });
        }
      }
    }
  }

  // Track active non-vaulted parent run IDs so subagents and side chats can nest cleanly under them
  const openParentRunIds = new Set<string>();
  const allParentRunIds = new Set<string>();
  for (const r of input.runs) {
    if (r.vault_archived_at && r.vault_archived_at > 0) continue;
    if (r.thread_kind === "subagent" || r.thread_kind === "side") continue;
    allParentRunIds.add(r.id);
    if (!isRunSettled(r)) openParentRunIds.add(r.id);
  }

  const subItemsByParent = new Map<string, KanbanSubItem<TDraft>[]>();
  const pushSub = (parentId: string, item: KanbanSubItem<TDraft>) => {
    const list = subItemsByParent.get(parentId);
    if (list) list.push(item);
    else subItemsByParent.set(parentId, [item]);
  };

  // Attach session companion panes (terminals, diffs, files)
  for (const [parentId, comps] of Object.entries(attachedMap)) {
    for (const comp of comps) {
      pushSub(parentId, {
        kind: comp.kind,
        id: comp.id,
        parentId,
        label: comp.label,
        status: comp.kind,
        tone: comp.kind === "term" ? "accent" : "dim",
        isLive: comp.kind === "term",
        unread: false,
        closable: true,
      });
    }
  }

  const allCards: KanbanCard<TDraft>[] = [];
  const wsCounts: Record<string, number> = {};
  const wsSeen = new Set<string>();

  // 1. Draft cards (side drafts nest under parent if parent exists; otherwise queued cards)
  for (const [draftId, draft] of Object.entries(drafts)) {
    if (!draftId.startsWith("draft-") || !draft) continue;
    const stripLoc = draftStripInfo.get(draftId);
    const hasContent = draft.prompt.trim().length > 0 || draft.tags.length > 0;
    const isBoardQueued = Boolean(draft.queued);
    const isPeeked = input.pinnedPeekCard?.id === draftId;

    // Nest side-chat drafts under their parent card
    if (draft.sideOf?.parentRunId && allParentRunIds.has(draft.sideOf.parentRunId)) {
      const firstLine = draft.prompt.trim().split(/\r?\n/)[0]?.trim() || "";
      pushSub(draft.sideOf.parentRunId, {
        kind: "side_draft",
        id: draftId,
        parentId: draft.sideOf.parentRunId,
        label: firstLine ? firstLine.slice(0, 44) : "Side chat draft",
        status: draft.launching ? "starting" : "draft",
        tone: draft.launching ? "accent" : "dim",
        isLive: Boolean(draft.launching),
        unread: false,
        closable: true,
        draft,
      });
      continue;
    }

    if (!isBoardQueued && !hasContent && !isPeeked) continue;

    const ws = (draft.workspace || stripLoc?.ws || HOME_WORKSPACE).trim() || HOME_WORKSPACE;
    const rawPrompt = draft.prompt.trim();
    const firstLine = rawPrompt.split(/\r?\n/)[0]?.trim() || "";
    const title = firstLine
      ? firstLine.slice(0, 72)
      : draft.workflow && draft.workflow !== "quick"
        ? `Workflow: ${draft.workflow}`
        : draft.tags.length > 0
          ? `Draft (${draft.tags.length} ${draft.tags.length === 1 ? "attachment" : "attachments"})`
          : "New queued draft";
    const snippet =
      rawPrompt.length > firstLine.length
        ? rawPrompt.slice(firstLine.length).trim().slice(0, 140)
        : "";

    wsSeen.add(ws);
    wsCounts[ws] = (wsCounts[ws] ?? 0) + 1;

    allCards.push({
      kind: "draft",
      id: draftId,
      column: draft.launching ? "working" : "queued",
      naturalColumn: draft.launching ? "working" : "queued",
      workspace: ws,
      title,
      snippet,
      provider: draft.provider || "",
      model: draft.model || "",
      status: draft.launching ? "starting" : "draft",
      lifecycle: draft.launching ? "working" : "",
      tone: draft.launching ? "accent" : "dim",
      unread: false,
      pinned: false,
      isSnoozed: false,
      snoozedUntil: 0,
      useWorktree: Boolean(draft.useWorktree),
      branch: "",
      createdAt: draft.createdAt || 0,
      updatedAt: draft.createdAt || 0,
      liveActivity: draft.launching ? "Launching…" : "",
      subItems: [],
      draft,
      draftColId: stripLoc?.colId,
    });
  }

  // 2. Run cards + nested subagents & side chats
  for (const r of input.runs) {
    if (r.vault_archived_at && r.vault_archived_at > 0) continue;

    const liveSt = liveStatusMap[r.id];
    const effectiveStatus = liveSt || r.status || "";
    const unread = isRunIdUnread(input.unreadRunIds, r.id);
    const lifecycle = classifyRunState(r, liveSt, unread);
    const tone = computeRunStatusTone(r, liveSt, unread);

    // Nest subagents under their parent card
    if (r.thread_kind === "subagent") {
      if (r.parent_run_id && allParentRunIds.has(r.parent_run_id) && !isRunSettled(r)) {
        const rolePrefix = (r.role || "").trim();
        const rawLabel = runDisplayTitle(r, rolePrefix || "Worker");
        const label =
          rolePrefix && !rawLabel.toLowerCase().startsWith(rolePrefix.toLowerCase())
            ? `${rolePrefix}: ${rawLabel}`
            : rawLabel;
        pushSub(r.parent_run_id, {
          kind: "subagent",
          id: r.id,
          parentId: r.parent_run_id,
          label: label.slice(0, 52),
          status: effectiveStatus,
          tone,
          isLive: lifecycle === "working",
          unread,
          closable: false,
          run: r,
        });
      }
      continue;
    }

    // Nest side chats under their open parent card (keep standalone if parent is missing/archived)
    if (r.thread_kind === "side" && r.parent_run_id && openParentRunIds.has(r.parent_run_id)) {
      if (!isRunSettled(r)) {
        pushSub(r.parent_run_id, {
          kind: "side",
          id: r.id,
          parentId: r.parent_run_id,
          label: runDisplayTitle(r, "Side chat").slice(0, 52),
          status: effectiveStatus,
          tone,
          isLive: lifecycle === "working",
          unread,
          closable: false,
          run: r,
        });
      }
      continue;
    }

    const ws = (r.workspace || HOME_WORKSPACE).trim() || HOME_WORKSPACE;
    const naturalColumn = classifyRunKanbanColumn(r, liveSt, unread, now);

    // Anchor a peeked card ONLY for the `needs_you -> ready` read-dismissal transition so
    // clicking an unread card in Needs You doesn't yank it away mid-read.
    let displayColumn = naturalColumn;
    if (
      input.pinnedPeekCard &&
      input.pinnedPeekCard.id === r.id &&
      input.pinnedPeekCard.column === "needs_you" &&
      naturalColumn === "ready"
    ) {
      displayColumn = "needs_you";
    }

    const isSnoozed = Boolean(r.snoozed_until && r.snoozed_until > now && !isRunSettled(r));
    const title = runDisplayTitle(r, r.workflow_name || "Untitled thread");
    const cleanedPrompt = cleanSnippet(r.prompt || "");
    const snippet =
      cleanedPrompt && cleanedPrompt !== title ? cleanedPrompt.slice(0, 140) : "";

    if (displayColumn !== "done") {
      wsSeen.add(ws);
      wsCounts[ws] = (wsCounts[ws] ?? 0) + 1;
    } else if (!wsSeen.has(ws)) {
      wsSeen.add(ws);
    }

    const detStep = input.detailsMap?.[r.id]?.steps?.[0];
    allCards.push({
      kind: "run",
      id: r.id,
      column: displayColumn,
      naturalColumn,
      workspace: ws,
      title,
      snippet,
      provider: detStep?.provider || "",
      model: detStep?.model || "",
      status: effectiveStatus,
      lifecycle,
      tone,
      unread,
      pinned: Boolean(r.pinned),
      isSnoozed,
      snoozedUntil: r.snoozed_until || 0,
      useWorktree: Boolean(r.worktree_path),
      branch: r.worktree_branch || "",
      createdAt: r.created_at || 0,
      updatedAt: r.updated_at || r.created_at || 0,
      liveActivity: activityMap[r.id] || "",
      subItems: [],
      run: r,
    });
  }

  // Attach & sort sub-items onto their parent cards
  for (const card of allCards) {
    const subs = subItemsByParent.get(card.id);
    if (subs && subs.length > 0) {
      subs.sort((a, b) => subItemRank(a) - subItemRank(b) || a.id.localeCompare(b.id));
      card.subItems = subs;
    }
  }

  const totalCounts: Record<KanbanColumnId, number> = {
    queued: 0,
    working: 0,
    needs_you: 0,
    ready: 0,
    done: 0,
  };

  const byColumn: Record<KanbanColumnId, KanbanCard<TDraft>[]> = {
    queued: [],
    working: [],
    needs_you: [],
    ready: [],
    done: [],
  };

  for (const card of allCards) {
    if (wsFilter && card.workspace !== wsFilter) continue;
    if (
      parsedSearch.workspaces.length > 0 &&
      !parsedSearch.workspaces.some((w) => card.workspace.toLowerCase().includes(w))
    ) {
      continue;
    }
    if (
      parsedSearch.states.length > 0 &&
      !parsedSearch.states.some((st) => matchesStateFilter(card, st))
    ) {
      continue;
    }
    if (
      parsedSearch.providers.length > 0 &&
      !parsedSearch.providers.some(
        (p) =>
          card.provider.toLowerCase().includes(p) || card.model.toLowerCase().includes(p),
      )
    ) {
      continue;
    }
    if (parsedSearch.text) {
      const subLabels = card.subItems.map((s) => s.label).join(" ");
      const haystack = `${card.title} ${card.snippet} ${card.workspace} ${card.provider} ${card.model} ${card.branch} ${subLabels}`.toLowerCase();
      if (!haystack.includes(parsedSearch.text)) continue;
    }
    totalCounts[card.column] += 1;
    byColumn[card.column].push(card);
  }

  // Sort each column with predictable, calm semantics
  byColumn.queued.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "draft" ? -1 : 1;
    if (a.kind === "draft") return b.createdAt - a.createdAt || a.id.localeCompare(b.id);
    return a.snoozedUntil - b.snoozedUntil || a.id.localeCompare(b.id);
  });

  byColumn.working.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
  });

  byColumn.needs_you.sort((a, b) => {
    const ua = needsYouUrgency(a);
    const ub = needsYouUrgency(b);
    if (ua !== ub) return ua - ub;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
  });

  byColumn.ready.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
  });

  byColumn.done.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  const doneTotal = byColumn.done.length;
  const forceShowDone = parsedSearch.states.includes("done");
  if (!showDone && !forceShowDone) {
    byColumn.done = [];
  } else if (doneLimit > 0 && byColumn.done.length > doneLimit) {
    byColumn.done = byColumn.done.slice(0, doneLimit);
  }

  const allWorkspaces = Array.from(wsSeen).sort((a, b) => {
    if (a === HOME_WORKSPACE) return -1;
    if (b === HOME_WORKSPACE) return 1;
    return (wsCounts[b] ?? 0) - (wsCounts[a] ?? 0) || a.localeCompare(b);
  });

  const visibleCount =
    byColumn.queued.length +
    byColumn.working.length +
    byColumn.needs_you.length +
    byColumn.ready.length +
    byColumn.done.length;

  return {
    byColumn,
    totalCounts,
    allWorkspaces,
    workspaceCounts: wsCounts,
    visibleCount,
    doneTotal,
  };
}

/** Pick the highest-signal initial column on mobile so you land on Needs You or Working immediately. */
export function pickDefaultKanbanColumn<TDraft extends KanbanDraftLike = KanbanDraftLike>(
  snapshot: KanbanBoardSnapshot<TDraft>,
  visibleColumns: readonly KanbanColumnId[] = ["needs_you", "working", "queued", "ready"],
): KanbanColumnId {
  const priority: KanbanColumnId[] = ["needs_you", "working", "queued", "ready", "done"];
  for (const col of priority) {
    if (visibleColumns.includes(col) && snapshot.byColumn[col].length > 0) {
      return col;
    }
  }
  return visibleColumns[0] ?? "needs_you";
}
