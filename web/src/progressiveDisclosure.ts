export type InterfaceMode = "focused" | "full";

export const DEFAULT_INTERFACE_MODE: InterfaceMode = "focused";

export function normalizeInterfaceMode(raw: unknown): InterfaceMode {
  return raw === "full" ? "full" : "focused";
}

export const CORE_SETTINGS_TABS = [
  "general",
  "appearance",
  "projects",
  "connections",
  "keys",
] as const;

export const POWER_SETTINGS_TABS = [
  "workflows",
  "prompts",
  "vcs",
  "schedules",
  "secrets",
  "diagnostics",
] as const;

const POWER_SETTINGS_TAB_SET = new Set<string>(POWER_SETTINGS_TABS);

export function isPowerSettingsTab(tab: string): boolean {
  return POWER_SETTINGS_TAB_SET.has(tab);
}

export function shouldShowSettingsTab(opts: {
  tab: string;
  mode: InterfaceMode;
  powerExpanded: boolean;
  isSearching: boolean;
  activeTab: string;
  badgeCount?: number;
}): boolean {
  if (!isPowerSettingsTab(opts.tab)) return true;
  if (opts.mode === "full") return true;
  if (opts.powerExpanded || opts.isSearching) return true;
  if (opts.activeTab === opts.tab) return true;
  if ((opts.badgeCount ?? 0) > 0) return true;
  return false;
}

export function shouldShowDraftRaceControls(opts: {
  mode: InterfaceMode;
  compareModeActive: boolean;
  canCompare: boolean;
  isSideChat: boolean;
  expanded?: boolean;
}): boolean {
  if (opts.isSideChat || !opts.canCompare) return false;
  return opts.mode === "full" || opts.compareModeActive || Boolean(opts.expanded);
}

export function shouldShowDraftWorktreeControls(opts: {
  mode: InterfaceMode;
  worktreeActive: boolean;
  isHome: boolean;
  expanded?: boolean;
}): boolean {
  if (opts.isHome) return false;
  return opts.mode === "full" || opts.worktreeActive || Boolean(opts.expanded);
}

export function shouldShowHomeBoardToggle(opts: {
  mode: InterfaceMode;
  homeViewMode?: "strip" | "board";
}): boolean {
  return opts.mode === "full" || opts.homeViewMode === "board";
}

export function shouldShowPowerNavTools(opts: {
  mode: InterfaceMode;
  hasRemotes?: boolean;
  expanded?: boolean;
}): boolean {
  return opts.mode === "full" || Boolean(opts.hasRemotes) || Boolean(opts.expanded);
}
