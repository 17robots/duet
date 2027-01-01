export type KeybindActionId =
  | "goHome"
  | "toggleLiveHome"
  | "toggleHomeFeedScope"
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
  | "snoozeFocused"
  | "renameThread"
  | "newTerminal"
  | "toggleTerminalDrawer"
  | "openFiles"
  | "openDiff"
  | "openPreview"
  | "openComputerUse"
  | "openThread"
  | "toggleVerticalTabs"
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

export type KeybindTier = "essential" | "power";

export interface KeybindMeta {
  id: KeybindActionId;
  group: KeybindGroup;
  tier: KeybindTier;
  label: string;
  defaultChord: string;
  defaultExtras?: string[];
  defaultWhen?: string;
}

export const KEYBIND_DEFS: KeybindMeta[] = [
  // Workspaces
  { id: "goHome", group: "Workspaces", tier: "essential", label: "Jump to Home · Live row", defaultChord: "Alt+0" },
  { id: "toggleLiveHome", group: "Workspaces", tier: "power", label: "Toggle Home Live strip ↔ previous repo", defaultChord: "Mod+Shift+L" },
  { id: "toggleHomeFeedScope", group: "Workspaces", tier: "power", label: "Toggle Home strip: Live ↔ All Open threads", defaultChord: "Alt+Shift+0" },
  { id: "wsDown", group: "Workspaces", tier: "essential", label: "Focus window below / workspace down", defaultChord: "Alt+J" },
  { id: "wsUp", group: "Workspaces", tier: "essential", label: "Focus window above / workspace up", defaultChord: "Alt+K" },
  { id: "moveWsDown", group: "Workspaces", tier: "power", label: "Reorder workspace down", defaultChord: "Alt+Shift+J" },
  { id: "moveWsUp", group: "Workspaces", tier: "power", label: "Reorder workspace up", defaultChord: "Alt+Shift+K" },
  { id: "moveColWsDown", group: "Workspaces", tier: "power", label: "Move column to workspace below", defaultChord: "Ctrl+Alt+J" },
  { id: "moveColWsUp", group: "Workspaces", tier: "power", label: "Move column to workspace above", defaultChord: "Ctrl+Alt+K" },

  // Columns
  { id: "focusLeft", group: "Columns", tier: "essential", label: "Focus window / column left", defaultChord: "Alt+H" },
  { id: "focusRight", group: "Columns", tier: "essential", label: "Focus window / column right", defaultChord: "Alt+L" },
  { id: "moveColLeft", group: "Columns", tier: "power", label: "Move column left", defaultChord: "Alt+Shift+H" },
  { id: "moveColRight", group: "Columns", tier: "power", label: "Move column right", defaultChord: "Alt+Shift+L" },
  { id: "movePaneUp", group: "Columns", tier: "power", label: "Move window up in column", defaultChord: "Alt+Shift+Up" },
  { id: "movePaneDown", group: "Columns", tier: "power", label: "Move window down in column", defaultChord: "Alt+Shift+Down" },
  { id: "consumeOrExpelLeft", group: "Columns", tier: "power", label: "Stack into left column / expel left", defaultChord: "Alt+[" },
  { id: "consumeOrExpelRight", group: "Columns", tier: "power", label: "Stack into right column / expel right", defaultChord: "Alt+]" },
  { id: "toggleTabbed", group: "Columns", tier: "power", label: "Toggle overlapping (tabbed) column", defaultChord: "Alt+G" },
  { id: "toggleCollapse", group: "Columns", tier: "power", label: "Minimize / expand column to spine", defaultChord: "Alt+M" },
  { id: "cycleWidth", group: "Columns", tier: "power", label: "Cycle column width", defaultChord: "Alt+R" },
  { id: "consumeRight", group: "Columns", tier: "power", label: "Stack right window under focused", defaultChord: "Alt+C" },
  { id: "expelPane", group: "Columns", tier: "power", label: "Expel window into own column", defaultChord: "Alt+E" },
  { id: "closePane", group: "Columns", tier: "essential", label: "Close / archive focused window", defaultChord: "Alt+W" },
  { id: "reopenClosed", group: "Columns", tier: "power", label: "Reopen last closed thread or draft", defaultChord: "Alt+Shift+T" },

  // Open & Views
  { id: "newChat", group: "Open & Views", tier: "essential", label: "New Chat", defaultChord: "Alt+N" },
  { id: "newWorktreeChat", group: "Open & Views", tier: "power", label: "New Chat in Isolated Worktree", defaultChord: "Alt+Shift+W" },
  { id: "stackNewChat", group: "Open & Views", tier: "power", label: "Stack New Chat underneath", defaultChord: "Alt+Shift+N" },
  { id: "sideChat", group: "Open & Views", tier: "power", label: "Open Side Chat from thread", defaultChord: "Alt+S" },
  { id: "quickLaunch", group: "Open & Views", tier: "power", label: "New Race / Multi-Model Chat", defaultChord: "Alt+X" },
  { id: "toggleInbox", group: "Open & Views", tier: "power", label: "Toggle Active threads filter (Navigator & Overview)", defaultChord: "Alt+A" },
  { id: "jumpAttention", group: "Open & Views", tier: "power", label: "Jump to next thread needing attention", defaultChord: "Alt+U" },
  { id: "navBack", group: "Workspaces", tier: "power", label: "Navigate back to previous thread/row", defaultChord: "Alt+-" },
  { id: "navForward", group: "Workspaces", tier: "power", label: "Navigate forward in visit history", defaultChord: "Alt+=" },
  { id: "approveFocused", group: "Chat & Input", tier: "essential", label: "Approve waiting gate in focused thread", defaultChord: "Alt+Y" },
  { id: "approveAndNext", group: "Chat & Input", tier: "power", label: "Approve waiting gate & jump to next attention", defaultChord: "Alt+Shift+Y" },
  { id: "settleFocused", group: "Chat & Input", tier: "power", label: "Settle focused thread", defaultChord: "Alt+Shift+S" },
  { id: "settleAndNext", group: "Chat & Input", tier: "power", label: "Settle focused thread & jump to next", defaultChord: "Alt+Shift+D" },
  { id: "snoozeFocused", group: "Chat & Input", tier: "power", label: "Snooze focused thread", defaultChord: "Alt+Z" },
  {
    id: "renameThread",
    group: "Chat & Input",
    tier: "power",
    label: "Rename focused thread",
    defaultChord: "F2",
    defaultWhen: "!inInput && !inTerminal && !hasModal",
  },
  { id: "newTerminal", group: "Open & Views", tier: "essential", label: "New Terminal Column", defaultChord: "Alt+T" },
  { id: "toggleTerminalDrawer", group: "Open & Views", tier: "essential", label: "Toggle / Focus Terminal", defaultChord: "Mod+J" },
  { id: "openFiles", group: "Open & Views", tier: "essential", label: "Open Files Viewer", defaultChord: "Alt+P" },
  { id: "openDiff", group: "Open & Views", tier: "essential", label: "Open PR & Diff", defaultChord: "Alt+D" },
  { id: "openPreview", group: "Open & Views", tier: "power", label: "Open Dev Preview", defaultChord: "Alt+V" },
  { id: "openComputerUse", group: "Open & Views", tier: "power", label: "Open Computer Use studio", defaultChord: "Alt+Shift+C" },
  { id: "openThread", group: "Open & Views", tier: "essential", label: "Open Thread quick switcher", defaultChord: "Mod+O" },
  { id: "toggleVerticalTabs", group: "Open & Views", tier: "essential", label: "Toggle Workspace Navigator", defaultChord: "Mod+B" },
  { id: "toggleThreadInfo", group: "Open & Views", tier: "power", label: "Toggle Thread Info (PRs, side chats, subagents)", defaultChord: "Alt+I" },
  { id: "toggleFocus", group: "Open & Views", tier: "essential", label: "Toggle Focus Mode", defaultChord: "Alt+F" },
  { id: "toggleOverview", group: "Open & Views", tier: "essential", label: "Toggle Workspace Overview", defaultChord: "Alt+O" },
  {
    id: "openPalette",
    group: "Open & Views",
    tier: "essential",
    label: "Command Palette",
    defaultChord: "Mod+K",
    defaultExtras: ["Mod+P"],
  },
  { id: "showShortcuts", group: "Open & Views", tier: "essential", label: "Keyboard Shortcuts Cheatsheet", defaultChord: "Alt+/" },
  {
    id: "openSettings",
    group: "Open & Views",
    tier: "essential",
    label: "Open Settings",
    defaultChord: "Alt+,",
    defaultExtras: ["Mod+,"],
  },

  // Chat & Input
  { id: "toggleVoice", group: "Chat & Input", tier: "essential", label: "Voice Mode (toggle / hold)", defaultChord: "Alt+Shift+V" },
  { id: "stopResponse", group: "Chat & Input", tier: "essential", label: "Stop active agent response", defaultChord: "Alt+." },
  { id: "prevTurn", group: "Chat & Input", tier: "power", label: "Jump to previous turn", defaultChord: "Alt+Shift+[" },
  { id: "nextTurn", group: "Chat & Input", tier: "power", label: "Jump to next turn", defaultChord: "Alt+Shift+]" },
];

export type KeybindMap = Record<KeybindActionId, string>;

export interface KeybindConfigV2 {
  version: 2;
  bindings: KeybindMap;
  extraBindings?: Record<string, string[]>;
  whenClauses?: Record<string, string>;
}

export interface KeybindWhenContext {
  inInput?: boolean;
  hasFocusedThread?: boolean;
  hasModal?: boolean;
  inTerminal?: boolean;
  inDiff?: boolean;
  overviewOpen?: boolean;
  view?: string;
  [key: string]: boolean | string | undefined;
}

const KEYBINDS_STORAGE_KEY = "duet.keybinds.v1";
const KEYBINDS_V2_STORAGE_KEY = "duet.keybinds.v2";
const TERMINAL_ALT_READLINE_STORAGE_KEY = "duet.terminal.altReadline.v1";
const VALID_ACTION_IDS = new Set<string>(KEYBIND_DEFS.map((d) => d.id));

export type KeymapPresetId = "spatial" | "wm-safe";

let cachedV2Extras: Record<string, string[]> = {};
let cachedV2When: Record<string, string> = {};
let v2Loaded = false;

export function defaultKeybinds(): KeybindMap {
  const out = {} as KeybindMap;
  for (const def of KEYBIND_DEFS) {
    out[def.id] = def.defaultChord;
  }
  return out;
}

/**
 * WM / macOS-safe keymap preset: remaps Alt+ pane/navigation chords to Mod+Shift+ (Ctrl+Shift / Cmd+Shift)
 * and Alt+Shift+ chords to Ctrl+Alt+ so Niri/Hyprland/i3/Sway & macOS Option typing have zero collisions.
 */
export function wmSafeKeybinds(): KeybindMap {
  const out = {} as KeybindMap;
  for (const def of KEYBIND_DEFS) {
    const ch = def.defaultChord;
    if (def.id === "toggleLiveHome") {
      out[def.id] = "Ctrl+Alt+Shift+L";
    } else if (def.id === "toggleThreadInfo") {
      // Avoid Mod+Shift+I (Ctrl+Shift+I / Cmd+Shift+I), which browsers & WebViews reserve for DevTools
      out[def.id] = "Ctrl+Alt+I";
    } else if (ch.startsWith("Ctrl+Alt+")) {
      out[def.id] = `Ctrl+Alt+Shift+${ch.slice("Ctrl+Alt+".length)}`;
    } else if (ch.startsWith("Alt+Shift+")) {
      out[def.id] = `Ctrl+Alt+${ch.slice("Alt+Shift+".length)}`;
    } else if (ch.startsWith("Alt+")) {
      out[def.id] = `Mod+Shift+${ch.slice("Alt+".length)}`;
    } else {
      out[def.id] = ch;
    }
  }
  return out;
}

export function keybindsForPreset(preset: KeymapPresetId): KeybindMap {
  return preset === "wm-safe" ? wmSafeKeybinds() : defaultKeybinds();
}

export function applyKeymapPreset(preset: KeymapPresetId): KeybindMap {
  const next = keybindsForPreset(preset);
  saveKeybinds(next);
  return next;
}

export function detectKeymapPreset(map: KeybindMap): KeymapPresetId | "custom" {
  const spatial = defaultKeybinds();
  let isSpatial = true;
  for (const def of KEYBIND_DEFS) {
    if ((map[def.id] ?? def.defaultChord) !== spatial[def.id]) {
      isSpatial = false;
      break;
    }
  }
  if (isSpatial) return "spatial";

  const wmSafe = wmSafeKeybinds();
  let isWmSafe = true;
  for (const def of KEYBIND_DEFS) {
    if ((map[def.id] ?? def.defaultChord) !== wmSafe[def.id]) {
      isWmSafe = false;
      break;
    }
  }
  if (isWmSafe) return "wm-safe";
  return "custom";
}

export function isTerminalReadlinePassThroughEnabled(): boolean {
  try {
    const raw = localStorage.getItem(TERMINAL_ALT_READLINE_STORAGE_KEY);
    if (raw === "0" || raw === "false") return false;
  } catch {
    // default true
  }
  return true;
}

export function setTerminalReadlinePassThrough(enabled: boolean): void {
  try {
    localStorage.setItem(TERMINAL_ALT_READLINE_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

/**
 * Standard bash/zsh/readline Alt chords inside interactive terminals:
 * Alt+B (back word), Alt+F (forward word), Alt+D (delete word forward), Alt+Backspace (delete word back).
 */
export function isTerminalReadlineAltChord(
  e: Pick<KeyboardEvent, "key" | "code" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">,
): boolean {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  if (e.code === "KeyB" || e.code === "KeyF" || e.code === "KeyD" || e.code === "Backspace") {
    return true;
  }
  const low = (e.key || "").toLowerCase();
  return low === "b" || low === "f" || low === "d" || e.key === "Backspace";
}

function sanitizeExtras(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_ACTION_IDS.has(k) || !Array.isArray(v)) continue;
    const cleaned = Array.from(
      new Set(v.filter((c): c is string => typeof c === "string" && c.trim().length > 0).map((c) => c.trim())),
    );
    if (cleaned.length > 0) out[k] = cleaned;
  }
  return out;
}

function sanitizeWhenClauses(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_ACTION_IDS.has(k) || typeof v !== "string") continue;
    const trimmed = v.trim();
    if (trimmed) out[k] = trimmed;
  }
  return out;
}

function ensureV2Cache(): void {
  if (v2Loaded) return;
  v2Loaded = true;
  try {
    const raw = localStorage.getItem(KEYBINDS_V2_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<KeybindConfigV2>;
    cachedV2Extras = sanitizeExtras(parsed.extraBindings);
    cachedV2When = sanitizeWhenClauses(parsed.whenClauses);
  } catch {
    // ignore invalid storage
  }
}

export function loadKeybinds(): KeybindMap {
  ensureV2Cache();
  const base = defaultKeybinds();
  try {
    const rawV2 = localStorage.getItem(KEYBINDS_V2_STORAGE_KEY);
    if (rawV2) {
      const parsedV2 = JSON.parse(rawV2) as Partial<KeybindConfigV2>;
      if (parsedV2.bindings && typeof parsedV2.bindings === "object") {
        for (const def of KEYBIND_DEFS) {
          const val = parsedV2.bindings[def.id];
          if (typeof val === "string") {
            base[def.id] = val.trim(); // "" explicitly means unassigned
          }
        }
        return base;
      }
    }
    const raw = localStorage.getItem(KEYBINDS_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<KeybindMap>;
    for (const def of KEYBIND_DEFS) {
      if (typeof parsed[def.id] === "string") {
        base[def.id] = parsed[def.id]!.trim();
      }
    }
  } catch {
    // Ignore invalid storage
  }
  return base;
}

export function saveKeybinds(map: KeybindMap): void {
  ensureV2Cache();
  try {
    localStorage.setItem(KEYBINDS_STORAGE_KEY, JSON.stringify(map));
    const v2: KeybindConfigV2 = {
      version: 2,
      bindings: map,
      extraBindings: cachedV2Extras,
      whenClauses: cachedV2When,
    };
    localStorage.setItem(KEYBINDS_V2_STORAGE_KEY, JSON.stringify(v2));
  } catch {
    // Ignore storage errors
  }
}

export function loadKeybindsV2(): KeybindConfigV2 {
  ensureV2Cache();
  return {
    version: 2,
    bindings: loadKeybinds(),
    extraBindings: { ...cachedV2Extras },
    whenClauses: { ...cachedV2When },
  };
}

export function saveKeybindsV2(config: KeybindConfigV2): void {
  cachedV2Extras = sanitizeExtras(config.extraBindings);
  cachedV2When = sanitizeWhenClauses(config.whenClauses);
  v2Loaded = true;
  saveKeybinds(config.bindings);
}

/** Resets primary bindings to defaults AND clears all V2 extra bindings and when clauses. */
export function resetAllKeybinds(): KeybindMap {
  const defaults = defaultKeybinds();
  cachedV2Extras = {};
  cachedV2When = {};
  v2Loaded = true;
  saveKeybinds(defaults);
  return defaults;
}

export function getChord(action: KeybindActionId, map?: KeybindMap): string {
  const m = map ?? loadKeybinds();
  if (typeof m[action] === "string") return m[action];
  return KEYBIND_DEFS.find((d) => d.id === action)?.defaultChord ?? "";
}

export function getChordsForAction(
  action: KeybindActionId,
  map?: KeybindMap,
  extraBindings?: Record<string, string[]>,
): string[] {
  ensureV2Cache();
  const primary = getChord(action, map).trim();
  const extrasMap = extraBindings ?? cachedV2Extras;
  const userExtras = extrasMap[action] ?? [];
  const defExtras =
    primary && !Object.prototype.hasOwnProperty.call(extrasMap, action)
      ? (KEYBIND_DEFS.find((d) => d.id === action)?.defaultExtras ?? [])
      : [];
  const all: string[] = [];
  if (primary) all.push(primary);
  for (const ch of [...defExtras, ...userExtras]) {
    const trimmed = ch.trim();
    if (trimmed && !all.includes(trimmed)) all.push(trimmed);
  }
  return all;
}

export function getWhenClause(
  action: KeybindActionId,
  whenClauses?: Record<string, string>,
): string {
  ensureV2Cache();
  const custom = (whenClauses ?? cachedV2When)[action];
  if (typeof custom === "string") return custom;
  return KEYBIND_DEFS.find((d) => d.id === action)?.defaultWhen ?? "";
}

export function unassignAction(action: KeybindActionId, map?: KeybindMap): KeybindMap {
  const cfg = loadKeybindsV2();
  const nextBindings: KeybindMap = { ...(map ?? cfg.bindings), [action]: "" };
  const nextExtras = { ...(cfg.extraBindings ?? {}) };
  delete nextExtras[action];
  saveKeybindsV2({ ...cfg, bindings: nextBindings, extraBindings: nextExtras });
  return nextBindings;
}

export function addExtraBinding(action: KeybindActionId, chord: string): KeybindConfigV2 {
  const clean = chord.trim();
  const cfg = loadKeybindsV2();
  if (!clean) return cfg;
  const current = cfg.extraBindings?.[action] ?? [];
  if (cfg.bindings[action] === clean || current.includes(clean)) return cfg;
  const next: KeybindConfigV2 = {
    ...cfg,
    extraBindings: { ...(cfg.extraBindings ?? {}), [action]: [...current, clean] },
  };
  saveKeybindsV2(next);
  return next;
}

export function removeExtraBinding(action: KeybindActionId, chord: string): KeybindConfigV2 {
  const cfg = loadKeybindsV2();
  const current = cfg.extraBindings?.[action] ?? [];
  const filtered = current.filter((c) => c !== chord);
  const nextExtras = { ...(cfg.extraBindings ?? {}) };
  if (filtered.length > 0) nextExtras[action] = filtered;
  else delete nextExtras[action];
  const next: KeybindConfigV2 = { ...cfg, extraBindings: nextExtras };
  saveKeybindsV2(next);
  return next;
}

export function setWhenClause(action: KeybindActionId, clause: string): KeybindConfigV2 {
  const cfg = loadKeybindsV2();
  const nextWhen = { ...(cfg.whenClauses ?? {}) };
  const trimmed = clause.trim();
  if (trimmed) nextWhen[action] = trimmed;
  else delete nextWhen[action];
  const next: KeybindConfigV2 = { ...cfg, whenClauses: nextWhen };
  saveKeybindsV2(next);
  return next;
}

/**
 * Evaluates a lightweight VS Code-style `when` expression safely without eval().
 * Supports `!flag`, `flag`, `key == value`, `key != value`, `&&`, and `||`.
 */
export function evaluateWhenClause(
  clause: string | undefined,
  ctx?: KeybindWhenContext,
): boolean {
  if (!clause || !clause.trim()) return true;
  const env: KeybindWhenContext = ctx ?? {};
  const orBranches = clause.split("||");
  for (const branch of orBranches) {
    const andTerms = branch.split("&&");
    let branchOk = true;
    for (const rawTerm of andTerms) {
      const term = rawTerm.trim();
      if (!term) continue;
      if (term.includes("!=")) {
        const [lhs, rhs] = term.split("!=").map((s) => s.trim().replace(/^['"]|['"]$/g, ""));
        if (String(env[lhs] ?? "") === rhs) {
          branchOk = false;
          break;
        }
      } else if (term.includes("==")) {
        const [lhs, rhs] = term.split("==").map((s) => s.trim().replace(/^['"]|['"]$/g, ""));
        if (String(env[lhs] ?? "") !== rhs) {
          branchOk = false;
          break;
        }
      } else if (term.startsWith("!")) {
        const key = term.slice(1).trim();
        if (Boolean(env[key])) {
          branchOk = false;
          break;
        }
      } else {
        if (!Boolean(env[term])) {
          branchOk = false;
          break;
        }
      }
    }
    if (branchOk) return true;
  }
  return false;
}

function normalizeKeyName(key: string, code?: string): string {
  if (key === " " || code === "Space") return "Space";
  if (key === "ArrowUp") return "Up";
  if (key === "ArrowDown") return "Down";
  if (key === "ArrowLeft") return "Left";
  if (key === "ArrowRight") return "Right";
  // Prefer ASCII key characters so non-QWERTY layouts (Dvorak/Colemak/AZERTY) keep
  // their logical letter/digit/punctuation bindings, while macOS Option+<key> (which
  // yields non-ASCII characters like "˙", "¬", "Ô", "¡") still falls back to e.code.
  if (key.length === 1 && /^[a-zA-Z0-9[\].,/`\-=]$/.test(key)) {
    return key.toUpperCase();
  }
  if (code && code.startsWith("Key") && code.length === 4) return code.slice(3).toUpperCase();
  if (code && code.startsWith("Digit") && code.length === 6) return code.slice(5);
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

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "OS", "AltGraph"]);

function isAltDeadKeyChord(e: KeyboardEvent): boolean {
  return Boolean(
    e.key === "Dead" &&
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.getModifierState?.("AltGraph") &&
      Boolean(e.code) &&
      (/^(?:Key[A-Z]|Digit[0-9])$/.test(e.code) ||
        e.code === "Backquote" ||
        e.code === "BracketLeft" ||
        e.code === "BracketRight" ||
        e.code === "Minus" ||
        e.code === "Equal" ||
        e.code === "Comma" ||
        e.code === "Period" ||
        e.code === "Slash"),
  );
}

export function isAltGraphOrComposing(e: KeyboardEvent): boolean {
  if (e.key === "AltGraph" || e.getModifierState?.("AltGraph")) return true;
  // macOS Option+I / Option+E / Option+U / Option+N / Option+` dead keys can fire with
  // key="Dead" alongside keyCode=229 or isComposing=true in Chromium/WebKit. Allow them
  // through so Alt+<letter> chords (e.g. Alt+I for Thread Info) still match via e.code.
  if (isAltDeadKeyChord(e)) return false;
  return Boolean(e.isComposing || e.keyCode === 229 || e.key === "Process");
}

/** Converts a KeyboardEvent into a canonical chord string like "Alt+Shift+J" or null for bare modifiers. */
export function eventToChord(e: KeyboardEvent): string | null {
  if (isAltGraphOrComposing(e)) return null;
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

function canonicalChordKey(raw: string): string {
  return raw
    .split("+")
    .map((t) => t.trim().toLowerCase())
    .map((t) => (t === "ctrl" || t === "meta" || t === "cmd" ? "mod" : t))
    .sort()
    .join("+");
}

/** Returns action IDs whose chords collide with another action (including extra bindings). */
export function findKeybindConflicts(
  map: KeybindMap,
  extraBindings?: Record<string, string[]>,
): Map<string, KeybindActionId[]> {
  ensureV2Cache();
  const extras = extraBindings ?? cachedV2Extras;
  const buckets = new Map<string, KeybindActionId[]>();
  for (const def of KEYBIND_DEFS) {
    const chords = getChordsForAction(def.id, map, extras);
    for (const raw of chords) {
      if (!raw.trim()) continue;
      const norm = canonicalChordKey(raw);
      const list = buckets.get(norm);
      if (list) {
        if (!list.includes(def.id)) list.push(def.id);
      } else {
        buckets.set(norm, [def.id]);
      }
    }
  }
  const conflicts = new Map<string, KeybindActionId[]>();
  for (const ids of buckets.values()) {
    if (ids.length > 1) {
      for (const id of ids) {
        const prev = conflicts.get(id) ?? [];
        const merged = Array.from(new Set([...prev, ...ids.filter((x) => x !== id)]));
        conflicts.set(id, merged);
      }
    }
  }
  return conflicts;
}

function splitChordTokens(chord: string): string[] {
  const raw = chord.trim();
  if (!raw) return [];
  // Handle chords ending in "+" (e.g. "Alt++" or "+") where "+" is the key token itself
  if (raw === "+") return ["+"];
  if (raw.endsWith("++")) {
    const prefix = raw.slice(0, -2).split("+").map((t) => t.trim()).filter(Boolean);
    return [...prefix, "+"];
  }
  return raw.split("+").map((t) => t.trim()).filter(Boolean);
}

export function matchChord(e: KeyboardEvent, chord: string): boolean {
  if (!chord) return false;
  if (isAltGraphOrComposing(e)) return false;
  const tokens = splitChordTokens(chord);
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

/** Matches primary chord OR any extra chord for an action, respecting any configured `when` clause. */
export function matchesAction(
  e: KeyboardEvent,
  action: KeybindActionId,
  map?: KeybindMap,
  ctx?: KeybindWhenContext,
  cfg?: Partial<KeybindConfigV2>,
): boolean {
  if (isAltGraphOrComposing(e)) return false;
  const clause = getWhenClause(action, cfg?.whenClauses);
  if (clause && !evaluateWhenClause(clause, ctx)) return false;
  const chords = getChordsForAction(action, map ?? cfg?.bindings, cfg?.extraBindings);
  for (const ch of chords) {
    if (matchChord(e, ch)) return true;
  }
  return false;
}

/** Returns true if the KeyboardEvent matches any explicitly bound Duet action chord (optionally filtered by context). */
export function matchesAnyBoundAction(
  e: KeyboardEvent,
  map?: KeybindMap,
  ctx?: KeybindWhenContext,
  excludeActions?: ReadonlySet<KeybindActionId>,
): boolean {
  if (isAltGraphOrComposing(e)) return false;
  const kb = map ?? loadKeybinds();
  for (const def of KEYBIND_DEFS) {
    if (excludeActions?.has(def.id)) continue;
    if (matchesAction(e, def.id, kb, ctx)) return true;
  }
  return false;
}

export function exportKeybindsJson(
  map?: KeybindMap,
  cfg?: Partial<KeybindConfigV2>,
): string {
  const current = loadKeybindsV2();
  const payload: KeybindConfigV2 = {
    version: 2,
    bindings: map ?? cfg?.bindings ?? current.bindings,
    extraBindings: cfg?.extraBindings ?? current.extraBindings ?? {},
    whenClauses: cfg?.whenClauses ?? current.whenClauses ?? {},
  };
  return JSON.stringify(payload, null, 2);
}

export function importKeybindsJson(
  jsonText: string,
): { ok: boolean; config?: KeybindConfigV2; error?: string } {
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Invalid keybinds JSON object" };
    }
    const base = defaultKeybinds();
    const rawBindings =
      parsed.bindings && typeof parsed.bindings === "object" && !Array.isArray(parsed.bindings)
        ? (parsed.bindings as Record<string, unknown>)
        : parsed;
    for (const def of KEYBIND_DEFS) {
      if (typeof rawBindings[def.id] === "string") {
        base[def.id] = (rawBindings[def.id] as string).trim();
      }
    }
    const config: KeybindConfigV2 = {
      version: 2,
      bindings: base,
      extraBindings: sanitizeExtras(parsed.extraBindings),
      whenClauses: sanitizeWhenClauses(parsed.whenClauses),
    };
    saveKeybindsV2(config);
    return { ok: true, config };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not parse keybinds JSON",
    };
  }
}

export function formatChord(chord: string): string {
  if (!chord || !chord.trim()) return "Unassigned";
  return chord
    .replace(/\bMod\b/g, "⌘/Ctrl")
    .replace(/\bUp\b/g, "↑")
    .replace(/\bDown\b/g, "↓")
    .replace(/\bLeft\b/g, "←")
    .replace(/\bRight\b/g, "→");
}

export function isComposerSubmitKey(
  e: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey">,
  sendShortcut: "enter" | "mod-enter" = "enter",
): boolean {
  if (e.key !== "Enter" || e.altKey) return false;
  if (sendShortcut === "mod-enter") {
    return (e.metaKey || e.ctrlKey) && !e.shiftKey;
  }
  return !e.shiftKey;
}
