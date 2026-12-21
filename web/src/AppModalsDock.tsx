import { Loading, Show, lazy, onCleanup } from "solid-js";
import { api, getApiTarget } from "./api";
import { useAppContext } from "./AppContext";
import { ContextMenu } from "./ContextMenu";
import { attachModalFocusTrap } from "./modalFocus";
import { ReconnectBanner } from "./ReconnectBanner";
import type { SettingsTabId } from "./SettingsModal";
import { isVirtualPaneId } from "./stripState";
import { ALL_WIDTH_PRESETS } from "./themes";
import { ReadAloudBar } from "./VoiceInput";

export type { PointerDragGhost, QuickSnoozeTarget, ToastState } from "./AppContext";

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

export function AppModalsDock() {
  const app = useAppContext();

  const focusedPid = () => {
    const c = app.focusedCol();
    return c ? c.runIds[c.activePane] ?? c.runIds[0] : "";
  };

  const openSettings = (tab: SettingsTabId) => {
    app.setSettingsTab(tab);
    app.setSettingsOpen(true);
  };

  const closeSettings = () => {
    app.setSettingsOpen(false);
    app.refreshBudgetStatus();
  };

  return (
    <>
      {/* Quick Spin-Up Bar (Alt+X) — pick any row and fire off a chat without leaving your spot */}
      <Show when={app.quickLaunchOpen()}>
        <Loading fallback={null}>
          <QuickLaunchModal
            workspaces={app.workspaces()}
            activeWorkspace={app.activeWorkspace()}
            quickLaunchWs={app.quickLaunchWs()}
            quickLaunchDir={app.workspaceDirOf(app.quickLaunchWs()) || "."}
            quickLaunchPrompt={app.quickLaunchPrompt()}
            quickLaunchTags={app.quickLaunchTags()}
            quickLaunchProvider={app.quickLaunchProvider()}
            quickLaunchModel={app.quickLaunchModel()}
            quickLaunchMode={app.quickLaunchMode()}
            quickLaunchEffort={app.quickLaunchEffort()}
            quickLaunchWorktree={app.quickLaunchWorktree()}
            quickLaunchBackground={app.quickLaunchBackground()}
            quickLaunchSending={app.quickLaunchSending()}
            quickCompareMode={app.quickCompareMode()}
            quickCompareKeys={app.quickCompareKeys()}
            quickRaceWorktree={app.quickRaceWorktree()}
            quickRaceAutoVerify={app.quickRaceAutoVerify()}
            comparePresets={app.comparePresets()}
            providers={app.pickerProviders()}
            defaultProvider={app.defaultProvider()}
            defaultMode={app.defaultModeSetting()}
            defaultEffort={app.defaultEffortSetting()}
            onClose={() => app.setQuickLaunchOpen(false)}
            onSelectWs={(ws) => app.selectQuickLaunchWs(ws)}
            onSetCompareMode={(next) => app.setQuickCompareMode(next)}
            onSetCompareKeys={(keys) => app.setQuickCompareKeys(keys)}
            onToggleComparePreset={(key) => app.toggleComparePreset(key)}
            onToggleRaceWorktree={() => app.setQuickRaceWorktree((v) => !v)}
            onToggleRaceAutoVerify={() => app.setQuickRaceAutoVerify((v) => !v)}
            onPromptChange={(val) => app.setQuickLaunchPrompt(val)}
            onTagsChange={(nextTags) => app.setQuickLaunchTags(nextTags)}
            onPreviewImage={(url, name) => app.setLightboxImage({ url, name })}
            onBuiltinCommand={(cmd, arg) =>
              app.executeSlashCommand(cmd, arg, undefined, app.quickLaunchWs())
            }
            onProviderModelChange={(prov, mod) => {
              app.setQuickLaunchProvider(prov);
              app.setQuickLaunchModel(mod);
            }}
            onEffortModeChange={(m, ef) => {
              app.setQuickLaunchMode(m);
              app.setQuickLaunchEffort(ef);
            }}
            onToggleWorktree={() =>
              app.setQuickLaunchWorktree((v) => {
                const next = !v;
                app.rememberWsModelPref(app.quickLaunchWs(), { defaultWorktree: next });
                return next;
              })
            }
            onToggleBackground={() => app.setQuickLaunchBackground((v) => !v)}
            onSubmit={(keepOpen) => void app.submitQuickLaunch(keepOpen)}
          />
        </Loading>
      </Show>

      <Show when={app.modalOpen()}>
        <Loading fallback={null}>
          <CommandPalette
            open={app.modalOpen()}
            mode={app.modalMode()}
            runs={app.runs()}
            workflows={app.workflows()}
            workspaces={app.visibleWorkspaces()}
            keybinds={app.keybinds()}
            onClose={() => app.setModalOpen(false)}
            onSelectRun={(r) => app.jumpToRun(r)}
            onGoHome={() => app.goHome()}
            homeFeedScope={app.homeFeedScope()}
            onToggleHomeFeedScope={() => app.toggleHomeFeedScope()}
            onToggleCollapse={() => {
              const c = app.focusedCol();
              if (c) app.toggleCollapseColumn(c.id);
            }}
            onMinimizeToDock={() => {
              const pid = focusedPid();
              if (pid) app.minimizeThreadToDock(pid);
            }}
            onQuickLaunch={() => app.openQuickLaunch(app.activeWorkspace())}
            onOpenProjectCreator={() => app.openProjectCreator("open")}
            onOpenImport={() => app.openImportModal()}
            onOpenThreadPicker={(q, tab) => app.triggerOpenThread(q ?? "", tab ?? "all")}
            onOpenConnect={() => app.setConnectModalOpen(true)}
            onReopenClosed={() => app.reopenLastClosed()}
            onShowShortcuts={() => app.setShortcutsOpen(true)}
            onJumpAttention={() => app.jumpToNextAttention()}
            onApproveFocused={() => void app.approveFocusedGate(false)}
            onApproveAndNext={() => void app.approveFocusedGate(true)}
            onNavBack={() => app.navigateHistory(-1)}
            onNavForward={() => app.navigateHistory(1)}
            onToggleMuteFocused={() => {
              const pid = focusedPid();
              if (pid && !isVirtualPaneId(pid)) app.toggleMuteRun(pid);
              else app.showToast("Focus a thread to mute/unmute notifications.");
            }}
            onCopyFocusedLink={() => {
              const pid = focusedPid();
              if (!pid || isVirtualPaneId(pid)) {
                app.showToast("Focus a thread to copy its link.");
                return;
              }
              const url = `${window.location.origin}/?run=${encodeURIComponent(pid)}`;
              void navigator.clipboard?.writeText(url).catch(() => {});
              app.showToast("Copied thread deep-link");
            }}
            onResetColumnWidth={() => {
              const c = app.focusedCol();
              if (c) {
                app.resetColumnWidth(c.id, app.activeWorkspace());
                app.showToast("Reset column to preset width");
              }
            }}
            onTuckOtherColumns={() => {
              const c = app.focusedCol();
              if (c) app.closeOtherColumnsInWorkspace(c.id, app.activeWorkspace());
            }}
            onOpenBroadcast={() => app.setBroadcastOpen(true)}
            onOpenSchedules={() => openSettings("schedules")}
            onOpenUsageDashboard={() => app.setUsageDashOpen(true)}
            onOpenPrInbox={() => app.setPrInboxOpen(true)}
            onOpenIssues={() => app.setIssuesOpen(true)}
            onOpenDevices={() => app.setDeviceHubOpen(true)}
            onOpenThemeEditor={() => app.setThemeEditorOpen(true)}
            onOpenDiagnostics={() => openSettings("diagnostics" as SettingsTabId)}
            onOpenSecrets={() => openSettings("secrets" as SettingsTabId)}
            onOpenArchiveVault={() => openSettings("vault" as SettingsTabId)}
            onOpenGuestShare={() => {
              const pid = focusedPid();
              if (pid && !isVirtualPaneId(pid)) {
                const r = app.runsById().get(pid);
                app.setGuestShareTarget({ runId: pid, title: r?.title || r?.prompt || pid });
              } else {
                app.showToast("Focus a thread to share it with a guest.");
              }
            }}
            onCloneRepo={() => app.openProjectCreator("clone")}
            onOpenRecentSwitcher={() => {
              app.setRecentSelectedIdx(0);
              app.setRecentOverlayOpen(true);
            }}
            onOpenWelcome={() => app.setWelcomeOpen(true)}
            onSpawnDraft={(wf, prefill) => {
              app.setZenFocusMode(false);
              app.spawnDraftColumn(wf ?? "quick", app.activeWorkspace(), prefill ?? "");
            }}
            onSpawnSideChat={() => app.spawnSideChatForRun()}
            onSpawnTerminal={() => void app.spawnTerminalColumn()}
            onToggleTerminalDrawer={() => app.toggleFocusedThreadTerminal()}
            onSpawnFiles={() => app.spawnFilesColumn()}
            onSpawnDiff={() => app.spawnDiffColumn()}
            onSpawnPreview={() => app.spawnPreviewColumn()}
            onOpenSettings={() => openSettings("general")}
            onSwitchWorkspace={(ws) => app.switchWorkspacePalette(ws)}
            onToggleOverview={() => {
              app.setZenFocusMode(false);
              app.setOverviewMode((v) => !v);
            }}
            onToggleRail={() => app.toggleVtabsPinned()}
            onToggleActiveFilter={() => app.toggleActiveFilter()}
            onToggleThreadInfo={() => app.toggleThreadInfoForRun()}
            onCycleWidth={() => {
              const id = app.focusedColId();
              if (id) app.cycleColumnWidth(id);
            }}
            onOpenLab={() => {
              app.setModalMode("lab");
              app.setModalOpen(true);
            }}
            onSettleAll={() => void app.settleAllAction(app.activeWorkspace())}
            onSnoozeFocused={() => app.snoozeFocusedThread()}
          />
        </Loading>
      </Show>

      {/* Global 1-Key Snooze Modal (Alt+Z) */}
      <Show when={app.quickSnoozeTarget()}>
        {(target) => (
          <Loading fallback={null}>
            <SnoozeModal
              open={true}
              runIds={[target().runId]}
              runTitle={target().title}
              isRateLimited={target().isRateLimited}
              onClose={() => app.setQuickSnoozeTarget(null)}
              onDone={(untilMs) => {
                const rid = target().runId;
                const label = target().title.slice(0, 36);
                app.setQuickSnoozeTarget(null);
                app.setRuns((prev) =>
                  prev.map((r) =>
                    r.id === rid ? { ...r, snoozed_until: untilMs, woke_from_snooze: false } : r,
                  ),
                );
                void app.refreshRunsAndUsage();
                if (app.zenFocusMode()) {
                  app.jumpToNextFlowThread(rid);
                }
                app.showToast(`Snoozed "${label}"`, {
                  undoLabel: "Wake",
                  onUndo: () => {
                    void api.wakeRun(rid).then(() => app.refreshRunsAndUsage());
                  },
                });
              }}
            />
          </Loading>
        )}
      </Show>

      {/* Instant Keyboard Shortcuts Cheatsheet (Alt+/) */}
      <Show when={app.shortcutsOpen()}>
        <Loading fallback={null}>
          <CheatsheetModal
            keybinds={app.keybinds()}
            onClose={() => app.setShortcutsOpen(false)}
            onCustomize={() => {
              app.setShortcutsOpen(false);
              openSettings("keys");
            }}
          />
        </Loading>
      </Show>

      <Show when={app.projectCreatorOpen()}>
        <Loading fallback={null}>
          <ProjectCreatorModal
            open={app.projectCreatorOpen()}
            initialTab={app.projectCreatorTab()}
            workspaces={app.workspaces()}
            workspaceDirs={app.workspaceDirs()}
            onClose={() => app.setProjectCreatorOpen(false)}
            onOpenProject={(name, dir) => app.createAndSwitchWorkspace(name, dir)}
            onSwitchWorkspace={(ws) => app.goToWorkspace(ws)}
            onOpenImport={() => app.openImportModal("projects")}
          />
        </Loading>
      </Show>

      <Show when={app.importModalOpen()}>
        <Loading fallback={null}>
          <ImportModal
            open={app.importModalOpen()}
            initialSource={app.importModalSource()}
            initialCategory={app.importModalCategory()}
            workspaces={app.workspaces()}
            workspaceDirs={app.workspaceDirs()}
            activeWorkspace={app.activeWorkspace()}
            defaultProvider={app.defaultProvider()}
            onClose={() => app.setImportModalOpen(false)}
            onImportProjects={(projs) => app.handleImportProjects(projs)}
            onThreadsImported={(runsInfo, openInStrip) =>
              app.handleThreadsImported(runsInfo, openInStrip)
            }
            onOpenByExternalRef={(extRef) => app.openRunByExternalRef(extRef)}
            onQuickOpenThread={(info) => app.handleImportAndOpen(info)}
            onMcpsImported={(count) => {
              app.showToast(`Imported ${count} MCP server${count === 1 ? "" : "s"}`);
            }}
          />
        </Loading>
      </Show>

      <Show when={app.openThreadOpen()}>
        <Loading fallback={null}>
          <OpenThreadModal
            open={app.openThreadOpen()}
            initialQuery={app.openThreadQuery()}
            initialTab={app.openThreadTab()}
            runs={app.runs()}
            workspaces={app.workspaces()}
            workspaceDirs={app.workspaceDirs()}
            activeWorkspace={app.activeWorkspace()}
            openRunIds={app.activeWsOpenRunIds()}
            onClose={() => app.setOpenThreadOpen(false)}
            onOpenRun={(run) => app.jumpToRun(run)}
            onStackRun={(run) => app.openRunStackedBelow(run)}
            onImportProjects={(projs) => app.handleImportProjects(projs)}
            onImportAndOpen={(info) => app.handleImportAndOpen(info)}
          />
        </Loading>
      </Show>

      <Show when={app.connectModalOpen()}>
        <Loading fallback={null}>
          <ConnectModal
            open={app.connectModalOpen()}
            onClose={() => app.setConnectModalOpen(false)}
            onToast={(msg) => app.showToast(msg)}
            activeRemoteId={app.activeRemoteId()}
            onSwitchRemote={(hostId) => void app.switchActiveMachine(hostId)}
            onRemotesChanged={() => app.refreshLinkedRemotes()}
          />
        </Loading>
      </Show>

      <Show when={app.settingsOpen()}>
        <Loading fallback={null}>
          <SettingsModal
            open={app.settingsOpen()}
            initialTab={app.settingsTab()}
            providers={app.providers()}
            defaultProvider={app.defaultProvider()}
            workspaces={app.workspaces()}
            workspaceDirs={app.workspaceDirs()}
            keybinds={app.keybinds()}
            appearance={app.appearance()}
            notifyEnabled={app.notifyEnabled()}
            onOpenImport={(cat) => app.openImportModal(cat)}
            onOpenThemeEditor={() => {
              closeSettings();
              app.setThemeEditorOpen(true);
            }}
            onOpenUsageDashboard={() => {
              closeSettings();
              app.setUsageDashOpen(true);
            }}
            onOpenWelcome={() => {
              closeSettings();
              app.setWelcomeOpen(true);
            }}
            onToast={(msg) => app.showToast(msg)}
            onRefreshRuns={() => void app.refreshRunsAndUsage()}
            onUpdateAppearance={(patch) => app.updateAppearance(patch)}
            onToggleNotify={(enabled) => app.toggleNotify(enabled)}
            onClose={closeSettings}
            onSetWorkspaceDir={(ws, dir) => app.setWorkspaceDirs((prev) => ({ ...prev, [ws]: dir }))}
            onCreateWorkspace={(name, dir) => app.createAndSwitchWorkspace(name, dir)}
            onRemoveWorkspace={(ws) => app.removeWorkspace(ws)}
            onMoveWorkspaceOrder={(ws, delta) => app.moveWorkspaceOrder(ws, delta)}
            onUpdateKeybind={(action, chord) => app.updateKeybind(action, chord)}
            onResetKeybinds={() => app.resetKeybinds()}
            onConfigReloaded={(defProv, provs) => {
              app.setDefaultProvider(defProv);
              app.setProviders(provs);
            }}
            onWorkflowsChanged={() => {
              void api
                .workflows()
                .then((wfs) => app.setWorkflows(wfs))
                .catch(() => {});
            }}
            onRunWorkflow={(wfName) => app.spawnDraftColumn(wfName)}
            onOpenSshTerminal={(target, remotePath) =>
              void app.spawnTerminalColumn(
                app.activeWorkspace(),
                remotePath || app.workspaceDirOf(app.activeWorkspace()),
                target,
              )
            }
            onRunTerminalCommand={(cmd) =>
              void app.spawnTerminalColumn(
                app.activeWorkspace(),
                app.workspaceDirOf(app.activeWorkspace()),
                "",
                cmd,
              )
            }
            onLaunchWorkspacePreset={(ws, preset) => app.launchWorkspacePreset(ws, preset)}
            onApplyWidthToOpenChats={(w) => {
              app.applyWidthToOpenChats(w);
              app.showToast(
                `Resized open chats to ${ALL_WIDTH_PRESETS.find((x) => x.id === w)?.pct ?? w}`,
              );
            }}
            onApplyWidthToOpenTools={(w) => {
              app.applyWidthToOpenTools(w);
              app.showToast(
                `Resized open tools to ${ALL_WIDTH_PRESETS.find((x) => x.id === w)?.pct ?? w}`,
              );
            }}
            onSettingsChanged={(s) => app.applySettingsChanged(s)}
          />
        </Loading>
      </Show>

      <Show when={app.broadcastOpen()}>
        <Loading fallback={null}>
          <BroadcastModal
            open={app.broadcastOpen()}
            activeWorkspace={app.activeWorkspace()}
            targets={app.getBroadcastTargets()}
            onClose={() => app.setBroadcastOpen(false)}
            onDispatch={(targets, body) => app.dispatchBroadcast(targets, body)}
          />
        </Loading>
      </Show>

      {/* Image Lightbox Modal */}
      <Show when={app.lightboxImage()}>
        {(img) => (
          <Loading fallback={null}>
            <ImageLightboxModal
              url={img().url}
              name={img().name}
              onClose={() => app.setLightboxImage(null)}
              onOpenInPane={(url, name) => app.spawnImageColumn(url, name)}
              onError={(msg) => app.showError(msg)}
            />
          </Loading>
        )}
      </Show>

      {/* Usage & Rate-Limits Dashboard */}
      <Show when={app.usageDashOpen()}>
        <Loading fallback={null}>
          <UsageDashboardModal
            open={app.usageDashOpen()}
            onClose={() => app.setUsageDashOpen(false)}
            providers={app.providers()}
            onToast={(msg) => app.showToast(msg)}
          />
        </Loading>
      </Show>

      {/* Cross-Project Pull Requests Inbox */}
      <Show when={app.prInboxOpen()}>
        <Loading fallback={null}>
          <PullRequestsModal
            open={app.prInboxOpen()}
            workspaces={app.workspaces()}
            workspaceDirs={app.workspaceDirs()}
            activeWorkspace={app.activeWorkspace()}
            onClose={() => app.setPrInboxOpen(false)}
            onOpenPr={(prNum, dir) => {
              app.setPrInboxOpen(false);
              app.spawnDiffColumn(app.activeWorkspace(), dir);
              app.showToast(`Opened PR #${prNum}`);
            }}
            onCheckoutPr={(prNum, dir) => {
              app.setPrInboxOpen(false);
              void api.gitCheckoutPr(dir, String(prNum), true).then((res) => {
                if (res.ok && res.path) {
                  app.spawnDraftColumn(
                    "quick",
                    app.activeWorkspace(),
                    `Review and work on PR #${prNum} checked out at ${res.path}`,
                    res.path,
                  );
                  app.showToast(`Checked out PR #${prNum} into worktree`);
                } else {
                  app.showError(res.error || "Checkout failed");
                }
              });
            }}
            onSendPrompt={(prompt) => {
              app.setPrInboxOpen(false);
              app.spawnDraftColumn("quick", app.activeWorkspace(), prompt);
            }}
          />
        </Loading>
      </Show>

      {/* Full Issues Browser & Detail Panel */}
      <Show when={app.issuesOpen()}>
        <Loading fallback={null}>
          <IssuesModal
            open={app.issuesOpen()}
            dir={app.workspaceDirOf(app.activeWorkspace())}
            activeRunId={(() => {
              const pid = focusedPid();
              return pid && !isVirtualPaneId(pid) ? pid : undefined;
            })()}
            onClose={() => app.setIssuesOpen(false)}
            onStartThreadWithIssue={(prompt) => {
              app.setIssuesOpen(false);
              app.spawnDraftColumn("quick", app.activeWorkspace(), prompt);
            }}
          />
        </Loading>
      </Show>

      {/* Visual Theme Studio & Typography */}
      <Show when={app.themeEditorOpen()}>
        <Loading fallback={null}>
          <ThemeEditorModal
            open={app.themeEditorOpen()}
            onClose={() => app.setThemeEditorOpen(false)}
            prefs={app.appearance()}
            onUpdatePrefs={(patch) => app.updateAppearance(patch)}
            onToast={(msg) => app.showToast(msg)}
          />
        </Loading>
      </Show>

      {/* Guest Thread Share Modal */}
      <Show when={app.guestShareTarget()}>
        {(target) => (
          <Loading fallback={null}>
            <GuestShareModal
              open={true}
              runId={target().runId}
              runTitle={target().title}
              onClose={() => app.setGuestShareTarget(null)}
              onToast={(msg) => app.showToast(msg)}
            />
          </Loading>
        )}
      </Show>

      {/* First-Run Onboarding / Welcome Wizard */}
      <Show when={app.welcomeOpen()}>
        <Loading fallback={null}>
          <WelcomeWizard
            open={app.welcomeOpen()}
            onClose={() => app.setWelcomeOpen(false)}
            onAddProject={(name, dir) => app.createAndSwitchWorkspace(name, dir)}
            onOpenImport={() => {
              app.setWelcomeOpen(false);
              app.openImportModal();
            }}
            prefs={app.appearance()}
            onUpdatePrefs={(patch) => app.updateAppearance(patch)}
            onToast={(msg) => app.showToast(msg)}
          />
        </Loading>
      </Show>

      {/* Recent Threads MRU Switcher Overlay */}
      <Show when={app.recentOverlayOpen()}>
        <Loading fallback={null}>
          <RecentThreadsOverlay
            open={app.recentOverlayOpen()}
            runs={app.runs()}
            recentIds={app.recentRunIds()}
            selectedIdx={app.recentSelectedIdx()}
            liveStatusById={app.liveStatusById()}
            onSelect={(r) => {
              app.setRecentOverlayOpen(false);
              app.jumpToRun(r);
            }}
            onClose={() => app.setRecentOverlayOpen(false)}
          />
        </Loading>
      </Show>

      {/* Mobile Device Hub Modal */}
      <Show when={app.deviceHubOpen()}>
        <div class="parity-modal-backdrop" onClick={() => app.setDeviceHubOpen(false)}>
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
                hidden={!app.deviceHubOpen()}
                onClose={() => app.setDeviceHubOpen(false)}
                onSendPrompt={(prompt) => {
                  app.setDeviceHubOpen(false);
                  app.spawnDraftColumn("quick", app.activeWorkspace(), prompt);
                }}
              />
            </Loading>
          </div>
        </div>
      </Show>

      {/* Floating Preview Mini-Player (PiP over chat) */}
      <Show
        when={(() => {
          const u = app.floatingPreviewUrl();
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
                onClick={() => app.setFloatingPreviewUrl(null)}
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
        visible={app.reconnectVisible()}
        queuedCount={app.reconnectQueuedCount()}
        onRetryNow={() => app.retryReconnect()}
      />

      {/* Floating Right-Click Context Menu */}
      <ContextMenu menu={app.ctxMenu()} onClose={() => app.setCtxMenu(null)} />

      {/* Floating Pointer-Drag Ghost Pill (works identically on Wayland/WebKitGTK & browsers) */}
      <Show when={app.pointerDrag()}>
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
      <Show when={app.toastState()}>
        {(t) => (
          <div
            class={`toast glass-toast ${t().onClick ? "clickable" : ""}`}
            role={t().onClick ? "button" : undefined}
            tabindex={t().onClick ? 0 : undefined}
            onClick={() => {
              const fn = t().onClick;
              if (!fn) return;
              app.setToastState(null);
              fn();
            }}
            onKeyDown={(e) => {
              if (!t().onClick) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                const fn = t().onClick;
                app.setToastState(null);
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
                  app.setToastState(null);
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
