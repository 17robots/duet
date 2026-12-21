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

import type { NavScopeFilter, RunLifecycleState } from "@duet/core/triage";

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
