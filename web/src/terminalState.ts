import type { TerminalInfo } from "./types";

export const MIN_TERMINAL_DRAWER_HEIGHT = 140;
export const DEFAULT_TERMINAL_DRAWER_HEIGHT = 272;
export const MAX_TERMINAL_DRAWER_HEIGHT_FRAC = 0.72;
export const MAX_SPLITS_PER_TAB = 4;
export const MAX_TABS_PER_SURFACE = 8;

export interface TerminalSplitEntry {
  info: TerminalInfo;
  exited: boolean;
}

export interface TerminalTabGroup {
  id: string;
  title?: string;
  splits: TerminalSplitEntry[];
  splitDir: "right" | "down";
  splitRatio: number;
  activeSplitId: string;
}

export interface TerminalSurfaceState {
  tabs: TerminalTabGroup[];
  activeTabId: string;
}

export interface ThreadTerminalDrawerState extends TerminalSurfaceState {
  open: boolean;
  height: number;
}

const HEIGHT_STORAGE_KEY = "duet.termDrawer.height.v1";
const THREAD_OPEN_PREFIX = "duet.termDrawer.open.v1:";

export function clampDrawerHeight(rawHeight: number, containerHeight: number): number {
  if (!Number.isFinite(rawHeight)) return DEFAULT_TERMINAL_DRAWER_HEIGHT;
  const maxH = Math.max(
    MIN_TERMINAL_DRAWER_HEIGHT + 40,
    Math.floor((Number.isFinite(containerHeight) && containerHeight > 0 ? containerHeight : 800) * MAX_TERMINAL_DRAWER_HEIGHT_FRAC),
  );
  return Math.max(MIN_TERMINAL_DRAWER_HEIGHT, Math.min(maxH, Math.round(rawHeight)));
}

export function clampSplitRatio(raw: number): number {
  if (!Number.isFinite(raw)) return 0.5;
  return Math.max(0.2, Math.min(0.8, Math.round(raw * 1000) / 1000));
}

export function shortShellName(shell: string): string {
  const clean = (shell || "").trim();
  if (!clean) return "shell";
  const parts = clean.split("/");
  return parts[parts.length - 1] || "shell";
}

export function shortCwdTail(cwd: string): string {
  const trimmed = (cwd || "").trim();
  if (!trimmed || trimmed === ".") return "~";
  if (/^\/+$/.test(trimmed)) return "/";
  const clean = trimmed.replace(/\/+$/, "");
  const parts = clean.split("/").filter(Boolean);
  if (parts.length <= 2) return parts.join("/");
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

export function formatTabLabel(tab: TerminalTabGroup, index: number): string {
  if (tab.title && tab.title.trim()) return tab.title.trim();
  const primary = tab.splits[0];
  const shell = primary ? shortShellName(primary.info.shell) : `shell ${index + 1}`;
  if (tab.splits.length > 1) {
    return `${shell} · ${tab.splits.length}`;
  }
  return shell;
}

export function makeTabGroup(info: TerminalInfo, title?: string): TerminalTabGroup {
  return {
    id: `tab-${info.id}`,
    title,
    splits: [{ info, exited: Boolean(info.exited) }],
    splitDir: "right",
    splitRatio: 0.5,
    activeSplitId: info.id,
  };
}

export function addTabGroup(state: TerminalSurfaceState, info: TerminalInfo, title?: string): TerminalSurfaceState {
  if (state.tabs.length >= MAX_TABS_PER_SURFACE) return state;
  const tab = makeTabGroup(info, title);
  return {
    tabs: [...state.tabs, tab],
    activeTabId: tab.id,
  };
}

export function selectTabGroup(state: TerminalSurfaceState, tabId: string): TerminalSurfaceState {
  if (!state.tabs.some((t) => t.id === tabId)) return state;
  return { ...state, activeTabId: tabId };
}

export function closeTabGroup(
  state: TerminalSurfaceState,
  tabId: string,
): { next: TerminalSurfaceState; closedTermIds: string[] } {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx < 0) return { next: state, closedTermIds: [] };
  const target = state.tabs[idx];
  const closedTermIds = target.splits.map((s) => s.info.id);
  const nextTabs = state.tabs.filter((t) => t.id !== tabId);
  let nextActive = state.activeTabId;
  if (nextActive === tabId) {
    const fallback = nextTabs[Math.min(idx, nextTabs.length - 1)];
    nextActive = fallback ? fallback.id : "";
  }
  return {
    next: { tabs: nextTabs, activeTabId: nextActive },
    closedTermIds,
  };
}

export function addSplitToTab(
  state: TerminalSurfaceState,
  tabId: string,
  info: TerminalInfo,
  direction: "right" | "down",
): TerminalSurfaceState {
  return {
    ...state,
    tabs: state.tabs.map((tab) => {
      if (tab.id !== tabId || tab.splits.length >= MAX_SPLITS_PER_TAB) return tab;
      return {
        ...tab,
        splitDir: direction,
        splits: [...tab.splits, { info, exited: Boolean(info.exited) }],
        activeSplitId: info.id,
      };
    }),
  };
}

export function closeSplitInTab(
  state: TerminalSurfaceState,
  tabId: string,
  termId: string,
): { next: TerminalSurfaceState; closedTermIds: string[]; tabRemoved: boolean } {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (!tab) return { next: state, closedTermIds: [], tabRemoved: false };
  if (tab.splits.length <= 1) {
    const res = closeTabGroup(state, tabId);
    return { next: res.next, closedTermIds: res.closedTermIds, tabRemoved: true };
  }
  const idx = tab.splits.findIndex((s) => s.info.id === termId);
  if (idx < 0) return { next: state, closedTermIds: [], tabRemoved: false };
  const nextSplits = tab.splits.filter((s) => s.info.id !== termId);
  const nextActiveSplit =
    tab.activeSplitId === termId
      ? (nextSplits[Math.min(idx, nextSplits.length - 1)]?.info.id ?? nextSplits[0].info.id)
      : tab.activeSplitId;
  return {
    next: {
      ...state,
      tabs: state.tabs.map((t) =>
        t.id === tabId ? { ...t, splits: nextSplits, activeSplitId: nextActiveSplit } : t,
      ),
    },
    closedTermIds: [termId],
    tabRemoved: false,
  };
}

export function setActiveSplitInTab(
  state: TerminalSurfaceState,
  tabId: string,
  termId: string,
): TerminalSurfaceState {
  return {
    ...state,
    tabs: state.tabs.map((t) =>
      t.id === tabId && t.splits.some((s) => s.info.id === termId)
        ? { ...t, activeSplitId: termId }
        : t,
    ),
  };
}

export function setTabSplitRatio(
  state: TerminalSurfaceState,
  tabId: string,
  ratio: number,
): TerminalSurfaceState {
  const clamped = clampSplitRatio(ratio);
  return {
    ...state,
    tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, splitRatio: clamped } : t)),
  };
}

export function markTerminalExitedInState(
  state: TerminalSurfaceState,
  termId: string,
): TerminalSurfaceState {
  let changed = false;
  const nextTabs = state.tabs.map((tab) => {
    let tabChanged = false;
    const nextSplits = tab.splits.map((s) => {
      if (s.info.id === termId && !s.exited) {
        tabChanged = true;
        return { ...s, exited: true, info: { ...s.info, exited: true } };
      }
      return s;
    });
    if (!tabChanged) return tab;
    changed = true;
    return { ...tab, splits: nextSplits };
  });
  return changed ? { ...state, tabs: nextTabs } : state;
}

export function replaceTerminalInState(
  state: TerminalSurfaceState,
  oldTermId: string,
  nextInfo: TerminalInfo,
): TerminalSurfaceState {
  return {
    ...state,
    tabs: state.tabs.map((tab) => {
      if (!tab.splits.some((s) => s.info.id === oldTermId)) return tab;
      const nextSplits = tab.splits.map((s) =>
        s.info.id === oldTermId ? { info: nextInfo, exited: Boolean(nextInfo.exited) } : s,
      );
      return {
        ...tab,
        splits: nextSplits,
        activeSplitId: tab.activeSplitId === oldTermId ? nextInfo.id : tab.activeSplitId,
      };
    }),
  };
}

export function pruneDeadTerminals(
  state: TerminalSurfaceState,
  aliveIds: ReadonlySet<string>,
): TerminalSurfaceState {
  const nextTabs: TerminalTabGroup[] = [];
  for (const tab of state.tabs) {
    const keptSplits = tab.splits.filter((s) => aliveIds.has(s.info.id));
    if (keptSplits.length === 0) continue;
    const activeSplitId = keptSplits.some((s) => s.info.id === tab.activeSplitId)
      ? tab.activeSplitId
      : keptSplits[0].info.id;
    nextTabs.push({ ...tab, splits: keptSplits, activeSplitId });
  }
  const activeTabId = nextTabs.some((t) => t.id === state.activeTabId)
    ? state.activeTabId
    : (nextTabs[0]?.id ?? "");
  return { tabs: nextTabs, activeTabId };
}

export function loadSavedDrawerHeight(): number {
  try {
    const raw = localStorage.getItem(HEIGHT_STORAGE_KEY);
    if (!raw) return DEFAULT_TERMINAL_DRAWER_HEIGHT;
    const n = Number(raw);
    return Number.isFinite(n) && n >= MIN_TERMINAL_DRAWER_HEIGHT
      ? Math.round(n)
      : DEFAULT_TERMINAL_DRAWER_HEIGHT;
  } catch {
    return DEFAULT_TERMINAL_DRAWER_HEIGHT;
  }
}

export function saveDrawerHeight(height: number): void {
  try {
    localStorage.setItem(HEIGHT_STORAGE_KEY, String(Math.round(height)));
  } catch {}
}

export function loadSavedThreadDrawerOpen(threadId: string): boolean {
  if (!threadId) return false;
  try {
    return localStorage.getItem(`${THREAD_OPEN_PREFIX}${threadId}`) === "1";
  } catch {
    return false;
  }
}

export function saveThreadDrawerOpen(threadId: string, open: boolean): void {
  if (!threadId) return;
  try {
    if (open) localStorage.setItem(`${THREAD_OPEN_PREFIX}${threadId}`, "1");
    else localStorage.removeItem(`${THREAD_OPEN_PREFIX}${threadId}`);
  } catch {}
}

// Persistent in-memory cache so switching threads/workspaces preserves live drawer tabs & PTYs.
const threadDrawerCache = new Map<string, ThreadTerminalDrawerState>();

export function getCachedThreadDrawerState(threadId: string): ThreadTerminalDrawerState {
  const existing = threadDrawerCache.get(threadId);
  if (existing) return existing;
  const fresh: ThreadTerminalDrawerState = {
    open: loadSavedThreadDrawerOpen(threadId),
    height: loadSavedDrawerHeight(),
    tabs: [],
    activeTabId: "",
  };
  threadDrawerCache.set(threadId, fresh);
  return fresh;
}

export function setCachedThreadDrawerState(
  threadId: string,
  next: ThreadTerminalDrawerState,
): void {
  threadDrawerCache.set(threadId, next);
  saveThreadDrawerOpen(threadId, next.open);
  saveDrawerHeight(next.height);
}
