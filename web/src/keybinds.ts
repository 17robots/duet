export type KeybindActionId =
  | "goHome"
  | "toggleLiveHome"
  | "wsDown"
  | "wsUp"
  | "moveWsDown"
  | "moveWsUp"
  | "moveColWsDown"
  | "moveColWsUp"
  | "focusLeft"
  | "focusRight"
  | "moveColLeft"
  | "moveColRight"
  | "movePaneUp"
  | "movePaneDown"
  | "consumeOrExpelLeft"
  | "consumeOrExpelRight"
  | "toggleTabbed"
  | "toggleCollapse"
  | "minimizeToDock"
  | "cycleWidth"
  | "consumeRight"
  | "expelPane"
  | "closePane"
  | "reopenClosed"
  | "newChat"
  | "newWorktreeChat"
  | "stackNewChat"
  | "sideChat"
  | "quickLaunch"
  | "toggleInbox"
  | "jumpAttention"
  | "navBack"
  | "navForward"
  | "approveFocused"
  | "approveAndNext"
  | "settleFocused"
  | "settleAndNext"
  | "newTerminal"
  | "openFiles"
  | "openDiff"
  | "openPreview"
  | "openComputerUse"
  | "openLab"
  | "openThread"
  | "toggleVerticalTabs"
  | "toggleRail"
  | "toggleTopbar"
  | "toggleThreadInfo"
  | "toggleFocus"
  | "toggleOverview"
  | "openPalette"
  | "showShortcuts"
  | "openSettings"
  | "toggleVoice"
  | "stopResponse"
  | "prevTurn"
  | "nextTurn";

export type KeybindGroup = "Workspaces" | "Columns" | "Open & Views" | "Chat & Input";

export const KEYBIND_GROUPS: KeybindGroup[] = [
  "Workspaces",
  "Columns",
  "Open & Views",
  "Chat & Input",
];

export interface KeybindMeta {
  id: KeybindActionId;
  group: KeybindGroup;
  label: string;
  defaultChord: string;
}

export const KEYBIND_DEFS: KeybindMeta[] = [
  // Workspaces
  { id: "goHome", group: "Workspaces", label: "Jump to Home · Live row", defaultChord: "Alt+0" },
  { id: "toggleLiveHome", group: "Workspaces", label: "Toggle Home Live strip ↔ previous repo", defaultChord: "Mod+Shift+L" },
  { id: "wsDown", group: "Workspaces", label: "Focus window below / workspace down", defaultChord: "Alt+J" },
  { id: "wsUp", group: "Workspaces", label: "Focus window above / workspace up", defaultChord: "Alt+K" },
  { id: "moveWsDown", group: "Workspaces", label: "Reorder workspace down", defaultChord: "Alt+Shift+J" },
  { id: "moveWsUp", group: "Workspaces", label: "Reorder workspace up", defaultChord: "Alt+Shift+K" },
  { id: "moveColWsDown", group: "Workspaces", label: "Move column to workspace below", defaultChord: "Ctrl+Alt+J" },
  { id: "moveColWsUp", group: "Workspaces", label: "Move column to workspace above", defaultChord: "Ctrl+Alt+K" },

  // Columns
  { id: "focusLeft", group: "Columns", label: "Focus window / column left", defaultChord: "Alt+H" },
  { id: "focusRight", group: "Columns", label: "Focus window / column right", defaultChord: "Alt+L" },
  { id: "moveColLeft", group: "Columns", label: "Move column left", defaultChord: "Alt+Shift+H" },
  { id: "moveColRight", group: "Columns", label: "Move column right", defaultChord: "Alt+Shift+L" },
  { id: "movePaneUp", group: "Columns", label: "Move window up in column", defaultChord: "Alt+Shift+Up" },
  { id: "movePaneDown", group: "Columns", label: "Move window down in column", defaultChord: "Alt+Shift+Down" },
  { id: "consumeOrExpelLeft", group: "Columns", label: "Stack into left column / expel left", defaultChord: "Alt+[" },
  { id: "consumeOrExpelRight", group: "Columns", label: "Stack into right column / expel right", defaultChord: "Alt+]" },
  { id: "toggleTabbed", group: "Columns", label: "Toggle overlapping (tabbed) column", defaultChord: "Alt+G" },
  { id: "toggleCollapse", group: "Columns", label: "Collapse / expand column to spine", defaultChord: "Alt+M" },
  { id: "minimizeToDock", group: "Columns", label: "Park thread in Mission Rail", defaultChord: "Alt+Shift+M" },
  { id: "cycleWidth", group: "Columns", label: "Cycle column width", defaultChord: "Alt+R" },
  { id: "consumeRight", group: "Columns", label: "Stack right window under focused", defaultChord: "Alt+C" },
  { id: "expelPane", group: "Columns", label: "Expel window into own column", defaultChord: "Alt+E" },
  { id: "closePane", group: "Columns", label: "Close / archive focused window", defaultChord: "Alt+W" },
  { id: "reopenClosed", group: "Columns", label: "Reopen last closed thread or draft", defaultChord: "Alt+Shift+T" },

  // Open & Views
  { id: "newChat", group: "Open & Views", label: "New Chat", defaultChord: "Alt+N" },
  { id: "newWorktreeChat", group: "Open & Views", label: "New Chat in Isolated Worktree", defaultChord: "Alt+Shift+W" },
  { id: "stackNewChat", group: "Open & Views", label: "Stack New Chat underneath", defaultChord: "Alt+Shift+N" },
  { id: "sideChat", group: "Open & Views", label: "Open Side Chat from thread", defaultChord: "Alt+S" },
  { id: "quickLaunch", group: "Open & Views", label: "Quick spin-up chat into any row", defaultChord: "Alt+X" },
  { id: "toggleInbox", group: "Open & Views", label: "Toggle Thread Inbox triage rail", defaultChord: "Alt+A" },
  { id: "jumpAttention", group: "Open & Views", label: "Jump to next thread needing attention", defaultChord: "Alt+U" },
  { id: "navBack", group: "Workspaces", label: "Navigate back to previous thread/row", defaultChord: "Alt+-" },
  { id: "navForward", group: "Workspaces", label: "Navigate forward in visit history", defaultChord: "Alt+=" },
  { id: "approveFocused", group: "Chat & Input", label: "Approve waiting gate in focused thread", defaultChord: "Alt+Y" },
  { id: "approveAndNext", group: "Chat & Input", label: "Approve waiting gate & jump to next attention", defaultChord: "Alt+Shift+Y" },
  { id: "settleFocused", group: "Chat & Input", label: "Settle focused thread", defaultChord: "Alt+Shift+S" },
  { id: "settleAndNext", group: "Chat & Input", label: "Settle focused thread & jump to next", defaultChord: "Alt+Shift+D" },
  { id: "newTerminal", group: "Open & Views", label: "New Terminal", defaultChord: "Alt+T" },
  { id: "openFiles", group: "Open & Views", label: "Open Files Viewer", defaultChord: "Alt+P" },
  { id: "openDiff", group: "Open & Views", label: "Open PR & Diff", defaultChord: "Alt+D" },
  { id: "openPreview", group: "Open & Views", label: "Open Dev Preview", defaultChord: "Alt+V" },
  { id: "openComputerUse", group: "Open & Views", label: "Open Computer Use studio", defaultChord: "Alt+Shift+C" },
  { id: "openLab", group: "Open & Views", label: "Open Code Lab", defaultChord: "Alt+Shift+E" },
  { id: "openThread", group: "Open & Views", label: "Open Thread quick switcher", defaultChord: "Mod+O" },
  { id: "toggleVerticalTabs", group: "Open & Views", label: "Toggle Threads Mission Rail", defaultChord: "Mod+B" },
  { id: "toggleRail", group: "Open & Views", label: "Toggle Left Workspace Rail", defaultChord: "Alt+B" },
  { id: "toggleTopbar", group: "Open & Views", label: "Toggle Top Chrome Bar", defaultChord: "Alt+Shift+B" },
  { id: "toggleThreadInfo", group: "Open & Views", label: "Toggle Thread Info (PRs, side chats, subagents)", defaultChord: "Alt+I" },
  { id: "toggleFocus", group: "Open & Views", label: "Toggle Focus Mode", defaultChord: "Alt+F" },
  { id: "toggleOverview", group: "Open & Views", label: "Toggle Niri Overview", defaultChord: "Alt+O" },
  { id: "openPalette", group: "Open & Views", label: "Command Palette", defaultChord: "Mod+K" },
  { id: "showShortcuts", group: "Open & Views", label: "Keyboard Shortcuts Cheatsheet", defaultChord: "Alt+/" },
  { id: "openSettings", group: "Open & Views", label: "Open Settings", defaultChord: "Alt+," },

  // Chat & Input
  { id: "toggleVoice", group: "Chat & Input", label: "Voice Mode (toggle / hold)", defaultChord: "Alt+Space" },
  { id: "stopResponse", group: "Chat & Input", label: "Stop active agent response", defaultChord: "Alt+." },
  { id: "prevTurn", group: "Chat & Input", label: "Jump to previous turn", defaultChord: "Alt+Shift+[" },
  { id: "nextTurn", group: "Chat & Input", label: "Jump to next turn", defaultChord: "Alt+Shift+]" },
];

export type KeybindMap = Record<KeybindActionId, string>;

const KEYBINDS_STORAGE_KEY = "duet.keybinds.v1";

export function defaultKeybinds(): KeybindMap {
  const out = {} as KeybindMap;
  for (const def of KEYBIND_DEFS) {
    out[def.id] = def.defaultChord;
  }
  return out;
}

export function loadKeybinds(): KeybindMap {
  const base = defaultKeybinds();
  try {
    const raw = localStorage.getItem(KEYBINDS_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<KeybindMap>;
    for (const def of KEYBIND_DEFS) {
      if (typeof parsed[def.id] === "string" && parsed[def.id]!.trim()) {
        base[def.id] = parsed[def.id]!.trim();
      }
    }
  } catch {
    // Ignore invalid storage
  }
  return base;
}

export function saveKeybinds(map: KeybindMap): void {
  try {
    localStorage.setItem(KEYBINDS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

function normalizeKeyName(key: string, code?: string): string {
  if (key === " " || code === "Space") return "Space";
  if (key === "ArrowUp") return "Up";
  if (key === "ArrowDown") return "Down";
  if (key === "ArrowLeft") return "Left";
  if (key === "ArrowRight") return "Right";
  if (code === "BracketLeft") return "[";
  if (code === "BracketRight") return "]";
  if (code === "Period") return ".";
  if (code === "Comma") return ",";
  if (code === "Slash") return "/";
  if (code === "Backquote") return "`";
  if (code === "Minus") return "-";
  if (code === "Equal") return "=";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "OS"]);

/** Converts a KeyboardEvent into a canonical chord string like "Alt+Shift+J" or null for bare modifiers. */
export function eventToChord(e: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.metaKey) parts.push("Meta");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  // Require at least one modifier (or function key) so normal typing never gets hijacked.
  const k = normalizeKeyName(e.key, e.code);
  if (parts.length === 0 && !/^F\d+$/.test(k)) return null;
  parts.push(k);
  return parts.join("+");
}

/** Returns canonical chord strings that are bound to more than one action. */
export function findKeybindConflicts(map: KeybindMap): Map<string, KeybindActionId[]> {
  const buckets = new Map<string, KeybindActionId[]>();
  for (const def of KEYBIND_DEFS) {
    const raw = (map[def.id] ?? def.defaultChord).trim();
    if (!raw) continue;
    const norm = raw
      .split("+")
      .map((t) => t.trim().toLowerCase())
      .map((t) => (t === "ctrl" || t === "meta" || t === "cmd" ? "mod" : t))
      .sort()
      .join("+");
    const list = buckets.get(norm);
    if (list) list.push(def.id);
    else buckets.set(norm, [def.id]);
  }
  const conflicts = new Map<string, KeybindActionId[]>();
  for (const ids of buckets.values()) {
    if (ids.length > 1) {
      for (const id of ids) conflicts.set(id, ids.filter((x) => x !== id));
    }
  }
  return conflicts;
}

export function matchChord(e: KeyboardEvent, chord: string): boolean {
  if (!chord) return false;
  const tokens = chord.split("+").map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) return false;

  let wantMod = false;
  let wantCtrl = false;
  let wantMeta = false;
  let wantAlt = false;
  let wantShift = false;
  let keyToken = "";

  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (low === "mod") wantMod = true;
    else if (low === "ctrl" || low === "control") wantCtrl = true;
    else if (low === "meta" || low === "cmd" || low === "super") wantMeta = true;
    else if (low === "alt" || low === "opt") wantAlt = true;
    else if (low === "shift") wantShift = true;
    else keyToken = tok;
  }

  if (!keyToken) return false;
  if (wantMod) {
    if (!e.metaKey && !e.ctrlKey) return false;
  } else {
    if (e.ctrlKey !== wantCtrl) return false;
    if (e.metaKey !== wantMeta) return false;
  }
  if (e.altKey !== wantAlt) return false;
  if (e.shiftKey !== wantShift) return false;

  const actualKey = normalizeKeyName(e.key, e.code);
  if (actualKey.toLowerCase() === keyToken.toLowerCase()) return true;
  if (keyToken.toLowerCase() === "space" && e.code === "Space") return true;
  // Also match physical KeyA..KeyZ and punctuation codes when Shift/Alt alters e.key on some layouts
  if (keyToken.length === 1 && /^[a-zA-Z]$/.test(keyToken) && e.code === `Key${keyToken.toUpperCase()}`) return true;
  if (keyToken.length === 1 && /^[0-9]$/.test(keyToken) && e.code === `Digit${keyToken}`) return true;
  if (keyToken === "," && e.code === "Comma") return true;
  if (keyToken === "." && e.code === "Period") return true;
  if (keyToken === "[" && e.code === "BracketLeft") return true;
  if (keyToken === "]" && e.code === "BracketRight") return true;
  if (keyToken === "/" && e.code === "Slash") return true;
  if (keyToken === "-" && e.code === "Minus") return true;
  if (keyToken === "=" && e.code === "Equal") return true;
  if (keyToken === "`" && e.code === "Backquote") return true;
  return false;
}

export function formatChord(chord: string): string {
  return chord
    .replace(/\bMod\b/g, "⌘/Ctrl")
    .replace(/\bUp\b/g, "↑")
    .replace(/\bDown\b/g, "↓")
    .replace(/\bLeft\b/g, "←")
    .replace(/\bRight\b/g, "→");
}
