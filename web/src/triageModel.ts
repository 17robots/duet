export {
  TILE_JUMP_KEYS,
  classifyRunState,
  cleanSnippet,
  computeRunStatusTone,
  formatAgo,
  isRunActive,
  isRunSettled,
  isRunWaiting,
  normalizeWorkspaceSlug,
  runDisplayTitle,
  wsDigitForIndex,
  type NavScopeFilter,
  type RunLifecycleState as NavItemState,
  type RunStatusTone,
} from "@duet/core/triage";

import {
  isRunActive,
  isRunSettled,
  isRunWaiting,
  type NavScopeFilter,
  type RunLifecycleState,
} from "@duet/core/triage";
import { HOME_WS, isVirtualPaneId } from "./stripState";
import type { RunRecord, StripColumn } from "./types";

export const NAV_SCOPE_KEY = "duet.ui.navScopeFilter";

export function loadNavScope(): NavScopeFilter {
  try {
    const v = typeof localStorage !== "undefined" ? localStorage.getItem(NAV_SCOPE_KEY) : null;
    return v === "active" || v === "waiting" ? v : "all";
  } catch {
    return "all";
  }
}

export type NavItemKind = "chat" | "side" | "term" | "files" | "diff" | "web" | "screen" | "img";

export interface TriageNavItemLike {
  kind: NavItemKind;
  state: RunLifecycleState;
  unread: boolean;
}

export function isItemActiveThread(item: TriageNavItemLike): boolean {
  if (item.kind !== "chat" && item.kind !== "side") return false;
  return (
    item.state === "working" ||
    item.state === "input" ||
    item.state === "woke" ||
    item.state === "failed" ||
    item.state === "limited" ||
    item.unread
  );
}

export function isItemWaitingThread(item: TriageNavItemLike): boolean {
  if (item.kind !== "chat" && item.kind !== "side") return false;
  return (
    item.state === "input" ||
    item.state === "woke" ||
    item.state === "failed" ||
    item.state === "limited" ||
    (item.unread && item.state === "done")
  );
}

export function filterItemsByScope<T extends TriageNavItemLike>(
  items: T[],
  scope: NavScopeFilter,
): T[] {
  if (scope === "active") return items.filter(isItemActiveThread);
  if (scope === "waiting") return items.filter(isItemWaitingThread);
  return items;
}

export function kindBadgeLabel(kind: NavItemKind): string {
  switch (kind) {
    case "side":
      return "side";
    case "term":
      return "term";
    case "files":
      return "files";
    case "diff":
      return "diff";
    case "web":
      return "web";
    case "screen":
      return "scr";
    case "img":
      return "img";
    default:
      return "chat";
  }
}

export type ScopedRunLike = Pick<
  RunRecord,
  "id" | "status" | "archived" | "settled_at" | "snoozed_until" | "woke_from_snooze" | "workspace" | "thread_kind"
>;

export function runMatchesNavScope(
  run: Pick<
    RunRecord,
    "id" | "status" | "archived" | "settled_at" | "snoozed_until" | "woke_from_snooze"
  >,
  scope: NavScopeFilter,
  liveStatusById: Record<string, string>,
  unreadRunIds: Set<string>,
  now = Date.now(),
): boolean {
  if (isRunSettled(run)) return false;
  if (run.snoozed_until && run.snoozed_until > now) return false;
  if (scope === "all") return true;
  const unread = unreadRunIds.has(run.id);
  const live = liveStatusById[run.id];
  return scope === "active"
    ? isRunActive(run, unread, live)
    : isRunWaiting(run, unread, live);
}

/**
 * Compute the exact ordered list of workspaces visible in the sidebar for `scope`.
 * Matches WorkspaceNavigator's per-workspace visibility 1-to-1 (strip columns + non-Home off-strip runs).
 */
export function filterWorkspacesByScope(params: {
  workspaces: string[];
  scope: NavScopeFilter;
  columnsByWs: Record<string, Pick<StripColumn, "runIds">[]>;
  runs: ScopedRunLike[];
  runsById: Map<string, ScopedRunLike>;
  liveStatusById: Record<string, string>;
  unreadRunIds: Set<string>;
  now?: number;
}): string[] {
  const { workspaces, scope, columnsByWs, runs, runsById, liveStatusById, unreadRunIds } = params;
  if (scope === "all") return workspaces;
  const now = params.now ?? Date.now();
  const matched = new Set<string>();

  for (const r of runs) {
    if (r.thread_kind === "subagent") continue;
    const rws = r.workspace || "main";
    if (rws === HOME_WS || matched.has(rws)) continue;
    if (runMatchesNavScope(r, scope, liveStatusById, unreadRunIds, now)) {
      matched.add(rws);
    }
  }

  for (const ws of workspaces) {
    if (matched.has(ws)) continue;
    const cols = columnsByWs[ws] ?? [];
    outer: for (const col of cols) {
      for (const paneId of col.runIds) {
        if (isVirtualPaneId(paneId)) continue;
        const run = runsById.get(paneId);
        if (run && runMatchesNavScope(run, scope, liveStatusById, unreadRunIds, now)) {
          matched.add(ws);
          break outer;
        }
      }
    }
  }

  return workspaces.filter((ws) => matched.has(ws));
}

/**
 * Pick the next workspace when stepping up/down (`delta` = -1 | 1) within a filtered
 * workspace list (`listedWorkspaces`, a subsequence of `allWorkspaces`).
 *
 * - When `currentWs` is in `listedWorkspaces`, steps directly to the adjacent listed workspace.
 * - When `currentWs` is not in `listedWorkspaces` (e.g. user toggled Active while on an idle
 *   workspace, or its last unread thread was just read), uses `currentWs`'s relative position in
 *   `allWorkspaces` so `Alt+J` lands on the next listed workspace below and `Alt+K` lands on the
 *   previous listed workspace above.
 */
export function stepWorkspaceInScope(
  allWorkspaces: string[],
  listedWorkspaces: string[],
  currentWs: string,
  delta: -1 | 1,
): string | null {
  if (listedWorkspaces.length === 0) return null;
  const listedIdx = listedWorkspaces.indexOf(currentWs);
  if (listedIdx >= 0) {
    const nextIdx = listedIdx + delta;
    if (nextIdx < 0 || nextIdx >= listedWorkspaces.length) return null;
    return listedWorkspaces[nextIdx];
  }
  const curFullIdx = allWorkspaces.indexOf(currentWs);
  if (curFullIdx < 0) {
    return delta > 0 ? listedWorkspaces[0] : listedWorkspaces[listedWorkspaces.length - 1];
  }
  if (delta > 0) {
    for (const ws of listedWorkspaces) {
      if (allWorkspaces.indexOf(ws) > curFullIdx) return ws;
    }
    return null;
  }
  for (let i = listedWorkspaces.length - 1; i >= 0; i--) {
    const ws = listedWorkspaces[i];
    if (allWorkspaces.indexOf(ws) < curFullIdx) return ws;
  }
  return null;
}

/**
 * When entering a workspace under a filtered scope (`active` / `waiting`), keep `preferredColId`
 * if its active pane already matches the scope; otherwise return the first matching column/pane
 * (preferring non-collapsed columns) so workspace switching lands on an active thread.
 */
export function findScopedColumnInWorkspace(
  cols: Pick<StripColumn, "id" | "runIds" | "activePane" | "collapsed">[],
  scope: NavScopeFilter,
  runsById: Map<string, ScopedRunLike>,
  liveStatusById: Record<string, string>,
  unreadRunIds: Set<string>,
  preferredColId?: string,
  now = Date.now(),
): { colId: string; paneIdx: number } | null {
  if (scope === "all" || cols.length === 0) return null;
  const paneMatches = (paneId: string | undefined): boolean => {
    if (!paneId || isVirtualPaneId(paneId)) return false;
    const run = runsById.get(paneId);
    return Boolean(run && runMatchesNavScope(run, scope, liveStatusById, unreadRunIds, now));
  };

  if (preferredColId) {
    const pref = cols.find((c) => c.id === preferredColId);
    if (pref && !pref.collapsed) {
      const activeIdx = Math.max(0, Math.min(pref.activePane ?? 0, Math.max(0, pref.runIds.length - 1)));
      if (paneMatches(pref.runIds[activeIdx])) {
        return { colId: pref.id, paneIdx: activeIdx };
      }
      const matchInPref = pref.runIds.findIndex((id) => paneMatches(id));
      if (matchInPref >= 0) {
        return { colId: pref.id, paneIdx: matchInPref };
      }
    }
  }

  for (const allowCollapsed of [false, true]) {
    for (const col of cols) {
      if (!allowCollapsed && col.collapsed) continue;
      if (allowCollapsed && !col.collapsed) continue;
      const activeIdx = Math.max(0, Math.min(col.activePane ?? 0, Math.max(0, col.runIds.length - 1)));
      if (paneMatches(col.runIds[activeIdx])) {
        return { colId: col.id, paneIdx: activeIdx };
      }
      const matchIdx = col.runIds.findIndex((id) => paneMatches(id));
      if (matchIdx >= 0) {
        return { colId: col.id, paneIdx: matchIdx };
      }
    }
  }

  return null;
}
