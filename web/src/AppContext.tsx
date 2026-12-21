import { type Accessor, type Setter, createContext, useContext } from "solid-js";
import type { BroadcastTarget } from "./BroadcastModal";
import type { ContextMenuState } from "./ContextMenu";
import type { ImportCategory, ImportInitialSource } from "./ImportModal";
import type { KeybindActionId, KeybindMap } from "./keybinds";
import type { BuiltinSlashCommand, ContextTag } from "./MentionMenu";
import type { ComparePresetItem } from "./QuickLaunchModal";
import type { SettingsTabId } from "./SettingsModal";
import type { DraftState, WsModelPref } from "./stripState";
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

export type PointerDragSpec =
  | { kind: "ov-col"; colId: string; runId?: string; fromWs: string; label?: string; source?: "overview" | "sidebar" }
  | { kind: "ov-ws"; fromWs: string; label?: string; source?: "overview" | "sidebar" }
  | { kind: "strip-col"; colId: string; fromWs: string; label?: string; immediate?: boolean };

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
  recentSelectedIdx: Accessor<number>;
  setRecentSelectedIdx: Setter<number>;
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

  // Quick Launch state
  quickLaunchOpen: Accessor<boolean>;
  setQuickLaunchOpen: Setter<boolean>;
  quickLaunchWs: Accessor<string>;
  quickLaunchPrompt: Accessor<string>;
  setQuickLaunchPrompt: Setter<string>;
  quickLaunchTags: Accessor<ContextTag[]>;
  setQuickLaunchTags: Setter<ContextTag[]>;
  quickLaunchProvider: Accessor<string>;
  setQuickLaunchProvider: Setter<string>;
  quickLaunchModel: Accessor<string>;
  setQuickLaunchModel: Setter<string>;
  quickLaunchMode: Accessor<string>;
  setQuickLaunchMode: Setter<string>;
  quickLaunchEffort: Accessor<string>;
  setQuickLaunchEffort: Setter<string>;
  quickLaunchWorktree: Accessor<boolean>;
  setQuickLaunchWorktree: Setter<boolean>;
  quickLaunchBackground: Accessor<boolean>;
  setQuickLaunchBackground: Setter<boolean>;
  quickLaunchSending: Accessor<boolean>;
  quickCompareMode: Accessor<boolean>;
  setQuickCompareMode: Setter<boolean>;
  quickCompareKeys: Accessor<string[]>;
  setQuickCompareKeys: Setter<string[]>;
  quickRaceWorktree: Accessor<boolean>;
  setQuickRaceWorktree: Setter<boolean>;
  quickRaceAutoVerify: Accessor<boolean>;
  setQuickRaceAutoVerify: Setter<boolean>;
  comparePresets: Accessor<ComparePresetItem[]>;

  // Modal & overlay state
  modalOpen: Accessor<boolean>;
  setModalOpen: Setter<boolean>;
  modalMode: Accessor<"palette" | "lab">;
  setModalMode: Setter<"palette" | "lab">;
  quickSnoozeTarget: Accessor<QuickSnoozeTarget | null>;
  setQuickSnoozeTarget: Setter<QuickSnoozeTarget | null>;
  shortcutsOpen: Accessor<boolean>;
  setShortcutsOpen: Setter<boolean>;
  projectCreatorOpen: Accessor<boolean>;
  setProjectCreatorOpen: Setter<boolean>;
  projectCreatorTab: Accessor<"open" | "create" | "clone">;
  setProjectCreatorTab: Setter<"open" | "create" | "clone">;
  importModalOpen: Accessor<boolean>;
  setImportModalOpen: Setter<boolean>;
  importModalSource: Accessor<ImportInitialSource | undefined>;
  importModalCategory: Accessor<ImportCategory | undefined>;
  openThreadOpen: Accessor<boolean>;
  setOpenThreadOpen: Setter<boolean>;
  openThreadQuery: Accessor<string>;
  openThreadTab: Accessor<"all" | "working" | "settled" | "external">;
  connectModalOpen: Accessor<boolean>;
  setConnectModalOpen: Setter<boolean>;
  settingsOpen: Accessor<boolean>;
  setSettingsOpen: Setter<boolean>;
  settingsTab: Accessor<SettingsTabId>;
  setSettingsTab: Setter<SettingsTabId>;
  broadcastOpen: Accessor<boolean>;
  setBroadcastOpen: Setter<boolean>;
  lightboxImage: Accessor<{ url: string; name: string } | null>;
  setLightboxImage: Setter<{ url: string; name: string } | null>;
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
  recentOverlayOpen: Accessor<boolean>;
  setRecentOverlayOpen: Setter<boolean>;
  deviceHubOpen: Accessor<boolean>;
  setDeviceHubOpen: Setter<boolean>;
  floatingPreviewUrl: Accessor<string | null>;
  setFloatingPreviewUrl: Setter<string | null>;
  reconnectVisible: Accessor<boolean>;
  reconnectQueuedCount: Accessor<number>;
  retryReconnect: () => void;
  ctxMenu: Accessor<ContextMenuState | null>;
  setCtxMenu: Setter<ContextMenuState | null>;
  pointerDrag: Accessor<PointerDragGhost | null>;
  toastState: Accessor<ToastState | null>;
  setToastState: Setter<ToastState | null>;

  // Shared actions
  workspaceDirOf: (ws: string) => string;
  rememberWsModelPref: (ws: string, patch: Partial<WsModelPref>) => void;
  executeSlashCommand: (cmd: BuiltinSlashCommand, arg: string, parentRunId?: string, ws?: string) => void;
  selectQuickLaunchWs: (ws: string) => void;
  toggleComparePreset: (key: string) => void;
  submitQuickLaunch: (keepOpen: boolean) => Promise<void> | void;
  jumpToRun: (run: RunRecord) => void;
  jumpToNextFlowThread: (runId: string) => void;
  goHome: () => void;
  goToWorkspace: (ws: string) => void;
  switchWorkspacePalette: (ws: string) => void;
  toggleCollapseColumn: (colId: string, ws?: string) => void;
  minimizeThreadToDock: (pid: string, ws?: string) => void;
  minimizeSideChat: (pid: string, ws?: string) => void;
  openQuickLaunch: (ws: string) => void;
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
  spawnFilesColumn: (ws?: string, dir?: string) => void;
  spawnDiffColumn: (ws?: string, dir?: string) => void;
  spawnPreviewColumn: () => void;
  spawnImageColumn: (url: string, name: string) => void;
  retargetDraftWorkspace: (rid: string, colId: string, fromWs: string, targetWs: string) => void;
  launchDraftInPlace: (colId: string, rid: string, ws: string) => Promise<void> | void;
  startDesktopPointerDrag: (e: PointerEvent, spec: PointerDragSpec) => void;
  toggleVtabsPinned: () => void;
  toggleActiveFilter: () => void;
  toggleThreadInfoForRun: () => void;
  settleAllAction: (ws: string) => Promise<void> | void;
  snoozeFocusedThread: () => void;
  refreshRunsAndUsage: () => Promise<void> | void;
  refreshBudgetStatus: () => void;
  refreshLinkedRemotes: () => void;
  switchActiveMachine: (hostId: string | null) => Promise<void> | void;
  openProjectCreator: (tab: "open" | "create" | "clone") => void;
  openImportModal: (cat?: ImportCategory) => void;
  handleImportProjects: (projects: Array<{ name: string; path: string }>) => void;
  handleThreadsImported: (runsInfo: ImportedRunInfo[], openInStrip: boolean) => void;
  openRunByExternalRef: (extRef: string) => void;
  handleImportAndOpen: (info: ImportedRunInfo) => void;
  triggerOpenThread: (q: string, tab: "all" | "working" | "settled" | "external") => void;
  openRunStackedBelow: (run: RunRecord) => void;
  updateAppearance: (patch: Partial<AppearancePrefs>) => void;
  toggleNotify: (enabled: boolean) => void;
  createAndSwitchWorkspace: (name: string, dir: string) => void;
  removeWorkspace: (ws: string) => void;
  moveWorkspaceOrder: (ws: string, delta: -1 | 1) => void;
  updateKeybind: (action: KeybindActionId, chord: string) => void;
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
  showError: (msg: string) => void;
}

export const AppContext = createContext<AppContextValue>();

export function useAppContext(): AppContextValue {
  return useContext(AppContext);
}
