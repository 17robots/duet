import { api } from "./api";
import {
  type KeybindActionId,
  type KeybindMap,
  type KeybindWhenContext,
  isTerminalReadlineAltChord,
  isTerminalReadlinePassThroughEnabled,
  matchesAction,
} from "./keybinds";
import type { SettingsTabId } from "./SettingsModal";
import { type DraftState, HOME_WS, isVirtualPaneId } from "./stripState";
import { shouldPreventStripArrowEvent } from "./streamScroll";
import type { AppearancePrefs } from "./themes";
import type { RunDetailResponse, RunRecord, StripColumn } from "./types";

export interface GlobalShortcutsAndLifecycleDeps {
  // Bootstrap, sync, SSE & reconciliation
  loadBootstrap: () => Promise<void> | void;
  refreshLinkedRemotes: () => void;
  refreshRunsAndUsage: () => Promise<void> | void;
  applyRemoteSyncState: (rawJson: string, isInitialBoot?: boolean) => unknown;
  ensureRunDetail: (runId: string, force?: boolean) => Promise<void> | void;
  reconcileRunsLight: (force?: boolean) => Promise<void> | void;
  getMachineSwitchSeq: () => number;
  getSyncBootstrapped: () => boolean;
  setSyncBootstrapped: (v: boolean) => void;
  getLastSseActivityAt: () => number;
  setLastSseActivityAt: (ms: number) => void;
  getLastRunsReconcileAt: () => number;
  pendingDbConfirmAfterComplete: Set<string>;
  inFlightDetails: Set<string>;
  lastSseRunEventAt: Map<string, number>;

  // Reactive signal accessors & setters (always pass accessors, never unwrapped values)
  hydratedRunIds: () => Set<string>;
  connected: () => boolean;
  setConnected: (v: boolean) => void;
  bumpStreamEpoch: () => void;
  detailsMap: () => Record<string, RunDetailResponse>;
  getCachedDetail?: (id: string) => RunDetailResponse | undefined;
  runs: () => RunRecord[];
  runsById: () => Map<string, RunRecord>;
  setNowMs: (ms: number) => void;
  appearance: () => AppearancePrefs;
  updateAppearance?: (patch: Partial<AppearancePrefs>) => void;
  showToast?: (msg: string) => void;
  unreadRunIds: () => string[];
  focusedCol: () => StripColumn | null | undefined;
  focusedColId: () => string;
  columnsByWs: () => Record<string, StripColumn[]>;
  activeColumns: () => StripColumn[];
  activeWorkspace: () => string;
  visibleWorkspaces: () => string[];
  navigableWorkspaces: () => string[];
  liveStatusById: () => Record<string, string>;
  keybinds: () => KeybindMap;

  // Modal & overlay state
  settingsOpen: () => boolean;
  setSettingsOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  setSettingsTab: (tab: SettingsTabId) => void;
  modalOpen: () => boolean;
  setModalOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  setModalMode: (mode: "palette" | "threads") => void;
  importModalOpen: () => boolean;
  connectModalOpen: () => boolean;
  broadcastOpen: () => boolean;
  setBroadcastOpen: (v: boolean) => void;
  projectCreatorOpen: () => boolean;
  setProjectCreatorOpen: (v: boolean) => void;
  lightboxImage: () => { url: string; name: string; images?: string[]; initialIndex?: number } | null;
  setLightboxImage: (img: { url: string; name: string; images?: string[]; initialIndex?: number } | null) => void;
  ctxMenu: () => unknown;
  clearCtxMenu: () => void;
  overviewMode: () => boolean;
  setOverviewMode: (v: boolean | ((prev: boolean) => boolean)) => void;
  zenFocusMode: () => boolean;
  setZenFocusMode: (v: boolean | ((prev: boolean) => boolean)) => void;
  inboxVisible: () => boolean;
  vtabsPinned: () => boolean;
  ctrlPeek: () => boolean;
  setCtrlPeek: (v: boolean) => void;
  altPeek: () => boolean;
  setAltPeek: (v: boolean) => void;

  // Navigation & workspace actions
  dismissUnpinnedInbox: (ms: number) => void;
  toggleVtabsPinned: () => void;
  goHome: () => void;
  toggleLiveHome: () => void;
  toggleHomeFeedScope: () => void;
  isHomeBoardActive?: () => boolean;
  hasBoardPeekOpen?: () => boolean;
  closeBoardPeek?: () => void;
  spawnBoardDraft?: () => void;
  spawnBoardCompanion?: (kind: "side" | "term" | "diff" | "files") => Promise<void> | void;
  toggleBoardTerminal?: () => Promise<void> | void;
  stepBoardPeekRail?: (dir: "left" | "right") => void;
  moveBoardSelectionDir?: (dir: "left" | "right" | "up" | "down") => void;
  archiveBoardFocused?: () => void;
  settleBoardFocused?: (andNext: boolean) => Promise<void> | void;
  approveBoardFocused?: (andNext: boolean) => Promise<void> | void;
  snoozeBoardFocused?: () => void;
  renameBoardFocused?: () => void;
  openBoardFocusedInStrip?: () => void;
  getSidebarJumpFn: () => ((idx1Based: number) => boolean) | null;
  focusColumn: (colId: string, ws?: string, smooth?: boolean) => void;
  goToWorkspace: (ws: string) => void;
  reopenLastClosed: () => void;
  spawnRaceDraft: () => void;
  jumpToNextAttention: () => void;
  toggleInboxRail: () => void;
  settleFocusedThread: (andNext: boolean) => Promise<void> | void;
  snoozeFocusedThread: () => void;
  renameFocusedThread: () => void;
  spawnDraftColumn: (
    wf?: string,
    ws?: string,
    prefill?: string,
    sideOf?: DraftState["sideOf"],
    cwdOverride?: string,
    forceWorktree?: boolean,
  ) => void;
  navigateHistory: (delta: -1 | 1) => void;
  approveFocusedGate: (andNext: boolean) => Promise<void> | void;
  toggleCollapseColumn: (colId: string, ws?: string) => void;
  toggleThreadInfoForRun: () => void;
  spawnStackedDraftBelow: () => void;
  spawnSideChatForRun: () => void;
  spawnTerminalColumn: () => Promise<void> | void;
  toggleFocusedThreadTerminal: () => void;
  spawnFilesColumn: () => void;
  spawnDiffColumn: () => void;
  spawnPreviewColumn: () => void;
  spawnComputerColumn: () => void;
  moveFocusedColumnAcrossWorkspace: (delta: -1 | 1) => void;
  movePaneInColumn: (colId: string, delta: -1 | 1) => void;
  moveWorkspaceOrder: (ws: string, delta: -1 | 1) => void;
  focusWindowOrWorkspace: (delta: -1 | 1) => void;
  consumeOrExpelWindow: (colId: string, delta: -1 | 1) => void;
  toggleColumnTabbed: (colId: string) => void;
  moveColumn: (colId: string, delta: -1 | 1) => void;
  cycleColumnWidth: (colId: string) => void;
  consumeRightColumn: (colId: string) => void;
  expelPane: (colId: string, paneRunId: string) => void;
  closePane: (colId: string, paneRunId: string) => void;
  findFocusedComposerTextarea: () => HTMLTextAreaElement | null;
  markRunRead: (runId: string) => void;
  showError: (msg: string) => void;
}

/**
 * Attaches global bootstrap, visibility/wake catch-up, 1s lifecycle & SSE watchdog clock,
 * auto-park / auto-settle sweeps, modifier peek overlays, and global keyboard shortcuts.
 * Returns a teardown function suitable for SolidJS `createEffect` cleanup.
 */
export function attachGlobalShortcutsAndLifecycle(
  deps: GlobalShortcutsAndLifecycleDeps,
): () => void {
  void deps.loadBootstrap();
  deps.refreshLinkedRemotes();

  let ctrlPeekTimer: number | null = null;
  let altPeekTimer: number | null = null;

  // Only tick the live duration clock when visible and at least one run is active (1s cadence)
  let hiddenAt = 0;
  let lastWakeSyncAt = 0;
  const runWakeCatchUp = (forceReconnect = false) => {
    const now = Date.now();
    if (now - lastWakeSyncAt < 3000) return;
    lastWakeSyncAt = now;
    const seq = deps.getMachineSwitchSeq();
    void deps.refreshRunsAndUsage();
    void api
      .syncStateGet()
      .then((remote) => {
        if (seq !== deps.getMachineSwitchSeq()) return;
        if (remote.version > 0 && remote.workspaces_json && remote.workspaces_json !== "[]") {
          const applied = deps.applyRemoteSyncState(
            JSON.stringify(remote),
            !deps.getSyncBootstrapped(),
          );
          if (applied) deps.setSyncBootstrapped(true);
        } else if (remote.version === 0) {
          deps.setSyncBootstrapped(true);
        }
      })
      .catch(() => {});
    for (const id of deps.hydratedRunIds()) {
      void deps.ensureRunDetail(id, true);
    }
    if (forceReconnect || !deps.connected()) {
      deps.bumpStreamEpoch();
    }
  };

  const onVisibility = () => {
    const isHidden = document.hidden;
    document.documentElement.classList.toggle("doc-hidden", isHidden);
    if (isHidden) {
      hiddenAt = Date.now();
    } else {
      const elapsed = hiddenAt > 0 ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      const det = deps.detailsMap();
      const hasLiveOrUnloaded = Array.from(deps.hydratedRunIds()).some(
        (id) =>
          !det[id] ||
          det[id].run.status === "running" ||
          deps.pendingDbConfirmAfterComplete.has(id),
      );
      if (elapsed > 2000 || hasLiveOrUnloaded) {
        runWakeCatchUp(false);
      }
    }
  };

  const onNetworkOnline = () => {
    runWakeCatchUp(true);
  };

  onVisibility();
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onNetworkOnline);

  let reconcileTick = 0;
  const clock = setInterval(() => {
    if (document.hidden) return;
    const curRuns = deps.runs();
    const active = curRuns.some(
      (r) =>
        r.status === "running" ||
        r.status === "queued" ||
        r.status === "waiting_approval" ||
        r.status === "waiting_input" ||
        r.status === "rate_limited",
    );
    if (active) deps.setNowMs(Date.now());
    reconcileTick = (reconcileTick + 1) % 60;
    const now = Date.now();
    // SSE liveness watchdog: server emits `event: ping` every 15s; if silent > 38s (or disconnected > 12s), revive stream
    if (
      (deps.connected() && now - deps.getLastSseActivityAt() > 38_000) ||
      (!deps.connected() && now - deps.getLastSseActivityAt() > 12_000)
    ) {
      deps.setLastSseActivityAt(now);
      deps.setConnected(false);
      api.clearRunsEtagCache();
      deps.bumpStreamEpoch();
      void deps.reconcileRunsLight(true);
    }
    // Lightweight ETag-backed /api/runs reconciliation (0-byte 304 when unchanged) so
    // sidebar badges, Overview, and other workspaces never keep stale 'running' state.
    const runsPollMs = !deps.connected() || active ? 6_000 : 15_000;
    if (now - deps.getLastRunsReconcileAt() >= runsPollMs) {
      void deps.reconcileRunsLight(false);
    }
    // Every 3s: auto-heal any hydrated column whose initial detail load transiently failed
    if (reconcileTick % 3 === 0) {
      const det = deps.detailsMap();
      for (const id of deps.hydratedRunIds()) {
        if (!det[id] && !deps.inFlightDetails.has(id)) {
          void deps.ensureRunDetail(id, false);
        }
      }
    }
    // Every 4s: reconcile hydrated running threads whose SSE stream has been quiet (or
    // have live subagents / unconfirmed completion) so AI replies never stall until reload.
    if (reconcileTick % 4 === 0) {
      const det = deps.detailsMap();
      for (const id of deps.hydratedRunIds()) {
        const d = deps.getCachedDetail ? deps.getCachedDetail(id) : det[id];
        if (!d) continue;
        if (deps.pendingDbConfirmAfterComplete.has(id)) {
          void deps.ensureRunDetail(id, true);
          continue;
        }
        const isStepRunning = d.steps.some((s) => s.status === "running" || s.status === "pending");
        if (d.run.status !== "running" && !isStepRunning) continue;
        const hasLiveChild = (d.children ?? []).some(
          (c) =>
            c.run.thread_kind === "subagent" &&
            (c.run.status === "running" || c.run.status === "pending"),
        );
        const sseQuietMs = now - (deps.lastSseRunEventAt.get(id) ?? 0);
        const quietThresholdMs = deps.connected() ? 8000 : 4000;
        if (hasLiveChild || sseQuietMs >= quietThresholdMs) {
          void deps.ensureRunDetail(id, true);
        }
      }
    }
  }, 1000);

  // Optional auto-settle for stale, unpinned completed threads (Settings -> Inbox & Auto-Settle)
  const sweepIdleToSettled = () => {
    const days = deps.appearance().autoSettleDays ?? 0;
    if (!days || days <= 0) return;
    const now = Date.now();
    const cutoff = now - days * 86_400_000;
    const keepPrs = deps.appearance().autoSettleKeepPrs !== false;
    const unread = new Set(deps.unreadRunIds());
    const fCol = deps.focusedCol();
    const focusedId = fCol?.runIds[fCol?.activePane ?? 0] ?? "";
    const toSettle: string[] = [];
    for (const r of deps.runs()) {
      if (r.archived || r.pinned || r.auto_settle_disabled || r.thread_kind === "subagent") continue;
      if (r.id === focusedId || unread.has(r.id) || r.woke_from_snooze) continue;
      if (r.snoozed_until && r.snoozed_until > now) continue;
      const st = deps.liveStatusById()[r.id] ?? r.status;
      if (st !== "completed") continue;
      if (keepPrs && r.worktree_branch) continue;
      const ts = r.finished_at || r.updated_at || r.created_at || 0;
      if (ts > 0 && ts < cutoff) {
        toSettle.push(r.id);
      }
    }
    if (toSettle.length > 0) {
      void api
        .bulkTriageRuns({ run_ids: toSettle, action: "settle" })
        .then(() => deps.refreshRunsAndUsage())
        .catch(() => {});
    }
  };

  const autoParkBoot = window.setTimeout(() => {
    sweepIdleToSettled();
  }, 4000);
  const autoParkTimer = window.setInterval(() => {
    sweepIdleToSettled();
  }, 5 * 60_000);

  const onKeyDown = (e: KeyboardEvent) => {
    const kb = deps.keybinds();
    const aeEl =
      document.activeElement instanceof Element ? (document.activeElement as HTMLElement) : null;
    const targetEl = e.target instanceof Element ? (e.target as HTMLElement) : aeEl;
    const inTerminal = Boolean(targetEl?.closest(".xterm, .xterm-screen, .terminal-pane"));
    const inDiff = Boolean(targetEl?.closest(".diff-pane"));
    const inInput = Boolean(
      targetEl &&
        (targetEl.tagName === "INPUT" ||
          targetEl.tagName === "TEXTAREA" ||
          targetEl.tagName === "SELECT" ||
          targetEl.isContentEditable),
    );
    const hasModal = Boolean(
      deps.settingsOpen() ||
        deps.modalOpen() ||
        deps.importModalOpen() ||
        deps.connectModalOpen() ||
        deps.broadcastOpen() ||
        deps.projectCreatorOpen() ||
        deps.lightboxImage() ||
        document.querySelector(
          '[role="dialog"], [aria-modal="true"], .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .html-modal-backdrop',
        ),
    );
    const curFocusedCol = deps.focusedCol();
    const curPaneId = curFocusedCol?.runIds[curFocusedCol.activePane] ?? curFocusedCol?.runIds[0];
    const whenCtx: KeybindWhenContext = {
      inInput,
      inTerminal,
      inDiff,
      hasModal,
      hasFocusedThread: Boolean(curPaneId && !isVirtualPaneId(curPaneId)),
      overviewOpen: deps.overviewMode(),
      view: deps.overviewMode() ? "overview" : deps.zenFocusMode() ? "focus" : "strip",
    };
    const matchAct = (action: KeybindActionId) => matchesAction(e, action, kb, whenCtx);

    // KB-2: allow standard bash readline Ctrl+K / Ctrl+O inside terminals
    if (
      inTerminal &&
      e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey &&
      (e.key.toLowerCase() === "k" || e.key.toLowerCase() === "o")
    ) {
      return;
    }

    // KB-3: allow standard readline Alt+B / Alt+F / Alt+D / Alt+Backspace inside terminals
    if (inTerminal && isTerminalReadlinePassThroughEnabled() && isTerminalReadlineAltChord(e)) {
      return;
    }

    // On-the-fly font size zoom (Ctrl/Cmd + = / - / 0) for thread text, code/diffs, or terminal
    if (
      !hasModal &&
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      deps.updateAppearance &&
      (e.key === "=" ||
        e.key === "+" ||
        e.key === "-" ||
        e.key === "_" ||
        e.key === "0" ||
        e.code === "Equal" ||
        e.code === "Minus" ||
        e.code === "Digit0" ||
        e.code === "NumpadAdd" ||
        e.code === "NumpadSubtract" ||
        e.code === "Numpad0")
    ) {
      const isReset = e.key === "0" || e.code === "Digit0" || e.code === "Numpad0";
      const isInc =
        e.key === "=" || e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd";
      const isDec =
        e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract";
      if (isReset || isInc || isDec) {
        e.preventDefault();
        e.stopPropagation();
        const cur = deps.appearance();
        const inCodePane = Boolean(
          inDiff || targetEl?.closest(".files-pane") || curPaneId?.startsWith("diff-") || curPaneId?.startsWith("files-"),
        );
        const inTermPane = Boolean(inTerminal || curPaneId?.startsWith("term-"));
        if (inTermPane) {
          if (isReset) {
            deps.updateAppearance({ terminalFontSize: undefined });
            deps.showToast?.("Terminal font size: Default (13px)");
          } else {
            const base = cur.terminalFontSize ?? 13;
            const next = Math.round(Math.min(18, Math.max(11, base + (isInc ? 0.5 : -0.5))) * 2) / 2;
            deps.updateAppearance({ terminalFontSize: next });
            deps.showToast?.(`Terminal font size: ${next}px`);
          }
        } else if (inCodePane) {
          if (isReset) {
            deps.updateAppearance({ codeFontSize: undefined });
            deps.showToast?.("Code & diffs font size: Default (12.5px)");
          } else {
            const base = cur.codeFontSize ?? 12.5;
            const next = Math.round(Math.min(18, Math.max(11, base + (isInc ? 0.5 : -0.5))) * 2) / 2;
            deps.updateAppearance({ codeFontSize: next });
            deps.showToast?.(`Code & diffs font size: ${next}px`);
          }
        } else {
          if (isReset) {
            deps.updateAppearance({ threadFontSize: undefined });
            deps.showToast?.("Thread text size: Default");
          } else {
            const base =
              cur.threadFontSize ??
              cur.uiFontSize ??
              (cur.fontScale === "compact" ? 12.5 : cur.fontScale === "comfortable" ? 14.5 : 13.5);
            const next = Math.round(Math.min(20, Math.max(11, base + (isInc ? 0.5 : -0.5))) * 2) / 2;
            deps.updateAppearance({ threadFontSize: next });
            deps.showToast?.(`Thread text size: ${next}px`);
          }
        }
        return;
      }
    }

    // Alt+Shift+R: toggle distraction-free Reader Mode
    if (
      !hasModal &&
      !inTerminal &&
      e.altKey &&
      e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      e.key.toLowerCase() === "r" &&
      deps.updateAppearance
    ) {
      e.preventDefault();
      e.stopPropagation();
      const next = !deps.appearance().readerMode;
      deps.updateAppearance({ readerMode: next });
      deps.showToast?.(
        next
          ? "Reader Mode on · j/k scroll, [/] turns, i to reply"
          : "Reader Mode off",
      );
      return;
    }

    if (e.key === "Escape") {
      // KB-4: Let SettingsModal cancel keybind recording before closing Settings
      if (document.querySelector('[data-recording-keybind="true"]')) {
        return;
      }
      // Let inline rename inputs and board search handle Escape first so blur never commits cancelled edits
      if (
        targetEl?.closest(
          ".tp-title-input, .nav-run-rename-input, .nav-ws-rename-input, .kb-search-input",
        )
      ) {
        return;
      }
      if (deps.ctxMenu()) {
        e.preventDefault();
        e.stopPropagation();
        deps.clearCtxMenu();
        return;
      }
      if (deps.broadcastOpen()) {
        e.preventDefault();
        e.stopPropagation();
        deps.setBroadcastOpen(false);
        return;
      }
      if (deps.lightboxImage()) {
        e.preventDefault();
        e.stopPropagation();
        deps.setLightboxImage(null);
        return;
      }
      if (deps.projectCreatorOpen()) {
        e.preventDefault();
        e.stopPropagation();
        deps.setProjectCreatorOpen(false);
        return;
      }
      if (deps.settingsOpen()) {
        e.preventDefault();
        e.stopPropagation();
        const ev = new CustomEvent("duet:request-close-settings", { cancelable: true });
        if (!window.dispatchEvent(ev)) return;
        deps.setSettingsOpen(false);
        return;
      }
      if (deps.modalOpen()) {
        e.preventDefault();
        e.stopPropagation();
        deps.setModalOpen(false);
        return;
      }
      // FM-3: Never close Zen Focus, Overview, or Threads Sidebar while an inner modal/popup/find-bar is open
      if (
        e.defaultPrevented ||
        deps.importModalOpen() ||
        deps.connectModalOpen() ||
        document.querySelector(
          '[role="dialog"], [aria-modal="true"], .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .html-modal-backdrop, .glass-menu, .tp-find-bar, .term-find-bar, .mention-popover',
        )
      ) {
        return;
      }
      if (deps.overviewMode()) {
        // Handled by WorkspaceNavigator (staged Esc: jump-row -> blur search -> clear filters -> close)
        return;
      }
      if (deps.inboxVisible() && !deps.vtabsPinned()) {
        e.preventDefault();
        e.stopPropagation();
        deps.dismissUnpinnedInbox(320);
        return;
      }
      if (deps.isHomeBoardActive?.() && deps.hasBoardPeekOpen?.()) {
        e.preventDefault();
        e.stopPropagation();
        deps.closeBoardPeek?.();
        return;
      }
      if (deps.zenFocusMode()) {
        e.preventDefault();
        e.stopPropagation();
        deps.setZenFocusMode(false);
        return;
      }
      return;
    }

    // KB-4: Ignore global shortcuts (including openPalette / openThread / toggleVerticalTabs) when Settings is open
    if (deps.settingsOpen()) return;

    if (matchAct("openPalette")) {
      e.preventDefault();
      e.stopPropagation();
      deps.setModalMode("palette");
      deps.setModalOpen((v) => !v);
      return;
    }
    if (matchAct("openThread")) {
      e.preventDefault();
      e.stopPropagation();
      deps.setModalMode("threads");
      deps.setModalOpen((v) => !v);
      return;
    }
    if (matchAct("toggleVerticalTabs")) {
      e.preventDefault();
      e.stopPropagation();
      deps.toggleVtabsPinned();
      return;
    }

    // Overview keyboard navigation (search, Alt+0-9 row jump, 5j/hjkl, :, Enter, Esc, Alt+M)
    // is handled directly by WorkspaceNavigator. Allow Alt+O to toggle out and Alt+A to filter Active.
    if (deps.overviewMode()) {
      if (matchAct("toggleOverview")) {
        e.preventDefault();
        e.stopPropagation();
        deps.setOverviewMode(false);
      } else if (matchAct("toggleInbox")) {
        e.preventDefault();
        e.stopPropagation();
        deps.toggleInboxRail();
      }
      return;
    }

    if (matchAct("goHome")) {
      e.preventDefault();
      e.stopPropagation();
      deps.goHome();
      return;
    }

    if (matchAct("toggleLiveHome")) {
      e.preventDefault();
      e.stopPropagation();
      deps.toggleLiveHome();
      return;
    }

    if (matchAct("toggleHomeFeedScope")) {
      e.preventDefault();
      e.stopPropagation();
      deps.toggleHomeFeedScope();
      return;
    }

    // Ctrl+1..9 (or Cmd+1..9 on macOS, or Alt+Shift+1..9 in browsers where Ctrl+1-9 switches browser tabs)
    // Horizontal fast jump across columns in the current workspace row (Alt+0..9 = vertical workspaces).
    const isHorizMod =
      ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) ||
      (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey);
    const digitMatch =
      /^(?:Digit|Numpad)([1-9])$/.exec(e.code) ||
      /^([1-9])$/.exec(e.key) ||
      (e.keyCode >= 49 && e.keyCode <= 57
        ? [String(e.keyCode - 48), String(e.keyCode - 48)]
        : null);
    if (
      isHorizMod &&
      digitMatch &&
      !deps.modalOpen() &&
      !deps.importModalOpen() &&
      !deps.connectModalOpen()
    ) {
      const n = Number(digitMatch[1]);
      e.preventDefault();
      e.stopPropagation();
      // Always route Ctrl+1..9 through the unified Navigator jump list — works instantly
      // even before Ctrl-hold numbers appear and whether Navigator is pinned or hidden.
      if (deps.getSidebarJumpFn()?.(n)) {
        return;
      }
      const stripCols = deps.activeColumns();
      if (stripCols.length > 0) {
        const target =
          n === 9 && stripCols.length > 9 ? stripCols[stripCols.length - 1] : stripCols[n - 1];
        if (target) {
          deps.focusColumn(target.id, deps.activeWorkspace(), true);
        }
      }
      return;
    }

    // Hold Ctrl (alone) briefly to peek the Navigator 1..9 item jump badges (65ms — instant feel, zero chord flicker)
    if (
      e.key === "Control" &&
      !e.repeat &&
      !e.altKey &&
      !e.shiftKey &&
      !e.metaKey &&
      !deps.modalOpen() &&
      !deps.importModalOpen() &&
      !deps.connectModalOpen() &&
      !deps.projectCreatorOpen()
    ) {
      if (ctrlPeekTimer) window.clearTimeout(ctrlPeekTimer);
      ctrlPeekTimer = window.setTimeout(() => {
        deps.setCtrlPeek(true);
        ctrlPeekTimer = null;
      }, 65);
      return;
    } else if (e.key !== "Control") {
      if (ctrlPeekTimer) {
        window.clearTimeout(ctrlPeekTimer);
        ctrlPeekTimer = null;
      }
      if (deps.ctrlPeek()) deps.setCtrlPeek(false);
    }

    // Hold Alt (alone) briefly to peek the vertical 0..9 workspace sidebar & badges (65ms — instant feel, zero chord flicker)
    if (
      e.key === "Alt" &&
      !e.repeat &&
      !e.ctrlKey &&
      !e.shiftKey &&
      !e.metaKey &&
      !deps.modalOpen() &&
      !deps.importModalOpen() &&
      !deps.connectModalOpen() &&
      !deps.projectCreatorOpen()
    ) {
      if (altPeekTimer) window.clearTimeout(altPeekTimer);
      altPeekTimer = window.setTimeout(() => {
        deps.setAltPeek(true);
        altPeekTimer = null;
      }, 65);
      return;
    } else if (e.key !== "Alt" && !e.altKey) {
      if (altPeekTimer) {
        window.clearTimeout(altPeekTimer);
        altPeekTimer = null;
      }
      if (deps.altPeek()) deps.setAltPeek(false);
    }

    // Alt+1..9 quick jump to project workspace vertically by index (Alt+0 = Home)
    const altDigitMatch =
      /^(?:Digit|Numpad)([1-9])$/.exec(e.code) ||
      /^([1-9])$/.exec(e.key) ||
      (e.keyCode >= 49 && e.keyCode <= 57
        ? [String(e.keyCode - 48), String(e.keyCode - 48)]
        : null);
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && altDigitMatch) {
      const list = deps.navigableWorkspaces();
      const hasHomeFirst = list[0] === HOME_WS;
      const targetIdx = hasHomeFirst ? Number(altDigitMatch[1]) : Number(altDigitMatch[1]) - 1;
      if (targetIdx < list.length) {
        e.preventDefault();
        e.stopPropagation();
        deps.goToWorkspace(list[targetIdx]);
      }
      return;
    }

    const cols = deps.activeColumns();
    const idx = cols.findIndex((c) => c.id === deps.focusedColId());

    if (matchAct("showShortcuts")) {
      e.preventDefault();
      deps.setSettingsTab("keys");
      deps.setSettingsOpen(true);
    } else if (matchAct("reopenClosed")) {
      e.preventDefault();
      deps.reopenLastClosed();
    } else if (matchAct("quickLaunch")) {
      e.preventDefault();
      deps.spawnRaceDraft();
    } else if (matchAct("jumpAttention")) {
      e.preventDefault();
      deps.jumpToNextAttention();
    } else if (matchAct("toggleInbox")) {
      e.preventDefault();
      e.stopPropagation();
      deps.toggleInboxRail();
    } else if (matchAct("settleAndNext")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        void deps.settleBoardFocused?.(true);
      } else {
        void deps.settleFocusedThread(true);
      }
    } else if (matchAct("settleFocused")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        void deps.settleBoardFocused?.(false);
      } else {
        void deps.settleFocusedThread(false);
      }
    } else if (matchAct("snoozeFocused")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        deps.snoozeBoardFocused?.();
      } else {
        deps.snoozeFocusedThread();
      }
    } else if (matchAct("renameThread")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        deps.renameBoardFocused?.();
      } else {
        deps.renameFocusedThread();
      }
    } else if (matchAct("newWorktreeChat")) {
      e.preventDefault();
      deps.setOverviewMode(false);
      deps.setZenFocusMode(false);
      deps.spawnDraftColumn("quick", deps.activeWorkspace(), "", undefined, undefined, true);
    } else if (matchAct("navBack")) {
      e.preventDefault();
      deps.navigateHistory(-1);
    } else if (matchAct("navForward")) {
      e.preventDefault();
      deps.navigateHistory(1);
    } else if (matchAct("approveAndNext")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        void deps.approveBoardFocused?.(true);
      } else {
        void deps.approveFocusedGate(true);
      }
    } else if (matchAct("approveFocused")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        void deps.approveBoardFocused?.(false);
      } else {
        void deps.approveFocusedGate(false);
      }
    } else if (matchAct("toggleCollapse")) {
      e.preventDefault();
      if (idx >= 0) deps.toggleCollapseColumn(cols[idx].id);
    } else if (matchAct("toggleOverview")) {
      e.preventDefault();
      deps.setZenFocusMode(false);
      deps.setOverviewMode((v) => !v);
    } else if (matchAct("toggleThreadInfo")) {
      e.preventDefault();
      deps.toggleThreadInfoForRun();
    } else if (matchAct("toggleFocus")) {
      e.preventDefault();
      deps.setOverviewMode(false);
      if (deps.isHomeBoardActive?.()) {
        deps.openBoardFocusedInStrip?.();
      } else if (deps.focusedCol()) {
        deps.setZenFocusMode((v) => !v);
      }
    } else if (matchAct("newChat")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        deps.spawnBoardDraft?.();
      } else {
        deps.spawnDraftColumn("quick");
      }
    } else if (matchAct("stackNewChat")) {
      e.preventDefault();
      deps.spawnStackedDraftBelow();
    } else if (matchAct("sideChat")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        void deps.spawnBoardCompanion?.("side");
      } else {
        deps.spawnSideChatForRun();
      }
    } else if (matchAct("newTerminal")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        void deps.spawnBoardCompanion?.("term");
      } else {
        void deps.spawnTerminalColumn();
      }
    } else if (matchAct("toggleTerminalDrawer")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        if (deps.toggleBoardTerminal) {
          void deps.toggleBoardTerminal();
        } else {
          void deps.spawnBoardCompanion?.("term");
        }
      } else {
        deps.toggleFocusedThreadTerminal();
      }
    } else if (matchAct("openFiles")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        void deps.spawnBoardCompanion?.("files");
      } else {
        deps.spawnFilesColumn();
      }
    } else if (matchAct("openDiff")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        void deps.spawnBoardCompanion?.("diff");
      } else {
        deps.spawnDiffColumn();
      }
    } else if (matchAct("openPreview")) {
      e.preventDefault();
      deps.spawnPreviewColumn();
    } else if (matchAct("openComputerUse")) {
      e.preventDefault();
      deps.spawnComputerColumn();
    } else if (matchAct("openSettings")) {
      e.preventDefault();
      if (!deps.settingsOpen()) deps.setSettingsTab("general");
      deps.setSettingsOpen((v) => !v);
    } else if (matchAct("moveColWsDown")) {
      e.preventDefault();
      deps.moveFocusedColumnAcrossWorkspace(1);
    } else if (matchAct("moveColWsUp")) {
      e.preventDefault();
      deps.moveFocusedColumnAcrossWorkspace(-1);
    } else if (matchAct("movePaneDown")) {
      e.preventDefault();
      if (idx >= 0) deps.movePaneInColumn(cols[idx].id, 1);
    } else if (matchAct("movePaneUp")) {
      e.preventDefault();
      if (idx >= 0) deps.movePaneInColumn(cols[idx].id, -1);
    } else if (matchAct("moveWsDown")) {
      e.preventDefault();
      deps.moveWorkspaceOrder(deps.activeWorkspace(), 1);
    } else if (matchAct("moveWsUp")) {
      e.preventDefault();
      deps.moveWorkspaceOrder(deps.activeWorkspace(), -1);
    } else if (matchAct("wsDown")) {
      e.preventDefault();
      deps.focusWindowOrWorkspace(1);
    } else if (matchAct("wsUp")) {
      e.preventDefault();
      deps.focusWindowOrWorkspace(-1);
    } else if (matchAct("consumeOrExpelLeft")) {
      e.preventDefault();
      if (idx >= 0) deps.consumeOrExpelWindow(cols[idx].id, -1);
    } else if (matchAct("consumeOrExpelRight")) {
      e.preventDefault();
      if (idx >= 0) deps.consumeOrExpelWindow(cols[idx].id, 1);
    } else if (matchAct("toggleTabbed")) {
      e.preventDefault();
      if (idx >= 0) deps.toggleColumnTabbed(cols[idx].id);
    } else if (matchAct("moveColLeft")) {
      e.preventDefault();
      if (idx > 0) deps.moveColumn(cols[idx].id, -1);
    } else if (matchAct("moveColRight")) {
      e.preventDefault();
      if (idx >= 0 && idx < cols.length - 1) deps.moveColumn(cols[idx].id, 1);
    } else if (matchAct("focusLeft")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        if (deps.hasBoardPeekOpen?.()) {
          deps.stepBoardPeekRail?.("left");
        } else {
          deps.moveBoardSelectionDir?.("left");
        }
      } else if (idx > 0) {
        deps.focusColumn(cols[idx - 1].id);
      }
    } else if (matchAct("focusRight")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        if (deps.hasBoardPeekOpen?.()) {
          deps.stepBoardPeekRail?.("right");
        } else {
          deps.moveBoardSelectionDir?.("right");
        }
      } else if (idx >= 0 && idx < cols.length - 1) {
        deps.focusColumn(cols[idx + 1].id);
      }
    } else if (matchAct("cycleWidth")) {
      e.preventDefault();
      if (idx >= 0) deps.cycleColumnWidth(cols[idx].id);
    } else if (matchAct("consumeRight")) {
      e.preventDefault();
      if (idx >= 0) deps.consumeRightColumn(cols[idx].id);
    } else if (matchAct("expelPane")) {
      e.preventDefault();
      if (idx >= 0) {
        const col = cols[idx];
        const paneRunId = col.runIds[col.activePane] ?? col.runIds[0];
        if (paneRunId) deps.expelPane(col.id, paneRunId);
      }
    } else if (matchAct("stopResponse")) {
      // Stop active response in the focused thread (default Alt+.)
      if (idx >= 0) {
        const col = cols[idx];
        const paneRunId = col.runIds[col.activePane] ?? col.runIds[0];
        if (paneRunId && !isVirtualPaneId(paneRunId)) {
          e.preventDefault();
          void api
            .cancelRun(paneRunId)
            .then(async () => {
              await Promise.all([deps.ensureRunDetail(paneRunId), deps.refreshRunsAndUsage()]);
            })
            .catch((err) => {
              deps.showError(
                err instanceof Error ? err.message : "Failed to stop active response",
              );
            });
        }
      }
    } else if (matchAct("closePane")) {
      e.preventDefault();
      if (deps.isHomeBoardActive?.()) {
        deps.archiveBoardFocused?.();
      } else if (idx >= 0) {
        const col = cols[idx];
        const paneRunId = col.runIds[col.activePane] ?? col.runIds[0];
        if (paneRunId) {
          if (paneRunId.startsWith("term-")) {
            // FS-1: route through TerminalPane's inline confirmation bar for running shells
            const closeEvt = new CustomEvent("duet:request-close-terminal", {
              detail: { termId: paneRunId },
              cancelable: true,
            });
            const handled = !window.dispatchEvent(closeEvt);
            if (!handled) deps.closePane(col.id, paneRunId);
          } else if (paneRunId.startsWith("files-")) {
            // Route through FilesPane so dirty editors confirm before discarding unsaved edits
            const closeEvt = new CustomEvent("duet:request-close-files", {
              detail: { paneId: paneRunId },
              cancelable: true,
            });
            const handled = !window.dispatchEvent(closeEvt);
            if (!handled) deps.closePane(col.id, paneRunId);
          } else {
            deps.closePane(col.id, paneRunId);
          }
        }
      }
    } else if (
      !e.defaultPrevented &&
      !e.isComposing &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      e.key.length === 1 &&
      e.key !== " " &&
      !deps.appearance().readerMode &&
      !deps.overviewMode() &&
      !deps.modalOpen() &&
      !deps.importModalOpen() &&
      !deps.connectModalOpen() &&
      !deps.broadcastOpen() &&
      !deps.projectCreatorOpen() &&
      !deps.lightboxImage() &&
      !deps.ctxMenu() &&
      !document.querySelector(
        '[role="dialog"], [aria-modal="true"], [data-duet-drawer], .pr-peek-drawer, .thread-info-drawer, .ship-drawer, .board-drawer, .conductor-drawer, .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .html-modal-backdrop, .glass-menu',
      )
    ) {
      // Discord-style type-to-focus: starting to type while viewing a thread
      // focuses its composer bar and inserts the first keystroke without dropping it.
      const ae = document.activeElement as HTMLElement | null;
      const target = (e.target as HTMLElement | null) ?? ae;
      const isEditable = (el: HTMLElement | null): boolean =>
        !!el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable ||
          !!el.closest(
            ".xterm, .xterm-screen, .cm-editor, .monaco-editor, .cu-pane, .preview-pane, .files-pane, .prompt-card, .diff-pane",
          ));
      if (!isEditable(ae) && !isEditable(target)) {
        const ta = deps.findFocusedComposerTextarea();
        if (ta) {
          e.preventDefault();
          ta.focus({ preventScroll: true });
          const start = ta.selectionStart ?? ta.value.length;
          const end = ta.selectionEnd ?? ta.value.length;
          const nextVal = ta.value.slice(0, start) + e.key + ta.value.slice(end);
          ta.value = nextVal;
          const nextPos = start + e.key.length;
          ta.setSelectionRange(nextPos, nextPos);
          ta.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    }
  };

  const onWindowFocus = () => {
    const curC = deps.focusedCol();
    if (curC && !curC.collapsed) {
      const activeId = curC.runIds[curC.activePane] ?? curC.runIds[0];
      if (activeId) deps.markRunRead(activeId);
    }
    runWakeCatchUp(false);
  };

  const clearModifierPeeks = () => {
    if (ctrlPeekTimer) {
      window.clearTimeout(ctrlPeekTimer);
      ctrlPeekTimer = null;
    }
    if (deps.ctrlPeek()) deps.setCtrlPeek(false);
    if (altPeekTimer) {
      window.clearTimeout(altPeekTimer);
      altPeekTimer = null;
    }
    if (deps.altPeek()) deps.setAltPeek(false);
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === "Control" || !e.ctrlKey) {
      if (ctrlPeekTimer) {
        window.clearTimeout(ctrlPeekTimer);
        ctrlPeekTimer = null;
      }
      if (deps.ctrlPeek()) deps.setCtrlPeek(false);
    }
    if (e.key === "Alt" || !e.altKey) {
      if (altPeekTimer) {
        window.clearTimeout(altPeekTimer);
        altPeekTimer = null;
      }
      if (deps.altPeek()) deps.setAltPeek(false);
    }
  };

  // Bubble-phase guard so unhandled Left/Right arrows (plain or modified, including
  // WebKitGTK caret-boundary and Alt+Arrow leaks out of textareas/inputs) never natively
  // scroll `.ws-strip`. Bound shortcuts run first in capture-phase `onKeyDown` and set
  // `defaultPrevented = true`.
  const onStripArrowKeyDown = (e: KeyboardEvent) => {
    if (deps.overviewMode()) return;
    if (deps.isHomeBoardActive?.()) return;
    if (
      deps.settingsOpen() ||
      deps.modalOpen() ||
      deps.importModalOpen() ||
      deps.connectModalOpen() ||
      deps.broadcastOpen() ||
      deps.projectCreatorOpen() ||
      deps.lightboxImage() ||
      document.querySelector(
        '[role="dialog"], [aria-modal="true"], .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .html-modal-backdrop',
      )
    ) {
      return;
    }
    if (shouldPreventStripArrowEvent(e, null)) {
      e.preventDefault();
    }
  };

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keydown", onStripArrowKeyDown, { capture: false, passive: false });
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", clearModifierPeeks);
  window.addEventListener("focus", onWindowFocus);

  return () => {
    clearInterval(clock);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onNetworkOnline);
    window.clearTimeout(autoParkBoot);
    window.clearInterval(autoParkTimer);
    clearModifierPeeks();
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keydown", onStripArrowKeyDown, false);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", clearModifierPeeks);
    window.removeEventListener("focus", onWindowFocus);
  };
}
