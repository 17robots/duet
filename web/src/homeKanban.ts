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

export function moveBoardSelection(
  byColumn: Readonly<Record<KanbanColumnId, readonly KanbanCard[]>>,
  visibleCols: readonly KanbanColumnId[],
  currentId: string | null,
  dir: "left" | "right" | "up" | "down",
): string | null {
  const nonEmptyCols = visibleCols.filter((c) => (byColumn[c]?.length ?? 0) > 0);
  if (nonEmptyCols.length === 0) return null;

  let curColIdx = -1;
  let curRowIdx = -1;
  if (currentId) {
    for (let ci = 0; ci < nonEmptyCols.length; ci++) {
      const list = byColumn[nonEmptyCols[ci]];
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
      if (visibleCols.includes(p) && byColumn[p].length > 0) {
        return byColumn[p][0].id;
      }
    }
    return byColumn[nonEmptyCols[0]][0].id;
  }

  if (dir === "up" || dir === "down") {
    const list = byColumn[nonEmptyCols[curColIdx]];
    const nextRow =
      dir === "up" ? Math.max(0, curRowIdx - 1) : Math.min(list.length - 1, curRowIdx + 1);
    return list[nextRow].id;
  }

  const nextColIdx =
    dir === "left"
      ? Math.max(0, curColIdx - 1)
      : Math.min(nonEmptyCols.length - 1, curColIdx + 1);
  const nextList = byColumn[nonEmptyCols[nextColIdx]];
  const clampedRow = Math.min(curRowIdx, nextList.length - 1);
  return nextList[clampedRow].id;
}
