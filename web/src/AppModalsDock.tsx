import { For, Loading, Show, createSignal, lazy } from "solid-js";
import { api } from "./api";
import { useAppContext } from "./AppContext";
import { ContextMenu } from "./ContextMenu";
import { ReconnectBanner } from "./ReconnectBanner";
import type { SettingsTabId } from "./SettingsModal";
import { isVirtualPaneId } from "./stripState";
import { ALL_WIDTH_PRESETS } from "./themes";
import { copyTextToClipboard } from "./UserMessageBubble";
import { ReadAloudBar } from "./VoiceInput";

export type { ErrorNotice, ErrorNoticeOptions, PointerDragGhost, QuickSnoozeTarget, ToastState } from "./AppContext";

// Lazy-loaded heavy modals to keep initial JS parse/eval minimal
const CommandPalette = lazy(() => import("./CommandPalette"), { export: "CommandPalette" });
const SnoozeModal = lazy(() => import("./SnoozeModal"), { export: "SnoozeModal" });
const ConnectModal = lazy(() => import("./ConnectModal"), { export: "ConnectModal" });
const ImportModal = lazy(() => import("./ImportModal"), { export: "ImportModal" });
const ProjectCreatorModal = lazy(() => import("./ProjectCreatorModal"), { export: "ProjectCreatorModal" });
const SettingsModal = lazy(() => import("./SettingsModal"), { export: "SettingsModal" });
const UsageDashboardModal = lazy(() => import("./UsageDashboardModal"), { export: "UsageDashboardModal" });
const PullRequestsModal = lazy(() => import("./PullRequestsModal"), { export: "PullRequestsModal" });
const IssuesModal = lazy(() => import("./IssuesModal"), { export: "IssuesModal" });
const ThemeEditorModal = lazy(() => import("./ThemeEditorModal"), { export: "ThemeEditorModal" });
const GuestShareModal = lazy(() => import("./GuestView"), { export: "GuestShareModal" });
const WelcomeWizard = lazy(() => import("./WelcomeWizard"), { export: "WelcomeWizard" });
const ImageLightboxModal = lazy(() => import("./ImageLightboxModal"), { export: "ImageLightboxModal" });
const BroadcastModal = lazy(() => import("./BroadcastModal"), { export: "BroadcastModal" });

export function AppModalsDock() {
  const app = useAppContext();
  const [copiedErrorId, setCopiedErrorId] = createSignal("");

  const focusedPid = () => {
    const c = app.focusedCol();
    return c ? c.runIds[c.activePane] ?? c.runIds[0] : "";
  };

  const openSettings = (tab: SettingsTabId) => {
    app.setSettingsFocusWorkspace("");
    app.setSettingsTab(tab);
    app.setSettingsOpen(true);
  };

  const closeSettings = () => {
    app.setSettingsOpen(false);
    app.setSettingsFocusWorkspace("");
    app.refreshBudgetStatus();
  };

  return (
    <>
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
            homeViewMode={app.homeViewMode()}
            onToggleHomeViewMode={() => app.toggleHomeViewMode()}
            onToggleCollapse={() => {
              const c = app.focusedCol();
              if (c) app.toggleCollapseColumn(c.id);
            }}
            onQuickLaunch={() => app.spawnRaceDraft(app.activeWorkspace())}
            onOpenProjectCreator={() => app.openProjectCreator("open")}
            onOpenImport={() => app.openImportModal()}
            onOpenConnect={() => app.setConnectModalOpen(true)}
            onReopenClosed={() => app.reopenLastClosed()}
            onShowShortcuts={() => openSettings("keys")}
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
            onOpenDevices={() => app.spawnDeviceColumn(app.activeWorkspace())}
            onOpenThemeEditor={() => app.setThemeEditorOpen(true)}
            onOpenDiagnostics={() => openSettings("diagnostics" as SettingsTabId)}
            onOpenSecrets={() => openSettings("secrets" as SettingsTabId)}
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
            onOpenWelcome={() => app.setWelcomeOpen(true)}
            interfaceMode={app.appearance().interfaceMode ?? "focused"}
            onToggleInterfaceMode={() => {
              const next = (app.appearance().interfaceMode ?? "focused") === "full" ? "focused" : "full";
              app.updateAppearance({ interfaceMode: next });
              app.showToast(
                next === "full"
                  ? "Interface: Full Mode (all power tools visible)"
                  : "Interface: Focused Mode (calm day-1 layout)",
              );
            }}
            readerMode={Boolean(app.appearance().readerMode)}
            onToggleReaderMode={() => {
              const next = !app.appearance().readerMode;
              app.updateAppearance({ readerMode: next });
              app.showToast(
                next
                  ? "Reader Mode on · j/k scroll, [/] turns, i to reply"
                  : "Reader Mode off",
              );
            }}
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
            onSettleAll={() => void app.settleAllAction(app.activeWorkspace())}
            onSnoozeFocused={() => app.snoozeFocusedThread()}
            onRenameFocused={() => app.renameFocusedThread()}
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
            focusWorkspace={app.settingsFocusWorkspace()}
            providers={app.providers()}
            defaultProvider={app.defaultProvider()}
            workspaces={app.workspaces()}
            workspaceDirs={app.workspaceDirs()}
            keybinds={app.keybinds()}
            appearance={app.appearance()}
            notifyEnabled={app.notifyEnabled()}
            onOpenImport={(cat) => app.openImportModal(cat)}
            onOpenProjectCreator={(tab, onSelectWorkspace) =>
              app.openProjectCreator(tab ?? "open", onSelectWorkspace ? { onSelectWorkspace } : undefined)
            }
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
            onRenameWorkspace={(oldWs, nextName) => app.renameWorkspace(oldWs, nextName)}
            onRemoveWorkspace={(ws) => app.removeWorkspace(ws)}
            onMoveWorkspaceOrder={(ws, delta) => app.moveWorkspaceOrder(ws, delta)}
            onUpdateKeybind={(action, chord) => app.updateKeybind(action, chord)}
            onApplyKeybinds={(next) => app.applyKeybinds(next)}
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
              images={img().images}
              initialIndex={img().initialIndex}
              onClose={() => app.setLightboxImage(null)}
              onOpenInPane={(url, name) => app.spawnImageColumn(url, name)}
              onError={(msg) => app.showError(msg)}
            />
          </Loading>
        )}
      </Show>

      {/* Usage & Rate-Limits Dashboard */}
      <Show when={app.projectCreatorOpen()}>
        <Loading fallback={null}>
          <ProjectCreatorModal
            open={app.projectCreatorOpen()}
            initialTab={app.projectCreatorTab()}
            initialQuery={app.projectCreatorInitialQuery()}
            selectMode={app.projectCreatorSelectMode()}
            workspaces={app.workspaces()}
            workspaceDirs={app.workspaceDirs()}
            onClose={app.closeProjectCreator}
            onOpenProject={app.handleProjectCreatorOpenProject}
            onSwitchWorkspace={app.handleProjectCreatorSwitchWorkspace}
            onOpenImport={() => app.openImportModal("projects")}
          />
        </Loading>
      </Show>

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
            onOpenPr={(pr, dir) => {
              app.setPrInboxOpen(false);
              app.spawnPrColumn(pr, dir, app.activeWorkspace());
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
            onPrMerged={(info) => {
              void app.maybeAutoSettleOnMerge({
                headBranch: info.headBranch,
                dir: info.dir,
                label: `PR #${info.prNumber}`,
              });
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

      {/* Global Floating Read-Aloud TTS Bar */}
      <ReadAloudBar />

      {/* Graceful Reconnect Banner + Queued Prompt Auto-Retry */}
      <ReconnectBanner
        visible={app.reconnectVisible()}
        queuedCount={app.reconnectQueuedCount()}
        onRetryNow={() => app.retryReconnect()}
        serverUpdated={app.serverUpdated()}
        onReload={() => window.location.reload()}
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

      {/* Persistent Error Banner Queue (separate from neutral auto-dismiss toasts) + Glass Toast */}
      <Show when={app.errorNotices().length > 0 || Boolean(app.toastState())}>
        <div class="toast-stack">
          <Show when={app.errorNotices().length > 0}>
            <div class="error-banner-stack" aria-label="Error notifications">
              <Show when={app.errorNotices().length > 1}>
                <div class="error-banner-stack-bar">
                  <span class="error-banner-stack-count">
                    {app.errorNotices().length} errors
                  </span>
                  <button
                    type="button"
                    class="error-banner-clear"
                    onClick={() => app.clearErrors()}
                  >
                    Dismiss all
                  </button>
                </div>
              </Show>
              <For each={app.errorNotices()} keyed={(item) => item.id}>
                {(err) => (
                  <div
                    class="error-banner"
                    role="alert"
                    aria-live="assertive"
                    aria-atomic="true"
                  >
                    <span class="error-banner-icon" aria-hidden="true">⚠</span>
                    <div class="error-banner-body">
                      <span class="error-banner-text">{err().message}</span>
                      <Show when={err().count > 1}>
                        <span
                          class="error-banner-count"
                          title={`Repeated ${err().count} times`}
                        >
                          ×{err().count}
                        </span>
                      </Show>
                    </div>
                    <div class="error-banner-actions">
                      <Show when={err().onRetry}>
                        <button
                          type="button"
                          class="error-banner-btn retry"
                          onClick={() => {
                            const fn = err().onRetry;
                            app.dismissError(err().id);
                            fn?.();
                          }}
                        >
                          {err().retryLabel || "Retry"}
                        </button>
                      </Show>
                      <button
                        type="button"
                        class="error-banner-btn"
                        title="Copy error message"
                        onClick={() => {
                          const curId = err().id;
                          void copyTextToClipboard(err().message).then((ok) => {
                            if (ok) {
                              setCopiedErrorId(curId);
                              window.setTimeout(() => {
                                if (copiedErrorId() === curId) setCopiedErrorId("");
                              }, 1600);
                            }
                          });
                        }}
                      >
                        {copiedErrorId() === err().id ? "Copied" : "Copy"}
                      </button>
                      <button
                        type="button"
                        class="error-banner-close"
                        title="Dismiss error"
                        aria-label="Dismiss error"
                        onClick={() => app.dismissError(err().id)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>

          {/* Glass Toast with Optional Undo / Click-to-Navigate Action */}
          <Show when={app.toastState()}>
            {(t) => (
              <div
                class={`toast glass-toast ${t().onClick ? "clickable" : ""}`}
                role="status"
                aria-live="polite"
                aria-atomic="true"
                onClick={(e) => {
                  if ((e.target as Element | null)?.closest("button")) return;
                  const fn = t().onClick;
                  if (!fn) return;
                  app.setToastState(null);
                  fn();
                }}
              >
                <span>{t().text}</span>
                <Show when={t().onClick}>
                  <button
                    type="button"
                    class="toast-undo-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      const fn = t().onClick;
                      app.setToastState(null);
                      fn?.();
                    }}
                  >
                    {t().actionLabel || "Open"}
                  </button>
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
        </div>
      </Show>
    </>
  );
}
