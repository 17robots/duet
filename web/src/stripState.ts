import type { ContextTag } from "./MentionMenu";
import type { ColumnWidthPreset, StripColumn } from "./types";

export const WIDTH_CYCLE: ColumnWidthPreset[] = ["half", "wide", "full", "narrow"];
export const HOME_WS = "home";
export const BASE_WORKSPACES = [HOME_WS, "main", "review"];
export const LAYOUT_STORAGE_KEY = "duet.strip.layout.v1";
export const DRAFTS_STORAGE_KEY = "duet.strip.drafts.v1";
export const WS_MODEL_PREFS_KEY = "duet.ws.modelPrefs.v1";

export interface WsModelPref {
  provider: string;
  model: string;
  effort: string;
  mode: string;
  defaultWorktree?: boolean;
}

export interface ClosedPaneEntry {
  kind: "run" | "draft";
  id: string;
  title: string;
  ws: string;
  colIndex: number;
  width: ColumnWidthPreset;
  draft?: DraftState;
}

export interface SavedLayout {
  workspaces: string[];
  activeWorkspace: string;
  columnsByWs: Record<string, StripColumn[]>;
  focusedColByWs: Record<string, string>;
  homeColOrder?: string[];
  workspaceDirs?: Record<string, string>;
  sideMeta?: Record<string, { parentRunId: string; parentTitle: string }>;
  removedWorkspaces?: string[];
}

export interface ComparePresetItem {
  key: string;
  provider: string;
  kind: string;
  model: string;
  label: string;
}

export interface DraftState {
  workflow: string;
  provider: string;
  model: string;
  effort: string;
  mode: string;
  useWorktree: boolean;
  prompt: string;
  tags: ContextTag[];
  cwd: string;
  launching: boolean;
  workspace?: string;
  queued?: boolean;
  createdAt?: number;
  submittedPrompt?: string;
  submittedTags?: ContextTag[];
  compareMode?: boolean;
  compareKeys?: string[];
  raceAutoVerify?: boolean;
  verifyLoopMax?: number;
  verifyLoopCmd?: string;
  sideOf?: {
    parentRunId: string;
    parentTitle: string;
    parentContext: string;
  };
}

export interface DragPayload {
  colId: string;
  fromWs: string;
}

export const OVERVIEW_SCALE = 0.56;
export const OVERVIEW_BASE_HEIGHT = 620;

export function draftsStorageKeyFor(machineId?: string | null): string {
  const id = (machineId || "").trim();
  if (!id || id === "local") return DRAFTS_STORAGE_KEY;
  return `${DRAFTS_STORAGE_KEY}.${id}`;
}

export function loadSavedDrafts(machineId?: string | null): Record<string, DraftState> {
  try {
    const raw = localStorage.getItem(draftsStorageKeyFor(machineId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, DraftState>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, DraftState> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k.startsWith("draft-") && v && typeof v === "object") {
        out[k] = {
          workflow: v.workflow || "quick",
          provider: v.provider || "",
          model: v.model || "",
          effort: v.effort || "",
          mode: v.mode || "default",
          useWorktree: Boolean(v.useWorktree),
          prompt: typeof v.prompt === "string" ? v.prompt : "",
          tags: Array.isArray(v.tags) ? v.tags : [],
          cwd: typeof v.cwd === "string" ? v.cwd : "",
          launching: false,
          workspace: typeof v.workspace === "string" ? v.workspace : undefined,
          queued: Boolean(v.queued),
          createdAt: typeof v.createdAt === "number" ? v.createdAt : undefined,
          verifyLoopMax: typeof v.verifyLoopMax === "number" ? v.verifyLoopMax : undefined,
          verifyLoopCmd: typeof v.verifyLoopCmd === "string" ? v.verifyLoopCmd : undefined,
          sideOf: v.sideOf,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadWsModelPrefs(): Record<string, WsModelPref> {
  try {
    const raw = localStorage.getItem(WS_MODEL_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, WsModelPref>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function ensureHomeAtTop(list: string[]): string[] {
  const rest = Array.from(new Set(list.filter((w) => w && w !== HOME_WS)));
  return [HOME_WS, ...(rest.length > 0 ? rest : ["main"])];
}

export function loadSavedLayout(): SavedLayout | null {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedLayout;
    if (!Array.isArray(parsed.workspaces) || typeof parsed.columnsByWs !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function nextWidthFromPresets(
  current: ColumnWidthPreset,
  presets: ColumnWidthPreset[],
): ColumnWidthPreset {
  const list = presets.length > 0 ? presets : WIDTH_CYCLE;
  const idx = list.indexOf(current);
  return list[(idx + 1) % list.length];
}

export function makeColId(): string {
  return `col-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function overviewBaseWidth(w: ColumnWidthPreset): number {
  if (w === "narrow") return 420;
  if (w === "wide") return 760;
  if (w === "full") return 1020;
  return 580;
}

export interface GlobalDraftDefaults {
  provider: string;
  effort: string;
  mode: string;
}

/**
 * Resolve initial composer options for a new chat in `ws`.
 * Home always starts from Global Defaults; specific project workspaces restore
 * their last-used options (falling back to Global Defaults + optional `.duet.dcf`).
 */
export function resolveDraftDefaultsForWorkspace(
  ws: string,
  globals: GlobalDraftDefaults,
  wsModelPrefs: Record<string, WsModelPref>,
): WsModelPref {
  const cleanWs = (ws || "").trim();
  if (!cleanWs || cleanWs === HOME_WS) {
    return {
      provider: globals.provider,
      model: "",
      effort: globals.effort,
      mode: globals.mode,
      defaultWorktree: false,
    };
  }
  const saved = wsModelPrefs[cleanWs];
  return {
    provider: saved?.provider || globals.provider,
    model: saved?.model ?? "",
    effort: saved?.effort ?? globals.effort,
    mode: saved?.mode || globals.mode,
    defaultWorktree: Boolean(saved?.defaultWorktree),
  };
}

/**
 * Compute the DraftState fields to update when retargeting a draft to `nextWs` / `nextDir`.
 * Moving across workspaces updates composer options via `resolveDraftDefaultsForWorkspace`
 * (last-used options for specific workspaces, global defaults for Home); staying in the same
 * workspace (e.g. changing only the folder) preserves the user's current draft options.
 */
export function resolveRetargetedDraftPatch(
  cur: DraftState,
  prevWs: string,
  nextWs: string,
  nextDir: string,
  globals: GlobalDraftDefaults,
  wsModelPrefs: Record<string, WsModelPref>,
): Partial<DraftState> {
  const fromWs = (prevWs || HOME_WS).trim() || HOME_WS;
  const toWs = (nextWs || HOME_WS).trim() || HOME_WS;
  if (fromWs === toWs) {
    return {
      workspace: toWs,
      cwd: nextDir,
      useWorktree: toWs === HOME_WS ? false : cur.useWorktree,
    };
  }
  const defaults = resolveDraftDefaultsForWorkspace(toWs, globals, wsModelPrefs);
  const nextUseWorktree =
    toWs === HOME_WS
      ? false
      : cur.compareMode
        ? true
        : Boolean(defaults.defaultWorktree);
  return {
    workspace: toWs,
    cwd: nextDir,
    provider: defaults.provider,
    model: defaults.model,
    effort: defaults.effort,
    mode: defaults.mode,
    useWorktree: nextUseWorktree,
  };
}

export function isVirtualPaneId(id: string): boolean {
  return (
    id.startsWith("draft-") ||
    id.startsWith("term-") ||
    id.startsWith("__term_pending__:") ||
    id.startsWith("files-") ||
    id.startsWith("diff-") ||
    id.startsWith("pr-") ||
    id.startsWith("preview-") ||
    id.startsWith("computer-") ||
    id.startsWith("device-") ||
    id.startsWith("img-")
  );
}
