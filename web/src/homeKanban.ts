import {
  buildKanbanBoard as coreBuildKanbanBoard,
  classifyRunKanbanColumn,
  extractKanbanSearchTokens,
  formatWakeCountdown,
  getKanbanSearchSuggestions,
  HOME_BOARD_GROUP_WS_KEY,
  HOME_BOARD_SHOW_DONE_KEY,
  HOME_VIEW_MODE_STORAGE_KEY,
  KANBAN_COLUMNS,
  parseKanbanSearch,
  workspaceAccentIndex,
  type AttachedCompanionEntry,
  type BuildKanbanBoardInput as CoreBuildKanbanBoardInput,
  type HomeViewMode,
  type KanbanBoardSnapshot as CoreKanbanBoardSnapshot,
  type KanbanCard as CoreKanbanCard,
  type KanbanColumnId,
  type KanbanColumnMeta,
  type KanbanSearchSuggestion,
  type KanbanSearchToken,
  type KanbanSearchTokenKey,
  type KanbanSubItem as CoreKanbanSubItem,
  type KanbanSubItemKind,
  type ParsedKanbanSearch,
} from "@duet/core/kanban";
import {
  matchOverviewWorkspaces,
  type OverviewWorkspaceCandidate,
} from "./overviewNav";
import type { DraftState } from "./stripState";
import type { StripColumn } from "./types";

export {
  classifyRunKanbanColumn,
  extractKanbanSearchTokens,
  formatWakeCountdown,
  getKanbanSearchSuggestions,
  HOME_BOARD_GROUP_WS_KEY,
  HOME_BOARD_SHOW_DONE_KEY,
  HOME_VIEW_MODE_STORAGE_KEY,
  KANBAN_COLUMNS,
  parseKanbanSearch,
  workspaceAccentIndex,
};

export type {
  AttachedCompanionEntry,
  HomeViewMode,
  KanbanColumnId,
  KanbanColumnMeta,
  KanbanSearchSuggestion,
  KanbanSearchToken,
  KanbanSearchTokenKey,
  KanbanSubItemKind,
  ParsedKanbanSearch,
};

export type KanbanSubItem = CoreKanbanSubItem<DraftState>;
export type KanbanCard = CoreKanbanCard<DraftState>;
export type KanbanBoardSnapshot = CoreKanbanBoardSnapshot<DraftState>;

export interface BuildKanbanBoardInput
  extends Omit<CoreBuildKanbanBoardInput<DraftState>, "drafts" | "columnsByWs" | "unreadRunIds" | "liveStatusById"> {
  drafts: Readonly<Record<string, DraftState>>;
  columnsByWs: Readonly<Record<string, StripColumn[]>>;
  unreadRunIds: ReadonlySet<string>;
  liveStatusById: Readonly<Record<string, string>>;
}

export function buildKanbanBoard(input: BuildKanbanBoardInput): KanbanBoardSnapshot {
  return coreBuildKanbanBoard<DraftState>(input);
}

export type KanbanWorkspaceMatch = ReturnType<typeof matchOverviewWorkspaces>[number];

export type KanbanColonCommandIntent =
  | { kind: "strip" }
  | { kind: "toggle_lanes" }
  | { kind: "toggle_done" }
  | { kind: "clear_filters" }
  | { kind: "new_draft"; query: string; matches: KanbanWorkspaceMatch[] }
  | { kind: "filter_ws"; query: string; matches: KanbanWorkspaceMatch[] }
  | { kind: "goto_ws"; query: string; matches: KanbanWorkspaceMatch[] };

/**
 * Parse the `:` Kanban Board command prompt (matching Overview's `:` muscle memory).
 * - `:q` / `:quit` / `:strip` -> switch Home back to Horizontal Strip
 * - `:lanes` / `:swimlanes` -> toggle workspace swimlanes
 * - `:done` -> toggle Done column visibility
 * - `:all` -> clear workspace & search filters
 * - `:n [ws]` / `:new [ws]` -> open a new draft peek targeted to matching workspace
 * - `:f <ws>` / `:filter <ws>` -> filter board to matching workspace
 * - `:<ws>` / `:<row#>` -> fuzzy-jump directly to that workspace's strip
 */
export function parseKanbanCommand(
  rawInput: string,
  candidates: readonly OverviewWorkspaceCandidate[],
): KanbanColonCommandIntent {
  const trimmed = rawInput.trim();
  const lower = trimmed.toLowerCase();
  const hasExactWs = (name: string) =>
    candidates.some((c) => c.ws.toLowerCase() === name || c.label.toLowerCase() === name);

  if ((lower === "q" || lower === "quit" || lower === "strip") && !hasExactWs(lower)) {
    return { kind: "strip" };
  }
  if ((lower === "lanes" || lower === "swimlanes") && !hasExactWs(lower)) {
    return { kind: "toggle_lanes" };
  }
  if (lower === "done" && !hasExactWs("done")) {
    return { kind: "toggle_done" };
  }
  if (lower === "all" && !hasExactWs("all")) {
    return { kind: "clear_filters" };
  }
  const newMatch = /^(?:new|n)(?:\s+(.*))?$/i.exec(trimmed);
  if (
    newMatch &&
    (trimmed.includes(" ") ||
      (lower === "new" && !hasExactWs("new")) ||
      (lower === "n" && !hasExactWs("n")))
  ) {
    const q = (newMatch[1] ?? "").trim();
    return {
      kind: "new_draft",
      query: q,
      matches: matchOverviewWorkspaces(candidates, q),
    };
  }
  const filterMatch = /^(?:filter|f)(?:\s+(.*))?$/i.exec(trimmed);
  if (
    filterMatch &&
    (trimmed.includes(" ") || (lower === "filter" && !hasExactWs("filter")))
  ) {
    const q = (filterMatch[1] ?? "").trim();
    return {
      kind: "filter_ws",
      query: q,
      matches: matchOverviewWorkspaces(candidates, q),
    };
  }
  return {
    kind: "goto_ws",
    query: trimmed,
    matches: matchOverviewWorkspaces(candidates, trimmed),
  };
}

export interface PeekRailStepResult {
  focusSlot: "parent" | "companion";
  companion: KanbanSubItem | null;
}

/**
 * Step focus left/right along a peeked card's rail: [Parent] <-> [Sub 0] <-> [Sub 1] <-> ...
 * - Moving right from Parent activates the currently open companion (or Sub 0 if none).
 * - Moving right from Sub[i] steps to Sub[i+1].
 * - Moving left from Sub[i] steps to Sub[i-1], or back to Parent from Sub[0].
 */
export function stepPeekRail(
  subItems: readonly KanbanSubItem[],
  currentFocusSlot: "parent" | "companion",
  currentCompanionId: string | null,
  dir: "left" | "right",
): PeekRailStepResult | null {
  if (subItems.length === 0) return null;
  const curIdx = currentCompanionId
    ? subItems.findIndex((s) => s.id === currentCompanionId)
    : -1;

  if (dir === "right") {
    if (currentFocusSlot === "parent") {
      const target = curIdx >= 0 ? subItems[curIdx] : subItems[0];
      return { focusSlot: "companion", companion: target };
    }
    if (curIdx >= 0 && curIdx + 1 < subItems.length) {
      return { focusSlot: "companion", companion: subItems[curIdx + 1] };
    }
    return null;
  }

  // dir === "left"
  if (currentFocusSlot === "parent") return null;
  if (curIdx > 0) {
    return { focusSlot: "companion", companion: subItems[curIdx - 1] };
  }
  const keepCompanion = curIdx >= 0 ? subItems[curIdx] : null;
  return { focusSlot: "parent", companion: keepCompanion };
}

export interface MoveBoardSelectionOptions {
  /** Remembered last-selected card ID per category column so h/l preserves each column's own cursor. */
  rememberedByColumn?: Readonly<Partial<Record<KanbanColumnId, string>>>;
  /**
   * Ordered workspace rows when Swimlanes (group-by-workspace) mode is active, so j/k follows
   * visual top-to-bottom order inside each category column and h/l stays on the same row when possible.
   */
  swimlaneWorkspaces?: readonly string[];
}

function orderColumnCardsForView(
  cards: readonly KanbanCard[],
  swimlaneWorkspaces?: readonly string[],
): readonly KanbanCard[] {
  if (!swimlaneWorkspaces || swimlaneWorkspaces.length === 0 || cards.length <= 1) {
    return cards;
  }
  const ordered: KanbanCard[] = [];
  const wsSet = new Set(swimlaneWorkspaces);
  for (const ws of swimlaneWorkspaces) {
    for (const c of cards) {
      if (c.workspace === ws) ordered.push(c);
    }
  }
  for (const c of cards) {
    if (!wsSet.has(c.workspace)) ordered.push(c);
  }
  return ordered;
}

export function moveBoardSelection(
  byColumn: Readonly<Record<KanbanColumnId, readonly KanbanCard[]>>,
  visibleCols: readonly KanbanColumnId[],
  currentId: string | null,
  dir: "left" | "right" | "up" | "down",
  opts?: MoveBoardSelectionOptions,
): string | null {
  const swimlanes = opts?.swimlaneWorkspaces;
  const remembered = opts?.rememberedByColumn;
  const orderedByCol: Record<KanbanColumnId, readonly KanbanCard[]> = {
    queued: orderColumnCardsForView(byColumn.queued ?? [], swimlanes),
    working: orderColumnCardsForView(byColumn.working ?? [], swimlanes),
    needs_you: orderColumnCardsForView(byColumn.needs_you ?? [], swimlanes),
    ready: orderColumnCardsForView(byColumn.ready ?? [], swimlanes),
    done: orderColumnCardsForView(byColumn.done ?? [], swimlanes),
  };

  const nonEmptyCols = visibleCols.filter((c) => orderedByCol[c].length > 0);
  if (nonEmptyCols.length === 0) return null;

  let curColIdx = -1;
  let curRowIdx = -1;
  if (currentId) {
    for (let ci = 0; ci < nonEmptyCols.length; ci++) {
      const list = orderedByCol[nonEmptyCols[ci]];
      const ri = list.findIndex((card) => card.id === currentId);
      if (ri >= 0) {
        curColIdx = ci;
        curRowIdx = ri;
        break;
      }
    }
  }

  if (curColIdx < 0) {
    const preferred: KanbanColumnId[] = ["needs_you", "working", "queued", "ready", "done"];
    for (const p of preferred) {
      if (visibleCols.includes(p) && orderedByCol[p].length > 0) {
        const remId = remembered?.[p];
        if (remId && orderedByCol[p].some((c) => c.id === remId)) return remId;
        return orderedByCol[p][0].id;
      }
    }
    const firstCol = nonEmptyCols[0];
    const remId = remembered?.[firstCol];
    if (remId && orderedByCol[firstCol].some((c) => c.id === remId)) return remId;
    return orderedByCol[firstCol][0].id;
  }

  const curCol = nonEmptyCols[curColIdx];
  const curList = orderedByCol[curCol];
  const curCard = curList[curRowIdx];

  if (dir === "up" || dir === "down") {
    const nextRow =
      dir === "up" ? Math.max(0, curRowIdx - 1) : Math.min(curList.length - 1, curRowIdx + 1);
    return curList[nextRow].id;
  }

  const nextColIdx =
    dir === "left"
      ? Math.max(0, curColIdx - 1)
      : Math.min(nonEmptyCols.length - 1, curColIdx + 1);
  if (nextColIdx === curColIdx) {
    return curCard.id;
  }

  const targetCol = nonEmptyCols[nextColIdx];
  const nextList = orderedByCol[targetCol];
  const remId = remembered?.[targetCol];

  if (swimlanes && swimlanes.length > 0) {
    const sameWsCards = nextList.filter((c) => c.workspace === curCard.workspace);
    if (sameWsCards.length > 0) {
      if (remId && sameWsCards.some((c) => c.id === remId)) return remId;
      return sameWsCards[0].id;
    }
    if (remId && nextList.some((c) => c.id === remId)) {
      return remId;
    }
    const curLaneIdx = swimlanes.indexOf(curCard.workspace);
    if (curLaneIdx >= 0) {
      let best = nextList[0];
      let bestDist = Number.POSITIVE_INFINITY;
      for (const c of nextList) {
        const li = swimlanes.indexOf(c.workspace);
        const dist = li >= 0 ? Math.abs(li - curLaneIdx) : Number.POSITIVE_INFINITY;
        if (dist < bestDist) {
          bestDist = dist;
          best = c;
        }
      }
      return best.id;
    }
    return nextList[0].id;
  }

  if (remId && nextList.some((c) => c.id === remId)) {
    return remId;
  }
  return nextList[0].id;
}
