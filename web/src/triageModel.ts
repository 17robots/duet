export type NavItemKind = "chat" | "side" | "term" | "files" | "diff" | "web" | "screen" | "img";
export type NavItemState = "working" | "input" | "failed" | "limited" | "woke" | "done" | "";
export type NavScopeFilter = "all" | "active" | "waiting";

export const TILE_JUMP_KEYS = "123456789abcdefghijklmnopqrstuvwxyz";

export interface TriageNavItemLike {
  kind: NavItemKind;
  state: NavItemState;
  unread: boolean;
}

export function isRunSettled(r: { archived?: boolean; settled_at?: number | null }): boolean {
  return Boolean(r.archived) || (r.settled_at ?? 0) > 0;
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

export function classifyRunState(
  run: { status?: string; woke_from_snooze?: boolean },
  liveStatus: string | undefined,
  unread: boolean,
): NavItemState {
  const st = (liveStatus || run.status || "").toLowerCase();
  if (st === "waiting_approval" || st === "waiting_input" || st === "needs_input" || st === "paused") {
    return "input";
  }
  if (st === "rate_limited") return "limited";
  if (st === "error" || st === "failed") return "failed";
  if (st === "running" || st === "starting" || st === "queued") return "working";
  if (run.woke_from_snooze) return "woke";
  if (unread && (st === "completed" || st === "done" || st === "idle")) return "done";
  if (st === "completed" || st === "done") return "done";
  return "";
}

export function wsDigitForIndex(idx: number, hasHomeFirst = true): number | null {
  if (idx < 0) return null;
  if (hasHomeFirst) return idx <= 9 ? idx : null;
  return idx < 9 ? idx + 1 : null;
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
