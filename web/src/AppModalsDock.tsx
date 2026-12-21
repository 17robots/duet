import { Loading, Show, lazy, onCleanup } from "solid-js";
import { api, getApiTarget } from "./api";
import type { BroadcastTarget } from "./BroadcastModal";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";
import type { ImportCategory, ImportInitialSource } from "./ImportModal";
import type { KeybindActionId, KeybindMap } from "./keybinds";
import type { BuiltinSlashCommand, ContextTag } from "./MentionMenu";
import { attachModalFocusTrap } from "./modalFocus";
import type { ComparePresetItem } from "./QuickLaunchModal";
import { ReconnectBanner } from "./ReconnectBanner";
import type { SettingsTabId } from "./SettingsModal";
import { isVirtualPaneId } from "./stripState";
import { ALL_WIDTH_PRESETS, type AppearancePrefs } from "./themes";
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
import { ReadAloudBar } from "./VoiceInput";

// Lazy-loaded heavy modals to keep initial JS parse/eval minimal
const CommandPalette = lazy(() => import("./CommandPalette"), { export: "CommandPalette" });
const SnoozeModal = lazy(() => import("./SnoozeModal"), { export: "SnoozeModal" });
const ConnectModal = lazy(() => import("./ConnectModal"), { export: "ConnectModal" });
const ImportModal = lazy(() => import("./ImportModal"), { export: "ImportModal" });
const OpenThreadModal = lazy(() => import("./OpenThreadModal"), { export: "OpenThreadModal" });
const ProjectCreatorModal = lazy(() => import("./ProjectCreatorModal"), { export: "ProjectCreatorModal" });
const SettingsModal = lazy(() => import("./SettingsModal"), { export: "SettingsModal" });
const CheatsheetModal = lazy(() => import("./CheatsheetModal"), { export: "CheatsheetModal" });
const UsageDashboardModal = lazy(() => import("./UsageDashboardModal"), { export: "UsageDashboardModal" });
const PullRequestsModal = lazy(() => import("./PullRequestsModal"), { export: "PullRequestsModal" });
const IssuesModal = lazy(() => import("./IssuesModal"), { export: "IssuesModal" });
const ThemeEditorModal = lazy(() => import("./ThemeEditorModal"), { export: "ThemeEditorModal" });
const GuestShareModal = lazy(() => import("./GuestView"), { export: "GuestShareModal" });
const WelcomeWizard = lazy(() => import("./WelcomeWizard"), { export: "WelcomeWizard" });
const RecentThreadsOverlay = lazy(() => import("./RecentThreadsOverlay"), { export: "RecentThreadsOverlay" });
const DevicePane = lazy(() => import("./DevicePane"), { export: "DevicePane" });
const ImageLightboxModal = lazy(() => import("./ImageLightboxModal"), { export: "ImageLightboxModal" });
const QuickLaunchModal = lazy(() => import("./QuickLaunchModal"), { export: "QuickLaunchModal" });
const BroadcastModal = lazy(() => import("./BroadcastModal"), { export: "BroadcastModal" });

export function isSafeFloatingPreviewUrl(raw: string | null | undefined): boolean {
  const s = (raw || "").trim();
  if (!/^https?:\/\//i.test(s)) return false;
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (typeof window !== "undefined" && parsed.origin === window.location.origin) {
      return false;
    }
    const targetUrl = getApiTarget()?.url;
    if (targetUrl) {
      try {
        if (parsed.origin === new URL(targetUrl).origin) {
          return false;
        }
      } catch {
        // ignore invalid target URL
      }
    }
    return true;
  } catch {
    return false;
  }
}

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

export interface AppModalsDockProps {
  // Core shared state
  workspaces: string[];
  visibleWorkspaces: string[];
  workspaceDirs: Record<string, string>;
  activeWorkspace: string;
  runs: RunRecord[];
  runsById: Map<string, RunRecord>;
  workflows: WorkflowFileInfo[];
  providers: ProviderStatus[];
  pickerProviders: ProviderStatus[];
  defaultProvider: string;
  defaultModeSetting: string;
  defaultEffortSetting: string;
  keybinds: KeybindMap;
  appearance: AppearancePrefs;
  notifyEnabled: boolean;
  activeWsOpenRunIds: Set<string>;
  activeRemoteId: string | null;
  focusedCol: StripColumn | null | undefined;
  focusedColId: string;
  recentRunIds: string[];
  recentSelectedIdx: number;
  liveStatusById: Record<string, string>;
  zenFocusMode: boolean;

  // Quick Launch
  quickLaunchOpen: boolean;
  quickLaunchWs: string;
  quickLaunchDir: string;
  quickLaunchPrompt: string;
  quickLaunchTags: ContextTag[];
  quickLaunchProvider: string;
  quickLaunchModel: string;
  quickLaunchMode: string;
  quickLaunchEffort: string;
  quickLaunchWorktree: boolean;
  quickLaunchBackground: boolean;
  quickLaunchSending: boolean;
  quickCompareMode: boolean;
  quickCompareKeys: string[];
  quickRaceWorktree: boolean;
  quickRaceAutoVerify: boolean;
  comparePresets: ComparePresetItem[];
  onCloseQuickLaunch: () => void;
  onSelectQuickLaunchWs: (ws: string) => void;
  onSetQuickCompareMode: (next: boolean) => void;
  onSetQuickCompareKeys: (keys: string[]) => void;
  onToggleComparePreset: (key: string) => void;
  onToggleRaceWorktree: () => void;
  onToggleRaceAutoVerify: () => void;
  onQuickLaunchPromptChange: (val: string) => void;
  onQuickLaunchTagsChange: (tags: ContextTag[]) => void;
  onQuickLaunchProviderModelChange: (prov: string, mod: string) => void;
  onQuickLaunchEffortModeChange: (mode: string, effort: string) => void;
  onToggleQuickLaunchWorktree: () => void;
  onToggleQuickLaunchBackground: () => void;
  onSubmitQuickLaunch: (keepOpen: boolean) => void;

  // Command Palette / Lab
  modalOpen: boolean;
  modalMode: "palette" | "lab";
  onCloseModal: () => void;
  onOpenLab: () => void;

  // Snooze
  quickSnoozeTarget: QuickSnoozeTarget | null;
  onCloseSnooze: () => void;
  onMarkRunSnoozed: (runId: string, untilMs: number) => void;
  onJumpToNextFlowThread: (runId: string) => void;

  // Shortcuts cheatsheet
  shortcutsOpen: boolean;
  onOpenShortcuts: () => void;
  onCloseShortcuts: () => void;

  // Project creator
  projectCreatorOpen: boolean;
  projectCreatorTab: "open" | "create" | "clone";
  onOpenProjectCreator: (tab: "open" | "create" | "clone") => void;
  onCloseProjectCreator: () => void;

  // Import modal
  importModalOpen: boolean;
  importModalSource: ImportInitialSource | undefined;
  importModalCategory: ImportCategory | undefined;
  onOpenImportModal: (cat?: ImportCategory) => void;
  onCloseImportModal: () => void;
  onImportProjects: (projects: Array<{ name: string; path: string }>) => void;
  onThreadsImported: (runsInfo: ImportedRunInfo[], openInStrip: boolean) => void;
  onOpenByExternalRef: (extRef: string) => void;
  onImportAndOpen: (info: ImportedRunInfo) => void;

  // Open Thread modal
  openThreadOpen: boolean;
  openThreadQuery: string;
  openThreadTab: "all" | "working" | "settled" | "external";
  onTriggerOpenThread: (q: string, tab: "all" | "working" | "settled" | "external") => void;
  onCloseOpenThread: () => void;
  onStackRun: (run: RunRecord) => void;

  // Connect modal
  connectModalOpen: boolean;
  onOpenConnect: () => void;
  onCloseConnect: () => void;
  onSwitchRemote: (hostId: string | null) => void;
  onRemotesChanged: () => void;

  // Settings modal
  settingsOpen: boolean;
  settingsTab: SettingsTabId;
  onOpenSettings: (tab: SettingsTabId) => void;
  onCloseSettings: () => void;
  onUpdateAppearance: (patch: Partial<AppearancePrefs>) => void;
  onToggleNotify: (enabled: boolean) => void;
  onSetWorkspaceDir: (ws: string, dir: string) => void;
  onCreateWorkspace: (name: string, dir: string) => void;
  onRemoveWorkspace: (ws: string) => void;
  onMoveWorkspaceOrder: (ws: string, delta: -1 | 1) => void;
  onUpdateKeybind: (action: KeybindActionId, chord: string) => void;
  onResetKeybinds: () => void;
  onConfigReloaded: (defaultProvider: string, providers: ProviderStatus[]) => void;
  onWorkflowsChanged: () => void;
  onLaunchWorkspacePreset: (ws: string, preset: WorkspacePreset) => void;
  onApplyWidthToOpenChats: (w: ColumnWidthPreset) => void;
  onApplyWidthToOpenTools: (w: ColumnWidthPreset) => void;
  onSettingsChanged: (s: AppSettings) => void;

  // Broadcast
  broadcastOpen: boolean;
  broadcastTargets: BroadcastTarget[];
  onOpenBroadcast: () => void;
  onCloseBroadcast: () => void;
  onDispatchBroadcast: (targets: BroadcastTarget[], body: string) => Promise<void> | void;

  // Lightbox
  lightboxImage: { url: string; name: string } | null;
  onSetLightboxImage: (img: { url: string; name: string } | null) => void;
  onSpawnImageColumn: (url: string, name: string) => void;

  // Usage dashboard
  usageDashOpen: boolean;
  onOpenUsageDashboard: () => void;
  onCloseUsageDashboard: () => void;

  // Pull Requests Inbox
  prInboxOpen: boolean;
  onOpenPrInbox: () => void;
  onClosePrInbox: () => void;

  // Issues modal
  issuesOpen: boolean;
  issuesDir: string;
  onOpenIssues: () => void;
  onCloseIssues: () => void;

  // Theme editor
  themeEditorOpen: boolean;
  onOpenThemeEditor: () => void;
  onCloseThemeEditor: () => void;

  // Guest share
  guestShareTarget: { runId: string; title: string } | null;
  onSetGuestShareTarget: (target: { runId: string; title: string } | null) => void;

  // Welcome wizard
  welcomeOpen: boolean;
  onOpenWelcome: () => void;
  onCloseWelcome: () => void;

  // Recent threads overlay
  recentOverlayOpen: boolean;
  onOpenRecentSwitcher: () => void;
  onCloseRecentOverlay: () => void;

  // Device hub
  deviceHubOpen: boolean;
  onOpenDevices: () => void;
  onCloseDevices: () => void;

  // Floating overlays
  floatingPreviewUrl: string | null;
  onCloseFloatingPreview: () => void;
  reconnectVisible: boolean;
  reconnectQueuedCount: number;
  onReconnectRetryNow: () => void;
  ctxMenu: ContextMenuState | null;
  onCloseCtxMenu: () => void;
  pointerDrag: PointerDragGhost | null;
  toastState: ToastState | null;
  onDismissToast: () => void;

  // Shared App actions
  workspaceDirOf: (ws: string) => string;
  onExecuteSlashCommand: (
    cmd: BuiltinSlashCommand,
    arg: string,
    parentRunId?: string,
    ws?: string,
  ) => void;
  onJumpToRun: (run: RunRecord) => void;
  onGoHome: () => void;
  onGoToWorkspace: (ws: string) => void;
  onSwitchWorkspacePalette: (ws: string) => void;
  onToggleCollapseColumn: (colId: string) => void;
  onMinimizeThreadToDock: (pid: string) => void;
  onOpenQuickLaunch: (ws: string) => void;
  onReopenLastClosed: () => void;
  onJumpAttention: () => void;
  onApproveFocused: (andNext: boolean) => void;
  onNavigateHistory: (delta: -1 | 1) => void;
  onToggleMuteRun: (runId: string) => void;
  onResetColumnWidth: (colId: string, ws: string) => void;
  onCloseOtherColumnsInWorkspace: (colId: string, ws: string) => void;
  onSpawnDraft: (wf?: string, ws?: string, prefill?: string, cwdOverride?: string) => void;
  onSpawnDraftFromPalette: (wf?: string, prefill?: string) => void;
  onSpawnSideChat: () => void;
  onSpawnTerminal: (ws?: string, dir?: string, sshTarget?: string, initCmd?: string) => void;
  onSpawnFiles: () => void;
  onSpawnDiff: (ws?: string, dir?: string) => void;
  onSpawnPreview: () => void;
  onToggleOverview: () => void;
  onToggleRail: () => void;
  onToggleActiveFilter: () => void;
  onToggleThreadInfo: () => void;
  onCycleColumnWidth: (colId: string) => void;
  onSettleAll: (ws: string) => void;
  onSnoozeFocused: () => void;
  onRefreshRunsAndUsage: () => Promise<void> | void;
  onShowToast: (
    msg: string,
    opts?: { undoLabel?: string; onUndo?: () => void; actionLabel?: string; onClick?: () => void },
  ) => void;
  onShowError: (msg: string) => void;
}

export function AppModalsDock(props: AppModalsDockProps) {
  return (
    <>
      {/* Quick Spin-Up Bar (Alt+X) — pick any row and fire off a chat without leaving your spot */}
      <Show when={props.quickLaunchOpen}>
        <Loading fallback={null}>
          <QuickLaunchModal
            workspaces={props.workspaces}
            activeWorkspace={props.activeWorkspace}
            quickLaunchWs={props.quickLaunchWs}
            quickLaunchDir={props.quickLaunchDir}
            quickLaunchPrompt={props.quickLaunchPrompt}
            quickLaunchTags={props.quickLaunchTags}
            quickLaunchProvider={props.quickLaunchProvider}
            quickLaunchModel={props.quickLaunchModel}
            quickLaunchMode={props.quickLaunchMode}
            quickLaunchEffort={props.quickLaunchEffort}
            quickLaunchWorktree={props.quickLaunchWorktree}
            quickLaunchBackground={props.quickLaunchBackground}
            quickLaunchSending={props.quickLaunchSending}
            quickCompareMode={props.quickCompareMode}
            quickCompareKeys={props.quickCompareKeys}
            quickRaceWorktree={props.quickRaceWorktree}
            quickRaceAutoVerify={props.quickRaceAutoVerify}
            comparePresets={props.comparePresets}
            providers={props.pickerProviders}
            defaultProvider={props.defaultProvider}
            defaultMode={props.defaultModeSetting}
            defaultEffort={props.defaultEffortSetting}
            onClose={() => props.onCloseQuickLaunch()}
            onSelectWs={(ws) => props.onSelectQuickLaunchWs(ws)}
            onSetCompareMode={(next) => props.onSetQuickCompareMode(next)}
            onSetCompareKeys={(keys) => props.onSetQuickCompareKeys(keys)}
            onToggleComparePreset={(key) => props.onToggleComparePreset(key)}
            onToggleRaceWorktree={() => props.onToggleRaceWorktree()}
            onToggleRaceAutoVerify={() => props.onToggleRaceAutoVerify()}
            onPromptChange={(val) => props.onQuickLaunchPromptChange(val)}
            onTagsChange={(nextTags) => props.onQuickLaunchTagsChange(nextTags)}
            onPreviewImage={(url, name) => props.onSetLightboxImage({ url, name })}
            onBuiltinCommand={(cmd, arg) =>
              props.onExecuteSlashCommand(cmd, arg, undefined, props.quickLaunchWs)
            }
            onProviderModelChange={(prov, mod) => props.onQuickLaunchProviderModelChange(prov, mod)}
            onEffortModeChange={(m, ef) => props.onQuickLaunchEffortModeChange(m, ef)}
            onToggleWorktree={() => props.onToggleQuickLaunchWorktree()}
            onToggleBackground={() => props.onToggleQuickLaunchBackground()}
            onSubmit={(keepOpen) => props.onSubmitQuickLaunch(keepOpen)}
          />
        </Loading>
      </Show>

      <Show when={props.modalOpen}>
        <Loading fallback={null}>
          <CommandPalette
            open={props.modalOpen}
            mode={props.modalMode}
            runs={props.runs}
            workflows={props.workflows}
            workspaces={props.visibleWorkspaces}
            keybinds={props.keybinds}
            onClose={() => props.onCloseModal()}
            onSelectRun={(r) => props.onJumpToRun(r)}
            onGoHome={() => props.onGoHome()}
            onToggleCollapse={() => {
              const c = props.focusedCol;
              if (c) props.onToggleCollapseColumn(c.id);
            }}
            onMinimizeToDock={() => {
              const c = props.focusedCol;
              if (c) {
                const pid = c.runIds[c.activePane] ?? c.runIds[0];
                if (pid) props.onMinimizeThreadToDock(pid);
              }
            }}
            onQuickLaunch={() => props.onOpenQuickLaunch(props.activeWorkspace)}
            onOpenProjectCreator={() => props.onOpenProjectCreator("open")}
            onOpenImport={() => props.onOpenImportModal()}
            onOpenThreadPicker={(q, tab) => props.onTriggerOpenThread(q ?? "", tab ?? "all")}
            onOpenConnect={() => props.onOpenConnect()}
            onReopenClosed={() => props.onReopenLastClosed()}
            onShowShortcuts={() => props.onOpenShortcuts()}
            onJumpAttention={() => props.onJumpAttention()}
            onApproveFocused={() => props.onApproveFocused(false)}
            onApproveAndNext={() => props.onApproveFocused(true)}
            onNavBack={() => props.onNavigateHistory(-1)}
            onNavForward={() => props.onNavigateHistory(1)}
            onToggleMuteFocused={() => {
              const c = props.focusedCol;
              const pid = c ? c.runIds[c.activePane] ?? c.runIds[0] : "";
              if (pid && !isVirtualPaneId(pid)) props.onToggleMuteRun(pid);
              else props.onShowToast("Focus a thread to mute/unmute notifications.");
            }}
            onCopyFocusedLink={() => {
              const c = props.focusedCol;
              const pid = c ? c.runIds[c.activePane] ?? c.runIds[0] : "";
              if (!pid || isVirtualPaneId(pid)) {
                props.onShowToast("Focus a thread to copy its link.");
                return;
              }
              const url = `${window.location.origin}/?run=${encodeURIComponent(pid)}`;
              void navigator.clipboard?.writeText(url).catch(() => {});
              props.onShowToast("Copied thread deep-link");
            }}
            onResetColumnWidth={() => {
              const c = props.focusedCol;
              if (c) {
                props.onResetColumnWidth(c.id, props.activeWorkspace);
                props.onShowToast("Reset column to preset width");
              }
            }}
            onTuckOtherColumns={() => {
              const c = props.focusedCol;
              if (c) props.onCloseOtherColumnsInWorkspace(c.id, props.activeWorkspace);
            }}
            onOpenBroadcast={() => props.onOpenBroadcast()}
            onOpenSchedules={() => props.onOpenSettings("schedules")}
            onOpenUsageDashboard={() => props.onOpenUsageDashboard()}
            onOpenPrInbox={() => props.onOpenPrInbox()}
            onOpenIssues={() => props.onOpenIssues()}
            onOpenDevices={() => props.onOpenDevices()}
            onOpenThemeEditor={() => props.onOpenThemeEditor()}
            onOpenDiagnostics={() => props.onOpenSettings("diagnostics" as SettingsTabId)}
            onOpenSecrets={() => props.onOpenSettings("secrets" as SettingsTabId)}
            onOpenArchiveVault={() => props.onOpenSettings("vault" as SettingsTabId)}
            onOpenGuestShare={() => {
              const c = props.focusedCol;
              const pid = c ? c.runIds[c.activePane] ?? c.runIds[0] : "";
              if (pid && !isVirtualPaneId(pid)) {
                const r = props.runsById.get(pid);
                props.onSetGuestShareTarget({ runId: pid, title: r?.title || r?.prompt || pid });
              } else {
                props.onShowToast("Focus a thread to share it with a guest.");
              }
            }}
            onCloneRepo={() => props.onOpenProjectCreator("clone")}
            onOpenRecentSwitcher={() => props.onOpenRecentSwitcher()}
            onOpenWelcome={() => props.onOpenWelcome()}
            onSpawnDraft={(wf, prefill) => props.onSpawnDraftFromPalette(wf, prefill)}
            onSpawnSideChat={() => props.onSpawnSideChat()}
            onSpawnTerminal={() => props.onSpawnTerminal()}
            onSpawnFiles={() => props.onSpawnFiles()}
            onSpawnDiff={() => props.onSpawnDiff()}
            onSpawnPreview={() => props.onSpawnPreview()}
            onOpenSettings={() => props.onOpenSettings("general")}
            onSwitchWorkspace={(ws) => props.onSwitchWorkspacePalette(ws)}
            onToggleOverview={() => props.onToggleOverview()}
            onToggleRail={() => props.onToggleRail()}
            onToggleActiveFilter={() => props.onToggleActiveFilter()}
            onToggleThreadInfo={() => props.onToggleThreadInfo()}
            onCycleWidth={() => {
              const id = props.focusedColId;
              if (id) props.onCycleColumnWidth(id);
            }}
            onOpenLab={() => props.onOpenLab()}
            onSettleAll={() => props.onSettleAll(props.activeWorkspace)}
            onSnoozeFocused={() => props.onSnoozeFocused()}
          />
        </Loading>
      </Show>

      {/* Global 1-Key Snooze Modal (Alt+Z) */}
      <Show when={props.quickSnoozeTarget}>
        {(target) => (
          <Loading fallback={null}>
            <SnoozeModal
              open={true}
              runIds={[target().runId]}
              runTitle={target().title}
              isRateLimited={target().isRateLimited}
              onClose={() => props.onCloseSnooze()}
              onDone={(untilMs) => {
                const rid = target().runId;
                const label = target().title.slice(0, 36);
                props.onCloseSnooze();
                props.onMarkRunSnoozed(rid, untilMs);
                void props.onRefreshRunsAndUsage();
                if (props.zenFocusMode) {
                  props.onJumpToNextFlowThread(rid);
                }
                props.onShowToast(`Snoozed "${label}"`, {
                  undoLabel: "Wake",
                  onUndo: () => {
                    void api.wakeRun(rid).then(() => props.onRefreshRunsAndUsage());
                  },
                });
              }}
            />
          </Loading>
        )}
      </Show>

      {/* Instant Keyboard Shortcuts Cheatsheet (Alt+/) */}
      <Show when={props.shortcutsOpen}>
        <Loading fallback={null}>
          <CheatsheetModal
            keybinds={props.keybinds}
            onClose={() => props.onCloseShortcuts()}
            onCustomize={() => {
              props.onCloseShortcuts();
              props.onOpenSettings("keys");
            }}
          />
        </Loading>
      </Show>

      <Show when={props.projectCreatorOpen}>
        <Loading fallback={null}>
          <ProjectCreatorModal
            open={props.projectCreatorOpen}
            initialTab={props.projectCreatorTab}
            workspaces={props.workspaces}
            workspaceDirs={props.workspaceDirs}
            onClose={() => props.onCloseProjectCreator()}
            onOpenProject={(name, dir) => props.onCreateWorkspace(name, dir)}
            onSwitchWorkspace={(ws) => props.onGoToWorkspace(ws)}
            onOpenImport={() => props.onOpenImportModal("projects")}
          />
        </Loading>
      </Show>

      <Show when={props.importModalOpen}>
        <Loading fallback={null}>
          <ImportModal
            open={props.importModalOpen}
            initialSource={props.importModalSource}
            initialCategory={props.importModalCategory}
            workspaces={props.workspaces}
            workspaceDirs={props.workspaceDirs}
            activeWorkspace={props.activeWorkspace}
            defaultProvider={props.defaultProvider}
            onClose={() => props.onCloseImportModal()}
            onImportProjects={(projs) => props.onImportProjects(projs)}
            onThreadsImported={(runsInfo, openInStrip) =>
              props.onThreadsImported(runsInfo, openInStrip)
            }
            onOpenByExternalRef={(extRef) => props.onOpenByExternalRef(extRef)}
            onQuickOpenThread={(info) => props.onImportAndOpen(info)}
            onMcpsImported={(count) => {
              props.onShowToast(`Imported ${count} MCP server${count === 1 ? "" : "s"}`);
            }}
          />
        </Loading>
      </Show>

      <Show when={props.openThreadOpen}>
        <Loading fallback={null}>
          <OpenThreadModal
            open={props.openThreadOpen}
            initialQuery={props.openThreadQuery}
            initialTab={props.openThreadTab}
            runs={props.runs}
            workspaces={props.workspaces}
            workspaceDirs={props.workspaceDirs}
            activeWorkspace={props.activeWorkspace}
            openRunIds={props.activeWsOpenRunIds}
            onClose={() => props.onCloseOpenThread()}
            onOpenRun={(run) => props.onJumpToRun(run)}
            onStackRun={(run) => props.onStackRun(run)}
            onImportProjects={(projs) => props.onImportProjects(projs)}
            onImportAndOpen={(info) => props.onImportAndOpen(info)}
          />
        </Loading>
      </Show>

      <Show when={props.connectModalOpen}>
        <Loading fallback={null}>
          <ConnectModal
            open={props.connectModalOpen}
            onClose={() => props.onCloseConnect()}
            onToast={(msg) => props.onShowToast(msg)}
            activeRemoteId={props.activeRemoteId}
            onSwitchRemote={(hostId) => props.onSwitchRemote(hostId)}
            onRemotesChanged={() => props.onRemotesChanged()}
          />
        </Loading>
      </Show>

      <Show when={props.settingsOpen}>
        <Loading fallback={null}>
          <SettingsModal
            open={props.settingsOpen}
            initialTab={props.settingsTab}
            providers={props.providers}
            defaultProvider={props.defaultProvider}
            workspaces={props.workspaces}
            workspaceDirs={props.workspaceDirs}
            keybinds={props.keybinds}
            appearance={props.appearance}
            notifyEnabled={props.notifyEnabled}
            onOpenImport={(cat) => props.onOpenImportModal(cat)}
            onOpenThemeEditor={() => {
              props.onCloseSettings();
              props.onOpenThemeEditor();
            }}
            onOpenUsageDashboard={() => {
              props.onCloseSettings();
              props.onOpenUsageDashboard();
            }}
            onOpenWelcome={() => {
              props.onCloseSettings();
              props.onOpenWelcome();
            }}
            onToast={(msg) => props.onShowToast(msg)}
            onRefreshRuns={() => void props.onRefreshRunsAndUsage()}
            onUpdateAppearance={(patch) => props.onUpdateAppearance(patch)}
            onToggleNotify={(enabled) => props.onToggleNotify(enabled)}
            onClose={() => props.onCloseSettings()}
            onSetWorkspaceDir={(ws, dir) => props.onSetWorkspaceDir(ws, dir)}
            onCreateWorkspace={(name, dir) => props.onCreateWorkspace(name, dir)}
            onRemoveWorkspace={(ws) => props.onRemoveWorkspace(ws)}
            onMoveWorkspaceOrder={(ws, delta) => props.onMoveWorkspaceOrder(ws, delta)}
            onUpdateKeybind={(action, chord) => props.onUpdateKeybind(action, chord)}
            onResetKeybinds={() => props.onResetKeybinds()}
            onConfigReloaded={(defProv, provs) => props.onConfigReloaded(defProv, provs)}
            onWorkflowsChanged={() => props.onWorkflowsChanged()}
            onRunWorkflow={(wfName) => props.onSpawnDraft(wfName)}
            onOpenSshTerminal={(target, remotePath) =>
              props.onSpawnTerminal(
                props.activeWorkspace,
                remotePath || props.workspaceDirOf(props.activeWorkspace),
                target,
              )
            }
            onRunTerminalCommand={(cmd) =>
              props.onSpawnTerminal(
                props.activeWorkspace,
                props.workspaceDirOf(props.activeWorkspace),
                "",
                cmd,
              )
            }
            onLaunchWorkspacePreset={(ws, preset) => props.onLaunchWorkspacePreset(ws, preset)}
            onApplyWidthToOpenChats={(w) => {
              props.onApplyWidthToOpenChats(w);
              props.onShowToast(
                `Resized open chats to ${ALL_WIDTH_PRESETS.find((x) => x.id === w)?.pct ?? w}`,
              );
            }}
            onApplyWidthToOpenTools={(w) => {
              props.onApplyWidthToOpenTools(w);
              props.onShowToast(
                `Resized open tools to ${ALL_WIDTH_PRESETS.find((x) => x.id === w)?.pct ?? w}`,
              );
            }}
            onSettingsChanged={(s) => props.onSettingsChanged(s)}
          />
        </Loading>
      </Show>

      <Show when={props.broadcastOpen}>
        <Loading fallback={null}>
          <BroadcastModal
            open={props.broadcastOpen}
            activeWorkspace={props.activeWorkspace}
            targets={props.broadcastTargets}
            onClose={() => props.onCloseBroadcast()}
            onDispatch={(targets, body) => props.onDispatchBroadcast(targets, body)}
          />
        </Loading>
      </Show>

      {/* Image Lightbox Modal */}
      <Show when={props.lightboxImage}>
        {(img) => (
          <Loading fallback={null}>
            <ImageLightboxModal
              url={img().url}
              name={img().name}
              onClose={() => props.onSetLightboxImage(null)}
              onOpenInPane={(url, name) => props.onSpawnImageColumn(url, name)}
              onError={(msg) => props.onShowError(msg)}
            />
          </Loading>
        )}
      </Show>

      {/* Usage & Rate-Limits Dashboard */}
      <Show when={props.usageDashOpen}>
        <Loading fallback={null}>
          <UsageDashboardModal
            open={props.usageDashOpen}
            onClose={() => props.onCloseUsageDashboard()}
            providers={props.providers}
            onToast={(msg) => props.onShowToast(msg)}
          />
        </Loading>
      </Show>

      {/* Cross-Project Pull Requests Inbox */}
      <Show when={props.prInboxOpen}>
        <Loading fallback={null}>
          <PullRequestsModal
            open={props.prInboxOpen}
            workspaces={props.workspaces}
            workspaceDirs={props.workspaceDirs}
            activeWorkspace={props.activeWorkspace}
            onClose={() => props.onClosePrInbox()}
            onOpenPr={(prNum, dir) => {
              props.onClosePrInbox();
              props.onSpawnDiff(props.activeWorkspace, dir);
              props.onShowToast(`Opened PR #${prNum}`);
            }}
            onCheckoutPr={(prNum, dir) => {
              props.onClosePrInbox();
              void api.gitCheckoutPr(dir, String(prNum), true).then((res) => {
                if (res.ok && res.path) {
                  props.onSpawnDraft(
                    "quick",
                    props.activeWorkspace,
                    `Review and work on PR #${prNum} checked out at ${res.path}`,
                    res.path,
                  );
                  props.onShowToast(`Checked out PR #${prNum} into worktree`);
                } else {
                  props.onShowError(res.error || "Checkout failed");
                }
              });
            }}
            onSendPrompt={(prompt) => {
              props.onClosePrInbox();
              props.onSpawnDraft("quick", props.activeWorkspace, prompt);
            }}
          />
        </Loading>
      </Show>

      {/* Full Issues Browser & Detail Panel */}
      <Show when={props.issuesOpen}>
        <Loading fallback={null}>
          <IssuesModal
            open={props.issuesOpen}
            dir={props.issuesDir}
            activeRunId={(() => {
              const c = props.focusedCol;
              const pid = c ? c.runIds[c.activePane] ?? c.runIds[0] : "";
              return pid && !isVirtualPaneId(pid) ? pid : undefined;
            })()}
            onClose={() => props.onCloseIssues()}
            onStartThreadWithIssue={(prompt) => {
              props.onCloseIssues();
              props.onSpawnDraft("quick", props.activeWorkspace, prompt);
            }}
          />
        </Loading>
      </Show>

      {/* Visual Theme Studio & Typography */}
      <Show when={props.themeEditorOpen}>
        <Loading fallback={null}>
          <ThemeEditorModal
            open={props.themeEditorOpen}
            onClose={() => props.onCloseThemeEditor()}
            prefs={props.appearance}
            onUpdatePrefs={(patch) => props.onUpdateAppearance(patch)}
            onToast={(msg) => props.onShowToast(msg)}
          />
        </Loading>
      </Show>

      {/* Guest Thread Share Modal */}
      <Show when={props.guestShareTarget}>
        {(target) => (
          <Loading fallback={null}>
            <GuestShareModal
              open={true}
              runId={target().runId}
              runTitle={target().title}
              onClose={() => props.onSetGuestShareTarget(null)}
              onToast={(msg) => props.onShowToast(msg)}
            />
          </Loading>
        )}
      </Show>

      {/* First-Run Onboarding / Welcome Wizard */}
      <Show when={props.welcomeOpen}>
        <Loading fallback={null}>
          <WelcomeWizard
            open={props.welcomeOpen}
            onClose={() => props.onCloseWelcome()}
            onAddProject={(name, dir) => props.onCreateWorkspace(name, dir)}
            onOpenImport={() => {
              props.onCloseWelcome();
              props.onOpenImportModal();
            }}
            prefs={props.appearance}
            onUpdatePrefs={(patch) => props.onUpdateAppearance(patch)}
            onToast={(msg) => props.onShowToast(msg)}
          />
        </Loading>
      </Show>

      {/* Recent Threads MRU Switcher Overlay */}
      <Show when={props.recentOverlayOpen}>
        <Loading fallback={null}>
          <RecentThreadsOverlay
            open={props.recentOverlayOpen}
            runs={props.runs}
            recentIds={props.recentRunIds}
            selectedIdx={props.recentSelectedIdx}
            liveStatusById={props.liveStatusById}
            onSelect={(r) => {
              props.onCloseRecentOverlay();
              props.onJumpToRun(r);
            }}
            onClose={() => props.onCloseRecentOverlay()}
          />
        </Loading>
      </Show>

      {/* Mobile Device Hub Modal */}
      <Show when={props.deviceHubOpen}>
        <div class="parity-modal-backdrop" onClick={() => props.onCloseDevices()}>
          <div
            ref={(el) => {
              const cleanup = attachModalFocusTrap(el);
              onCleanup(cleanup);
            }}
            class="parity-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile Device Hub"
            onClick={(e) => e.stopPropagation()}
            style="height: 82vh;"
          >
            <Loading fallback={<div class="parity-modal-body">Loading Device Hub…</div>}>
              <DevicePane
                hidden={!props.deviceHubOpen}
                onClose={() => props.onCloseDevices()}
                onSendPrompt={(prompt) => {
                  props.onCloseDevices();
                  props.onSpawnDraft("quick", props.activeWorkspace, prompt);
                }}
              />
            </Loading>
          </div>
        </div>
      </Show>

      {/* Floating Preview Mini-Player (PiP over chat) */}
      <Show
        when={(() => {
          const u = props.floatingPreviewUrl;
          return u && isSafeFloatingPreviewUrl(u) ? u : null;
        })()}
      >
        {(url) => (
          <div class="floating-mini-player">
            <div class="floating-mini-head">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">
                {url()}
              </span>
              <button
                type="button"
                class="mini-btn"
                onClick={() => {
                  const u = url();
                  if (isSafeFloatingPreviewUrl(u)) {
                    window.open(u, "_blank", "width=1024,height=760,noopener,noreferrer");
                  }
                }}
                title="Pop into separate window"
                aria-label="Pop preview into separate window"
              >
                ↗
              </button>
              <button
                type="button"
                class="mini-btn"
                onClick={() => props.onCloseFloatingPreview()}
                title="Close mini-player"
                aria-label="Close floating preview"
              >
                ×
              </button>
            </div>
            <iframe
              src={isSafeFloatingPreviewUrl(url()) ? url() : "about:blank"}
              referrerpolicy="no-referrer"
              sandbox="allow-scripts allow-forms allow-popups"
              style="flex:1;border:0;width:100%;background:#fff;"
            />
          </div>
        )}
      </Show>

      {/* Global Floating Read-Aloud TTS Bar */}
      <ReadAloudBar />

      {/* Graceful Reconnect Banner + Queued Prompt Auto-Retry */}
      <ReconnectBanner
        visible={props.reconnectVisible}
        queuedCount={props.reconnectQueuedCount}
        onRetryNow={() => props.onReconnectRetryNow()}
      />

      {/* Floating Right-Click Context Menu */}
      <ContextMenu menu={props.ctxMenu} onClose={() => props.onCloseCtxMenu()} />

      {/* Floating Pointer-Drag Ghost Pill (works identically on Wayland/WebKitGTK & browsers) */}
      <Show when={props.pointerDrag}>
        {(dg) => (
          <div
            class={`ptr-drag-ghost ${dg().targetLabel ? "has-target" : ""}`}
            style={`transform: translate3d(${Math.round(dg().x + 14)}px, ${Math.round(dg().y - 18)}px, 0);`}
            aria-hidden="true"
          >
            <span class="ptr-drag-grip">⋮⋮</span>
            <span class="ptr-drag-title">{dg().label}</span>
            <Show when={dg().targetLabel}>
              <span class="ptr-drag-target">{dg().targetLabel}</span>
            </Show>
          </div>
        )}
      </Show>

      {/* Glass Toast with Optional Undo / Click-to-Navigate Action */}
      <Show when={props.toastState}>
        {(t) => (
          <div
            class={`toast glass-toast ${t().onClick ? "clickable" : ""}`}
            role={t().onClick ? "button" : undefined}
            tabindex={t().onClick ? 0 : undefined}
            onClick={() => {
              const fn = t().onClick;
              if (!fn) return;
              props.onDismissToast();
              fn();
            }}
            onKeyDown={(e) => {
              if (!t().onClick) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                const fn = t().onClick;
                props.onDismissToast();
                fn?.();
              }
            }}
          >
            <span>{t().text}</span>
            <Show when={t().onClick && t().actionLabel}>
              <span class="toast-undo-btn">{t().actionLabel}</span>
            </Show>
            <Show when={t().onUndo}>
              <button
                type="button"
                class="toast-undo-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  const fn = t().onUndo;
                  props.onDismissToast();
                  fn?.();
                }}
              >
                {t().undoLabel || "Undo"}
              </button>
            </Show>
          </div>
        )}
      </Show>
    </>
  );
}
