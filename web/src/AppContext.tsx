import { type Accessor, type Setter, createContext, useContext } from "solid-js";
import type { BroadcastTarget } from "./BroadcastModal";
import type { ContextMenuState } from "./ContextMenu";
import type { ImportCategory, ImportInitialSource } from "./ImportModal";
import type { KeybindActionId, KeybindMap } from "./keybinds";
import type { BuiltinSlashCommand, MentionThreadOption } from "./MentionMenu";
import type { PrReference } from "./PrCard";
import type { SettingsTabId } from "./SettingsModal";
import type { ComparePresetItem, DraftState, WsModelPref } from "./stripState";
import type { AppearancePrefs } from "./themes";
import type {
  AppSettings,
  ColumnWidthPreset,
  ImportedRunInfo,
  ProviderStatus,
  RunRecord,
  StripColumn,
  WorkflowFileInfo,
  WorkspacePreset,
} from "./types";

export interface QuickSnoozeTarget {
  runId: string;
  title: string;
  isRateLimited?: boolean;
}

export interface PointerDragGhost {
  kind: "ov-col" | "ov-ws" | "strip-col";
  label: string;
  fromWs: string;
  targetLabel: string;
  x: number;
  y: number;
}

export interface ToastState {
  text: string;
  undoLabel?: string;
  onUndo?: () => void;
  actionLabel?: string;
  onClick?: () => void;
}

export interface ErrorNoticeOptions {
  retryLabel?: string;
  onRetry?: () => void;
}

export interface ErrorNotice {
  id: string;
  message: string;
  count: number;
  createdAt: number;
  retryLabel?: string;
  onRetry?: () => void;
}

import type { PointerDragSpec } from "./pointerDrag";
export type { PointerDragSpec };

export interface ProjectCreatorOptions {
  onSelectWorkspace?: (ws: string, dir?: string) => void;
  initialQuery?: string;
}

export interface AppContextValue {
  // Core reactive state
  workspaces: Accessor<string[]>;
  visibleWorkspaces: Accessor<string[]>;
  workspaceDirs: Accessor<Record<string, string>>;
  setWorkspaceDirs: Setter<Record<string, string>>;
  activeWorkspace: Accessor<string>;
  runs: Accessor<RunRecord[]>;
  setRuns: Setter<RunRecord[]>;
  runsById: Accessor<Map<string, RunRecord>>;
  mentionThreads: Accessor<MentionThreadOption[]>;
  workflows: Accessor<WorkflowFileInfo[]>;
  setWorkflows: Setter<WorkflowFileInfo[]>;
  validWorkflows: Accessor<WorkflowFileInfo[]>;
  providers: Accessor<ProviderStatus[]>;
  setProviders: Setter<ProviderStatus[]>;
  pickerProviders: Accessor<ProviderStatus[]>;
  defaultProvider: Accessor<string>;
  setDefaultProvider: Setter<string>;
  defaultModeSetting: Accessor<string>;
  defaultEffortSetting: Accessor<string>;
  keybinds: Accessor<KeybindMap>;
  appearance: Accessor<AppearancePrefs>;
  notifyEnabled: Accessor<boolean>;
  soundEnabled: Accessor<boolean>;
  activeWsOpenRunIds: Accessor<Set<string>>;
  activeRemoteId: Accessor<string | null>;
  focusedCol: Accessor<StripColumn | null | undefined>;
  focusedColId: Accessor<string>;
  recentRunIds: Accessor<string[]>;
  liveStatusById: Accessor<Record<string, string>>;
  zenFocusMode: Accessor<boolean>;
  setZenFocusMode: Setter<boolean>;
  overviewMode: Accessor<boolean>;
  setOverviewMode: Setter<boolean>;

  // Draft pane state
  setDrafts: Setter<Record<string, DraftState>>;
  draftProjMenuId: Accessor<string | null>;
  setDraftProjMenuId: Setter<string | null>;
  editingCwdDraft: Accessor<string>;
  setEditingCwdDraft: Setter<string>;
  draftAttachPulse: Accessor<Record<string, number>>;
  setDraftAttachPulse: Setter<Record<string, number>>;
  draftVoiceInterim: Accessor<Record<string, string>>;
  setDraftVoiceInterim: Setter<Record<string, string>>;
  comparePresets: Accessor<ComparePresetItem[]>;

  // Modal & overlay state
  modalOpen: Accessor<boolean>;
  setModalOpen: Setter<boolean>;
  modalMode: Accessor<"palette" | "threads">;
  setModalMode: Setter<"palette" | "threads">;
  quickSnoozeTarget: Accessor<QuickSnoozeTarget | null>;
  setQuickSnoozeTarget: Setter<QuickSnoozeTarget | null>;
  projectCreatorOpen: Accessor<boolean>;
  setProjectCreatorOpen: Setter<boolean>;
  projectCreatorTab: Accessor<"open" | "create" | "clone">;
  setProjectCreatorTab: Setter<"open" | "create" | "clone">;
  projectCreatorSelectMode: Accessor<boolean>;
  projectCreatorInitialQuery: Accessor<string>;
  closeProjectCreator: () => void;
  handleProjectCreatorOpenProject: (name: string, dir: string) => void;
  handleProjectCreatorSwitchWorkspace: (ws: string) => void;
  importModalOpen: Accessor<boolean>;
  setImportModalOpen: Setter<boolean>;
  importModalSource: Accessor<ImportInitialSource | undefined>;
  importModalCategory: Accessor<ImportCategory | undefined>;
  connectModalOpen: Accessor<boolean>;
  setConnectModalOpen: Setter<boolean>;
  settingsOpen: Accessor<boolean>;
  setSettingsOpen: Setter<boolean>;
  settingsTab: Accessor<SettingsTabId>;
  setSettingsTab: Setter<SettingsTabId>;
  settingsFocusWorkspace: Accessor<string>;
  setSettingsFocusWorkspace: Setter<string>;
  openWorkspaceSettings: (ws?: string) => void;
  openWorkspaceContextMenu: (e: MouseEvent, ws: string) => void;
  broadcastOpen: Accessor<boolean>;
  setBroadcastOpen: Setter<boolean>;
  lightboxImage: Accessor<{ url: string; name: string; images?: string[]; initialIndex?: number } | null>;
  setLightboxImage: Setter<{ url: string; name: string; images?: string[]; initialIndex?: number } | null>;
  usageDashOpen: Accessor<boolean>;
  setUsageDashOpen: Setter<boolean>;
  prInboxOpen: Accessor<boolean>;
  setPrInboxOpen: Setter<boolean>;
  issuesOpen: Accessor<boolean>;
  setIssuesOpen: Setter<boolean>;
  themeEditorOpen: Accessor<boolean>;
  setThemeEditorOpen: Setter<boolean>;
  guestShareTarget: Accessor<{ runId: string; title: string } | null>;
  setGuestShareTarget: Setter<{ runId: string; title: string } | null>;
  welcomeOpen: Accessor<boolean>;
  setWelcomeOpen: Setter<boolean>;
  reconnectVisible: Accessor<boolean>;
  reconnectQueuedCount: Accessor<number>;
  retryReconnect: () => void;
  serverUpdated: Accessor<boolean>;
  ctxMenu: Accessor<ContextMenuState | null>;
  setCtxMenu: Setter<ContextMenuState | null>;
  pointerDrag: Accessor<PointerDragGhost | null>;
  toastState: Accessor<ToastState | null>;
  setToastState: Setter<ToastState | null>;
  errorNotices: Accessor<ErrorNotice[]>;
  dismissError: (id: string) => void;
  clearErrors: () => void;

  // Shared actions
  workspaceDirOf: (ws: string) => string;
  rememberWsModelPref: (ws: string, patch: Partial<WsModelPref>) => void;
  executeSlashCommand: (cmd: BuiltinSlashCommand, arg: string, parentRunId?: string, ws?: string) => void;
  jumpToRun: (run: RunRecord) => void;
  focusRunById: (runId: string) => void;
  jumpToNextFlowThread: (runId: string) => void;
  goHome: () => void;
  homeFeedScope: () => "live" | "all";
  toggleHomeFeedScope: () => void;
  homeViewMode: () => "strip" | "board";
  toggleHomeViewMode: () => void;
  goToWorkspace: (ws: string) => void;
  switchWorkspacePalette: (ws: string) => void;
  toggleCollapseColumn: (colId: string, ws?: string) => void;
  spawnRaceDraft: (ws?: string) => void;
  reopenLastClosed: () => void;
  jumpToNextAttention: () => void;
  approveFocusedGate: (andNext: boolean) => Promise<void> | void;
  navigateHistory: (delta: -1 | 1) => void;
  toggleMuteRun: (runId: string) => void;
  resetColumnWidth: (colId: string, ws: string) => void;
  closeOtherColumnsInWorkspace: (colId: string, ws: string) => void;
  cycleColumnWidth: (colId: string, ws?: string) => void;
  closePane: (colId: string, rid: string, ws?: string) => void;
  spawnDraftColumn: (wf?: string, ws?: string, prefill?: string, cwdOverride?: string) => void;
  spawnSideChatForRun: () => void;
  spawnTerminalColumn: (ws?: string, dir?: string, sshTarget?: string, initCmd?: string) => Promise<void> | void;
  toggleFocusedThreadTerminal: () => void;
  spawnFilesColumn: (ws?: string, dir?: string, initialPath?: string, initialLine?: number) => void;
  spawnDiffColumn: (ws?: string, dir?: string) => void;
  spawnPrColumn: (pr: PrReference, dir?: string, ws?: string, sourceRunId?: string, afterColId?: string) => void;
  spawnPreviewColumn: () => void;
  spawnDeviceColumn: (ws?: string) => void;
  spawnImageColumn: (url: string, name: string) => void;
  retargetDraftWorkspace: (
    rid: string,
    colId: string,
    fromWs: string,
    targetWs: string,
    overrideDir?: string,
  ) => void;
  launchDraftInPlace: (colId: string, rid: string, ws: string) => Promise<void> | void;
  startDesktopPointerDrag: (e: PointerEvent, spec: PointerDragSpec) => void;
  toggleVtabsPinned: () => void;
  toggleActiveFilter: () => void;
  toggleThreadInfoForRun: () => void;
  settleAllAction: (ws: string) => Promise<void> | void;
  maybeAutoSettleOnMerge: (info: {
    runId?: string;
    headBranch?: string;
    dir?: string;
    label?: string;
  }) => Promise<void> | void;
  snoozeFocusedThread: () => void;
  renameFocusedThread: () => void;
  refreshRunsAndUsage: () => Promise<void> | void;
  refreshBudgetStatus: () => void;
  refreshLinkedRemotes: () => void;
  switchActiveMachine: (hostId: string | null) => Promise<void> | void;
  openProjectCreator: (tab: "open" | "create" | "clone", opts?: ProjectCreatorOptions) => void;
  openImportModal: (cat?: ImportCategory) => void;
  handleImportProjects: (projects: Array<{ name: string; path: string }>) => void;
  handleThreadsImported: (runsInfo: ImportedRunInfo[], openInStrip: boolean) => void;
  openRunByExternalRef: (extRef: string) => void;
  handleImportAndOpen: (info: ImportedRunInfo) => void;
  openRunStackedBelow: (run: RunRecord) => void;
  updateAppearance: (patch: Partial<AppearancePrefs>) => void;
  toggleNotify: (enabled: boolean) => void;
  createAndSwitchWorkspace: (name: string, dir: string) => void;
  renameWorkspace: (oldWs: string, nextName: string) => void;
  removeWorkspace: (ws: string) => void;
  moveWorkspaceOrder: (ws: string, delta: -1 | 1) => void;
  updateKeybind: (action: KeybindActionId, chord: string) => void;
  applyKeybinds: (next: KeybindMap) => void;
  resetKeybinds: () => void;
  launchWorkspacePreset: (ws: string, preset: WorkspacePreset) => void;
  applyWidthToOpenChats: (w: ColumnWidthPreset) => void;
  applyWidthToOpenTools: (w: ColumnWidthPreset) => void;
  applySettingsChanged: (s: AppSettings) => void;
  getBroadcastTargets: () => BroadcastTarget[];
  dispatchBroadcast: (targets: BroadcastTarget[], body: string) => Promise<void> | void;
  showToast: (
    msg: string,
    opts?: { undoLabel?: string; onUndo?: () => void; actionLabel?: string; onClick?: () => void },
  ) => void;
  showError: (msg: string, opts?: ErrorNoticeOptions) => void;
}

export const AppContext = createContext<AppContextValue>();

export function useAppContext(): AppContextValue {
  return useContext(AppContext);
}
