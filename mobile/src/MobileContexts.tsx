import React, { createContext, useContext } from "react";
import type { ControlsTab } from "./ControlsModal";
import type { QueuedFollowUpItem } from "./composerState";
import type { PairedHost, RunRecord, TerminalInfo, WorkspacePaneItem } from "./types";

export type ToolId = "files" | "diff" | "terminal" | "preview" | "screen" | "devices";
export type ThreadMode = "default" | "plan" | "auto" | "conductor";
export type DrawerBulkAction =
  | "settle"
  | "reopen"
  | "snooze"
  | "wake"
  | "vault_archive"
  | "delete";

export interface StartNewThreadPayload {
  workspace: string;
  workflow?: string;
  prompt: string;
  provider: string;
  model?: string;
  effort?: string;
  useWorktree?: boolean;
  mode: ThreadMode;
  verifyLoopMax: number;
  parentRunId?: string;
  threadKind?: string;
}

export interface StartRacePayload {
  workspace: string;
  prompt: string;
  providers: string[];
  useWorktree: boolean;
  autoVerify: boolean;
  mode: ThreadMode;
}

/**
 * Stable app-level action callbacks + active host reference.
 * NEVER holds fast-changing streaming state (`detailsMap`, `detail`, `runs`) so
 * memoized consumers like `NavigationDrawer`, `AppSheets`, and `ThreadComposer`
 * remain completely isolated from 120ms streaming flushes.
 */
export interface MobileActionsContextValue {
  host: PairedHost;
  openDrawer: () => void;
  closeDrawer: () => void;
  startDrawerDrag: () => void;
  updateDrawerDrag: (progress: number) => void;
  finishDrawerDrag: (open: boolean) => void;
  updateStageDragX: (dx: number) => void;
  snapStageBackX: () => void;
  openConnect: () => void;
  openPalette: () => void;
  openOverview: () => void;
  openTabSwitcher: () => void;
  jumpNextWaiting: () => void;
  goHome: () => void;
  openHomeBoard: () => void;
  toggleHomeViewMode: () => void;
  openControls: (tab: ControlsTab) => void;
  openSettings: () => void;
  openWorkspaceManager: (
    tab?: "manage" | "open" | "create",
    onSelect?: (ws: string) => void,
    focusWorkspace?: string,
  ) => void;
  openToolsSheet: (mode?: "new" | "drawer") => void;
  openDiffTool: () => void;
  openUsageControls: () => void;
  selectTool: (tool: ToolId) => void;
  openTerminalPane: (info: TerminalInfo, ws?: string) => void;
  openFile: (path: string, line?: number) => void;
  startBlankChat: (ws?: string) => void;
  selectWorkspace: (ws: string) => void;
  sweepWorkspace: (ws: string) => void;
  reopenRun: (run: RunRecord) => void | Promise<void>;
  changeDraftWorkspace: (ws: string) => void;
  clearDraftParent: () => void;
  consumedDraftAppend: () => void;
  selectWsFilter: (ws: string | null) => void;
  refreshDrawer: () => void;
  refreshThread: () => void | Promise<void>;
  syncAfterMutation: () => void | Promise<void>;
  hydrateRun: (runId: string) => void;
  loadFullHistory: (runId: string) => Promise<void>;
  selectWorkspacePane: (pane: WorkspacePaneItem) => void;
  closeWorkspacePane: (pane: WorkspacePaneItem) => void;
  openThread: (run: RunRecord) => void | Promise<void>;
  openRunById: (runId: string) => void;
  selectColumn: (run: RunRecord) => void;
  glideColumn: (delta: -1 | 1, interactive?: boolean) => void;
  glideWorkspace: (delta: -1 | 1) => void;
  openTriageRun: (run: RunRecord) => void;
  openGuestShare: (runId: string, title: string) => void;
  startNewThread: (payload: StartNewThreadPayload) => Promise<void>;
  startSideChat: (parentRun: RunRecord, turnContext?: string) => void;
  startRace: (payload: StartRacePayload) => Promise<void>;
  verifyRace: (gid: string) => void;
  adoptRaceWinner: (gid: string, winnerRunId: string) => void;
  settleRun: (run: RunRecord) => void;
  approveRun: (run: RunRecord) => void | Promise<void>;
  pingPongLastTarget: () => boolean;
  toggleUnread: (runId: string) => void;
  snoozeRun: (runId: string, durationMins: number) => void | Promise<void>;
  wakeRun: (runId: string) => void | Promise<void>;
  vaultArchiveRun: (runId: string) => Promise<boolean>;
  vaultUnarchiveRun: (runId: string) => Promise<boolean>;
  regenerateTitle: (runId: string) => void | Promise<void>;
  bulkTriageRuns: (ids: string[], action: DrawerBulkAction) => Promise<boolean>;
  moveRunToWorkspace: (run: RunRecord, targetWs: string) => Promise<void>;
  startIssueConductor: (workspace: string, prompt: string, provider: string) => void;
  optimisticSteer: (runId: string, prompt: string, provider?: string) => string;
  rollbackOptimisticSteer: (runId: string, tempId: string) => void;
  updateRunQueue: (
    runId: string,
    updater: QueuedFollowUpItem[] | ((prev: QueuedFollowUpItem[]) => QueuedFollowUpItem[]),
  ) => void;
  hydrateLocalQueuedFallback: (localMap: Record<string, QueuedFollowUpItem[]>) => void;
  claimRunQueue: (runId: string, msgId: string) => Promise<boolean>;
  showHud: (msg: string, ms?: number) => void;
}

/**
 * Stable thread-level callbacks shared between `ThreadScreen`, `ThreadComposer`,
 * and `ThreadOverflowSheets`. Never holds `reply`, `detail`, or streaming state.
 */
export interface ThreadActionsContextValue {
  changeProvider: (id: string) => void;
  changeModel: (model: string) => void;
  changeEffort: (effort: string) => void;
  changeMode: (mode: ThreadMode) => void;
  setLoopMax: (max: number) => void;
  toggleVerifyLoop: () => void;
  startSideChatForCurrent: () => void;
  runVerify: () => void;
  forkThread: () => void;
  exportMarkdown: () => void;
  togglePin: () => void;
  deleteRun: () => void;
  syncRun: () => void;
  closeMenu: () => void;
  openSnoozeModal: () => void;
  openRenameModal: () => void;
  openFind: () => void;
  openOutlineModal: () => void;
  openDelegateModal: () => void;
  openBoardModal: () => void;
  openContextModal: () => void;
  openHandoffModal: () => void;
  openSettleModal: () => void;
  scrollToBottom: () => void;
  setActionErr: (msg: string) => void;
}

export const MobileActionsContext = createContext<MobileActionsContextValue | null>(null);
export const ThreadActionsContext = createContext<ThreadActionsContextValue | null>(null);

export function useMobileActions(): MobileActionsContextValue {
  const ctx = useContext(MobileActionsContext);
  if (!ctx) throw new Error("useMobileActions must be used within MobileActionsContext.Provider");
  return ctx;
}

export function useThreadActions(): ThreadActionsContextValue {
  const ctx = useContext(ThreadActionsContext);
  if (!ctx) throw new Error("useThreadActions must be used within ThreadActionsContext.Provider");
  return ctx;
}
