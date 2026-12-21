import { HOME_WS } from "./stripState";
import type { ColumnWidthPreset, StripColumn } from "./types";

export type ColumnsByWs = Record<string, StripColumn[]>;

export function applyMovePaneInColumn(
  prev: ColumnsByWs,
  ws: string,
  colId: string,
  delta: -1 | 1,
): ColumnsByWs {
  const list = [...(prev[ws] ?? [])];
  const idx = list.findIndex((c) => c.id === colId);
  if (idx < 0) return prev;
  const col = list[idx];
  if (col.runIds.length <= 1) return prev;
  const cur = Math.max(0, Math.min(col.activePane ?? 0, col.runIds.length - 1));
  const target = cur + delta;
  if (target < 0 || target >= col.runIds.length) return prev;
  const nextIds = [...col.runIds];
  const [item] = nextIds.splice(cur, 1);
  nextIds.splice(target, 0, item);
  list[idx] = { ...col, runIds: nextIds, activePane: target };
  return { ...prev, [ws]: list };
}

export function applyConsumeOrExpelWindow(
  prev: ColumnsByWs,
  ws: string,
  colId: string,
  dir: -1 | 1,
  makeColId: () => string,
): { next: ColumnsByWs; focusColId: string; focusPaneIdx: number | null } {
  const list = [...(prev[ws] ?? [])];
  const idx = list.findIndex((c) => c.id === colId);
  if (idx < 0) return { next: prev, focusColId: colId, focusPaneIdx: null };
  const col = list[idx];
  const curPane = Math.max(0, Math.min(col.activePane ?? 0, col.runIds.length - 1));

  if (col.runIds.length === 1) {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= list.length) {
      return { next: prev, focusColId: colId, focusPaneIdx: null };
    }
    const winId = col.runIds[0];
    const targetCol = list[targetIdx];
    const nextRunIds = [...targetCol.runIds, winId];
    list[targetIdx] = {
      ...targetCol,
      runIds: nextRunIds,
      activePane: nextRunIds.length - 1,
    };
    list.splice(idx, 1);
    return {
      next: { ...prev, [ws]: list },
      focusColId: targetCol.id,
      focusPaneIdx: nextRunIds.length - 1,
    };
  }

  const winId = col.runIds[curPane];
  const remaining = col.runIds.filter((_, i) => i !== curPane);
  list[idx] = {
    ...col,
    runIds: remaining,
    activePane: Math.min(curPane, remaining.length - 1),
  };
  const newColId = makeColId();
  const insertAt = dir < 0 ? idx : idx + 1;
  list.splice(insertAt, 0, {
    id: newColId,
    runIds: [winId],
    activePane: 0,
    width: col.width,
  });
  return {
    next: { ...prev, [ws]: list },
    focusColId: newColId,
    focusPaneIdx: 0,
  };
}

export function applyToggleColumnTabbed(
  prev: ColumnsByWs,
  ws: string,
  colId: string,
): ColumnsByWs {
  const cur = prev[ws];
  if (!cur) return prev;
  return {
    ...prev,
    [ws]: cur.map((c) => (c.id === colId ? { ...c, tabbed: !c.tabbed } : c)),
  };
}

export function applyMoveWorkspaceOrder(
  prev: string[],
  ws: string,
  delta: -1 | 1,
): string[] {
  if (ws === HOME_WS) return prev;
  const idx = prev.indexOf(ws);
  const minTarget = prev[0] === HOME_WS ? 1 : 0;
  const target = idx + delta;
  if (idx < minTarget || target < minTarget || target >= prev.length) return prev;
  const next = [...prev];
  const [item] = next.splice(idx, 1);
  next.splice(target, 0, item);
  return next;
}

export function applyMoveWorkspaceTo(
  prev: string[],
  sourceWs: string,
  targetWs: string,
  pos: "before" | "after",
): string[] {
  if (!sourceWs || sourceWs === HOME_WS || sourceWs === targetWs) return prev;
  const fromIdx = prev.indexOf(sourceWs);
  const minTarget = prev[0] === HOME_WS ? 1 : 0;
  if (fromIdx < minTarget) return prev;
  const next = [...prev];
  const [moved] = next.splice(fromIdx, 1);
  if (targetWs === HOME_WS) {
    next.splice(minTarget, 0, moved);
    return next;
  }
  const tgtIdx = next.indexOf(targetWs);
  if (tgtIdx < 0) {
    next.push(moved);
    return next;
  }
  const insertAt = Math.max(minTarget, pos === "before" ? tgtIdx : tgtIdx + 1);
  next.splice(insertAt, 0, moved);
  return next;
}

export function applyMoveColumn(
  prev: ColumnsByWs,
  ws: string,
  colId: string,
  delta: -1 | 1,
): ColumnsByWs {
  const list = [...(prev[ws] ?? [])];
  const idx = list.findIndex((c) => c.id === colId);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= list.length) return prev;
  const [item] = list.splice(idx, 1);
  list.splice(target, 0, item);
  return { ...prev, [ws]: list };
}

export function applyConsumeRightColumn(
  prev: ColumnsByWs,
  ws: string,
  colId: string,
): ColumnsByWs {
  const list = [...(prev[ws] ?? [])];
  const idx = list.findIndex((c) => c.id === colId);
  if (idx < 0 || idx >= list.length - 1) return prev;
  const right = list[idx + 1];
  const [moved, ...remaining] = right.runIds;
  if (!moved) return prev;
  list[idx] = { ...list[idx], runIds: [...list[idx].runIds, moved] };
  if (remaining.length === 0) list.splice(idx + 1, 1);
  else list[idx + 1] = { ...right, runIds: remaining, activePane: 0 };
  return { ...prev, [ws]: list };
}

export function applyExpelPane(
  prev: ColumnsByWs,
  ws: string,
  colId: string,
  runId: string,
  newColId: string,
  defaultWidth: ColumnWidthPreset,
): ColumnsByWs {
  const list = [...(prev[ws] ?? [])];
  const idx = list.findIndex((c) => c.id === colId);
  if (idx < 0 || list[idx].runIds.length <= 1) return prev;
  const remaining = list[idx].runIds.filter((id) => id !== runId);
  list[idx] = { ...list[idx], runIds: remaining, activePane: 0 };
  list.splice(idx + 1, 0, {
    id: newColId,
    runIds: [runId],
    activePane: 0,
    width: defaultWidth,
  });
  return { ...prev, [ws]: list };
}

export function applyReorderColumnByDrop(
  prev: ColumnsByWs,
  ws: string,
  fromColId: string,
  toColId: string,
): ColumnsByWs {
  if (!fromColId || !toColId || fromColId === toColId) return prev;
  const list = [...(prev[ws] ?? [])];
  const fromIdx = list.findIndex((c) => c.id === fromColId);
  const toIdx = list.findIndex((c) => c.id === toColId);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
  const [moved] = list.splice(fromIdx, 1);
  list.splice(toIdx, 0, moved);
  return { ...prev, [ws]: list };
}

export function normalizeWorkspaceSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}
