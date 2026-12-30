import { For, Loading, Show, createEffect, createMemo, createSignal, flush, lazy, onCleanup } from "solid-js";
import { PaneErrorBoundary } from "./PaneErrorBoundary";
import { api, setApiTarget } from "./api";
import {
  IconBranch,
  IconClose,
  IconFolder,
  IconGrid,
  IconHome,
  IconMenu,
  IconSparkles,
  IconTerminal,
} from "./icons";
import {
  type PrReference,
  extractPrsFromDetail as coreExtractPrsFromDetail,
  prCacheKey,
} from "./PrCard";
import type { ThreadInfoPrItem } from "./ThreadInfoDrawer";
import {
  type KeybindActionId,
  type KeybindMap,
  formatChord,
  loadKeybinds,
  resetAllKeybinds,
  saveKeybinds,
} from "./keybinds";
import {
  applyConsumeOrExpelWindow,
  applyConsumeRightColumn,
  applyExpelPane,
  applyMoveColumn,
  applyMovePaneInColumn,
  applyMoveWorkspaceOrder,
  applyMoveWorkspaceTo,
  applyReorderColumnByDrop,
  applyToggleColumnTabbed,
  normalizeWorkspaceSlug,
} from "./stripLayoutOps";
import { createDesktopPointerDrag } from "./pointerDrag";
import {
  type QueuedByRunMap,
  type QueuedMessage,
  createQueuedMessage,
  expandQueuedMessagePrompt,
  loadQueuedByRun,
  parseQueuedByRunRaw,
  parseQueuedListRaw,
  queuedStorageKeyFor,
  reorderQueuedList,
  saveQueuedByRun,
} from "./queuedMessages";
import { shallowRecordEquals } from "./streamMerge";
import { type NavItem, WorkspaceNavigator } from "./WorkspaceNavigator";
import {
  HOME_FEED_SCOPE_STORAGE_KEY,
  type HomeFeedScope,
  applyMoveHomeColumn,
  applyReorderHomeColumns,
  computeHomeMirrorRuns,
  orderHomeColumns,
} from "./homeFeed";
import {
  type AttachedCompanionEntry,
  HOME_VIEW_MODE_STORAGE_KEY,
  type HomeViewMode,
  KANBAN_COLUMNS,
  type KanbanCard,
  type KanbanColumnId,
  type KanbanSubItemKind,
  buildKanbanBoard,
  moveBoardSelection,
  stepPeekRail,
} from "./homeKanban";
import { type BoardPeekCompanion, type BoardPeekTarget, HomeKanbanBoard } from "./HomeKanbanBoard";
import {
  filterWorkspacesByScope,
  findScopedColumnInWorkspace,
  isRunSettled,
  loadNavScope,
  stepWorkspaceInScope,
} from "./triageModel";
import {
  BASE_WORKSPACES,
  type ClosedPaneEntry,
  type DraftState,
  type DragPayload,
  HOME_WS,
  LAYOUT_STORAGE_KEY,
  WS_MODEL_PREFS_KEY,
  type WsModelPref,
  draftsStorageKeyFor,
  ensureHomeAtTop,
  isVirtualPaneId,
  loadSavedDrafts,
  loadSavedLayout,
  loadWsModelPrefs,
  makeColId,
  nextWidthFromPresets,
  resolveDraftDefaultsForWorkspace,
  resolveRetargetedDraftPatch,
} from "./stripState";
import {
  type BuiltinSlashCommand,
  type MentionThreadOption,
  buildTaggedPrompt,
  cleanPromptText,
} from "./MentionMenu";
import { buildTurnLink, copyTextToClipboard } from "./UserMessageBubble";
import { MODEL_OPTIONS, ModelPicker } from "./ModelPicker";
import { normalizeInterfaceMode, shouldShowHomeBoardToggle } from "./progressiveDisclosure";
import type { TurnCheckpointItem } from "./DiffPane";
import type { ImportCategory, ImportInitialSource } from "./ImportModal";
import type { SharedBrowserUpdate } from "./PreviewPane";
import type { SettingsTabId } from "./SettingsModal";
import { cancelSpringScroll, isSpringScrolling, springScrollTo } from "./spring";
import {
  type AppearancePrefs,
  THEMES,
  applyAppearance,
  isWelcomeCompleted,
  loadAppearance,
  saveAndApplyAppearance,
} from "./themes";
import { type SideChatSummaryItem, ThreadPane, clearThreadColumnCaches, statusMeta } from "./ThreadColumn";
import {
  AppContext,
  type AppContextValue,
  type ErrorNotice,
  type ErrorNoticeOptions,
  type ProjectCreatorOptions,
} from "./AppContext";
import { DraftPane } from "./DraftPane";
import { AppModalsDock } from "./AppModalsDock";
import { attachGlobalShortcutsAndLifecycle } from "./useGlobalShortcuts";
import { shouldPreventStripArrowEvent } from "./streamScroll";
import {
  attachEventStream,
  createEventStreamSessionState,
  resetEventStreamSessionState,
} from "./useEventStream";

const HOME_QUICK_PROMPT_KEY = "duet.home.quickPrompt.v1";

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

// Lazy-loaded secondary panes to cut initial JS parse/eval roughly in half
const DiffPane = lazy(() => import("./DiffPane"), { export: "DiffPane" });
const FilesPane = lazy(() => import("./FilesPane"), { export: "FilesPane" });
const PreviewPane = lazy(() => import("./PreviewPane"), { export: "PreviewPane" });
const ComputerUsePane = lazy(() => import("./ComputerUsePane"), { export: "ComputerUsePane" });
const DevicePane = lazy(() => import("./DevicePane"), { export: "DevicePane" });
const ImagePane = lazy(() => import("./ImagePane"), { export: "ImagePane" });
const PrPane = lazy(() => import("./PrPane"), { export: "PrPane" });
import {
  disposeAllDetachedTerminals,
  getAnyCachedCellMetrics,
  markTerminalDisposing,
  preloadXtermRuntime,
  recordInitialPtySize,
} from "./xtermRuntime";
const loadTerminalPaneModule = () => import("./TerminalPane");
const TerminalPane = lazy(loadTerminalPaneModule, { export: "TerminalPane" });
let terminalRuntimePreloadStarted = false;
function preloadTerminalPaneAndXterm() {
  if (terminalRuntimePreloadStarted) return;
  terminalRuntimePreloadStarted = true;
  // Load TerminalPane and @xterm/xterm chunks in parallel (never sequentially).
  void Promise.all([loadTerminalPaneModule(), preloadXtermRuntime()]).catch(() => {
    terminalRuntimePreloadStarted = false;
  });
}
function savedLayoutHasTerminalPane(): boolean {
  const saved = loadSavedLayout();
  if (!saved || !saved.columnsByWs) return false;
  for (const cols of Object.values(saved.columnsByWs)) {
    if (!Array.isArray(cols)) continue;
    for (const col of cols) {
      if (Array.isArray(col?.runIds) && col.runIds.some((id) => typeof id === "string" && id.startsWith("term-"))) {
        return true;
      }
    }
  }
  return false;
}
if (typeof window !== "undefined" && savedLayoutHasTerminalPane()) {
  const schedulePreload = () => preloadTerminalPaneAndXterm();
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof ric === "function") {
    ric(schedulePreload, { timeout: 800 });
  } else {
    window.setTimeout(schedulePreload, 400);
  }
}
import type { BroadcastTarget } from "./BroadcastModal";
import { safeHttpUrl } from "./urlSafety";
import {
  type TerminalSurfaceState,
  collectSurfaceTerminalIds,
  makeTabGroup,
} from "./terminalState";
import {
  importSourceLabel,
  type BudgetStatusResponse,
  type ColumnWidthPreset,
  ConnectionRecord,
  type IssueSummary,
  type LinkedRemoteHost,
  type RemoteSessionResponse,
  StripColumn,
  ProviderStatus,
  type RaceEntryResult,
  type RepoDuetConfig,
  RunDetailResponse,
  RunRecord,
  TerminalInfo,
  UsageSummaryResponse,
  WorkflowFileInfo,
  WorkspacePreset,
} from "./types";

export function App() {
  return <AppMain />;
}

function AppMain() {
  let machineSwitchSeq = 0;
  let switchingMachine = false;
  let pendingSwitchHostId: string | null | undefined = undefined;
  const [connected, setConnected] = createSignal(false);
  const [initialBootDone, setInitialBootDone] = createSignal(false);
  const [serverUpdated, setServerUpdated] = createSignal(false);
  const [keepAwakeActive, setKeepAwakeActive] = createSignal(false);
  const [livePorts, setLivePorts] = createSignal<Array<{ port: number; label: string; url: string }>>([]);
  const [offlineSteerQueue, setOfflineSteerQueue] = createSignal<
    Array<{
      machineId: string;
      runId: string;
      note: string;
      prov: string;
      model: string;
      effort: string;
      mode: string;
    }>
  >([]);
  const [budgetStatus, setBudgetStatus] = createSignal<BudgetStatusResponse | null>(null);
  const [repoConfigByDir, setRepoConfigByDir] = createSignal<Record<string, RepoDuetConfig>>({});

  const refreshBudgetStatus = () => {
    const seq = machineSwitchSeq;
    void api
      .budgetStatus()
      .then((b) => {
        if (seq !== machineSwitchSeq) return;
        setBudgetStatus(b);
      })
      .catch(() => {});
  };

  const threadBudgetMicros = () => {
    const raw = (budgetStatus()?.thread_limit_usd || "").replace(/^\$/, "").trim();
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? Math.round(num * 1_000_000) : 0;
  };

  const loadRepoConfig = async (dir: string): Promise<RepoDuetConfig | null> => {
    const clean = (dir || "").trim();
    if (!clean || clean === ".") return null;
    const cached = repoConfigByDir()[clean];
    if (cached) return cached;
    try {
      const cfg = await api.projectConfig(clean);
      setRepoConfigByDir((prev) => ({ ...prev, [clean]: cfg }));
      return cfg;
    } catch {
      return null;
    }
  };
  const [providers, setProviders] = createSignal<ProviderStatus[]>([]);
  const [hiddenProviders, setHiddenProviders] = createSignal<Set<string>>(new Set());
  const parseHiddenProviders = (raw?: string) =>
    new Set(
      (raw || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
  const pickerProviders = createMemo(() => {
    const hidden = hiddenProviders();
    if (hidden.size === 0) return providers();
    const visible = providers().filter((p) => !hidden.has(p.id));
    return visible.length > 0 ? visible : providers();
  });
  const [workflows, setWorkflows] = createSignal<WorkflowFileInfo[]>([]);
  const [defaultProvider, setDefaultProvider] = createSignal("claude");
  const [runs, setRuns] = createSignal<RunRecord[]>([]);
  let latestDetailsSnapshot: Record<string, RunDetailResponse> = {};
  const [detailsMap, _setDetailsMap] = createSignal<Record<string, RunDetailResponse>>(
    latestDetailsSnapshot,
  );
  const [runStatusVersion, setRunStatusVersion] = createSignal(0);
  const detailsCache = new Map<string, RunDetailResponse>();
  const runDetailSignals = new Map<
    string,
    ReturnType<typeof createSignal<RunDetailResponse | undefined>>
  >();

  const ensureRunDetailSignal = (rid: string) => {
    let sig = runDetailSignals.get(rid);
    if (!sig) {
      sig = createSignal<RunDetailResponse | undefined>(detailsCache.get(rid));
      runDetailSignals.set(rid, sig);
    }
    return sig;
  };

  const getRunDetail = (rid: string): RunDetailResponse | undefined => {
    if (!rid) return undefined;
    return ensureRunDetailSignal(rid)[0]();
  };

  const patchRunDetailFine = (rid: string, next: RunDetailResponse, bumpStatusMeta: boolean) => {
    detailsCache.set(rid, next);
    latestDetailsSnapshot = { ...latestDetailsSnapshot, [rid]: next };
    const sig = runDetailSignals.get(rid);
    if (sig) sig[1](next);
    if (bumpStatusMeta) {
      setRunStatusVersion((v) => v + 1);
    }
  };

  const setDetailsMap = (
    updater:
      | Record<string, RunDetailResponse>
      | ((prev: Record<string, RunDetailResponse>) => Record<string, RunDetailResponse>),
  ) => {
    const prev = latestDetailsSnapshot;
    const next = typeof updater === "function" ? updater(prev) : updater;
    if (next === prev) return;
    const prevKeys = Object.keys(prev);
    let openRunIds: Set<string> | null = null;
    for (let i = 0; i < prevKeys.length; i++) {
      const k = prevKeys[i];
      if (!(k in next)) {
        detailsCache.delete(k);
        const sig = runDetailSignals.get(k);
        if (sig) sig[1](undefined);
        if (!openRunIds) {
          openRunIds = new Set<string>();
          const map = columnsByWs();
          for (const ws of Object.keys(map)) {
            const cols = map[ws] ?? [];
            for (let c = 0; c < cols.length; c++) {
              for (const rid of cols[c].runIds) openRunIds.add(rid);
            }
          }
          // Also retain signals for Home live mirror columns so they never orphan on "Loading thread…"
          for (const c of homeCombinedColumns()) {
            for (const rid of c.runIds) openRunIds.add(rid);
          }
        }
        // BUG-5: keep signal subscribed while referenced by warm mounted columns
        if (!openRunIds.has(k)) {
          runDetailSignals.delete(k);
        }
      }
    }
    const nextKeys = Object.keys(next);
    for (let i = 0; i < nextKeys.length; i++) {
      const k = nextKeys[i];
      const val = next[k];
      if (detailsCache.get(k) !== val) {
        detailsCache.set(k, val);
        const sig = runDetailSignals.get(k);
        if (sig) sig[1](val);
      }
    }
    latestDetailsSnapshot = next;
    _setDetailsMap(next);
    setRunStatusVersion((v) => v + 1);
  };

  const savedLayout = loadSavedLayout();

  // Workspaces (vertical) -> horizontal strip of columns (restored from localStorage)
  // "home" is always pinned at index 0 as a project-free row for general & scratch chats.
  const [workspaces, setWorkspaces] = createSignal<string[]>(
    ensureHomeAtTop(savedLayout?.workspaces?.length ? savedLayout.workspaces : BASE_WORKSPACES),
  );
  const [activeWorkspace, _setActiveWorkspace] = createSignal<string>(
    savedLayout?.activeWorkspace || "main",
  );
  // Keep up to 4 most-recently visited workspaces mounted in DOM (isolated via
  // content-visibility: hidden + contain: strict) so cycling across workspaces is instant
  // without bloating WebKitGTK memory/GPU pools.
  // Maintain stable array slot order (evict LRU in-place) so Solid <For> never moves DOM nodes.
  const MAX_WARM_WORKSPACES = 4;
  const initialWs = savedLayout?.activeWorkspace || "main";
  const [warmWorkspaces, setWarmWorkspaces] = createSignal<string[]>([initialWs]);
  const warmWsLru: string[] = [initialWs];
  const stripScrollLeftByWs = new Map<string, number>();
  // Progressive 2-phase hydration on cold workspace switch: Frame 0 mounts only the focused
  // column (~3x faster first paint), then Frame 1 hydrates immediate left/right neighbors.
  const [wsHydrateReady, setWsHydrateReady] = createSignal(true);
  let wsHydrateRaf: number | null = null;
  const [lastProjectWs, setLastProjectWs] = createSignal<string>(
    savedLayout?.activeWorkspace && savedLayout.activeWorkspace !== HOME_WS
      ? savedLayout.activeWorkspace
      : "main",
  );
  const [wsEnterDir] = createSignal<"" | "up" | "down">("");
  const setActiveWorkspace = (next: string | ((prev: string) => string)) => {
    const prev = activeWorkspace();
    const target = typeof next === "function" ? next(prev) : next;
    if (prev && prev !== HOME_WS && target === HOME_WS) {
      setLastProjectWs(prev);
    } else if (target && target !== HOME_WS) {
      setLastProjectWs(target);
    }
    if (target !== prev) {
      // Snapshot outgoing strip scrollLeft before it becomes content-visibility: hidden
      const prevStrip = stripRefs.get(prev);
      if (prevStrip && prevStrip.isConnected) {
        stripScrollLeftByWs.set(prev, prevStrip.scrollLeft);
      }
      const lruIdx = warmWsLru.indexOf(target);
      if (lruIdx >= 0) warmWsLru.splice(lruIdx, 1);
      warmWsLru.push(target);

      const wasWarm = warmWorkspaces().includes(target);
      setWarmWorkspaces((cur) => {
        if (cur.includes(target)) return cur;
        if (cur.length < MAX_WARM_WORKSPACES) return [...cur, target];
        // Evict the least-recently-used warm workspace (never evict prev) in-place
        let victimIdx = -1;
        for (const candidate of warmWsLru) {
          if (candidate === target || candidate === prev) continue;
          const idx = cur.indexOf(candidate);
          if (idx >= 0) {
            victimIdx = idx;
            break;
          }
        }
        if (victimIdx < 0) {
          victimIdx = cur.findIndex((w) => w !== prev && w !== target);
        }
        if (victimIdx < 0) return [prev, target];
        const nextWarm = cur.slice();
        const evicted = nextWarm[victimIdx];
        nextWarm[victimIdx] = target;
        const evLru = warmWsLru.indexOf(evicted);
        if (evLru >= 0) warmWsLru.splice(evLru, 1);
        return nextWarm;
      });
      if (!wasWarm) {
        setWsHydrateReady(false);
        if (wsHydrateRaf !== null) cancelAnimationFrame(wsHydrateRaf);
        wsHydrateRaf = requestAnimationFrame(() => {
          wsHydrateRaf = null;
          setWsHydrateReady(true);
        });
      } else {
        // Ensure scrollLeft stays intact when un-hiding a warm workspace
        const savedLeft = stripScrollLeftByWs.get(target);
        if (savedLeft !== undefined) {
          queueMicrotask(() => {
            if (activeWorkspace() !== target) return;
            const s = stripRefs.get(target);
            if (s && s.isConnected && Math.abs(s.scrollLeft - savedLeft) > 2) {
              ignoreStripScrollUntil = performance.now() + 120;
              s.scrollLeft = savedLeft;
            }
          });
        }
      }
    }
    _setActiveWorkspace(target);
  };
  const [columnsByWs, setColumnsByWs] = createSignal<Record<string, StripColumn[]>>(
    { [HOME_WS]: [], ...(savedLayout?.columnsByWs ?? { main: [], review: [] }) },
  );
  const [focusedColByWs, setFocusedColByWs] = createSignal<Record<string, string>>(
    savedLayout?.focusedColByWs ?? {},
  );
  const [homeColOrder, setHomeColOrder] = createSignal<string[]>(
    Array.isArray(savedLayout?.homeColOrder) ? savedLayout.homeColOrder : [],
  );
  const [workspaceDirs, setWorkspaceDirs] = createSignal<Record<string, string>>(
    { ...(savedLayout?.workspaceDirs ?? { main: ".", review: "." }), [HOME_WS]: "" },
  );
  const [sideMeta, setSideMeta] = createSignal<
    Record<string, { parentRunId: string; parentTitle: string }>
  >(savedLayout?.sideMeta ?? {});
  const [removedWorkspaces, setRemovedWorkspaces] = createSignal<string[]>(
    savedLayout?.removedWorkspaces ?? [],
  );
  const [stripScrollTick, setStripScrollTick] = createSignal(0);

  const [compareGroups, setCompareGroups] = createSignal<Record<string, string[]>>({});
  const [raceScorecards, setRaceScorecards] = createSignal<Record<string, RaceEntryResult[]>>({});
  const [raceScoreLoading, setRaceScoreLoading] = createSignal(false);
  const [raceAdoptingId, setRaceAdoptingId] = createSignal("");
  const [homeQuickPrompt, setHomeQuickPrompt] = createSignal(
    safeStorageGet(HOME_QUICK_PROMPT_KEY) || "",
  );
  const [homeQuickProvider, setHomeQuickProvider] = createSignal("");
  const [homeQuickModel, setHomeQuickModel] = createSignal("");
  createEffect(
    () => homeQuickPrompt(),
    (val) => {
      try {
        if (val) localStorage.setItem(HOME_QUICK_PROMPT_KEY, val);
        else localStorage.removeItem(HOME_QUICK_PROMPT_KEY);
      } catch {
        // ignore storage quota errors
      }
    },
  );
  const [homeIssues, setHomeIssues] = createSignal<IssueSummary[]>([]);
  const [homeIssuesLoading, setHomeIssuesLoading] = createSignal(false);
  const [homeIssuesLoaded, setHomeIssuesLoaded] = createSignal(false);
  const [homeIssuesErr, setHomeIssuesErr] = createSignal("");
  const [homeQuickSending, setHomeQuickSending] = createSignal(false);
  const [lastAttentionRunId, setLastAttentionRunId] = createSignal<string>("");

  const [projectCreatorOpen, setProjectCreatorOpen] = createSignal(false);
  const [projectCreatorTab, setProjectCreatorTab] = createSignal<"open" | "create" | "clone">("open");
  const [projectCreatorOpts, setProjectCreatorOpts] = createSignal<ProjectCreatorOptions | null>(null);
  const [importModalOpen, setImportModalOpen] = createSignal(false);
  const [threadInfoOpenByRun, setThreadInfoOpenByRun] = createSignal<Record<string, boolean>>({});
  const [importModalSource, setImportModalSource] = createSignal<ImportInitialSource | undefined>(
    undefined,
  );
  const [importModalCategory, setImportModalCategory] = createSignal<ImportCategory | undefined>(
    undefined,
  );
  const [connectModalOpen, setConnectModalOpen] = createSignal(false);
  const [usageDashOpen, setUsageDashOpen] = createSignal(false);
  const [prInboxOpen, setPrInboxOpen] = createSignal(false);
  const [issuesOpen, setIssuesOpen] = createSignal(false);
  const [themeEditorOpen, setThemeEditorOpen] = createSignal(false);
  const [welcomeOpen, setWelcomeOpen] = createSignal(false);
  const [guestShareTarget, setGuestShareTarget] = createSignal<{ runId: string; title: string } | null>(null);
  const [recentRunIds, setRecentRunIds] = createSignal<string[]>([]);
  const [linkedRemotes, setLinkedRemotes] = createSignal<LinkedRemoteHost[]>([]);
  const [activeRemote, setActiveRemote] = createSignal<{
    id: string;
    name: string;
    url: string;
  } | null>(null);
  const [streamEpoch, setStreamEpoch] = createSignal(0);
  const [sharedBrowser, setSharedBrowser] = createSignal<SharedBrowserUpdate | null>(null);
  const [broadcastOpen, setBroadcastOpen] = createSignal(false);
  const [unreadRunIds, setUnreadRunIds] = createSignal<string[]>([]);
  const [unreadStartIdxByRun, setUnreadStartIdxByRun] = createSignal<Record<string, number>>({});
  const [mutedRunIds, setMutedRunIds] = createSignal<string[]>(
    (() => {
      try {
        const raw = localStorage.getItem("duet.mutedRuns.v1");
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
      } catch {
        return [];
      }
    })(),
  );
  const [quoteInbox, setQuoteInbox] = createSignal<Record<string, { seq: number; text: string }>>({});
  const [liveColCustomWidths, setLiveColCustomWidths] = createSignal<Record<string, number>>({});
  const [resizingColId, setResizingColId] = createSignal<string | null>(null);
  const [ctxMenu, setCtxMenu] = createSignal<{
    x: number;
    y: number;
    title: string;
    items: Array<{
      label: string;
      hint?: string;
      danger?: boolean;
      sep?: boolean;
      onSelect: () => void;
    }>;
  } | null>(null);
  const [closedHistory, setClosedHistory] = createSignal<ClosedPaneEntry[]>([]);
  const [wsModelPrefs, setWsModelPrefs] = createSignal<Record<string, WsModelPref>>(
    loadWsModelPrefs(),
  );
  const [stripDragColId, setStripDragColId] = createSignal<string | null>(null);
  const [stripDropTargetId, setStripDropTargetId] = createSignal<string | null>(null);
  const [pointerDrag, setPointerDrag] = createSignal<{
    kind: "ov-col" | "ov-ws" | "strip-col";
    label: string;
    fromWs: string;
    targetLabel: string;
    x: number;
    y: number;
  } | null>(null);
  const [draftProjMenuId, setDraftProjMenuId] = createSignal<string | null>(null);

  // Cross-device sync with /api/sync/state (shared between Desktop and Duet Mobile)
  let lastSyncedSig = "";
  let syncSaveTimer: ReturnType<typeof setTimeout> | null = null;
  let syncBootstrapped = false;

  const sameWorkspaceState = (
    wsA: string[],
    dirsA: Record<string, string>,
    wsB: string[],
    dirsB: Record<string, string>,
  ): boolean => {
    if (wsA.length !== wsB.length || wsA.some((w, i) => w !== wsB[i])) return false;
    const keysA = Object.keys(dirsA);
    const keysB = Object.keys(dirsB);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => dirsA[k] === dirsB[k]);
  };

  const applyRemoteSyncState = (
    rawJson: string,
    isInitialBoot = false,
  ): { ws: string[]; dirs: Record<string, string>; activeWs: string } | null => {
    try {
      const payload = JSON.parse(rawJson) as {
        workspaces_json?: string;
        workspace_dirs_json?: string;
      };
      const remoteWs = payload.workspaces_json ? (JSON.parse(payload.workspaces_json) as string[]) : [];
      const remoteDirs = payload.workspace_dirs_json
        ? (JSON.parse(payload.workspace_dirs_json) as Record<string, string>)
        : {};
      if (Array.isArray(remoteWs) && remoteWs.length > 0) {
        if (syncSaveTimer) {
          clearTimeout(syncSaveTimer);
          syncSaveTimer = null;
        }
        const localRemoved = isInitialBoot ? new Set(removedWorkspaces()) : new Set<string>();
        const filteredRemote = remoteWs.filter((w) => w === HOME_WS || !localRemoved.has(w));
        const nextWs = ensureHomeAtTop(filteredRemote);
        const nextWsSet = new Set(nextWs);
        let nextDirs: Record<string, string> = { [HOME_WS]: "" };
        setWorkspaceDirs((prevDirs) => {
          const built: Record<string, string> = { [HOME_WS]: "" };
          for (const w of nextWs) {
            if (w === HOME_WS) continue;
            const d = remoteDirs[w] ?? prevDirs[w];
            if (d !== undefined) built[w] = d;
          }
          nextDirs = built;
          return built;
        });
        // If remote explicitly added back a workspace after boot, unmark it from removedWorkspaces
        if (!isInitialBoot) {
          setRemovedWorkspaces((prev) => prev.filter((w) => !nextWsSet.has(w)));
        }
        lastSyncedSig = JSON.stringify({ ws: nextWs, dirs: nextDirs });
        setWorkspaces(nextWs);
        setColumnsByWs((prev) => {
          let changed = false;
          const next: Record<string, StripColumn[]> = {};
          for (const w of nextWs) {
            if (prev[w]) {
              next[w] = prev[w];
            } else {
              next[w] = [];
              changed = true;
            }
          }
          for (const k of Object.keys(prev)) {
            if (!nextWsSet.has(k)) changed = true;
          }
          return changed ? next : prev;
        });
        let nextAct = activeWorkspace();
        if (!nextWsSet.has(nextAct)) {
          nextAct = nextWs.find((w) => w !== HOME_WS) ?? HOME_WS;
          setActiveWorkspace(nextAct);
        }
        setWarmWorkspaces((prev) => {
          const filtered = prev.filter((w) => nextWsSet.has(w));
          return filtered.includes(nextAct) ? filtered : [...filtered.slice(-1), nextAct];
        });
        return { ws: nextWs, dirs: nextDirs, activeWs: nextAct };
      }
    } catch {
      // ignore malformed sync frames
    }
    return null;
  };

  const bootstrapSyncFromServer = (isInitialBoot = true) => {
    const seq = machineSwitchSeq;
    void api
      .syncStateGet()
      .then((remote) => {
        if (seq !== machineSwitchSeq) return;
        const hasRemoteWs =
          remote.version > 0 && Boolean(remote.workspaces_json) && remote.workspaces_json !== "[]";
        let applied: { ws: string[]; dirs: Record<string, string>; activeWs: string } | null = null;
        if (hasRemoteWs) {
          applied = applyRemoteSyncState(JSON.stringify(remote), isInitialBoot);
          // If the server returned non-empty workspaces that failed to parse/apply,
          // do not enable sync writes or overwrite server state with local defaults.
          if (!applied) return;
        }
        if (seq !== machineSwitchSeq) return;
        syncBootstrapped = true;
        // Solid 2.0 defers signal writes until flush, so read the applied values directly
        // instead of re-reading workspaces()/workspaceDirs() synchronously after setters.
        const ws = applied ? applied.ws : workspaces();
        const dirs = applied ? applied.dirs : workspaceDirs();
        const act = applied ? applied.activeWs : activeWorkspace();
        lastSyncedSig = JSON.stringify({ ws, dirs });
        let remoteWs: string[] = [];
        let remoteDirs: Record<string, string> = {};
        try {
          remoteWs = remote.workspaces_json ? (JSON.parse(remote.workspaces_json) as string[]) : [];
          remoteDirs = remote.workspace_dirs_json
            ? (JSON.parse(remote.workspace_dirs_json) as Record<string, string>)
            : {};
        } catch {}
        if (remote.version === 0 || !sameWorkspaceState(ws, dirs, remoteWs, remoteDirs)) {
          if (seq !== machineSwitchSeq) return;
          void api
            .syncStateSave({
              version: remote.version,
              workspaces_json: JSON.stringify(ws),
              workspace_dirs_json: JSON.stringify(dirs),
              active_workspace: act,
              read_cursors_json: "{}",
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        // Keep syncBootstrapped = false so a failed initial GET never lets local defaults
        // clobber server sync_state; SSE reconnect / wake catch-up will bootstrap once reachable.
      });
  };

  createEffect(
    () => ({ ws: workspaces(), dirs: workspaceDirs() }),
    ({ ws, dirs }) => {
      const sig = JSON.stringify({ ws, dirs });
      if (!syncBootstrapped || switchingMachine) return;
      if (sig === lastSyncedSig) return;
      lastSyncedSig = sig;
      if (syncSaveTimer) clearTimeout(syncSaveTimer);
      const seq = machineSwitchSeq;
      syncSaveTimer = setTimeout(() => {
        syncSaveTimer = null;
        if (seq !== machineSwitchSeq || switchingMachine || !syncBootstrapped) return;
        void api
          .syncStateSave({
            version: 0,
            workspaces_json: JSON.stringify(ws),
            workspace_dirs_json: JSON.stringify(dirs),
            active_workspace: activeWorkspace(),
            read_cursors_json: "{}",
          })
          .catch(() => {});
      }, 120);
    },
  );

  // One-time initial cross-device sync bootstrap
  createEffect(
    () => true,
    () => {
      bootstrapSyncFromServer(true);
    },
  );

  const openProjectCreator = (
    initialTab: "open" | "create" | "clone" = "open",
    opts?: ProjectCreatorOptions,
  ) => {
    setProjectCreatorTab(initialTab);
    setProjectCreatorOpts(opts ?? null);
    setProjectCreatorOpen(true);
  };

  const closeProjectCreator = () => {
    setProjectCreatorOpen(false);
    setProjectCreatorOpts(null);
  };

  const openImportModal = (category?: ImportCategory, source?: ImportInitialSource) => {
    setImportModalCategory(category);
    setImportModalSource(source);
    setImportModalOpen(true);
  };

  const handleImportProjects = (projects: Array<{ name: string; path: string }>) => {
    let added = 0;
    const existingDirs = { ...workspaceDirs() };
    const existingPathSet = new Set(
      Object.values(existingDirs)
        .map((d) => d.replace(/\/+$/, ""))
        .filter((d) => d && d !== "."),
    );
    const nextWs = [...workspaces()];
    const nextDirs = { ...existingDirs };
    const nextCols = { ...columnsByWs() };
    for (const p of projects) {
      const cleanDir = p.path.replace(/\/+$/, "");
      if (!cleanDir || existingPathSet.has(cleanDir)) continue;
      const base = p.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "");
      let wsName = base || `proj-${nextWs.length + 1}`;
      let suffix = 2;
      while (nextWs.includes(wsName)) {
        wsName = `${base || "proj"}-${suffix}`;
        suffix += 1;
      }
      nextWs.push(wsName);
      nextDirs[wsName] = cleanDir;
      if (!nextCols[wsName]) nextCols[wsName] = [];
      existingPathSet.add(cleanDir);
      added += 1;
    }
    if (added > 0) {
      const addedSet = new Set(nextWs);
      setRemovedWorkspaces((prev) => prev.filter((w) => !addedSet.has(w)));
      setWorkspaces(ensureHomeAtTop(nextWs));
      setWorkspaceDirs(nextDirs);
      setColumnsByWs(nextCols);
      showToast(`Added ${added} project workspace${added === 1 ? "" : "s"}`);
    }
  };

  const handleThreadsImported = (
    importedRuns: Array<{ run_id: string; workspace: string; title: string; source: string; resumable: boolean; settled?: boolean }>,
    openInStrip: boolean,
  ) => {
    void (async () => {
      await refreshRunsAndUsage();
      for (const info of importedRuns) {
        ensureWorkspaceRegistered(info.workspace || HOME_WS);
      }
      const activeImported =
        importedRuns.length === 1 ? importedRuns : importedRuns.filter((r) => !r.settled);
      const settledCount = importedRuns.filter((r) => r.settled).length;
      if (openInStrip && activeImported.length > 0) {
        let firstColId = "";
        const first = activeImported[0];
        const firstWs = first.workspace || HOME_WS;
        if (first.settled) {
          void api.unarchiveRun(first.run_id).catch(() => {});
          setRuns((prev) =>
            prev.map((r) => (r.id === first.run_id ? { ...r, archived: false, settled_at: 0 } : r)),
          );
        }
        setColumnsByWs((prev) => {
          const next = { ...prev };
          const insertCursorByWs = new Map<string, number>();
          for (const info of activeImported) {
            const ws = info.workspace || HOME_WS;
            const list = [...(next[ws] ?? [])];
            const existing = list.find((c) => c.runIds.includes(info.run_id));
            if (existing) {
              if (info.run_id === first.run_id) firstColId = existing.id;
            } else {
              const cid = makeColId();
              if (info.run_id === first.run_id) firstColId = cid;
              const insertAt = insertCursorByWs.get(ws) ?? resolveInsertIndex(ws, list);
              list.splice(insertAt, 0, {
                id: cid,
                runIds: [info.run_id],
                activePane: 0,
                width: appearance().defaultChatWidth,
              });
              insertCursorByWs.set(ws, insertAt + 1);
            }
            next[ws] = list;
          }
          return next;
        });
        setActiveWorkspace(firstWs);
        setOverviewMode(false);
        setZenFocusMode(false);
        void ensureRunDetail(first.run_id, false);
        if (firstColId) {
          setFocusedColByWs((prev) => ({ ...prev, [firstWs]: firstColId }));
          glideToColumn(firstColId);
        }
      }
      const settledNote = settledCount > 0 && importedRuns.length > 1 ? ` (${settledCount} settled)` : "";
      showToast(
        `Imported ${importedRuns.length} thread${importedRuns.length === 1 ? "" : "s"}${settledNote}`,
      );
    })();
  };

  const openRunByExternalRef = (externalRef: string) => {
    const found = runs().find((r) => r.external_ref === externalRef);
    if (found) {
      jumpToRun(found);
      return;
    }
    void refreshRunsAndUsage().then(() => {
      const after = runs().find((r) => r.external_ref === externalRef);
      if (after) jumpToRun(after);
    });
  };

  const handleImportAndOpen = (info: {
    run_id: string;
    workspace: string;
    title: string;
    source: string;
    resumable: boolean;
    settled?: boolean;
  }) => {
    handleThreadsImported([info], true);
  };

  const isRunUnread = (runId: string) => unreadRunIds().includes(runId);

  const isRunMuted = (runId: string) => Boolean(runId) && mutedRunIds().includes(runId);

  const toggleMuteRun = (runId: string) => {
    if (!runId || isVirtualPaneId(runId)) return;
    setMutedRunIds((prev) => {
      const next = prev.includes(runId) ? prev.filter((x) => x !== runId) : [...prev, runId];
      try {
        localStorage.setItem("duet.mutedRuns.v1", JSON.stringify(next));
      } catch {}
      showToast(next.includes(runId) ? "Muted notifications for this thread" : "Unmuted notifications for this thread");
      return next;
    });
  };

  const markRunUnread = (runId: string) => {
    if (!runId || isVirtualPaneId(runId)) return;
    setUnreadRunIds((prev) => (prev.includes(runId) ? prev : [...prev, runId]));
    setUnreadStartIdxByRun((prev) => {
      if (prev[runId] !== undefined) return prev;
      const stepCount = detailsMap()[runId]?.steps.length ?? 0;
      return { ...prev, [runId]: Math.max(0, stepCount - 1) };
    });
  };

  const clearRunUnreadDivider = (runId: string) => {
    if (!runId) return;
    setUnreadStartIdxByRun((prev) => {
      if (prev[runId] === undefined) return prev;
      const next = { ...prev };
      delete next[runId];
      return next;
    });
  };

  const markRunRead = (runId: string) => {
    if (!runId) return;
    setUnreadRunIds((prev) => (prev.includes(runId) ? prev.filter((x) => x !== runId) : prev));
  };

  // Clear unread hairline divider once the user navigates away from a thread they've read
  let prevViewedRunId = "";
  const noteViewedRun = (runId: string) => {
    if (prevViewedRunId && prevViewedRunId !== runId && !isRunUnread(prevViewedRunId)) {
      clearRunUnreadDivider(prevViewedRunId);
    }
    if (runId && !isVirtualPaneId(runId)) {
      prevViewedRunId = runId;
      setRecentRunIds((prev) => [runId, ...prev.filter((x) => x !== runId)].slice(0, 20));
    }
  };

  // MRU Back / Forward navigation stack across workspaces & columns (Alt+- / Alt+=)
  let navHistory: Array<{ ws: string; colId: string }> = [];
  let navCursor = -1;
  let navWalking = false;

  const recordNavVisit = (ws: string, colId: string) => {
    if (navWalking || !ws) return;
    const cur = navCursor >= 0 ? navHistory[navCursor] : null;
    if (cur && cur.ws === ws && cur.colId === colId) return;
    if (navCursor < navHistory.length - 1) {
      navHistory = navHistory.slice(0, navCursor + 1);
    }
    navHistory.push({ ws, colId });
    if (navHistory.length > 60) {
      navHistory.shift();
    }
    navCursor = navHistory.length - 1;
  };

  const navigateHistory = (delta: -1 | 1) => {
    const nextIdx = navCursor + delta;
    if (nextIdx < 0 || nextIdx >= navHistory.length) {
      showToast(delta < 0 ? "At start of navigation history" : "At latest navigation entry");
      return;
    }
    const entry = navHistory[nextIdx];
    navCursor = nextIdx;
    navWalking = true;
    try {
      ensureWorkspaceRegistered(entry.ws);
      setActiveWorkspace(entry.ws);
      setOverviewMode(false);
      setZenFocusMode(false);
      const cols = columnsForWorkspace(entry.ws);
      const target = cols.find((c) => c.id === entry.colId) ?? cols[cols.length - 1];
      if (target) {
        setFocusedColByWs((prev) => ({ ...prev, [entry.ws]: target.id }));
        const activeId = target.runIds[target.activePane] ?? target.runIds[0];
        if (activeId) {
          markRunRead(activeId);
          noteViewedRun(activeId);
        }
        glideToColumn(target.id, true);
        focusColumnComposer(target.id, entry.ws);
      }
    } finally {
      navWalking = false;
    }
  };

  // Floating context menu helper (clamped cleanly inside viewport)
  const openContextMenu = (
    e: MouseEvent,
    title: string,
    items: Array<{
      label: string;
      hint?: string;
      danger?: boolean;
      sep?: boolean;
      onSelect: () => void;
    }>,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 228;
    const estH = Math.min(360, 36 + items.length * 30);
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 8));
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - estH - 8));
    setCtxMenu({ x, y, title, items });
  };

  const colHasUnread = (col: StripColumn) => {
    const u = unreadRunIds();
    if (u.length === 0) return false;
    return col.runIds.some((id) => u.includes(id));
  };

  const globalDraftDefaults = () => ({
    provider: defaultProvider(),
    effort: defaultEffortSetting(),
    mode: defaultModeSetting(),
  });

  const wsDefaultWorktree = (ws: string): boolean => {
    if (isHomeWorkspace(ws)) return false;
    return Boolean(wsModelPrefs()[ws]?.defaultWorktree);
  };

  const wsDefaultModelPref = (ws: string): WsModelPref =>
    resolveDraftDefaultsForWorkspace(ws, globalDraftDefaults(), wsModelPrefs());

  const applyRepoDefaultsToDraft = (draftId: string, cwd: string, targetWs: string) => {
    const cleanCwd = (cwd || "").trim();
    if (isHomeWorkspace(targetWs) || !cleanCwd || cleanCwd === ".") return;
    if (wsModelPrefs()[targetWs]) return;
    void loadRepoConfig(cleanCwd).then((rc) => {
      if (!rc?.found) return;
      setDrafts((prev) => {
        const cur = prev[draftId];
        if (!cur) return prev;
        if ((cur.cwd || "").trim() !== cleanCwd) return prev;
        if (cur.workspace && cur.workspace !== targetWs) return prev;
        const nextProv = rc.provider || cur.provider;
        const nextModel = rc.model || cur.model;
        const nextEffort = rc.effort || cur.effort;
        if (nextProv === cur.provider && nextModel === cur.model && nextEffort === cur.effort) {
          return prev;
        }
        return {
          ...prev,
          [draftId]: { ...cur, provider: nextProv, model: nextModel, effort: nextEffort },
        };
      });
    });
  };

  const rememberWsModelPref = (ws: string, patch: Partial<WsModelPref>) => {
    if (!isHomeWorkspace(ws)) {
      setWsModelPrefs((prev) => {
        const cur = prev[ws] ?? {
          provider: defaultProvider(),
          model: "",
          effort: defaultEffortSetting(),
          mode: defaultModeSetting(),
        };
        const next = { ...prev, [ws]: { ...cur, ...patch } };
        try {
          localStorage.setItem(WS_MODEL_PREFS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    }
    if (overviewMode()) {
      scrollOvToTarget(ws);
    }
  };
  const [notifyEnabled, setNotifyEnabled] = createSignal<boolean>(
    safeStorageGet("duet.notify") === "1",
  );
  const [drafts, setDrafts] = createSignal<Record<string, DraftState>>(loadSavedDrafts());
  const [terminalsMap, setTerminalsMap] = createSignal<Record<string, TerminalInfo>>({});
  const [terminalSurfaces, setTerminalSurfaces] = createSignal<
    Record<string, TerminalSurfaceState>
  >({});
  const closeTerminalPaneSessions = (paneId: string) => {
    if (paneId.startsWith("term-pending-") || paneId.startsWith("__term_pending__:")) return;
    const surface = terminalSurfaces()[paneId];
    const idsToDispose = surface ? collectSurfaceTerminalIds(surface) : [paneId];
    // Mark all terminal IDs as disposing BEFORE unmounting so TerminalSlot skips redundant
    // LRU stashing and schedules heavy WebGL2/xterm.dispose() right after the close frame paints.
    for (const tid of idsToDispose) {
      markTerminalDisposing(tid);
      void api.closeTerminal(tid).catch(() => {});
    }
    if (surface) {
      setTerminalSurfaces((prev) => {
        if (!(paneId in prev)) return prev;
        const next = { ...prev };
        delete next[paneId];
        return next;
      });
    }
    setTerminalsMap((prev) => {
      if (!(paneId in prev)) return prev;
      const next = { ...prev };
      delete next[paneId];
      return next;
    });
  };
  const closeAllActiveHostTerminals = () => {
    disposeAllDetachedTerminals();
    const idsToClose = new Set<string>();
    const surfaces = terminalSurfaces();
    for (const paneId of Object.keys(terminalsMap())) {
      const surface = surfaces[paneId];
      if (surface) {
        for (const tid of collectSurfaceTerminalIds(surface)) {
          idsToClose.add(tid);
        }
      } else {
        idsToClose.add(paneId);
      }
    }
    for (const surface of Object.values(surfaces)) {
      for (const tid of collectSurfaceTerminalIds(surface)) {
        idsToClose.add(tid);
      }
    }
    for (const tid of idsToClose) {
      void api.closeTerminal(tid).catch(() => {});
    }
  };
  const [filesPanesMap, setFilesPanesMap] = createSignal<
    Record<string, { dir: string; path?: string; line?: number }>
  >({});
  const [diffPanesMap, setDiffPanesMap] = createSignal<Record<string, { dir: string }>>({});
  const [prPanesMap, setPrPanesMap] = createSignal<
    Record<string, { pr: PrReference; dir: string; sourceRunId?: string }>
  >({});
  const [previewPanesMap, setPreviewPanesMap] = createSignal<Record<string, { url: string }>>({});
  const [imagePanesMap, setImagePanesMap] = createSignal<Record<string, { url: string; name: string }>>({});
  const [draftAttachPulse, setDraftAttachPulse] = createSignal<Record<string, number>>({});
  const [draftVoiceInterim, setDraftVoiceInterim] = createSignal<Record<string, string>>({});
  const [soundEnabled, setSoundEnabled] = createSignal(true);
  const [autoMinimizeSides, setAutoMinimizeSides] = createSignal(false);
  const [autoAuditConductor, setAutoAuditConductor] = createSignal(false);
  const [lightboxImage, setLightboxImage] = createSignal<{
    url: string;
    name: string;
    images?: string[];
    initialIndex?: number;
  } | null>(null);

  // Global event bridges: image clicks from sandboxed HtmlRenderCard / RichText & control-plane 403 session expiry
  createEffect(
    () => true,
    () => {
      const onPreviewImg = (ev: Event) => {
        const d = (ev as CustomEvent<{
          url?: string;
          name?: string;
          images?: string[];
          initialIndex?: number;
        }>).detail;
        if (!d || typeof d.url !== "string" || !d.url) return;
        setLightboxImage({
          url: d.url,
          name: d.name || "Image",
          images: d.images,
          initialIndex: d.initialIndex,
        });
      };
      const onSessionExpired = () => {
        setServerUpdated(true);
      };
      window.addEventListener("duet:preview-image", onPreviewImg);
      window.addEventListener("duet:session-expired", onSessionExpired);
      return () => {
        window.removeEventListener("duet:preview-image", onPreviewImg);
        window.removeEventListener("duet:session-expired", onSessionExpired);
      };
    },
  );

  // Modes: Normal Workspace Strip | Single-Thread Focus Mode (Alt+F) | Expanded-Out Overview (Alt+O)
  const [overviewMode, setOverviewMode] = createSignal(false);
  const [, setOverviewMounted] = createSignal(false);
  const [overviewClosing, setOverviewClosing] = createSignal(false);
  const [overviewAnim, setOverviewAnim] = createSignal(false);
  const [overviewSettled, setOverviewSettled] = createSignal(false);
  const [, setOvExitOrigin] = createSignal<string>("");
  let overviewCloseTimer: ReturnType<typeof setTimeout> | null = null;
  let overviewSettleTimer: ReturnType<typeof setTimeout> | null = null;
  const [zenFocusMode, setZenFocusMode] = createSignal(false);
  const lastNonTermColByWs = new Map<string, string>();
  const [quickSnoozeTarget, setQuickSnoozeTarget] = createSignal<{
    runId: string;
    title: string;
    isRateLimited?: boolean;
  } | null>(null);

  const [homeMode, setHomeMode] = createSignal<"conductor" | "default">(
    safeStorageGet("duet.home.mode") === "default" ? "default" : "conductor",
  );
  const [homeIssuesExpanded, setHomeIssuesExpanded] = createSignal(false);
  const [homeFeedScope, setHomeFeedScope] = createSignal<HomeFeedScope>(
    safeStorageGet(HOME_FEED_SCOPE_STORAGE_KEY) === "all" ? "all" : "live",
  );
  const setHomeFeedScopeValue = (next: HomeFeedScope, announce = false) => {
    setHomeFeedScope(next);
    try {
      localStorage.setItem(HOME_FEED_SCOPE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
    if (announce) {
      const counts = liveRunEntries();
      showToast(
        next === "all"
          ? `Home: All Open threads (${counts.allOpenCount})`
          : `Home: Live threads only (${counts.liveCount})`,
      );
    }
  };
  const toggleHomeFeedScope = () => {
    if (!isHomeWorkspace(activeWorkspace())) {
      setHomeFeedScopeValue("all", false);
      goToWorkspace(HOME_WS);
      const counts = liveRunEntries();
      showToast(`Home: All Open threads (${counts.allOpenCount})`);
      return;
    }
    const next: HomeFeedScope = homeFeedScope() === "all" ? "live" : "all";
    setHomeFeedScopeValue(next, true);
  };
  const [homeViewMode, setHomeViewMode] = createSignal<HomeViewMode>(
    safeStorageGet(HOME_VIEW_MODE_STORAGE_KEY) === "board" ? "board" : "strip",
  );
  const [boardSelectedCardId, setBoardSelectedCardId] = createSignal<string | null>(null);
  const [boardPeekTarget, setBoardPeekTarget] = createSignal<BoardPeekTarget | null>(null);
  const [boardPeekCompanion, setBoardPeekCompanion] = createSignal<BoardPeekCompanion | null>(null);
  const [boardPeekFocusSlot, setBoardPeekFocusSlot] = createSignal<"parent" | "companion">("parent");
  const [boardAttachedCompanions, setBoardAttachedCompanions] = createSignal<
    Record<string, AttachedCompanionEntry[]>
  >({});
  const [boardWorkspaceFilter, setBoardWorkspaceFilter] = createSignal<string | null>(null);
  const isHomeBoardActive = () =>
    activeWorkspace() === HOME_WS && homeViewMode() === "board" && !overviewMode();
  let boardPeekFocusSeq = 0;

  // WebKitGTK (duet-desktop) can wedge document/IM focus if a focused <textarea> or
  // <input> inside the side-peek drawer is unmounted directly during a keydown handler.
  // Always blur any active element inside the closing scope and shift focus to a live
  // connected element BEFORE clearing the Solid signal that unmounts the drawer.
  const releaseBoardPeekFocus = (
    scope: "drawer" | "companion" = "drawer",
    restoreToBoard = true,
  ) => {
    const seq = ++boardPeekFocusSeq;
    const ae = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const containerSel = scope === "companion" ? ".kb-peek-pane-companion" : ".kb-peek-drawer";
    const inScope = Boolean(ae && ae.closest(containerSel));
    if (inScope && ae) {
      ae.blur();
    }
    if (scope === "companion") {
      const parentRoot = document.querySelector(".kb-peek-pane-parent") as HTMLElement | null;
      const parentTarget = (parentRoot?.querySelector("textarea.tp-input:not(:disabled)") ??
        parentRoot?.querySelector(".xterm-helper-textarea")) as HTMLElement | null;
      if (parentTarget && parentTarget.isConnected) {
        parentTarget.focus({ preventScroll: true });
      } else if (inScope) {
        const boardRoot = document.querySelector(".kb-root") as HTMLElement | null;
        if (boardRoot && boardRoot.isConnected) {
          boardRoot.focus({ preventScroll: true });
        }
      }
      return;
    }
    if (!restoreToBoard) return;
    const focusBoardRoot = () => {
      const cur = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (cur && cur !== document.body && cur.isConnected && !cur.closest(".kb-peek-drawer")) {
        return;
      }
      const boardRoot = document.querySelector(".kb-root") as HTMLElement | null;
      if (boardRoot && boardRoot.isConnected) {
        boardRoot.focus({ preventScroll: true });
      }
    };
    focusBoardRoot();
    requestAnimationFrame(() => {
      if (seq !== boardPeekFocusSeq || boardPeekTarget()) return;
      focusBoardRoot();
    });
  };

  const pruneBoardCompanionById = (paneId: string) => {
    if (boardPeekCompanion()?.id === paneId) {
      releaseBoardPeekFocus("companion");
      setBoardPeekCompanion(null);
      setBoardPeekFocusSlot("parent");
    }
    setBoardAttachedCompanions((prev) => {
      let changed = false;
      const next: Record<string, AttachedCompanionEntry[]> = {};
      for (const [parentId, list] of Object.entries(prev)) {
        const filtered = list.filter((x) => x.id !== paneId);
        if (filtered.length !== list.length) {
          changed = true;
        }
        if (filtered.length > 0) {
          next[parentId] = filtered;
        }
      }
      return changed ? next : prev;
    });
  };

  const setHomeViewModeValue = (next: HomeViewMode, announce = false) => {
    if (next !== "board" && boardPeekTarget()) {
      releaseBoardPeekFocus("drawer", false);
    }
    setHomeViewMode(next);
    setZenFocusMode(false);
    try {
      localStorage.setItem(HOME_VIEW_MODE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
    if (announce) {
      showToast(next === "board" ? "Home: Kanban Board mode" : "Home: Horizontal Strip mode");
    }
  };
  const toggleHomeViewMode = () => {
    if (!isHomeWorkspace(activeWorkspace())) {
      setHomeViewModeValue("board", false);
      goToWorkspace(HOME_WS);
      showToast("Home: Kanban Board mode");
      return;
    }
    const next: HomeViewMode = homeViewMode() === "board" ? "strip" : "board";
    setHomeViewModeValue(next, true);
  };
  const [autoTileWorkers, setAutoTileWorkers] = createSignal<boolean>(
    safeStorageGet("duet.conductor.autoTile") === "1",
  );
  const toggleAutoTileWorkers = () => {
    setAutoTileWorkers((v) => {
      const next = !v;
      try {
        localStorage.setItem("duet.conductor.autoTile", next ? "1" : "0");
      } catch {}
      return next;
    });
  };
  const autoTiledRunIds = new Set<string>();

  // Per-draft inline folder editor toggle
  const [editingCwdDraft, setEditingCwdDraft] = createSignal("");

  // Settings Modal + Customizable Keybinds
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [settingsTab, setSettingsTab] = createSignal<SettingsTabId>("general");
  const [settingsFocusWorkspace, setSettingsFocusWorkspace] = createSignal("");
  const openWorkspaceSettings = (ws = "") => {
    setSettingsFocusWorkspace(ws && ws !== HOME_WS ? ws : "");
    setSettingsTab("projects");
    setSettingsOpen(true);
  };
  const [defaultEffortSetting, setDefaultEffortSetting] = createSignal("");
  const [defaultModeSetting, setDefaultModeSetting] = createSignal("default");
  const [keybinds, setKeybinds] = createSignal<KeybindMap>(loadKeybinds());
  const [appearance, setAppearance] = createSignal<AppearancePrefs>(loadAppearance());
  applyAppearance(appearance());

  const updateAppearance = (patch: Partial<AppearancePrefs>) => {
    setAppearance((prev) => {
      const next = { ...prev, ...patch };
      saveAndApplyAppearance(next);
      return next;
    });
  };

  createEffect(
    () => true,
    () => {
      if (typeof window === "undefined") return;
      const onToolVisChange = (e: Event) => {
        const mode = (e as CustomEvent<"all" | "hide_ok" | "zen">).detail;
        if (mode !== "all" && mode !== "hide_ok" && mode !== "zen") return;
        if (appearance().toolVisibility === mode) return;
        setAppearance((prev) => {
          const next = { ...prev, toolVisibility: mode };
          try {
            localStorage.setItem("duet.appearance.v1", JSON.stringify(next));
          } catch {}
          return next;
        });
      };
      window.addEventListener("duet:tool-visibility-change", onToolVisChange);
      onCleanup(() => window.removeEventListener("duet:tool-visibility-change", onToolVisChange));
    },
  );

  const updateKeybind = (action: KeybindActionId, chord: string) => {
    setKeybinds((prev) => {
      const next = { ...prev, [action]: chord };
      saveKeybinds(next);
      return next;
    });
  };

  const applyKeybinds = (next: KeybindMap) => {
    saveKeybinds(next);
    setKeybinds({ ...next });
  };

  const resetKeybinds = () => {
    const def = resetAllKeybinds();
    setKeybinds(def);
  };

  // Drag-and-Drop in Navigator (Overview & Sidebar columns, threads & workspace rows)
  const [dragging, setDragging] = createSignal<DragPayload | null>(null);
  const [dropTargetWs, setDropTargetWs] = createSignal<string>("");
  const [dropTargetCol, setDropTargetCol] = createSignal<string>("");
  const [draggingWs, setDraggingWs] = createSignal<string | null>(null);
  const [dropWsTarget, setDropWsTarget] = createSignal<{
    ws: string;
    pos: "before" | "after";
  } | null>(null);
  const [ctrlPeek, setCtrlPeek] = createSignal(false);
  const [altPeek, setAltPeek] = createSignal(false);
  let sidebarJumpFn: ((idx1Based: number) => boolean) | null = null;
  let toggleActiveScopeFn: (() => "all" | "active" | "waiting") | null = null;
  const [navScopeState, setNavScopeState] = createSignal<"all" | "active" | "waiting">(loadNavScope());

  // Command Palette / Code Lab modal
  const [modalOpen, setModalOpen] = createSignal(false);
  const [modalMode, setModalMode] = createSignal<"palette" | "threads">("palette");
  const [toastState, setToastState] = createSignal<{
    text: string;
    undoLabel?: string;
    onUndo?: () => void;
    actionLabel?: string;
    onClick?: () => void;
  } | null>(null);
  const [errorNotices, setErrorNotices] = createSignal<ErrorNotice[]>([]);
  const showHomeBoardToggle = createMemo(() =>
    shouldShowHomeBoardToggle({
      mode: normalizeInterfaceMode(appearance().interfaceMode),
      homeViewMode: homeViewMode(),
    }),
  );
  const [nowMs, setNowMs] = createSignal(Date.now());

  // Unified Navigator pin/peek state (defaults to pinned on desktop >= 900px, forced transient drawer below 768px)
  const [isMobileViewport, setIsMobileViewport] = createSignal(
    typeof window !== "undefined" ? window.innerWidth < 768 : false,
  );
  if (typeof window !== "undefined") {
    const mql = window.matchMedia?.("(max-width: 767px)");
    const syncViewport = () => {
      const mobile = mql ? mql.matches : window.innerWidth < 768;
      setIsMobileViewport(mobile);
      if (mobile) {
        setVtabsHoverPeek(false);
        setSettledDrawerOpen(false);
      }
    };
    mql?.addEventListener("change", syncViewport);
    window.addEventListener("resize", syncViewport, { passive: true });
    onCleanup(() => {
      mql?.removeEventListener("change", syncViewport);
      window.removeEventListener("resize", syncViewport);
    });
  }

  const initialNavPinned = (() => {
    const saved = safeStorageGet("duet.ui.navPinned");
    if (saved === "1") return true;
    if (saved === "0") return false;
    return typeof window !== "undefined" ? window.innerWidth >= 900 : true;
  })();
  const [settledDrawerOpen, setSettledDrawerOpen] = createSignal(false);
  const [vtabsPinned, setVtabsPinned] = createSignal(initialNavPinned);
  const effectiveNavPinned = createMemo(() => !isMobileViewport() && vtabsPinned());
  const [vtabsHoverPeek, setVtabsHoverPeek] = createSignal(false);
  const [, setVtabsMounted] = createSignal(true);
  let vtabsHoverTimer: number | null = null;
  let vtabsHoverSuppressUntil = 0;

  // Right-edge touch pull-to-spawn gesture (mobile web / touchscreens)
  const EDGE_SPAWN_OPTIONS = [
    { id: "chat", label: "+ New Chat" },
    { id: "side", label: "✦ Side Chat" },
    { id: "term", label: ">_ Terminal" },
    { id: "files", label: "Files" },
    { id: "diff", label: "Diff" },
  ] as const;
  const [edgeSpawnOpen, setEdgeSpawnOpen] = createSignal(false);
  const [edgeSpawnIdx, setEdgeSpawnIdx] = createSignal(0);
  let edgeTouchStart: { x: number; y: number } | null = null;

  const inboxVisible = createMemo(
    () => settledDrawerOpen() || vtabsHoverPeek() || effectiveNavPinned(),
  );

  const openVtabsHoverPeek = () => {
    if (isMobileViewport() || performance.now() < vtabsHoverSuppressUntil) return;
    if (altPeek() || overviewMode() || effectiveNavPinned() || settledDrawerOpen()) return;
    if (vtabsHoverTimer !== null) {
      window.clearTimeout(vtabsHoverTimer);
      vtabsHoverTimer = null;
    }
    setVtabsMounted(true);
    setVtabsHoverPeek(true);
  };

  const cancelVtabsHoverClose = () => {
    if (vtabsHoverTimer !== null) {
      window.clearTimeout(vtabsHoverTimer);
      vtabsHoverTimer = null;
    }
  };

  const scheduleCloseVtabsHoverPeek = () => {
    if (!vtabsHoverPeek() || settledDrawerOpen() || effectiveNavPinned()) return;
    if (pointerDrag()) return;
    if (vtabsHoverTimer !== null) window.clearTimeout(vtabsHoverTimer);
    vtabsHoverTimer = window.setTimeout(() => {
      vtabsHoverTimer = null;
      if (settledDrawerOpen() || effectiveNavPinned() || pointerDrag()) return;
      const ae = document.activeElement instanceof Element ? (document.activeElement as HTMLElement) : null;
      if (ae && ae.closest(".nav-surface") && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA")) {
        return;
      }
      setVtabsHoverPeek(false);
    }, 230);
  };

  const dismissUnpinnedInbox = (suppressMs = 340) => {
    cancelVtabsHoverClose();
    if (suppressMs > 0) vtabsHoverSuppressUntil = performance.now() + suppressMs;
    setVtabsHoverPeek(false);
    if (!effectiveNavPinned()) setSettledDrawerOpen(false);
  };

  const toggleVtabsPinned = () => {
    cancelVtabsHoverClose();
    if (isMobileViewport()) {
      setVtabsHoverPeek(false);
      setSettledDrawerOpen((v) => !v);
      return;
    }
    setVtabsPinned((v) => {
      const next = !v;
      try {
        localStorage.setItem("duet.ui.navPinned", next ? "1" : "0");
      } catch {}
      setSettledDrawerOpen(false);
      setVtabsHoverPeek(false);
      if (!next) vtabsHoverSuppressUntil = performance.now() + 340;
      return next;
    });
  };
  const [liveColWidths, setLiveColWidths] = createSignal<Record<string, ColumnWidthPreset>>({});
  const [liveActivityHints, setLiveActivityHints] = createSignal<Record<string, string>>({});
  const [usageSummary, setUsageSummary] = createSignal<UsageSummaryResponse | null>(null);
  const [remoteConnections, setRemoteConnections] = createSignal<ConnectionRecord[]>([]);
  const [workspacePresets, setWorkspacePresets] = createSignal<Record<string, WorkspacePreset>>({});
  const [queuedByRun, setQueuedByRun] = createSignal<QueuedByRunMap>(loadQueuedByRun());
  const [justLaunchedRunIds, setJustLaunchedRunIds] = createSignal<Set<string>>(new Set());
  const drainingQueuedRunIds = new Set<string>();
  const idleDrainTimers = new Map<string, number>();

  const colElementRefs = new Map<string, HTMLElement>();
  const ovRibbonRefs = new Map<string, HTMLElement>();
  const ovStripRefs = new Map<string, HTMLDivElement>();
  const ovSlotRefs = new Map<string, HTMLDivElement>();
  let ovContainerRef: HTMLDivElement | undefined;
  let sidebarScrollRef: HTMLDivElement | undefined;
  let stripShellRef: HTMLDivElement | undefined;
  const stripRefs = new Map<string, HTMLDivElement>();
  const registerElRef = <T extends HTMLElement>(map: Map<string, T>, key: string, el: T) => {
    map.set(key, el);
    onCleanup(() => {
      if (map.get(key) === el) map.delete(key);
    });
  };
  const getActiveStrip = () => stripRefs.get(activeWorkspace());
  let glideSeq = 0;
  let stripScrollRaf: number | null = null;
  let stripScrollSettleTimer: number | null = null;
  let ignoreStripScrollUntil = 0;
  let stripFlipAnims: Animation[] = [];
  let stripFlipRaf: number | null = null;
  let stripFlipSeq = 0;
  let resizeGlideTimer: number | null = null;
  let focusComposerSeq = 0;

  let lastStripInnerW = -1;
  let lastStripShellEl: HTMLElement | null = null;
  const syncStripInnerWidth = () => {
    const shell = stripShellRef;
    if (!shell || !shell.isConnected) return;
    const gaps = appearance().columnGaps;
    const padX = gaps === "none" ? 0 : gaps === "compact" ? 12 : 16;
    const innerW = Math.max(320, Math.floor(shell.clientWidth - padX));
    if (innerW > 0 && (innerW !== lastStripInnerW || shell !== lastStripShellEl)) {
      lastStripInnerW = innerW;
      lastStripShellEl = shell;
      shell.style.setProperty("--strip-inner-w", `${innerW}px`);
    }
  };

  const blurStaleColumnInput = (targetColId: string) => {
    const ae = document.activeElement instanceof Element ? (document.activeElement as HTMLElement) : null;
    if (!ae || ae === document.body) return;
    const aeCol = ae.closest(".strip-col, .strip-col-warm, .kb-peek-drawer");
    if (!aeCol) return;
    const targetEl = targetColId ? colElementRefs.get(targetColId) : null;
    if (targetEl && aeCol === targetEl) return;
    ae.blur();
  };

  const findFocusedComposerTextarea = (colId = focusedColId()): HTMLTextAreaElement | null => {
    if (overviewMode()) return null;
    if (isHomeBoardActive()) {
      if (!boardPeekTarget()) return null;
      const scopeSel =
        boardPeekFocusSlot() === "companion" && boardPeekCompanion()
          ? ".kb-peek-pane-companion textarea.tp-input"
          : ".kb-peek-pane-parent textarea.tp-input";
      const peekTa = (document.querySelector(scopeSel) ??
        document.querySelector(".kb-peek-drawer textarea.tp-input")) as HTMLTextAreaElement | null;
      if (!peekTa || peekTa.disabled || peekTa.readOnly) return null;
      return peekTa;
    }
    const rootEl = zenFocusMode()
      ? (document.querySelector(".zen-column") as HTMLElement | null)
      : colId
        ? (colElementRefs.get(colId) ?? null)
        : null;
    if (!rootEl || !rootEl.isConnected) return null;
    if (!zenFocusMode()) {
      const col = activeColumns().find((c) => c.id === colId);
      if (col?.collapsed) return null;
    }
    const ta = (rootEl.querySelector(".strip-pane-slot.pane-focused textarea.tp-input") ??
      rootEl.querySelector(".strip-pane-slot:not(.tab-hidden) textarea.tp-input") ??
      rootEl.querySelector("textarea.tp-input")) as HTMLTextAreaElement | null;
    if (!ta || ta.disabled || ta.readOnly) return null;
    return ta;
  };

  const focusColumnComposer = (colId: string, ws = activeWorkspace()) => {
    if (!colId || ws !== activeWorkspace() || overviewMode()) return;
    if (isHomeBoardActive()) {
      blurStaleColumnInput("");
      return;
    }
    blurStaleColumnInput(colId);
    const seq = ++focusComposerSeq;
    const tryFocus = (attempt = 0) => {
      if (seq !== focusComposerSeq) return;
      if (ws !== activeWorkspace() || overviewMode() || isHomeBoardActive()) return;
      if (focusedColId() !== colId) return;
      if (document.querySelector(".modal-backdrop")) return;
      const ae = document.activeElement as HTMLElement | null;
      const aeIsEditable =
        !!ae &&
        (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable);
      if (
        ae?.closest?.(".modal-backdrop, .glass-menu") ||
        (aeIsEditable && ae?.closest?.(".nav-surface"))
      ) {
        return;
      }
      const rootEl = zenFocusMode()
        ? (document.querySelector(".zen-column") as HTMLElement | null)
        : (colElementRefs.get(colId) ?? null);
      if (!rootEl || !rootEl.isConnected) {
        if (attempt < 8) requestAnimationFrame(() => tryFocus(attempt + 1));
        return;
      }
      // If user is already focused inside another editable control in THIS SAME column (e.g. find/rename), keep it.
      if (
        ae &&
        rootEl.contains(ae) &&
        (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)
      ) {
        return;
      }
      const ta = (rootEl.querySelector(".strip-pane-slot.pane-focused textarea.tp-input") ??
        rootEl.querySelector(".strip-pane-slot:not(.tab-hidden) textarea.tp-input") ??
        rootEl.querySelector("textarea.tp-input") ??
        rootEl.querySelector(".strip-pane-slot.pane-focused .xterm-helper-textarea")) as HTMLElement | null;
      if (ta) {
        ta.focus({ preventScroll: true });
        return;
      }
      if (attempt < 8) requestAnimationFrame(() => tryFocus(attempt + 1));
    };
    tryFocus(0);
  };

  // Untransformed layout offsets relative to a scroll container (immune to CSS scale3d transitions).
  const offsetLeftIn = (el: HTMLElement, ancestor: HTMLElement): number => {
    let x = 0;
    let cur: HTMLElement | null = el;
    let hops = 0;
    while (cur && cur !== ancestor && hops < 12) {
      x += cur.offsetLeft;
      cur = cur.offsetParent as HTMLElement | null;
      hops += 1;
    }
    return x;
  };

  const offsetTopIn = (el: HTMLElement, ancestor: HTMLElement): number => {
    let y = 0;
    let cur: HTMLElement | null = el;
    let hops = 0;
    while (cur && cur !== ancestor && hops < 12) {
      y += cur.offsetTop;
      cur = cur.offsetParent as HTMLElement | null;
      hops += 1;
    }
    return y;
  };

  const scrollOvToTarget = (ws: string, colId?: string, instant = false) => {
    const runScroll = (attempt = 0) => {
      const ovEl = ovContainerRef;
      const ribbonEl = ovRibbonRefs.get(ws);
      if (!ovEl || !ribbonEl || !ribbonEl.isConnected) {
        if (attempt < 4) requestAnimationFrame(() => runScroll(attempt + 1));
        return;
      }
      // Use untransformed offsetTop/offsetLeft so zoom-in scale3d never skews scroll math
      const relTop = offsetTopIn(ribbonEl, ovEl);
      const ribH = ribbonEl.offsetHeight;
      const padY = 24;
      const visTop = ovEl.scrollTop;
      const visBot = visTop + ovEl.clientHeight;
      let nextTop: number | null = null;
      if (relTop < visTop + padY || relTop + ribH > visBot - padY) {
        nextTop = Math.max(0, relTop - Math.max(padY, (ovEl.clientHeight - ribH) / 2));
      }

      const stripEl = ovStripRefs.get(ws);
      const cols = columnsByWs()[ws] ?? [];
      const resolvedColId = colId || focusedColByWs()[ws] || cols[cols.length - 1]?.id || "";
      const slotEl = resolvedColId ? ovSlotRefs.get(resolvedColId) : undefined;
      let nextLeft: number | null = null;
      if (stripEl && slotEl && slotEl.isConnected) {
        const relLeft = offsetLeftIn(slotEl, stripEl);
        const slotW = slotEl.offsetWidth;
        const padX = 24;
        const visLeft = stripEl.scrollLeft;
        const visRight = visLeft + stripEl.clientWidth;
        if (relLeft < visLeft + padX || relLeft + slotW > visRight - padX) {
          nextLeft = Math.max(0, relLeft - Math.max(padX, (stripEl.clientWidth - slotW) / 2));
        }
      }

      if (nextTop !== null) {
        springScrollTo(ovEl, "top", nextTop, { instant, omega: 36 });
      }
      if (nextLeft !== null && stripEl) {
        springScrollTo(stripEl, "left", nextLeft, { instant, omega: 36 });
      }
    };
    if (instant) queueMicrotask(() => runScroll(0));
    else runScroll(0);
  };

  const scheduleStripHydrate = () => {
    if (stripScrollRaf !== null) return;
    stripScrollRaf = requestAnimationFrame(() => {
      stripScrollRaf = null;
      setStripScrollTick((t) => t + 1);
    });
  };

  const cancelStripGlide = () => {
    cancelSpringScroll(getActiveStrip(), "left");
  };

  const animateStripScroll = (container: HTMLElement, targetLeft: number, instant = false) => {
    const reduced = appearance().motion === "reduced";
    ignoreStripScrollUntil = performance.now() + (instant || reduced ? 100 : 320);
    springScrollTo(container, "left", targetLeft, {
      instant: instant || reduced,
      omega: 34,
      onComplete: () => {
        ignoreStripScrollUntil = performance.now() + 100;
        scheduleStripHydrate();
      },
    });
  };

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  const showToast = (
    text: string,
    opts?: { undoLabel?: string; onUndo?: () => void; actionLabel?: string; onClick?: () => void },
  ) => {
    if (toastTimer) clearTimeout(toastTimer);
    setToastState({
      text,
      undoLabel: opts?.undoLabel,
      onUndo: opts?.onUndo,
      actionLabel: opts?.actionLabel,
      onClick: opts?.onClick,
    });
    toastTimer = setTimeout(() => {
      setToastState(null);
      toastTimer = null;
    }, opts?.onUndo || opts?.onClick ? 5500 : 4200);
  };
  let errorNoticeSeq = 0;
  const dismissError = (id: string) => {
    setErrorNotices((prev) => prev.filter((item) => item.id !== id));
  };
  const clearErrors = () => {
    setErrorNotices([]);
  };
  const showError = (msg: string, opts?: ErrorNoticeOptions) => {
    const clean = (msg || "").trim() || "Something went wrong";
    setErrorNotices((prev) => {
      const existingIdx = prev.findIndex((item) => item.message === clean);
      if (existingIdx >= 0) {
        const existing = prev[existingIdx];
        const updated: ErrorNotice = {
          ...existing,
          count: existing.count + 1,
          createdAt: Date.now(),
          retryLabel: opts?.retryLabel ?? existing.retryLabel,
          onRetry: opts?.onRetry ?? existing.onRetry,
        };
        const rest = prev.filter((_, idx) => idx !== existingIdx);
        return [...rest, updated];
      }
      const next: ErrorNotice = {
        id: `err-${Date.now()}-${++errorNoticeSeq}`,
        message: clean,
        count: 1,
        createdAt: Date.now(),
        retryLabel: opts?.retryLabel,
        onRetry: opts?.onRetry,
      };
      return [...prev.slice(-4), next];
    });
  };

  const focusRunById = (runId: string) => {
    const clean = runId.trim();
    if (!clean) return;
    const found = runsById().get(clean);
    if (found) {
      jumpToRun(found);
      return;
    }
    void api
      .runDetail(clean)
      .then((d) => {
        setDetailsMap((prev) => ({ ...prev, [d.run.id]: d }));
        jumpToRun(d.run);
      })
      .catch(() => {});
  };

  // Explicit project workspaces (no phantom trailing ws-N rows — use Home or "+ Add workspace")
  const visibleWorkspaces = createMemo(() => workspaces());

  const runsById = createMemo(() => {
    const map = new Map<string, RunRecord>();
    for (const r of runs()) map.set(r.id, r);
    return map;
  });

  const mentionThreads = createMemo<MentionThreadOption[]>(() =>
    runs()
      .filter((r) => r.thread_kind !== "subagent")
      .slice()
      .sort((a, b) => (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0))
      .map((r) => ({
        id: r.id,
        title: (r.title || "").trim() || cleanPromptText(r.prompt || "", r.workflow_name || "Thread").slice(0, 72) || "Untitled thread",
        workspace: r.workspace || "main",
        status: r.archived ? "settled" : r.status || "completed",
        updatedAt: r.updated_at || r.created_at || 0,
      })),
  );

  const liveStatusById = createMemo<Record<string, string>>(
    () => {
      void runStatusVersion();
      const out: Record<string, string> = {};
      for (const r of runs()) {
        out[r.id] = detailsCache.get(r.id)?.run.status ?? r.status;
      }
      return out;
    },
    { equals: shallowRecordEquals },
  );

  // Compact 1-line live activity preview per active thread (used in Mission Rail & Overview cards)
  const liveActivityById = createMemo<Record<string, string>>(
    () => {
      void runStatusVersion();
      const out: Record<string, string> = {};
      const hints = liveActivityHints();
      const stMap = liveStatusById();
      for (const r of runs()) {
        if (r.archived || r.thread_kind === "subagent") continue;
        const st = stMap[r.id] ?? r.status;
        if (st !== "running" && st !== "waiting_input" && st !== "waiting_approval" && st !== "rate_limited") {
          continue;
        }
        const d = detailsCache.get(r.id);
        if (st === "waiting_input") {
          const pendingPrm = (d?.prompts ?? []).find((p) => p.status === "pending");
          let qText = pendingPrm?.title || "Input requested";
          if (pendingPrm?.spec_json) {
            try {
              const parsed = JSON.parse(pendingPrm.spec_json) as { questions?: Array<{ question?: string }> };
              const firstQ = parsed?.questions?.[0]?.question?.trim();
              if (firstQ) qText = firstQ;
            } catch {}
          }
          out[r.id] = qText.slice(0, 76);
          continue;
        }
        if (st === "waiting_approval") {
          out[r.id] = "Waiting for command approval";
          continue;
        }
        if (st === "rate_limited") {
          out[r.id] = (d?.run.rate_limit_msg || r.rate_limit_msg || "Rate limited").slice(0, 72);
          continue;
        }
        if (d && d.events.length > 0) {
          let line = "";
          for (let i = d.events.length - 1; i >= 0; i--) {
            const ev = d.events[i];
            if (ev.kind === "command" || ev.kind === "tool" || ev.kind === "thought") {
              const txt = (ev.text || "").replace(/\s+/g, " ").trim();
              if (!txt) continue;
              const prefix = ev.kind === "command" ? "$ " : "";
              line = `${prefix}${txt.slice(0, 72)}`;
              break;
            }
          }
          if (line) {
            out[r.id] = line;
            continue;
          }
        }
        if (hints[r.id]) {
          out[r.id] = hints[r.id];
        }
      }
      return out;
    },
    { equals: shallowRecordEquals },
  );

  const unreadRunIdSet = createMemo(() => new Set(unreadRunIds()));

  // Workspaces currently listed under the active sidebar scope (All / Active / Waiting).
  // Used by Alt+J / Alt+K, Alt+1..9, and adjacent-workspace prefetching so keyboard navigation
  // matches the filtered sidebar list instead of jumping through hidden idle workspaces.
  const navigableWorkspaces = createMemo<string[]>(
    () =>
      filterWorkspacesByScope({
        workspaces: visibleWorkspaces(),
        scope: navScopeState(),
        columnsByWs: columnsByWs(),
        runs: runs(),
        runsById: runsById(),
        liveStatusById: liveStatusById(),
        unreadRunIds: unreadRunIdSet(),
      }),
    {
      equals: (a, b) => a.length === b.length && a.every((v, i) => v === b[i]),
    },
  );

  const resolveWorkspaceEntryCol = (ws: string, cols: StripColumn[]) => {
    const savedColId = focusedColByWs()[ws] ?? cols[cols.length - 1]?.id ?? "";
    const scope = navScopeState();
    if (scope === "all" || ws === HOME_WS || cols.length === 0) {
      return { colId: savedColId, switched: false };
    }
    const scoped = findScopedColumnInWorkspace(
      cols,
      scope,
      runsById(),
      liveStatusById(),
      unreadRunIdSet(),
      savedColId,
    );
    if (!scoped) {
      return { colId: savedColId, switched: false };
    }
    const matchedCol = cols.find((c) => c.id === scoped.colId);
    const paneChanged = Boolean(
      matchedCol && matchedCol.runIds.length > 1 && (matchedCol.activePane ?? 0) !== scoped.paneIdx,
    );
    const colChanged = scoped.colId !== savedColId;
    if (paneChanged || matchedCol?.collapsed) {
      setColumnsByWs((prev) => ({
        ...prev,
        [ws]: (prev[ws] ?? []).map((c) =>
          c.id === scoped.colId
            ? { ...c, activePane: paneChanged ? scoped.paneIdx : c.activePane, collapsed: false }
            : c,
        ),
      }));
    }
    if (colChanged) {
      setFocusedColByWs((prev) => ({ ...prev, [ws]: scoped.colId }));
    }
    return { colId: scoped.colId, switched: colChanged || paneChanged };
  };

  const [rapidJumping, setRapidJumping] = createSignal(false);
  let lastJumpAt = 0;
  let rapidJumpTimer: ReturnType<typeof setTimeout> | null = null;
  let lastHydrateScrollTick = -1;
  onCleanup(() => {
    if (rapidJumpTimer !== null) {
      clearTimeout(rapidJumpTimer);
      rapidJumpTimer = null;
    }
  });

  // Cross-project mirror threads surfaced directly inside the ⌂ Home row:
  // - "live": running, waiting_input, waiting_approval, rate_limited, failed, or unread threads
  // - "all": every open (non-settled, non-snoozed) thread across all workspaces, even done
  // Always stays in a fixed order (never reshuffled on status/unread transitions or reloads).
  const liveRunEntries = createMemo(
    () => {
      const scope = homeFeedScope();
      const pinnedHome = new Set<string>();
      // Only track focusedColByWs()[HOME_WS] in "live" scope — in "all" scope every open thread is
      // already shown, so rapid Home jumping never needs to re-scan or re-sort all runs.
      if (scope === "live" && activeWorkspace() === HOME_WS) {
        const fCol = focusedColByWs()[HOME_WS];
        if (fCol && fCol.startsWith("live-")) {
          pinnedHome.add(fCol.slice(5));
        }
      }
      const res = computeHomeMirrorRuns({
        runs: runs(),
        scope,
        unreadRunIds: unreadRunIdSet(),
        liveStatusById: liveStatusById(),
        pinnedRunIds: pinnedHome,
      });
      return {
        runs: res.runs,
        activeCount: res.liveCount,
        liveCount: res.liveCount,
        allOpenCount: res.allOpenCount,
      };
    },
    {
      equals: (a, b) => {
        if (
          a.activeCount !== b.activeCount ||
          a.liveCount !== b.liveCount ||
          a.allOpenCount !== b.allOpenCount ||
          a.runs.length !== b.runs.length
        ) {
          return false;
        }
        for (let i = 0; i < a.runs.length; i++) {
          if (a.runs[i].id !== b.runs[i].id) return false;
        }
        return true;
      },
    },
  );

  // Structural sharing for Home mirror columns so jumping between threads or updating one column
  // never replaces StripColumn / runIds object references for untouched Home columns.
  const homeCombinedColumns = createMemo<StripColumn[]>((prev) => {
    const nativeCols = columnsByWs()[HOME_WS] ?? [];
    const prevById = new Map<string, StripColumn>();
    if (prev) {
      for (let i = 0; i < prev.length; i++) {
        prevById.set(prev[i].id, prev[i]);
      }
    }
    const seenIds = new Set<string>();
    for (const c of nativeCols) {
      for (const id of c.runIds) seenIds.add(id);
    }
    const widths = liveColWidths();
    const defW = appearance().defaultChatWidth;
    const liveCols: StripColumn[] = [];
    for (const r of liveRunEntries().runs) {
      if (seenIds.has(r.id)) continue;
      seenIds.add(r.id);
      const colId = `live-${r.id}`;
      const w = widths[colId] ?? defW;
      const existing = prevById.get(colId);
      if (
        existing &&
        existing.width === w &&
        existing.activePane === 0 &&
        existing.runIds.length === 1 &&
        existing.runIds[0] === r.id &&
        !existing.collapsed
      ) {
        liveCols.push(existing);
      } else {
        liveCols.push({
          id: colId,
          runIds: [r.id],
          activePane: 0,
          width: w,
        });
      }
    }
    const ordered = orderHomeColumns(nativeCols, liveCols, homeColOrder());
    if (prev && prev.length === ordered.length) {
      let same = true;
      for (let i = 0; i < ordered.length; i++) {
        if (prev[i] !== ordered[i]) {
          same = false;
          break;
        }
      }
      if (same) return prev;
    }
    return ordered;
  });

  const columnsForWorkspace = (ws: string): StripColumn[] =>
    ws === HOME_WS ? homeCombinedColumns() : (columnsByWs()[ws] ?? []);

  const activeColumns = createMemo(() => columnsForWorkspace(activeWorkspace()));
  const focusedColId = createMemo(() => {
    const cols = activeColumns();
    const saved = focusedColByWs()[activeWorkspace()];
    if (saved && cols.some((c) => c.id === saved)) return saved;
    return cols[cols.length - 1]?.id ?? "";
  });
  const focusedCol = createMemo(() => activeColumns().find((c) => c.id === focusedColId()) ?? null);

  const minimapSlice = createMemo(() => {
    const all = activeColumns();
    const maxPills = 24;
    const fIdx = Math.max(0, all.findIndex((c) => c.id === focusedColId()));
    if (all.length <= maxPills) {
      return { cols: all, focusedPos: fIdx, total: all.length, windowed: false };
    }
    let start = Math.max(0, fIdx - Math.floor(maxPills / 2));
    if (start + maxPills > all.length) start = Math.max(0, all.length - maxPills);
    return { cols: all.slice(start, start + maxPills), focusedPos: fIdx, total: all.length, windowed: true };
  });

  // Determine the Column insertion index immediately to the right of the currently viewed/focused thread.
  // If the user horizontally scrolled away from the previously focused column, anchor to the column
  // currently centered in the viewport so "+ New" always opens right beside what you're looking at.
  const resolveInsertIndex = (ws: string, list: StripColumn[]): number => {
    if (list.length === 0) return 0;
    const curId = focusedColByWs()[ws];
    const curIdx = curId ? list.findIndex((c) => c.id === curId) : -1;

    const activeStrip = getActiveStrip();
    if (ws === activeWorkspace() && activeStrip) {
      const stripRect = activeStrip.getBoundingClientRect();
      if (stripRect.width > 0) {
        if (curIdx >= 0) {
          const curEl = colElementRefs.get(list[curIdx].id);
          if (curEl) {
            const r = curEl.getBoundingClientRect();
            const visibleOverlap = Math.min(r.right, stripRect.right) - Math.max(r.left, stripRect.left);
            if (visibleOverlap > 40) return curIdx + 1;
          }
        }
        const centerX = stripRect.left + stripRect.width / 2;
        let bestIdx = -1;
        let bestDist = Infinity;
        for (let i = 0; i < list.length; i++) {
          const el = colElementRefs.get(list[i].id);
          if (!el) continue;
          const r = el.getBoundingClientRect();
          const overlap = Math.min(r.right, stripRect.right) - Math.max(r.left, stripRect.left);
          if (overlap <= 0) continue;
          const dist = Math.abs((r.left + r.right) / 2 - centerX);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        if (bestIdx >= 0) return bestIdx + 1;
      }
    }
    return curIdx >= 0 ? curIdx + 1 : list.length;
  };

  // Track in-flight local api.createRun calls so SSE `run_created` doesn't race ahead of
  // in-place draft replacement / targeted insertion and append a duplicate column to the right.
  let pendingLocalCreates = 0;
  let deferredRunCreatedSync = false;
  const beginLocalCreate = () => {
    pendingLocalCreates += 1;
  };
  const finishLocalCreate = () => {
    pendingLocalCreates = Math.max(0, pendingLocalCreates - 1);
    if (pendingLocalCreates === 0 && deferredRunCreatedSync) {
      deferredRunCreatedSync = false;
      syncRunsIntoColumns(runs());
    }
  };

  const insertColumnsAfterFocused = (ws: string, newCols: StripColumn[]) => {
    if (newCols.length === 0) return;
    const incomingIds = new Set<string>();
    for (const c of newCols) {
      for (const id of c.runIds) incomingIds.add(id);
    }
    setColumnsByWs((prev) => {
      const next: Record<string, StripColumn[]> = {};
      for (const [k, cols] of Object.entries(prev)) {
        const cleaned: StripColumn[] = [];
        for (const c of cols) {
          const rem = c.runIds.filter((id) => !incomingIds.has(id));
          if (rem.length > 0) {
            cleaned.push(
              rem.length === c.runIds.length
                ? c
                : { ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) },
            );
          }
        }
        next[k] = cleaned;
      }
      const list = [...(next[ws] ?? [])];
      const insertAt = resolveInsertIndex(ws, list);
      list.splice(insertAt, 0, ...newCols);
      next[ws] = list;
      return next;
    });
    if (ws === HOME_WS && homeColOrder().length > 0) {
      const newIds = newCols.map((c) => c.id);
      const anchorId = focusedColByWs()[HOME_WS];
      setHomeColOrder((prev) => {
        const cleaned = prev.filter((id) => !newIds.includes(id));
        const anchorIdx = anchorId ? cleaned.indexOf(anchorId) : -1;
        if (anchorIdx >= 0) {
          cleaned.splice(anchorIdx + 1, 0, ...newIds);
          return cleaned;
        }
        return [...cleaned, ...newIds];
      });
    }
  };

  // Viewport-aware strip virtualization: allows ALL workspace threads (100+) on the workspace strip
  // while only mounting full <ThreadPane> DOM trees + fetching details for visible & nearby columns.
  // Keeps a small sticky LRU per workspace so gently scrolling never unmounts/remounts columns (0 flicker).
  const stickyHydratedByWs = new Map<string, string[]>();
  const hydratedColIds = createMemo<Set<string>>(
    (prev) => {
      // During rapid repeat thread-jumping bursts (<180ms between hops), keep the existing
      // hydrated set frozen so we do zero DOM mount/unmount or offsetLeft reflows mid-flight;
      // the landing thread hydrates cleanly the instant the burst pauses (~95ms).
      if (rapidJumping() && prev && prev.size > 0) {
        return prev;
      }
      const curScrollTick = stripScrollTick();
      const scrollMoved = curScrollTick !== lastHydrateScrollTick;
      lastHydrateScrollTick = curScrollTick;
      const cols = activeColumns();
      const curWs = activeWorkspace();
      const out = new Set<string>();
      const ready = wsHydrateReady();

      // 1. Active workspace columns
      if (cols.length > 0) {
        const fId = focusedColId();
        const fIdx = Math.max(
          0,
          cols.findIndex((c) => c.id === fId),
        );
        const validIds = new Set(cols.map((c) => c.id));
        if (!ready) {
          if (cols[fIdx]) out.add(cols[fIdx].id);
        } else if (cols.length <= 6) {
          for (const c of cols) out.add(c.id);
        } else {
          for (let i = Math.max(0, fIdx - 1); i <= Math.min(cols.length - 1, fIdx + 1); i++) {
            out.add(cols[i].id);
          }
          // Skip forced layout offsetLeft/offsetWidth scan when focus hops between already-hydrated
          // columns without a scroll tick (re-scans on real scroll or landing on an unhydrated column).
          const needGeometryScan = scrollMoved || !prev || !prev.has(fId);
          const container = needGeometryScan ? getActiveStrip() : null;
          if (container && container.clientWidth > 0) {
            const viewW = container.clientWidth;
            const scrollLeft = container.scrollLeft;
            const margin = Math.max(360, viewW * 0.45);
            const minX = scrollLeft - margin;
            const maxX = scrollLeft + viewW + margin;
            const center = scrollLeft + viewW / 2;
            const near: Array<{ id: string; dist: number }> = [];
            for (const c of cols) {
              const el = colElementRefs.get(c.id);
              if (!el) continue;
              const left = el.offsetLeft;
              const right = left + el.offsetWidth;
              if (right >= minX && left <= maxX) {
                near.push({ id: c.id, dist: Math.abs((left + right) / 2 - center) });
              }
            }
            near.sort((a, b) => a.dist - b.dist);
            for (const item of near.slice(0, 5)) {
              out.add(item.id);
            }
          }
          // Preserve up to 10 recently hydrated columns in this workspace to eliminate edge-scroll flash
          // and keep rapid back-and-forth jumping across Home threads completely mount-free.
          const prevSticky = (stickyHydratedByWs.get(curWs) ?? []).filter((id) => validIds.has(id));
          const mergedSticky = [...out, ...prevSticky.filter((id) => !out.has(id))].slice(0, 10);
          stickyHydratedByWs.set(curWs, mergedSticky);
          for (const id of mergedSticky) out.add(id);
        }
      }

      // 2. Hidden keep-alive workspaces: preserve focused + immediate neighbors so toggling back
      // doesn't rebuild visible columns while keeping warm DOM/GPU footprint bounded.
      const fMap = focusedColByWs();
      for (const w of warmWorkspaces()) {
        if (w === curWs) continue;
        const wCols = columnsForWorkspace(w);
        if (wCols.length === 0) continue;
        if (wCols.length <= 4) {
          for (const c of wCols) out.add(c.id);
          continue;
        }
        const wfId = fMap[w] ?? wCols[wCols.length - 1]?.id ?? "";
        const wfIdx = Math.max(
          0,
          wCols.findIndex((c) => c.id === wfId),
        );
        for (let i = Math.max(0, wfIdx - 1); i <= Math.min(wCols.length - 1, wfIdx + 1); i++) {
          out.add(wCols[i].id);
        }
      }
      return out;
    },
    {
      equals: (a, b) => {
        if (a.size !== b.size) return false;
        for (const id of a) {
          if (!b.has(id)) return false;
        }
        return true;
      },
    },
  );

  const validWorkflows = createMemo(() => workflows().filter((w) => w.valid));

  // Global status counts across all open & settled threads (PERF-1: O(R) over runs() + liveStatusById())
  const globalStatusCounts = createMemo(
    () => {
      let running = 0;
      let approval = 0;
      let done = 0;
      let working = 0;
      let settled = 0;
      let firstRunning: RunRecord | null = null;
      let firstApproval: RunRecord | null = null;
      const stMap = liveStatusById();
      const seen = new Set<string>();
      for (const r of runs()) {
        if (seen.has(r.id) || r.thread_kind === "subagent") continue;
        seen.add(r.id);
        if (isRunSettled(r)) {
          settled += 1;
          continue;
        }
        working += 1;
        const liveStatus = stMap[r.id] ?? r.status;
        if (liveStatus === "running") {
          running += 1;
          if (!firstRunning) firstRunning = r;
        } else if (liveStatus === "waiting_approval" || liveStatus === "waiting_input") {
          approval += 1;
          if (!firstApproval) firstApproval = r;
        } else if (liveStatus === "completed") {
          done += 1;
        }
      }
      return { running, approval, done, working, settled, firstRunning, firstApproval };
    },
    {
      equals: (a, b) =>
        a.running === b.running &&
        a.approval === b.approval &&
        a.done === b.done &&
        a.working === b.working &&
        a.settled === b.settled &&
        a.firstRunning?.id === b.firstRunning?.id &&
        a.firstApproval?.id === b.firstApproval?.id,
    },
  );

  createEffect(
    () => [connected(), globalStatusCounts().running > 0] as const,
    ([isConn]) => {
      if (!isConn) {
        setKeepAwakeActive(false);
        setLivePorts([]);
        return;
      }
      let cancelled = false;
      const pollRuntime = () => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        void api
          .health()
          .then((h) => {
            if (!cancelled) setKeepAwakeActive(Boolean(h.keep_awake_active));
          })
          .catch(() => {});
        void api
          .portsScan()
          .then((res) => {
            if (!cancelled) setLivePorts(Array.isArray(res.ports) ? res.ports : []);
          })
          .catch(() => {});
      };
      pollRuntime();
      const timer = window.setInterval(pollRuntime, 20000);
      return () => {
        cancelled = true;
        window.clearInterval(timer);
      };
    },
  );

  const activeWsOpenRunIds = createMemo(() => {
    const s = new Set<string>();
    if (isHomeBoardActive()) {
      const pt = boardPeekTarget();
      if (pt && pt.kind === "run") s.add(pt.id);
      const pc = boardPeekCompanion();
      if (pc && (pc.kind === "side" || pc.kind === "subagent")) s.add(pc.id);
      return s;
    }
    for (const c of activeColumns()) {
      for (const id of c.runIds) {
        if (!isVirtualPaneId(id)) s.add(id);
      }
    }
    return s;
  });

  // Exact set of run IDs currently hydrated in the visible viewport (or focused in Zen mode / Board peek).
  // Keeps LRU eviction & SSE run_synced refetches strictly O(visible columns) instead of O(all 100+ columns).
  const hydratedRunIds = createMemo<Set<string>>(
    () => {
      const s = new Set<string>();
      if (isHomeBoardActive()) {
        const pt = boardPeekTarget();
        if (pt && pt.kind === "run") s.add(pt.id);
        const pc = boardPeekCompanion();
        if (pc && (pc.kind === "side" || pc.kind === "subagent")) s.add(pc.id);
        return s;
      }
      if (zenFocusMode()) {
        const fc = focusedCol();
        if (fc) {
          for (const id of fc.runIds) {
            if (!isVirtualPaneId(id)) s.add(id);
          }
        }
        return s;
      }
      const hyd = hydratedColIds();
      for (const c of activeColumns()) {
        if (c.collapsed || !hyd.has(c.id)) continue;
        for (const id of c.runIds) {
          if (!isVirtualPaneId(id)) s.add(id);
        }
      }
      return s;
    },
    {
      equals: (a, b) => {
        if (a.size !== b.size) return false;
        for (const id of a) {
          if (!b.has(id)) return false;
        }
        return true;
      },
    },
  );

  const computeColumnGlideTargetLeft = (
    container: HTMLElement,
    el: HTMLElement,
    colId: string,
    ifClippedOnly = false,
  ): number | null => {
    const mode = appearance().centerFocused;
    const gaps = appearance().columnGaps;
    const padL = gaps === "none" ? 0 : gaps === "compact" ? 6 : 8;
    const padR = padL;
    // Untransformed layout geometry stays exact even while .strip-main-view scales out of Overview
    const relLeft = offsetLeftIn(el, container);
    const colW = el.offsetWidth;
    const viewW = container.clientWidth;
    const visLeft = container.scrollLeft;
    const visRight = visLeft + viewW;

    // Clamp auto-glide right edge to the last column so two 50% columns stay flush edge-to-edge.
    const cols = activeColumns();
    const colObj = cols.find((c) => c.id === colId);
    const lastCol = cols[cols.length - 1];
    const lastEl = lastCol ? colElementRefs.get(lastCol.id) : undefined;
    let maxColScroll = Math.max(0, container.scrollWidth - viewW);
    if (lastEl && lastEl.isConnected && container.contains(lastEl)) {
      const lastRight = offsetLeftIn(lastEl, container) + lastEl.offsetWidth;
      maxColScroll = Math.max(0, Math.round(lastRight + padR - viewW));
    }

    const colIdx = cols.findIndex((c) => c.id === colId);
    const clampLeft = (v: number) => Math.max(0, Math.min(maxColScroll, Math.round(v)));
    const centeredLeft = clampLeft(relLeft - (viewW - colW) / 2);
    const isFullCol = colObj?.width === "full" || colW >= viewW - padL - padR - 4;
    const isSideBySideCol = colW <= viewW * 0.56 && cols.length >= 2;
    const fits = relLeft >= visLeft + 2 && relLeft + colW <= visRight - 2;
    const leftAligned = clampLeft(relLeft - padL);
    const rightAligned = clampLeft(relLeft + colW - viewW + padR);
    const usableW = viewW - padL - padR + 6;
    const prevEl = colIdx > 0 ? colElementRefs.get(cols[colIdx - 1].id) : undefined;
    const nextEl = colIdx >= 0 && colIdx + 1 < cols.length ? colElementRefs.get(cols[colIdx + 1].id) : undefined;
    const fitsWithPrev = Boolean(prevEl && prevEl.offsetWidth > 0 && prevEl.offsetWidth + colW + 8 <= usableW);
    const fitsWithNext = Boolean(nextEl && nextEl.offsetWidth > 0 && nextEl.offsetWidth + colW + 8 <= usableW);
    let minimalLeft = relLeft < visLeft + padL ? leftAligned : rightAligned;
    if (isSideBySideCol) {
      if (relLeft >= visLeft + padL) {
        // Scrolling right: prefer pairing with previous column if both fit, else pair flush with next column
        if (!fitsWithPrev && fitsWithNext) minimalLeft = leftAligned;
      } else {
        // Scrolling left: prefer pairing with next column if both fit, else pair flush with previous column
        if (!fitsWithNext && fitsWithPrev) minimalLeft = rightAligned;
      }
    }

    if (ifClippedOnly && fits) {
      // Column is already completely visible in the viewport — never yank the row under the user's cursor.
      return null;
    }
    if (isFullCol) {
      // 100% columns always snap flush & centered into the viewport
      return centeredLeft;
    }
    if (fits && isSideBySideCol) {
      // Already sitting completely in view beside another column — keep both steady instead of yanking to center
      return null;
    }
    if (mode === "always") {
      return centeredLeft;
    }
    if (mode === "on-overflow") {
      if (!fits) {
        // Frame side-by-side pairs flush edge-to-edge; center standalone or wide columns
        return isSideBySideCol ? minimalLeft : centeredLeft;
      }
      return null;
    }
    // "never": only scroll minimally when column clips out of view
    return fits ? null : minimalLeft;
  };

  const glideToColumn = (colId: string, instant = false, ifClippedOnly = false) => {
    const token = ++glideSeq;
    const runGlide = (attempt = 0) => {
      if (token !== glideSeq) return;
      const el = colElementRefs.get(colId);
      const container = getActiveStrip();
      if (
        !container ||
        !container.isConnected ||
        container.clientWidth === 0 ||
        !el ||
        !el.isConnected ||
        !container.contains(el) ||
        el.offsetWidth === 0
      ) {
        if (attempt < 20) requestAnimationFrame(() => runGlide(attempt + 1));
        return;
      }
      syncStripInnerWidth();
      const targetLeft = computeColumnGlideTargetLeft(container, el, colId, ifClippedOnly);
      if (targetLeft !== null) {
        animateStripScroll(container, targetLeft, instant);
      } else {
        scheduleStripHydrate();
      }
    };
    // Instant snaps run in a microtask before Frame 0 paint; interactive glides kick synchronously
    // when the column is already mounted so there is zero 1-frame input lag (Neovide feel).
    if (instant) {
      cancelStripGlide();
      queueMicrotask(() => runGlide(0));
    } else {
      runGlide(0);
    }
  };

  const cancelStripFlipAnims = () => {
    if (stripFlipRaf !== null) {
      cancelAnimationFrame(stripFlipRaf);
      stripFlipRaf = null;
    }
    for (const anim of stripFlipAnims) {
      try {
        anim.cancel();
      } catch {
        // ignore
      }
    }
    stripFlipAnims = [];
  };

  const captureStripColumnRects = (): Map<string, { left: number; width: number }> => {
    cancelStripFlipAnims();
    const out = new Map<string, { left: number; width: number }>();
    const container = getActiveStrip();
    if (!container || !container.isConnected || overviewMode() || zenFocusMode()) return out;
    for (const c of activeColumns()) {
      const el = colElementRefs.get(c.id);
      if (!el || !el.isConnected || !container.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0) out.set(c.id, { left: r.left, width: r.width });
    }
    return out;
  };

  /**
   * Zero-reflow GPU FLIP animation for column width changes & collapse/expand across ALL columns.
   * Performs a single layout pass at the final width + final scroll position, then glides every
   * shifted column via compositor `transform: translate3d(...)` and sweeps any growing column's
   * right edge with GPU `clip-path: inset(...)` locked 1:1 with pushed neighbors.
   */
  const playStripWidthFlip = (
    colId: string,
    beforeRects: Map<string, { left: number; width: number }>,
  ) => {
    if (overviewMode() || zenFocusMode()) return;
    if (appearance().motion === "reduced" || beforeRects.size === 0) {
      glideToColumn(colId, true);
      return;
    }
    const token = ++stripFlipSeq;
    cancelStripGlide();
    stripFlipRaf = requestAnimationFrame(() => {
      stripFlipRaf = null;
      if (token !== stripFlipSeq || overviewMode() || zenFocusMode()) return;
      const container = getActiveStrip();
      const targetEl = colElementRefs.get(colId);
      if (!container || !container.isConnected || !targetEl || !targetEl.isConnected) return;
      syncStripInnerWidth();
      const targetLeft = computeColumnGlideTargetLeft(container, targetEl, colId);
      if (targetLeft !== null && Math.abs(container.scrollLeft - targetLeft) > 0.5) {
        ignoreStripScrollUntil = performance.now() + 260;
        container.scrollLeft = targetLeft;
      }
      setStripScrollTick((t) => t + 1);
      scheduleStripHydrate();

      const viewRect = container.getBoundingClientRect();
      const viewPad = viewRect.width + 64;
      const dur = 190;
      const easing = "cubic-bezier(0.16, 1, 0.3, 1)";
      const nextAnims: Animation[] = [];

      for (const c of activeColumns()) {
        const before = beforeRects.get(c.id);
        const el = colElementRefs.get(c.id);
        if (!before || !el || !el.isConnected || !container.contains(el)) continue;
        if (typeof el.animate !== "function") continue;
        const after = el.getBoundingClientRect();
        if (after.width <= 0) continue;

        // Skip columns completely off-screen both before and after
        const beforeVis = before.left + before.width > viewRect.left - viewPad && before.left < viewRect.right + viewPad;
        const afterVis = after.left + after.width > viewRect.left - viewPad && after.left < viewRect.right + viewPad;
        if (!beforeVis && !afterVis) continue;

        const deltaW = after.width - before.width;
        let dx = before.left - after.left;
        // Centered single column shrinking inward shouldn't slide horizontally from the left edge
        if (
          c.id === colId &&
          deltaW < -1 &&
          before.left < after.left - 1 &&
          before.left + before.width > after.left + after.width + 1
        ) {
          dx = before.left + before.width * 0.5 - (after.left + after.width * 0.5);
        }

        if (c.id === colId && deltaW > 1) {
          const clipStart = Math.round(deltaW * 10) / 10;
          const anim = el.animate(
            [
              {
                transform: `translate3d(${dx}px, 0, 0)`,
                clipPath: `inset(0 ${clipStart}px 0 0 round var(--radius-pane, 14px))`,
              },
              {
                transform: "translate3d(0, 0, 0)",
                clipPath: "inset(0 0px 0 0 round var(--radius-pane, 14px))",
              },
            ],
            { duration: dur, easing },
          );
          nextAnims.push(anim);
        } else if (Math.abs(dx) >= 0.75) {
          const anim = el.animate(
            [
              { transform: `translate3d(${dx}px, 0, 0)` },
              { transform: "translate3d(0, 0, 0)" },
            ],
            { duration: dur, easing },
          );
          nextAnims.push(anim);
        }
      }

      stripFlipAnims = nextAnims;
      if (nextAnims.length > 0) {
        Promise.allSettled(nextAnims.map((a) => a.finished)).then(() => {
          if (token === stripFlipSeq) {
            stripFlipAnims = [];
            scheduleStripHydrate();
          }
        });
      }
    });
  };

  // Measure the strip's exact inner width so 50% (2 cols) and 100% (1 col) fill the full window cleanly
  // across WebKitGTK and Chromium regardless of sidebar/rail/gap toggles.
  createEffect(
    () => [
      activeWorkspace(),
      appearance().columnGaps,
      effectiveNavPinned(),
      settledDrawerOpen() && effectiveNavPinned(),
      overviewMode(),
      zenFocusMode(),
      activeColumns().length,
    ] as const,
    () => {
      if (overviewMode() || zenFocusMode()) return;
      requestAnimationFrame(() => syncStripInnerWidth());
    },
  );

  createEffect(
    () => !zenFocusMode(),
    (active) => {
      if (!active || typeof ResizeObserver === "undefined") return;
      const shell = stripShellRef;
      if (!shell) return;
      syncStripInnerWidth();
      let lastObservedW = Math.round(shell.clientWidth);
      const ro = new ResizeObserver(() => {
        const nextW = Math.round(shell.clientWidth);
        syncStripInnerWidth();
        if (nextW === 0 || Math.abs(nextW - lastObservedW) <= 1) return;
        lastObservedW = nextW;
        if (resizeGlideTimer !== null) window.clearTimeout(resizeGlideTimer);
        resizeGlideTimer = window.setTimeout(() => {
          resizeGlideTimer = null;
          const cur = focusedColId();
          if (cur && !overviewMode() && !zenFocusMode() && !isHomeBoardActive()) {
            glideToColumn(cur, true);
          }
        }, 70);
      });
      ro.observe(shell);
      return () => {
        ro.disconnect();
        if (resizeGlideTimer !== null) {
          window.clearTimeout(resizeGlideTimer);
          resizeGlideTimer = null;
        }
      };
    },
  );

  // Smooth GPU-composited Overview open/close lifecycle:
  // - Keeps .strip-main-view mounted & laid out underneath (no display:none teardown/recalc)
  // - Avoids inherited visibility/pointer-events cascades across thousands of descendants
  // - Uses content-visibility: hidden once settled so Overview burns zero background paint/GPU
  createEffect(
    () => overviewMode(),
    (isOv, prevOv) => {
      if (overviewCloseTimer) {
        clearTimeout(overviewCloseTimer);
        overviewCloseTimer = null;
      }
      if (overviewSettleTimer) {
        clearTimeout(overviewSettleTimer);
        overviewSettleTimer = null;
      }
      if (isOv) {
        setOverviewClosing(false);
        setOvExitOrigin("");
        setOverviewMounted(true);
        scrollOvToTarget(activeWorkspace(), focusedColId(), true);
        if (appearance().motion === "reduced") {
          setOverviewAnim(false);
          setOverviewSettled(true);
        } else {
          setOverviewAnim(true);
          setOverviewSettled(false);
          overviewSettleTimer = setTimeout(() => {
            setOverviewAnim(false);
            setOverviewSettled(true);
            overviewSettleTimer = null;
          }, 225);
        }
      } else if (prevOv) {
        setOverviewSettled(false);
        if (!zenFocusMode()) {
          const cur = focusedColId();
          if (cur) glideToColumn(cur, true);
        }
        if (appearance().motion === "reduced") {
          setOverviewAnim(false);
          setOverviewClosing(false);
          setOverviewMounted(false);
        } else {
          setOverviewAnim(true);
          setOverviewClosing(true);
          overviewCloseTimer = setTimeout(() => {
            setOverviewAnim(false);
            setOverviewClosing(false);
            setOverviewMounted(false);
            setOvExitOrigin("");
            overviewCloseTimer = null;
          }, 220);
        }
      }
    },
  );

  // When returning from Zen Focus Mode to the workspace strip, immediately snap to the focused column
  createEffect(
    () => zenFocusMode(),
    (isZen, prevZen) => {
      if (prevZen && !isZen && !overviewMode()) {
        const cur = focusedColId();
        if (cur) requestAnimationFrame(() => glideToColumn(cur, true));
      }
    },
  );

  const selectOverviewColumn = (targetWs: string, targetColId: string) => {
    const wasOverview = overviewMode();
    // Anchor the overview zoom-out directly toward the clicked window card
    const ovEl = ovContainerRef;
    const slotEl = ovSlotRefs.get(targetColId);
    if (ovEl && slotEl && slotEl.isConnected) {
      const ovR = ovEl.getBoundingClientRect();
      const slR = slotEl.getBoundingClientRect();
      if (ovR.width > 0 && ovR.height > 0) {
        const px = Math.max(8, Math.min(92, Math.round(((slR.left + slR.width / 2 - ovR.left) / ovR.width) * 100)));
        const py = Math.max(8, Math.min(92, Math.round(((slR.top + slR.height / 2 - ovR.top) / ovR.height) * 100)));
        setOvExitOrigin(`${px}% ${py}%`);
      }
    }
    const targetCol = columnsForWorkspace(targetWs).find((c) => c.id === targetColId);
    if (targetCol && !targetCol.collapsed) {
      for (const id of targetCol.runIds) {
        if (!isVirtualPaneId(id) && !detailsMap()[id]) void ensureRunDetail(id, false);
      }
      const activeId = targetCol.runIds[targetCol.activePane] ?? targetCol.runIds[0];
      if (activeId) {
        markRunRead(activeId);
        noteViewedRun(activeId);
      }
    }
    setActiveWorkspace(targetWs);
    setFocusedColByWs((prev) => ({ ...prev, [targetWs]: targetColId }));
    recordNavVisit(targetWs, targetColId);
    setZenFocusMode(false);
    setOverviewMode(false);
    if (!wasOverview) glideToColumn(targetColId, true);
    focusColumnComposer(targetColId, targetWs);
  };

  const enterLiveHome = () => {
    goToWorkspace(HOME_WS);
    const firstLive = homeCombinedColumns().find((c) => c.id.startsWith("live-"));
    if (firstLive) {
      setFocusedColByWs((prev) => ({ ...prev, [HOME_WS]: firstLive.id }));
      glideToColumn(firstLive.id, true);
      focusColumnComposer(firstLive.id, HOME_WS);
    }
  };

  const toggleLiveHome = () => {
    if (isHomeWorkspace(activeWorkspace())) {
      const fallbackWs =
        workspaces().find((w) => w === lastProjectWs() && w !== HOME_WS) ??
        workspaces().find((w) => w !== HOME_WS) ??
        "main";
      goToWorkspace(fallbackWs);
    } else {
      enterLiveHome();
    }
  };

  const focusColumn = (
    colId: string,
    ws = activeWorkspace(),
    forceGlide = false,
    focusInput = true,
    glideIfClippedOnly = false,
  ) => {
    const alreadyFocused = focusedColByWs()[ws] === colId;
    const nowPerf = performance.now();
    const isRapidBurst =
      !alreadyFocused &&
      ws === activeWorkspace() &&
      !overviewMode() &&
      nowPerf - lastJumpAt < 180;
    if (!alreadyFocused) {
      lastJumpAt = nowPerf;
      setFocusedColByWs((prev) => ({ ...prev, [ws]: colId }));
    }

    const finalizeLanding = () => {
      const col = columnsForWorkspace(ws).find((c) => c.id === colId);
      if (col && !col.collapsed) {
        for (const id of col.runIds) {
          if (!isVirtualPaneId(id) && !detailsCache.has(id)) void ensureRunDetail(id, false);
        }
        const activeId = col.runIds[col.activePane] ?? col.runIds[0];
        if (activeId) {
          markRunRead(activeId);
          noteViewedRun(activeId);
        }
      }
      recordNavVisit(ws, colId);
      if (ws === activeWorkspace() && !overviewMode()) {
        if (focusInput) {
          focusColumnComposer(colId, ws);
        } else {
          blurStaleColumnInput(colId);
        }
      }
    };

    if (isRapidBurst) {
      if (!rapidJumping()) setRapidJumping(true);
      if (rapidJumpTimer !== null) clearTimeout(rapidJumpTimer);
      rapidJumpTimer = setTimeout(() => {
        rapidJumpTimer = null;
        setRapidJumping(false);
        if (focusedColByWs()[ws] === colId) {
          finalizeLanding();
          scheduleStripHydrate();
        }
      }, 95);
    } else {
      if (rapidJumpTimer !== null) {
        clearTimeout(rapidJumpTimer);
        rapidJumpTimer = null;
      }
      if (rapidJumping()) setRapidJumping(false);
      finalizeLanding();
    }

    if (ws === activeWorkspace() && !overviewMode() && !zenFocusMode()) {
      if (!alreadyFocused || forceGlide) {
        glideToColumn(colId, false, glideIfClippedOnly);
      }
    } else if (overviewMode()) {
      scrollOvToTarget(ws, colId);
    }
  };

  const focusPane = (
    colId: string,
    paneIdx: number,
    ws = activeWorkspace(),
    forceGlide = false,
    focusInput = true,
  ) => {
    if (colId === "board-peek" || colId === "board-peek-companion") {
      setBoardPeekFocusSlot(colId === "board-peek-companion" ? "companion" : "parent");
      return;
    }
    if (colId.startsWith("live-")) {
      focusColumn(colId, ws, forceGlide, focusInput);
      return;
    }
    const alreadyFocused = ws === activeWorkspace() && focusedColByWs()[ws] === colId;
    if (!alreadyFocused) {
      setFocusedColByWs((prev) => ({ ...prev, [ws]: colId }));
    }
    let targetRunId = "";
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) => {
        if (c.id !== colId) return c;
        const clamped = Math.max(0, Math.min(paneIdx, c.runIds.length - 1));
        if (!c.collapsed) targetRunId = c.runIds[clamped] ?? "";
        return c.activePane === clamped ? c : { ...c, activePane: clamped };
      }),
    }));
    if (targetRunId) {
      markRunRead(targetRunId);
      noteViewedRun(targetRunId);
    }
    recordNavVisit(ws, colId);
    if (ws === activeWorkspace() && !overviewMode()) {
      if (focusInput) {
        focusColumnComposer(colId, ws);
      } else {
        blurStaleColumnInput(colId);
      }
    }
    if (ws === activeWorkspace() && !overviewMode() && !zenFocusMode()) {
      if (!alreadyFocused || forceGlide) {
        glideToColumn(colId);
      }
    } else if (overviewMode()) {
      scrollOvToTarget(ws, colId);
    }
  };

  const ensureWorkspaceRegistered = (ws: string) => {
    setRemovedWorkspaces((prev) => (prev.includes(ws) ? prev.filter((w) => w !== ws) : prev));
    setWorkspaces((prev) => (prev.includes(ws) ? prev : [...prev, ws]));
    setColumnsByWs((prev) => (prev[ws] ? prev : { ...prev, [ws]: [] }));
  };

  const isHomeWorkspace = (ws: string) => ws === HOME_WS;

  const workspaceDirOf = (ws: string) => {
    if (ws === HOME_WS) return "";
    const mapped = (workspaceDirs()[ws] ?? "").trim();
    if (mapped && mapped !== ".") return mapped;
    const existing = runs().find(
      (r) =>
        (r.workspace || "main") === ws &&
        r.cwd &&
        r.cwd.trim() !== "" &&
        r.cwd.trim() !== "." &&
        !r.worktree_path,
    );
    if (existing?.cwd) return existing.cwd.trim();
    return ".";
  };

  // Whenever workspaceDirs hydrates or changes (sync_state, project import, settings),
  // heal any open draft panes in non-Home workspaces that still carry a placeholder "." cwd.
  createEffect(
    () => workspaceDirs(),
    (dirs) => {
      const colsMap = columnsByWs();
      const curDrafts = drafts();
      let updates: Record<string, DraftState> | null = null;
      for (const [wsName, cols] of Object.entries(colsMap)) {
        if (wsName === HOME_WS) continue;
        const mapped = (dirs[wsName] ?? "").trim();
        if (!mapped || mapped === ".") continue;
        for (const col of cols) {
          for (const id of col.runIds) {
            if (!id.startsWith("draft-")) continue;
            const d = curDrafts[id];
            if (!d) continue;
            const curCwd = (d.cwd || "").trim();
            if (!curCwd || curCwd === ".") {
              if (!updates) updates = { ...curDrafts };
              updates[id] = { ...d, cwd: mapped };
            }
          }
        }
      }
      if (updates) setDrafts(updates);
    },
  );

  const goToWorkspace = (ws: string) => {
    ensureWorkspaceRegistered(ws);
    const cols = columnsForWorkspace(ws);
    const { colId: targetColId } = resolveWorkspaceEntryCol(ws, cols);
    if (targetColId) {
      const tCol = cols.find((c) => c.id === targetColId);
      if (tCol) {
        for (const id of tCol.runIds) {
          if (!isVirtualPaneId(id) && !detailsMap()[id]) void ensureRunDetail(id, false);
        }
        const activeId = tCol.runIds[tCol.activePane] ?? tCol.runIds[0];
        if (activeId) {
          markRunRead(activeId);
          noteViewedRun(activeId);
        }
      }
    }
    if (isHomeBoardActive() && ws !== HOME_WS && boardPeekTarget()) {
      releaseBoardPeekFocus("drawer", false);
    }
    setActiveWorkspace(ws);
    recordNavVisit(ws, targetColId);
    setOverviewMode(false);
    setZenFocusMode(false);
    if (targetColId) {
      glideToColumn(targetColId, true);
      focusColumnComposer(targetColId, ws);
    }
  };

  const goHome = () => goToWorkspace(HOME_WS);

  const registerWorkspace = (rawName: string, rawDir = ""): { name: string; dir: string } => {
    const clean = rawName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const name = clean || `ws-${workspaces().length + 1}`;
    const cleanDir = rawDir.trim();
    ensureWorkspaceRegistered(name);
    if (cleanDir) {
      setWorkspaceDirs((prev) => ({ ...prev, [name]: cleanDir }));
    }
    return { name, dir: cleanDir };
  };

  const createAndSwitchWorkspace = (rawName: string, rawDir = "") => {
    const { name, dir: cleanDir } = registerWorkspace(rawName, rawDir);
    setActiveWorkspace(name);
    setOverviewMode(false);
    setZenFocusMode(false);
    const existing = columnsByWs()[name] ?? [];
    if (existing.length === 0) {
      // Pass cleanDir explicitly because Solid 2.0 defers setWorkspaceDirs flush until next microtask.
      spawnDraftColumn("quick", name, "", undefined, cleanDir || undefined);
    } else {
      focusColumn(existing[existing.length - 1].id, name);
    }
  };

  const handleProjectCreatorOpenProject = (name: string, dir: string) => {
    const onSelect = projectCreatorOpts()?.onSelectWorkspace;
    closeProjectCreator();
    if (onSelect) {
      const { name: wsName, dir: cleanDir } = registerWorkspace(name, dir);
      onSelect(wsName, cleanDir || undefined);
    } else {
      createAndSwitchWorkspace(name, dir);
    }
  };

  const handleProjectCreatorSwitchWorkspace = (ws: string) => {
    const onSelect = projectCreatorOpts()?.onSelectWorkspace;
    closeProjectCreator();
    if (onSelect) {
      ensureWorkspaceRegistered(ws);
      onSelect(ws, workspaceDirOf(ws) || undefined);
    } else {
      goToWorkspace(ws);
    }
  };

  let startNavRenameWsFn: ((ws: string) => void) | null = null;
  let startNavRenameRunFn: ((runId: string, currentTitle?: string) => void) | null = null;
  const [renamePaneReq, setRenamePaneReq] = createSignal<{ runId: string; seq: number }>({
    runId: "",
    seq: 0,
  });
  const triggerPaneRename = (runId: string) => {
    setRenamePaneReq((prev) => ({ runId, seq: prev.seq + 1 }));
  };

  const renameWorkspace = (oldWs: string, rawNewName: string) => {
    if (!oldWs || oldWs === HOME_WS) {
      showError("Home cannot be renamed.");
      return;
    }
    const nextWs = normalizeWorkspaceSlug(rawNewName);
    if (!nextWs || nextWs === HOME_WS) {
      showError("Enter a valid workspace name.");
      return;
    }
    if (nextWs === oldWs) return;
    if (workspaces().includes(nextWs)) {
      showError(`Workspace /${nextWs} already exists.`);
      return;
    }

    const oldDir = workspaceDirs()[oldWs] || "";
    const oldCols = columnsByWs()[oldWs] ?? [];
    const oldFocus = focusedColByWs()[oldWs] ?? "";
    const oldPreset = workspacePresets()[oldWs];

    setWorkspaces((prev) => prev.map((w) => (w === oldWs ? nextWs : w)));
    setWorkspaceDirs((prev) => {
      const next = { ...prev };
      if (oldDir) next[nextWs] = oldDir;
      delete next[oldWs];
      return next;
    });
    if (oldPreset) {
      setWorkspacePresets((prev) => {
        const next = { ...prev, [nextWs]: oldPreset };
        delete next[oldWs];
        return next;
      });
    }
    setColumnsByWs((prev) => {
      const next = { ...prev };
      next[nextWs] = oldCols;
      delete next[oldWs];
      return next;
    });
    if (oldFocus) {
      setFocusedColByWs((prev) => {
        const next = { ...prev, [nextWs]: oldFocus };
        delete next[oldWs];
        return next;
      });
    }
    if (activeWorkspace() === oldWs) {
      setActiveWorkspace(nextWs);
    }
    if (boardWorkspaceFilter() === oldWs) {
      setBoardWorkspaceFilter(nextWs);
    }
    setDrafts((prev) => {
      let changed = false;
      const next: Record<string, DraftState> = { ...prev };
      for (const [did, d] of Object.entries(prev)) {
        if (d.workspace === oldWs) {
          changed = true;
          next[did] = { ...d, workspace: nextWs };
        }
      }
      return changed ? next : prev;
    });
    void api
      .projectMetaList()
      .then((res) => {
        const prevMeta = (res.projects ?? []).find((p) => p.workspace === oldWs);
        if (prevMeta) {
          return api.projectMetaUpsert({ ...prevMeta, workspace: nextWs });
        }
      })
      .catch(() => {});

    // Retarget runs assigned to oldWs both locally and on the server
    const affectedRunIds: string[] = [];
    setRuns((prev) =>
      prev.map((r) => {
        if ((r.workspace || "main") !== oldWs) return r;
        affectedRunIds.push(r.id);
        return { ...r, workspace: nextWs };
      }),
    );
    setDetailsMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const rid of affectedRunIds) {
        const cur = next[rid];
        if (cur && cur.run.workspace === oldWs) {
          changed = true;
          next[rid] = { ...cur, run: { ...cur.run, workspace: nextWs } };
        }
      }
      return changed ? next : prev;
    });
    for (const rid of affectedRunIds) {
      void api.moveWorkspace(rid, nextWs, oldDir).catch(() => {});
    }
    showToast(`Renamed /${oldWs} → /${nextWs}`);
  };

  const removeWorkspace = (ws: string) => {
    if (ws === HOME_WS) {
      showError("Home is pinned at the top of the workspace stack.");
      return;
    }
    const curList = workspaces();
    if (curList.length <= 1) {
      showError("Home workspace cannot be removed.");
      return;
    }
    if (boardWorkspaceFilter() === ws) {
      setBoardWorkspaceFilter(null);
    }
    const idx = curList.indexOf(ws);
    if (idx < 0) return;

    const prevCols = columnsByWs()[ws] ?? [];
    const prevDir = workspaceDirs()[ws];
    const prevPreset = workspacePresets()[ws];
    const prevActive = activeWorkspace();

    const activeRunIds: string[] = [];
    for (const r of runs()) {
      if (!r.archived && (r.workspace || "main") === ws) {
        activeRunIds.push(r.id);
      }
    }
    for (const col of prevCols) {
      for (const id of col.runIds) {
        if (id.startsWith("draft-")) {
          setDrafts((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        } else if (id.startsWith("term-")) {
          closeTerminalPaneSessions(id);
          pruneBoardCompanionById(id);
        } else if (id.startsWith("files-")) {
          setFilesPanesMap((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          pruneBoardCompanionById(id);
        } else if (id.startsWith("diff-")) {
          setDiffPanesMap((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          pruneBoardCompanionById(id);
        } else if (id.startsWith("pr-")) {
          setPrPanesMap((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        } else if (id.startsWith("preview-")) {
          setPreviewPanesMap((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        } else if (id.startsWith("img-")) {
          setImagePanesMap((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        } else if (id.startsWith("computer-") || id.startsWith("device-")) {
          // Virtual desktop/device panes have no separate pane map or server run record
        } else if (!isVirtualPaneId(id) && !activeRunIds.includes(id)) {
          activeRunIds.push(id);
        }
      }
    }

    // Archive any active threads in this workspace so nothing is ever lost
    for (const rid of activeRunIds) {
      void api.archiveRun(rid).catch(() => {});
    }
    if (activeRunIds.length > 0) {
      const archivedSet = new Set(activeRunIds);
      setRuns((prev) => prev.map((r) => (archivedSet.has(r.id) ? { ...r, archived: true } : r)));
    }

    // Retarget any remaining open/queued drafts (e.g. Home Board peek drafts) away from the removed workspace
    // so the user never loses typed prompt text or attachments.
    const retargetedDrafts: Array<{ id: string; prevCwd: string; prevUseWorktree: boolean }> = [];
    setDrafts((prev) => {
      let changed = false;
      const next: Record<string, DraftState> = { ...prev };
      for (const [did, d] of Object.entries(prev)) {
        if (d.workspace === ws) {
          changed = true;
          retargetedDrafts.push({
            id: did,
            prevCwd: d.cwd || "",
            prevUseWorktree: Boolean(d.useWorktree),
          });
          next[did] = {
            ...d,
            workspace: HOME_WS,
            cwd: ".",
            useWorktree: false,
          };
        }
      }
      return changed ? next : prev;
    });

    const nextList = curList.filter((w) => w !== ws);
    const nextDirs = { ...workspaceDirs() };
    delete nextDirs[ws];
    const nextRemoved = removedWorkspaces().includes(ws)
      ? removedWorkspaces()
      : [...removedWorkspaces(), ws];
    setRemovedWorkspaces(nextRemoved);
    setWorkspaces(nextList);
    setWarmWorkspaces((prev) => prev.filter((w) => w !== ws));
    setColumnsByWs((prev) => {
      const next = { ...prev };
      delete next[ws];
      return next;
    });
    setWorkspaceDirs(nextDirs);
    setFocusedColByWs((prev) => {
      const next = { ...prev };
      delete next[ws];
      return next;
    });
    // Flush deletion to /api/sync/state AND localStorage immediately so reloading/reopening
    // right after removal never resurrects the workspace from stale sync state.
    const nextSig = JSON.stringify({ ws: nextList, dirs: nextDirs });
    lastSyncedSig = nextSig;
    if (syncSaveTimer) {
      clearTimeout(syncSaveTimer);
      syncSaveTimer = null;
    }
    const nextActiveAfterRemove =
      prevActive === ws
        ? (nextList[Math.min(idx, nextList.length - 1)] ?? nextList[0] ?? HOME_WS)
        : prevActive;
    void api
      .syncStateSave({
        version: 0,
        workspaces_json: JSON.stringify(nextList),
        workspace_dirs_json: JSON.stringify(nextDirs),
        active_workspace: nextActiveAfterRemove,
        read_cursors_json: "{}",
      })
      .catch(() => {});
    if (!activeRemote()) {
      try {
        const curSaved = loadSavedLayout();
        if (curSaved) {
          const nextColsSaved = { ...(curSaved.columnsByWs ?? {}) };
          delete nextColsSaved[ws];
          const nextFocSaved = { ...(curSaved.focusedColByWs ?? {}) };
          delete nextFocSaved[ws];
          localStorage.setItem(
            LAYOUT_STORAGE_KEY,
            JSON.stringify({
              ...curSaved,
              workspaces: nextList,
              activeWorkspace: nextActiveAfterRemove,
              columnsByWs: nextColsSaved,
              focusedColByWs: nextFocSaved,
              workspaceDirs: nextDirs,
              removedWorkspaces: nextRemoved,
            }),
          );
        }
      } catch {}
    }
    if (prevPreset) {
      const nextPresets = { ...workspacePresets() };
      delete nextPresets[ws];
      setWorkspacePresets(nextPresets);
      void api
        .settingsGet()
        .then((s) => api.settingsSave({ ...s, workspace_presets_json: JSON.stringify(nextPresets) }))
        .catch(() => {});
    }

    if (prevActive === ws) {
      const fallbackWs = nextList[Math.min(idx, nextList.length - 1)] ?? nextList[0];
      setActiveWorkspace(fallbackWs);
      const cols = columnsByWs()[fallbackWs] ?? [];
      if (cols.length > 0 && !overviewMode() && !zenFocusMode()) {
        glideToColumn(focusedColByWs()[fallbackWs] ?? cols[cols.length - 1].id, true);
      }
    }

    const note =
      activeRunIds.length > 0
        ? `Removed /${ws} (${activeRunIds.length} thread${activeRunIds.length === 1 ? "" : "s"} moved to Done)`
        : `Removed workspace /${ws}`;
    showToast(note, {
      undoLabel: "Undo",
      onUndo: () => {
        setRemovedWorkspaces((prev) => prev.filter((w) => w !== ws));
        setWorkspaces((prev) => {
          if (prev.includes(ws)) return prev;
          const restored = [...prev];
          restored.splice(Math.min(idx, restored.length), 0, ws);
          return restored;
        });
        if (prevDir !== undefined) {
          setWorkspaceDirs((prev) => ({ ...prev, [ws]: prevDir }));
        }
        if (prevPreset) {
          const restoredPresets = { ...workspacePresets(), [ws]: prevPreset };
          setWorkspacePresets(restoredPresets);
          void api
            .settingsGet()
            .then((s) =>
              api.settingsSave({ ...s, workspace_presets_json: JSON.stringify(restoredPresets) }),
            )
            .catch(() => {});
        }
        if (activeRunIds.length > 0) {
          void Promise.all(activeRunIds.map((rid) => api.unarchiveRun(rid).catch(() => {}))).then(
            () => void refreshRunsAndUsage(),
          );
        }
        if (retargetedDrafts.length > 0) {
          setDrafts((prev) => {
            let changed = false;
            const next: Record<string, DraftState> = { ...prev };
            for (const entry of retargetedDrafts) {
              const cur = prev[entry.id];
              if (cur && cur.workspace === HOME_WS) {
                changed = true;
                next[entry.id] = {
                  ...cur,
                  workspace: ws,
                  cwd: entry.prevCwd || prevDir || ".",
                  useWorktree: entry.prevUseWorktree,
                };
              }
            }
            return changed ? next : prev;
          });
        }
        if (prevActive === ws) {
          setActiveWorkspace(ws);
        }
      },
    });
  };

  const inFlightDetails = new Set<string>();
  const pendingRefetchDetails = new Set<string>();
  const fullHistoryLoaded = new Set<string>();
  const detailAccessOrder = new Map<string, number>();
  const detailReqSeq = new Map<string, number>();
  const detailRetryCounts = new Map<string, number>();
  const detailRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const lastSseRunEventAt = new Map<string, number>();
  let lastSseActivityAt = Date.now();
  let lastRunsReconcileAt = 0;
  let runsReconcileInFlight = false;
  const pendingDbConfirmAfterComplete = new Set<string>();
  const MAX_CACHED_RUN_DETAILS = 32;

  const bumpDetailSeq = (runId: string) => {
    const next = (detailReqSeq.get(runId) ?? 0) + 1;
    detailReqSeq.set(runId, next);
    return next;
  };

  const clearDetailRetry = (runId: string) => {
    detailRetryCounts.delete(runId);
    const t = detailRetryTimers.get(runId);
    if (t !== undefined) {
      clearTimeout(t);
      detailRetryTimers.delete(runId);
    }
  };

  const ensureRunDetail = async (runId: string, force = true, full = false) => {
    if (!runId || isVirtualPaneId(runId)) return;
    if (full) fullHistoryLoaded.add(runId);
    const wantFull = full || fullHistoryLoaded.has(runId);
    const existing = detailsMap()[runId];
    if (!force && existing && (!wantFull || !existing.has_earlier_steps)) {
      detailAccessOrder.set(runId, Date.now());
      return;
    }
    if (inFlightDetails.has(runId)) {
      if (force || full) pendingRefetchDetails.add(runId);
      return;
    }
    inFlightDetails.add(runId);
    pendingRefetchDetails.delete(runId);
    const reqSeq = bumpDetailSeq(runId);
    try {
      const incoming = await api.runDetail(runId, wantFull ? { full: true } : undefined);
      // Discard stale out-of-order response (e.g. if evicted off-screen or superseded)
      if (detailReqSeq.get(runId) !== reqSeq) return;
      clearDetailRetry(runId);
      if (incoming.run.status !== "running") {
        pendingDbConfirmAfterComplete.delete(runId);
      }
      if (!incoming.has_earlier_steps) {
        fullHistoryLoaded.add(runId);
      }
      detailAccessOrder.set(runId, Date.now());
      setDetailsMap((prev) => {
        const cur = prev[runId];
        let nextMap: Record<string, RunDetailResponse>;
        if (!cur) {
          nextMap = { ...prev, [runId]: incoming };
        } else {
          // Structural sharing: preserve identical RunRecord, StepRecord, EventRecord,
          // SubagentSummary, and Prompt object references so SolidJS skips re-rendering
          // RichText / ActivityWindow / SubagentCard on unchanged historical turns.
          const curRunTerminal =
            cur.run.status === "completed" ||
            cur.run.status === "failed" ||
            cur.run.status === "cancelled";
          const incomingTerminal =
            incoming.run.status === "completed" ||
            incoming.run.status === "failed" ||
            incoming.run.status === "cancelled";
          // Never allow an older in-flight fetch (captured while still "running") to revert
          // a newer SSE-confirmed terminal completion back to "running" and wipe streamed output.
          const staleRunningOverTerminal =
            curRunTerminal &&
            !incomingTerminal &&
            (cur.run.updated_at || 0) >= (incoming.run.updated_at || 0) &&
            incoming.steps.length <= cur.steps.length;

          const prevStepMap = new Map(cur.steps.map((s) => [s.step_id, s]));
          let stepsChanged = cur.steps.length !== incoming.steps.length;
          const mergedSteps = incoming.steps.map((ns, idx) => {
            const os = prevStepMap.get(ns.step_id);
            const osTerminal =
              Boolean(os) &&
              (os!.status === "completed" || os!.status === "failed" || os!.status === "cancelled");
            // Never revert a step already marked terminal by SSE back to stale "running" from an in-flight GET.
            if (
              os &&
              osTerminal &&
              ns.status === "running" &&
              (os.finished_at || 0) > 0 &&
              (ns.attempt ?? 0) <= (os.attempt ?? 0)
            ) {
              if (cur.steps[idx] !== os) stepsChanged = true;
              return os;
            }
            // Backend persists step.output on step completion, while live SSE chunks stream in RAM.
            // Never wipe or shorten in-progress streamed assistant output during a mid-turn refetch.
            const keepLiveOutput =
              (ns.status === "running" || ns.status === "pending") &&
              os &&
              (os.status === "running" || os.status === "pending" || osTerminal) &&
              os.output.length > ns.output.length;
            const effectiveOutput = keepLiveOutput ? os.output : ns.output;
            if (
              os &&
              os.status === ns.status &&
              os.prompt === ns.prompt &&
              os.output === effectiveOutput &&
              os.error === ns.error &&
              os.finished_at === ns.finished_at &&
              os.started_at === ns.started_at &&
              os.attempt === ns.attempt &&
              os.diff_snapshot === ns.diff_snapshot
            ) {
              if (cur.steps[idx] !== os) stepsChanged = true;
              return os;
            }
            stepsChanged = true;
            return keepLiveOutput ? { ...ns, output: effectiveOutput } : ns;
          });
          // Preserve any newer SSE-synthesized steps if this fetch started before the steer/chunk arrived,
          // unless the server already reported the run as terminal (never resurrect a ghost running step).
          if (pendingRefetchDetails.has(runId) && !incomingTerminal) {
            const incomingIds = new Set(mergedSteps.map((s) => s.step_id));
            for (const os of cur.steps) {
              if ((os.step_id.startsWith("steer_") || os.status === "running") && !incomingIds.has(os.step_id)) {
                mergedSteps.push(os);
                stepsChanged = true;
              }
            }
          }

          const prevEvMap = new Map(cur.events.map((e) => [e.id, e]));
          let maxIncomingEvId = 0;
          let evsChanged = cur.events.length !== incoming.events.length;
          const mergedEvents = incoming.events.map((ne, idx) => {
            if (ne.id > maxIncomingEvId) maxIncomingEvId = ne.id;
            const byId = prevEvMap.get(ne.id);
            const oe = byId ?? cur.events[idx];
            if (oe && oe.kind === ne.kind && oe.step_id === ne.step_id && oe.text === ne.text) {
              if (cur.events[idx] !== oe) evsChanged = true;
              return oe;
            }
            evsChanged = true;
            return ne;
          });
          // Preserve newer live SSE events that arrived after this GET snapshot was read
          if (!incomingTerminal && maxIncomingEvId > 0) {
            for (const oe of cur.events) {
              if (oe.id > maxIncomingEvId) {
                mergedEvents.push(oe);
                evsChanged = true;
              }
            }
          }

          const curChildren = cur.children ?? [];
          const incChildren = incoming.children ?? [];
          const prevChildMap = new Map(curChildren.map((c) => [c.run.id, c]));
          let childrenChanged = curChildren.length !== incChildren.length;
          const mergedChildren = incChildren.map((nc, idx) => {
            const oc = prevChildMap.get(nc.run.id);
            if (
              oc &&
              oc.run.status === nc.run.status &&
              oc.run.updated_at === nc.run.updated_at &&
              oc.run.finished_at === nc.run.finished_at &&
              oc.run.title === nc.run.title &&
              oc.run.role === nc.run.role &&
              oc.steps.length === nc.steps.length &&
              oc.events.length === nc.events.length &&
              (nc.steps.length === 0 ||
                (oc.steps[nc.steps.length - 1]?.status === nc.steps[nc.steps.length - 1]?.status &&
                  oc.steps[nc.steps.length - 1]?.output === nc.steps[nc.steps.length - 1]?.output)) &&
              (nc.events.length === 0 ||
                (oc.events[nc.events.length - 1]?.id === nc.events[nc.events.length - 1]?.id &&
                  oc.events[nc.events.length - 1]?.text === nc.events[nc.events.length - 1]?.text))
            ) {
              if (curChildren[idx] !== oc) childrenChanged = true;
              return oc;
            }
            childrenChanged = true;
            return nc;
          });

          const curPrompts = cur.prompts ?? [];
          const incPrompts = incoming.prompts ?? [];
          let promptsChanged = curPrompts.length !== incPrompts.length;
          if (!promptsChanged) {
            for (let pi = 0; pi < incPrompts.length; pi++) {
              if (
                curPrompts[pi].id !== incPrompts[pi].id ||
                curPrompts[pi].status !== incPrompts[pi].status ||
                curPrompts[pi].response_json !== incPrompts[pi].response_json
              ) {
                promptsChanged = true;
                break;
              }
            }
          }

          const effectiveRun = staleRunningOverTerminal ? cur.run : incoming.run;
          const runSame =
            cur.run.status === effectiveRun.status &&
            cur.run.title === effectiveRun.title &&
            cur.run.updated_at === effectiveRun.updated_at &&
            cur.run.finished_at === effectiveRun.finished_at &&
            cur.run.archived === effectiveRun.archived &&
            cur.run.pinned === effectiveRun.pinned &&
            cur.run.snoozed_until === effectiveRun.snoozed_until &&
            cur.run.woke_from_snooze === effectiveRun.woke_from_snooze &&
            cur.run.effort === effectiveRun.effort &&
            cur.run.interaction_mode === effectiveRun.interaction_mode &&
            cur.run.worktree_branch === effectiveRun.worktree_branch &&
            cur.run.input_tokens === effectiveRun.input_tokens &&
            cur.run.output_tokens === effectiveRun.output_tokens &&
            cur.run.cost_micros === effectiveRun.cost_micros &&
            cur.run.error === effectiveRun.error &&
            cur.run.rate_limit_msg === effectiveRun.rate_limit_msg &&
            cur.run.resume_at === effectiveRun.resume_at &&
            cur.run.workspace === effectiveRun.workspace &&
            cur.run.cwd === effectiveRun.cwd;

          const metaSame =
            (cur.total_steps ?? cur.steps.length) === (incoming.total_steps ?? incoming.steps.length) &&
            Boolean(cur.has_earlier_steps) === Boolean(incoming.has_earlier_steps);

          if (runSame && metaSame && !stepsChanged && !evsChanged && !childrenChanged && !promptsChanged) {
            return prev;
          }

          const nextDetail: RunDetailResponse = {
            ...incoming,
            run: runSame ? cur.run : effectiveRun,
            steps: stepsChanged ? mergedSteps : cur.steps,
            events: evsChanged ? mergedEvents : cur.events,
            children: childrenChanged ? mergedChildren : curChildren,
            prompts: promptsChanged ? incPrompts : curPrompts,
          };
          nextMap = { ...prev, [runId]: nextDetail };
        }

        // Bounded LRU eviction: cap retained thread details in JS heap while preserving
        // currently hydrated columns (not all 100+ off-screen workspace columns).
        const keys = Object.keys(nextMap);
        if (keys.length > MAX_CACHED_RUN_DETAILS) {
          const keep = hydratedRunIds();
          const evictable = keys
            .filter((k) => k !== runId && !keep.has(k))
            .sort((a, b) => (detailAccessOrder.get(a) ?? 0) - (detailAccessOrder.get(b) ?? 0));
          let overflow = keys.length - MAX_CACHED_RUN_DETAILS;
          for (const k of evictable) {
            if (overflow <= 0) break;
            delete nextMap[k];
            detailAccessOrder.delete(k);
            fullHistoryLoaded.delete(k);
            autoTiledRunIds.delete(k);
            detailReqSeq.delete(k);
            lastSseRunEventAt.delete(k);
            overflow -= 1;
          }
        }
        return nextMap;
      });

      // Keep top-level runs() list metadata fresh for this run without re-fetching all 300+ runs.
      const nr = incoming.run;
      setRuns((prev) => {
        const idx = prev.findIndex((r) => r.id === nr.id);
        if (idx < 0) return prev;
        const cur = prev[idx];
        if (
          cur.status === nr.status &&
          cur.title === nr.title &&
          cur.updated_at === nr.updated_at &&
          cur.archived === nr.archived &&
          cur.finished_at === nr.finished_at
        ) {
          return prev;
        }
        const copy = prev.slice();
        copy[idx] = { ...cur, ...nr };
        return copy;
      });
    } catch {
      // Schedule a bounded retry for hydrated columns so a transient error never leaves
      // a thread stuck on "Loading thread…" or missing a freshly completed AI response.
      if (hydratedRunIds().has(runId)) {
        const attempts = (detailRetryCounts.get(runId) ?? 0) + 1;
        if (attempts <= 3) {
          detailRetryCounts.set(runId, attempts);
          const delayMs = attempts === 1 ? 1500 : attempts === 2 ? 4000 : 8000;
          const prevT = detailRetryTimers.get(runId);
          if (prevT !== undefined) clearTimeout(prevT);
          detailRetryTimers.set(
            runId,
            setTimeout(() => {
              detailRetryTimers.delete(runId);
              if (hydratedRunIds().has(runId)) {
                void ensureRunDetail(runId, force, full);
              }
            }, delayMs),
          );
        }
      }
    } finally {
      inFlightDetails.delete(runId);
      if (pendingRefetchDetails.has(runId)) {
        pendingRefetchDetails.delete(runId);
        void ensureRunDetail(runId, true);
      }
    }
  };

  // Reconcile any currently hydrated thread whose server-side run metadata advanced
  // (e.g. finished while SSE was quiet, or updated while in another workspace), and
  // keep non-hydrated cached details free of stale 'running' steps.
  const reconcileHydratedRunsFromList = (list: RunRecord[]) => {
    const hyd = hydratedRunIds();
    const byId = new Map<string, RunRecord>();
    for (const r of list) byId.set(r.id, r);
    const staleUnhydratedIds: string[] = [];
    for (const [id, d] of detailsCache.entries()) {
      if (hyd.has(id)) continue;
      const r = byId.get(id);
      if (!r) {
        staleUnhydratedIds.push(id);
        continue;
      }
      const hasStaleStep =
        r.status !== "running" &&
        r.status !== "queued" &&
        d.steps.some((s) => s.status === "running" || s.status === "pending");
      if (
        d.run.status !== r.status ||
        (r.updated_at || 0) > (d.run.updated_at || 0) ||
        (r.finished_at || 0) > (d.run.finished_at || 0) ||
        hasStaleStep
      ) {
        staleUnhydratedIds.push(id);
      }
    }
    if (staleUnhydratedIds.length > 0) {
      setDetailsMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of staleUnhydratedIds) {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
    if (hyd.size === 0) return;
    for (const id of hyd) {
      const r = byId.get(id);
      if (!r) continue;
      const d = detailsCache.get(id);
      const hasStaleStep =
        Boolean(d) &&
        r.status !== "running" &&
        r.status !== "queued" &&
        d!.steps.some((s) => s.status === "running" || s.status === "pending");
      if (
        !d ||
        d.run.status !== r.status ||
        (r.updated_at || 0) > (d.run.updated_at || 0) ||
        (r.finished_at || 0) > (d.run.finished_at || 0) ||
        hasStaleStep ||
        pendingDbConfirmAfterComplete.has(id)
      ) {
        void ensureRunDetail(id, true);
      }
    }
  };

  // Lazily fetch thread details ONLY for columns currently hydrated in the active workspace
  // (visible viewport + neighbors, or focused column in Zen mode).
  // Allows 100+ threads on the strip while keeping network & DOM cost O(visible columns).
  createEffect(
    () => {
      const ids: string[] = [];
      if (zenFocusMode()) {
        const fc = focusedCol();
        if (fc) {
          for (const id of fc.runIds) {
            if (!isVirtualPaneId(id)) ids.push(id);
          }
        }
        return ids;
      }
      const hyd = hydratedColIds();
      for (const c of activeColumns()) {
        if (c.collapsed || !hyd.has(c.id)) continue;
        for (const id of c.runIds) {
          if (!isVirtualPaneId(id)) ids.push(id);
        }
      }
      return ids;
    },
    (ids) => {
      const byId = runsById();
      const now = Date.now();
      const sseLive = connected();
      for (const id of ids) {
        const d = detailsCache.get(id);
        if (!d) {
          void ensureRunDetail(id, false);
          continue;
        }
        const rec = byId.get(id);
        const recAdvanced = Boolean(
          rec &&
            (rec.status !== d.run.status ||
              (rec.updated_at || 0) > (d.run.updated_at || 0) ||
              (rec.finished_at || 0) > (d.run.finished_at || 0)),
        );
        const sseRecent = sseLive && now - (lastSseRunEventAt.get(id) ?? 0) < 6_000;
        if (
          pendingDbConfirmAfterComplete.has(id) ||
          recAdvanced ||
          (!sseRecent &&
            (d.run.status === "running" ||
              d.run.status === "waiting_input" ||
              d.run.status === "waiting_approval"))
        ) {
          void ensureRunDetail(id, true);
        }
      }
    },
  );

  const estimateInitialTerminalSize = (surface: "strip" | "board-companion" = "strip"): { cols: number; rows: number } => {
    if (typeof window === "undefined") return { cols: 90, rows: 30 };
    const navOffset = effectiveNavPinned() ? 256 : 0;
    const cachedCell = getAnyCachedCellMetrics();
    const cellW = cachedCell?.width ?? 7.95;
    const cellH = cachedCell?.height ?? 18.0;
    if (surface === "board-companion") {
      // Split peek drawer is 88% of .kb-root (min 680px, max 92%); parent keeps its 46% width
      // (52.27% of drawer) and companion owns the remaining 47.73% minus borders/padding.
      const boardRootW =
        (typeof document !== "undefined"
          ? (document.querySelector(".kb-root") as HTMLElement | null)?.clientWidth
          : 0) || Math.max(480, window.innerWidth - navOffset);
      const drawerW = Math.min(boardRootW * 0.92, Math.max(680, boardRootW * 0.88));
      const availW = Math.max(240, drawerW * 0.4773 - 38);
      const availH = Math.max(200, window.innerHeight - 134);
      const cols = Math.max(32, Math.min(180, Math.floor(availW / cellW)));
      const rows = Math.max(12, Math.min(80, Math.floor(availH / cellH)));
      return { cols, rows };
    }
    const preset = appearance().defaultToolWidth;
    const widthFrac = preset === "narrow" ? 0.33 : preset === "wide" ? 0.67 : preset === "full" ? 1.0 : 0.5;
    const availW = Math.max(320, (window.innerWidth - navOffset) * widthFrac - 38);
    const availH = Math.max(200, window.innerHeight - 104);
    const cols = Math.max(40, Math.min(220, Math.floor(availW / cellW)));
    const rows = Math.max(12, Math.min(80, Math.floor(availH / cellH)));
    return { cols, rows };
  };

  let lastPrewarmDir = "";
  let lastPrewarmAt = 0;
  const prewarmTerminalForDir = (dir?: string, surface: "strip" | "board-companion" = "strip") => {
    const targetDir = (dir || workspaceDirOf(activeWorkspace()) || ".").trim();
    if (!targetDir) return;
    const now = Date.now();
    if (targetDir === lastPrewarmDir && now - lastPrewarmAt < 15_000) return;
    lastPrewarmDir = targetDir;
    lastPrewarmAt = now;
    const { cols, rows } = estimateInitialTerminalSize(surface);
    void api.prewarmTerminal({ cwd: targetDir, cols, rows }).catch(() => {});
  };

  const spawnTerminalColumn = async (
    ws = activeWorkspace(),
    cwd?: string,
    sshTarget = "",
    initCmd = "",
  ) => {
    // Ensure TerminalPane + xterm chunks load in parallel with POST /api/terminals (never sequentially).
    preloadTerminalPaneAndXterm();
    ensureWorkspaceRegistered(ws);
    const dir = (cwd ?? workspaceDirOf(ws)) || ".";
    const { cols, rows } = estimateInitialTerminalSize();
    const seq = machineSwitchSeq;
    const colId = makeColId();
    const pendingId = `term-pending-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    // Open the terminal column optimistically on frame 1 so the strip finishes inserting & scrolling
    // into view WHILE POST /api/terminals spawns the PTY in parallel.
    insertColumnsAfterFocused(ws, [
      {
        id: colId,
        runIds: [pendingId],
        activePane: 0,
        width: appearance().defaultToolWidth,
      },
    ]);
    if (isHomeWorkspace(ws) && homeViewMode() === "board") {
      setHomeViewModeValue("strip", false);
    }
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    focusColumn(colId, ws);

    const removePendingColumn = () => {
      setColumnsByWs((prev) => {
        const list = prev[ws];
        if (!list || !list.some((c) => c.runIds.includes(pendingId))) return prev;
        const nextList = list
          .map((c) => {
            if (!c.runIds.includes(pendingId)) return c;
            const rem = c.runIds.filter((id) => id !== pendingId);
            return rem.length > 0 ? { ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) } : null;
          })
          .filter((c): c is StripColumn => c !== null);
        return { ...prev, [ws]: nextList };
      });
    };

    try {
      const info = await api.createTerminal({ cwd: dir, cols, rows, ssh_target: sshTarget });
      if (seq !== machineSwitchSeq) {
        void api.closeTerminal(info.id).catch(() => {});
        return;
      }
      // If the user closed the pending column before spawn returned, tear down the PTY cleanly.
      const stillPresent = (columnsByWs()[ws] ?? []).some((c) => c.runIds.includes(pendingId));
      if (!stillPresent) {
        void api.closeTerminal(info.id).catch(() => {});
        return;
      }
      recordInitialPtySize(info.id, cols, rows);
      const initialTab = makeTabGroup(info);
      setTerminalsMap((prev) => ({ ...prev, [info.id]: info }));
      setTerminalSurfaces((prev) => ({
        ...prev,
        [info.id]: { tabs: [initialTab], activeTabId: initialTab.id },
      }));
      setColumnsByWs((prev) => {
        const list = prev[ws];
        if (!list) return prev;
        let replaced = false;
        const nextList = list.map((c) => {
          if (!c.runIds.includes(pendingId)) return c;
          replaced = true;
          return {
            ...c,
            runIds: c.runIds.map((id) => (id === pendingId ? info.id : id)),
          };
        });
        return replaced ? { ...prev, [ws]: nextList } : prev;
      });
      if (initCmd.trim()) {
        window.setTimeout(() => {
          if (seq !== machineSwitchSeq) return;
          void api.terminalInput(info.id, `${initCmd.trim()}\n`).catch(() => {});
        }, 320);
      }
    } catch (err) {
      if (seq !== machineSwitchSeq) return;
      removePendingColumn();
      showError(err instanceof Error ? err.message : "Failed to open terminal");
    }
  };

  const inFlightStepRetries = new Set<string>();
  const retryRunStepAction = (runId: string, stepId: string, note = ""): Promise<void> => {
    const key = `${runId}:${stepId}`;
    if (inFlightStepRetries.has(key)) return Promise.resolve();
    inFlightStepRetries.add(key);
    pendingDbConfirmAfterComplete.delete(runId);
    return api
      .retryStep(runId, stepId, note)
      .then(() => ensureRunDetail(runId, true))
      .catch((err) => showError(err instanceof Error ? err.message : "Retry failed"))
      .finally(() => {
        inFlightStepRetries.delete(key);
      });
  };

  /** Toggles focus between the current thread/column and its adjacent Alt+T terminal column (opening one if none exists). */
  const toggleFocusedThreadTerminal = () => {
    const ws = activeWorkspace();
    const cols = activeColumns();
    const col = focusedCol();
    const fcIdx = col ? cols.findIndex((c) => c.id === col.id) : -1;
    const pid = col ? col.runIds[col.activePane] ?? col.runIds[0] : "";
    const terms = terminalsMap();
    const isTerminalPaneId = (id: string) => Boolean(terms[id]) || id.startsWith("term-pending-");

    // Currently focused on a terminal: jump back to the previous non-terminal column (or neighbor).
    if (pid && isTerminalPaneId(pid)) {
      const prevColId = lastNonTermColByWs.get(ws);
      const prevCol = prevColId ? cols.find((c) => c.id === prevColId) : undefined;
      const fallback =
        (fcIdx > 0 ? cols[fcIdx - 1] : undefined) ??
        (fcIdx >= 0 && fcIdx + 1 < cols.length ? cols[fcIdx + 1] : undefined);
      const target = prevCol && prevCol.id !== col?.id ? prevCol : fallback;
      if (target) {
        setOverviewMode(false);
        setZenFocusMode(false);
        focusColumn(target.id, ws);
      }
      return;
    }

    if (col) lastNonTermColByWs.set(ws, col.id);

    // Prefer an immediate neighboring terminal column, then any terminal column on this strip.
    const findTermInCol = (c?: { id: string; runIds: string[] }) => {
      if (!c) return null;
      const idx = c.runIds.findIndex((id) => isTerminalPaneId(id));
      return idx >= 0 ? { colId: c.id, paneIdx: idx } : null;
    };
    const neighborRight = fcIdx >= 0 ? findTermInCol(cols[fcIdx + 1]) : null;
    const neighborLeft = fcIdx > 0 ? findTermInCol(cols[fcIdx - 1]) : null;
    let existing = neighborRight ?? neighborLeft;
    if (!existing) {
      for (const c of cols) {
        const match = findTermInCol(c);
        if (match) {
          existing = match;
          break;
        }
      }
    }

    if (existing) {
      setOverviewMode(false);
      setZenFocusMode(false);
      focusPane(existing.colId, existing.paneIdx, ws);
      return;
    }

    // No terminal open on this strip yet: spawn one right beside the focused thread (inheriting its cwd/worktree).
    let dir: string | undefined;
    if (pid && !isVirtualPaneId(pid)) {
      const detail = getRunDetail(pid)?.run ?? runsById().get(pid);
      dir = detail?.worktree_path || detail?.cwd || undefined;
    }
    void spawnTerminalColumn(ws, dir);
  };

  const launchWorkspacePreset = (ws: string, preset: WorkspacePreset) => {
    ensureWorkspaceRegistered(ws);
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    if (preset.dev_cmd?.trim()) {
      void spawnTerminalColumn(ws, workspaceDirOf(ws), "", preset.dev_cmd.trim());
    }
    if (preset.preview_url?.trim()) {
      spawnPreviewColumn(ws, preset.preview_url.trim());
    }
  };

  /** Splits an absolute or relative clicked file path into a safe (dir, relPath) pair for FilesPane. */
  const resolveFileOpenTarget = (rawPath: string, fallbackDir: string): { dir: string; path: string } => {
    const cleanFallback = (fallbackDir || ".").replace(/\/+$/, "") || ".";
    if (!rawPath.startsWith("/")) {
      return { dir: cleanFallback, path: rawPath.replace(/^\.\//, "") };
    }
    const candidates: string[] = [];
    if (cleanFallback.startsWith("/")) candidates.push(cleanFallback);
    for (const d of Object.values(workspaceDirs())) {
      const norm = (d || "").trim().replace(/\/+$/, "");
      if (norm.startsWith("/") && !candidates.includes(norm)) candidates.push(norm);
    }
    // Longest matching directory prefix wins (e.g. /home/user/17robots/duet over /home/user/17robots)
    candidates.sort((a, b) => b.length - a.length);
    for (const root of candidates) {
      if (rawPath.startsWith(`${root}/`)) {
        return { dir: root, path: rawPath.slice(root.length + 1) };
      }
    }
    const lastSlash = rawPath.lastIndexOf("/");
    if (lastSlash > 0) {
      return { dir: rawPath.slice(0, lastSlash), path: rawPath.slice(lastSlash + 1) };
    }
    return { dir: "/", path: rawPath.slice(1) };
  };

  const spawnFilesColumn = (ws = activeWorkspace(), dir?: string, initialPath = "", initialLine = 0) => {
    ensureWorkspaceRegistered(ws);
    const resolvedDir = (dir ?? workspaceDirOf(ws)) || ".";
    // Reuse an already-open Files pane in this workspace if it points to the same root directory
    if (initialPath) {
      const existingCols = columnsByWs()[ws] ?? [];
      const curMap = filesPanesMap();
      for (const col of existingCols) {
        const hitIdx = col.runIds.findIndex(
          (id) => id.startsWith("files-") && curMap[id]?.dir === resolvedDir,
        );
        if (hitIdx >= 0) {
          const hitId = col.runIds[hitIdx];
          setFilesPanesMap((prev) => ({
            ...prev,
            [hitId]: { dir: resolvedDir, path: initialPath, line: initialLine || undefined },
          }));
          setActiveWorkspace(ws);
          setOverviewMode(false);
          setZenFocusMode(false);
          focusPane(col.id, hitIdx, ws, true);
          return;
        }
      }
    }
    const paneId = `files-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const colId = makeColId();
    setFilesPanesMap((prev) => ({
      ...prev,
      [paneId]: { dir: resolvedDir, path: initialPath || undefined, line: initialLine || undefined },
    }));
    insertColumnsAfterFocused(ws, [
      {
        id: colId,
        runIds: [paneId],
        activePane: 0,
        width: appearance().defaultToolWidth,
      },
    ]);
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    focusColumn(colId, ws);
  };

  const spawnDiffColumn = (ws = activeWorkspace(), dir?: string, afterColId?: string) => {
    ensureWorkspaceRegistered(ws);
    const resolvedDir = (dir ?? workspaceDirOf(ws)) || ".";
    const paneId = `diff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const colId = makeColId();
    setDiffPanesMap((prev) => ({ ...prev, [paneId]: { dir: resolvedDir } }));
    const newCol: StripColumn = {
      id: colId,
      runIds: [paneId],
      activePane: 0,
      width: appearance().defaultToolWidth,
    };
    if (afterColId) {
      setColumnsByWs((prev) => {
        const list = [...(prev[ws] ?? [])];
        const idx = list.findIndex((c) => c.id === afterColId);
        const insertAt = idx >= 0 ? idx + 1 : resolveInsertIndex(ws, list);
        list.splice(insertAt, 0, newCol);
        return { ...prev, [ws]: list };
      });
    } else {
      insertColumnsAfterFocused(ws, [newCol]);
    }
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    focusColumn(colId, ws);
  };

  const spawnPrColumn = (
    pr: PrReference,
    dir?: string,
    ws = activeWorkspace(),
    sourceRunId?: string,
    afterColId?: string,
  ) => {
    ensureWorkspaceRegistered(ws);
    const targetKey = prCacheKey(pr);
    const existingCols = columnsByWs()[ws] ?? [];
    const curMap = prPanesMap();
    for (const col of existingCols) {
      const hitIdx = col.runIds.findIndex(
        (id) => id.startsWith("pr-") && curMap[id] && prCacheKey(curMap[id].pr) === targetKey,
      );
      if (hitIdx >= 0) {
        if (isHomeWorkspace(ws) && homeViewMode() === "board") {
          setHomeViewModeValue("strip", false);
        }
        setActiveWorkspace(ws);
        setOverviewMode(false);
        setZenFocusMode(false);
        focusPane(col.id, hitIdx, ws, true);
        return;
      }
    }
    const resolvedDir = (dir ?? workspaceDirOf(ws)) || ".";
    const paneId = `pr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const colId = makeColId();
    setPrPanesMap((prev) => ({ ...prev, [paneId]: { pr, dir: resolvedDir, sourceRunId } }));
    const newCol: StripColumn = {
      id: colId,
      runIds: [paneId],
      activePane: 0,
      width: appearance().defaultToolWidth,
    };
    if (afterColId) {
      setColumnsByWs((prev) => {
        const list = [...(prev[ws] ?? [])];
        const idx = list.findIndex((c) => c.id === afterColId);
        const insertAt = idx >= 0 ? idx + 1 : resolveInsertIndex(ws, list);
        list.splice(insertAt, 0, newCol);
        return { ...prev, [ws]: list };
      });
    } else {
      insertColumnsAfterFocused(ws, [newCol]);
    }
    if (isHomeWorkspace(ws) && homeViewMode() === "board") {
      setHomeViewModeValue("strip", false);
    }
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    focusColumn(colId, ws);
  };

  const spawnPreviewColumn = (ws = activeWorkspace(), url = "") => {
    ensureWorkspaceRegistered(ws);
    const paneId = `preview-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const colId = makeColId();
    setPreviewPanesMap((prev) => ({ ...prev, [paneId]: { url } }));
    insertColumnsAfterFocused(ws, [
      {
        id: colId,
        runIds: [paneId],
        activePane: 0,
        width: appearance().defaultToolWidth,
      },
    ]);
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    focusColumn(colId, ws);
  };

  const spawnImageColumn = (url: string, name = "Image", ws = activeWorkspace()) => {
    ensureWorkspaceRegistered(ws);
    // Reuse if the same image is already open in this workspace
    const existingCols = columnsByWs()[ws] ?? [];
    const curMap = imagePanesMap();
    for (const col of existingCols) {
      const hitIdx = col.runIds.findIndex(
        (id) => id.startsWith("img-") && curMap[id]?.url === url,
      );
      if (hitIdx >= 0) {
        setActiveWorkspace(ws);
        setOverviewMode(false);
        setZenFocusMode(false);
        focusPane(col.id, hitIdx, ws, true);
        return;
      }
    }
    const paneId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const colId = makeColId();
    setImagePanesMap((prev) => ({ ...prev, [paneId]: { url, name } }));
    insertColumnsAfterFocused(ws, [
      {
        id: colId,
        runIds: [paneId],
        activePane: 0,
        width: appearance().defaultToolWidth,
      },
    ]);
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    focusColumn(colId, ws);
  };

  const spawnComputerColumn = (ws = activeWorkspace()) => {
    ensureWorkspaceRegistered(ws);
    const paneId = `computer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const colId = makeColId();
    insertColumnsAfterFocused(ws, [
      {
        id: colId,
        runIds: [paneId],
        activePane: 0,
        width: appearance().defaultToolWidth,
      },
    ]);
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    focusColumn(colId, ws);
  };

  const spawnDeviceColumn = (ws = activeWorkspace()) => {
    ensureWorkspaceRegistered(ws);
    const existingCols = columnsByWs()[ws] ?? [];
    for (const c of existingCols) {
      const idx = c.runIds.findIndex((id) => id.startsWith("device-"));
      if (idx >= 0) {
        setActiveWorkspace(ws);
        setOverviewMode(false);
        setZenFocusMode(false);
        focusPane(c.id, idx, ws, true);
        return;
      }
    }
    const paneId = `device-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const colId = makeColId();
    insertColumnsAfterFocused(ws, [
      {
        id: colId,
        runIds: [paneId],
        activePane: 0,
        width: appearance().defaultToolWidth,
      },
    ]);
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    focusColumn(colId, ws);
  };

  const spawnDraftColumn = (
    workflowName = "quick",
    ws = activeWorkspace(),
    prefillPrompt = "",
    sideOf?: DraftState["sideOf"],
    overrideCwd?: string,
    forceWorktree?: boolean,
    startCompare = false,
  ) => {
    ensureWorkspaceRegistered(ws);
    const draftId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const colId = makeColId();
    const pref = wsDefaultModelPref(ws);
    const draftCwd = overrideCwd || workspaceDirOf(ws);
    const presets = comparePresets();
    const enableCompare = Boolean(startCompare && !sideOf && presets.length >= 2);
    const initialCompareKeys: string[] = [];
    if (enableCompare) {
      const seenProv = new Set<string>();
      for (const p of presets) {
        if (!seenProv.has(p.provider)) {
          seenProv.add(p.provider);
          initialCompareKeys.push(p.key);
        }
        if (initialCompareKeys.length === 2) break;
      }
      if (initialCompareKeys.length < 2) {
        for (const p of presets) {
          if (!initialCompareKeys.includes(p.key)) initialCompareKeys.push(p.key);
          if (initialCompareKeys.length === 2) break;
        }
      }
    }
    const defaultWt =
      forceWorktree ??
      (enableCompare && ws !== HOME_WS ? true : !sideOf && wsDefaultWorktree(ws));
    setDrafts((prev) => ({
      ...prev,
      [draftId]: {
        workflow: workflowName,
        provider: pref.provider,
        model: pref.model,
        effort: pref.effort,
        mode: pref.mode,
        useWorktree: defaultWt,
        prompt: prefillPrompt,
        tags: [],
        cwd: draftCwd,
        launching: false,
        compareMode: enableCompare,
        compareKeys: initialCompareKeys,
        raceAutoVerify: true,
        sideOf,
      },
    }));
    // Apply repo-level .duet.dcf defaults (provider/model/effort) when present
    applyRepoDefaultsToDraft(draftId, draftCwd, ws);
    if (sideOf?.parentRunId) {
      setColumnsByWs((prev) => {
        const list = [...(prev[ws] ?? [])];
        const pIdx = list.findIndex((c) => c.runIds.includes(sideOf.parentRunId));
        const insertAt = pIdx >= 0 ? pIdx + 1 : resolveInsertIndex(ws, list);
        list.splice(insertAt, 0, {
          id: colId,
          runIds: [draftId],
          activePane: 0,
          width: "narrow",
        });
        return { ...prev, [ws]: list };
      });
    } else {
      insertColumnsAfterFocused(ws, [
        {
          id: colId,
          runIds: [draftId],
          activePane: 0,
          width: sideOf ? "narrow" : appearance().defaultChatWidth,
        },
      ]);
    }
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    focusColumn(colId, ws);
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-draft-input="${draftId}"]`) as HTMLTextAreaElement | null;
      el?.focus({ preventScroll: true });
    });
  };

  /** Stack a new chat directly underneath the focused window in the same column (Alt+Shift+N). */
  const spawnStackedDraftBelow = (colId?: string, ws = activeWorkspace()) => {
    ensureWorkspaceRegistered(ws);
    const targetColId = colId ?? focusedColId();
    const curCols = columnsByWs()[ws] ?? [];
    const targetCol = curCols.find((c) => c.id === targetColId) ?? curCols[0];

    const pref = wsDefaultModelPref(ws);
    const makeDraftEntry = (): DraftState => ({
      workflow: "quick",
      provider: pref.provider,
      model: pref.model,
      effort: pref.effort,
      mode: pref.mode,
      useWorktree: false,
      prompt: "",
      tags: [],
      cwd: workspaceDirOf(ws),
      launching: false,
    });

    // If workspace has zero open columns yet, open a crisp 2-chat vertical split in one shot!
    if (!targetCol) {
      const topId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const botId = `draft-${Date.now() + 1}-${Math.random().toString(36).slice(2, 6)}`;
      const newColId = makeColId();
      setDrafts((prev) => ({ ...prev, [topId]: makeDraftEntry(), [botId]: makeDraftEntry() }));
      applyRepoDefaultsToDraft(topId, workspaceDirOf(ws), ws);
      applyRepoDefaultsToDraft(botId, workspaceDirOf(ws), ws);
      setColumnsByWs((prev) => ({
        ...prev,
        [ws]: [
          ...(prev[ws] ?? []),
          {
            id: newColId,
            runIds: [topId, botId],
            activePane: 1,
            width: appearance().defaultChatWidth,
          },
        ],
      }));
      setFocusedColByWs((prev) => ({ ...prev, [ws]: newColId }));
      setActiveWorkspace(ws);
      setOverviewMode(false);
      setZenFocusMode(false);
      requestAnimationFrame(() => {
        const el = document.querySelector(`[data-draft-input="${botId}"]`) as HTMLTextAreaElement | null;
        el?.focus();
      });
      return;
    }

    const draftId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const insertIdx = Math.min(targetCol.runIds.length, (targetCol.activePane ?? 0) + 1);
    setDrafts((prev) => ({ ...prev, [draftId]: makeDraftEntry() }));
    applyRepoDefaultsToDraft(draftId, workspaceDirOf(ws), ws);
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) => {
        if (c.id !== targetCol.id) return c;
        const nextIds = [...c.runIds];
        nextIds.splice(insertIdx, 0, draftId);
        return { ...c, runIds: nextIds, activePane: insertIdx };
      }),
    }));
    setFocusedColByWs((prev) => ({ ...prev, [ws]: targetCol.id }));
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-draft-input="${draftId}"]`) as HTMLTextAreaElement | null;
      el?.focus();
    });
  };

  const launchSecondOpinion = async (
    parentRunId: string,
    ws: string,
    stepOutput: string,
    stepPrompt: string,
    currentProvider: string,
  ) => {
    const others = providers().filter((p) => p.available && p.id !== currentProvider);
    const chosen = others[0];
    if (!chosen) {
      showError("Configure a second available provider to request a cross-model second opinion.");
      return;
    }
    const parentRec = detailsMap()[parentRunId]?.run ?? runsById().get(parentRunId);
    const parentTitle = (
      (parentRec?.title || "").trim() ||
      cleanPromptText(parentRec?.prompt || "", "Parent thread")
    ).slice(0, 72);
    const cwd = parentRec?.cwd || workspaceDirOf(ws) || ".";
    const reviewPrompt = [
      `Give a concise, critical second opinion on another model's response (${currentProvider || "agent"}).`,
      "Focus on subtle bugs, edge cases, missing verification, or a cleaner design. Be direct and concrete.",
      "",
      "Original request:",
      stepPrompt.slice(0, 2000),
      "",
      "Response to critique:",
      stepOutput.slice(0, 4500),
    ].join("\n");

    beginLocalCreate();
    try {
      const created = await api.createRun({
        workspace: ws,
        workflow: "quick",
        prompt: reviewPrompt,
        provider: chosen.id,
        cwd,
        parent_run_id: parentRunId,
        thread_kind: "side",
        role: `Second Opinion (${chosen.label})`,
      });
      const sideId = created.run.id;
      setSideMeta((prev) => ({
        ...prev,
        [sideId]: { parentRunId, parentTitle },
      }));
      setDetailsMap((prev) => ({ ...prev, [sideId]: created }));
      setRuns((prev) => [created.run, ...prev.filter((r) => r.id !== sideId)]);
      const colId = makeColId();
      setColumnsByWs((prev) => {
        const list = (prev[ws] ?? [])
          .map((c) => {
            if (!c.runIds.includes(sideId)) return c;
            const rem = c.runIds.filter((id) => id !== sideId);
            return rem.length > 0
              ? { ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) }
              : null;
          })
          .filter((c): c is StripColumn => c !== null);
        const pIdx = list.findIndex((c) => c.runIds.includes(parentRunId));
        const insertAt = pIdx >= 0 ? pIdx + 1 : list.length;
        list.splice(insertAt, 0, {
          id: colId,
          runIds: [sideId],
          activePane: 0,
          width: "narrow",
        });
        return { ...prev, [ws]: list };
      });
      setActiveWorkspace(ws);
      setOverviewMode(false);
      setZenFocusMode(false);
      focusColumn(colId, ws, true);
      showToast(`Asked ${chosen.label} for a second opinion`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed launching second opinion");
    } finally {
      finishLocalCreate();
    }
  };

  const spawnSideChatForRun = (
    parentRunId?: string,
    prefill = "",
    ws = activeWorkspace(),
    turnContext = "",
  ) => {
    let resolvedParentId = parentRunId;
    if (!resolvedParentId) {
      const fc = focusedCol();
      const candidate = fc?.runIds[fc.activePane] ?? fc?.runIds[0];
      if (candidate && !isVirtualPaneId(candidate)) {
        resolvedParentId = candidate;
      }
    }
    if (!resolvedParentId) {
      spawnDraftColumn("quick", ws, prefill, {
        parentRunId: "",
        parentTitle: `${ws} scratchpad`,
        parentContext: "",
      });
      return;
    }
    const detail = detailsMap()[resolvedParentId];
    const runRec = detail?.run ?? runsById().get(resolvedParentId);
    const title = (
      (runRec?.title || "").trim() ||
      cleanPromptText(runRec?.prompt || "", runRec?.workflow_name || "Parent thread")
    ).slice(0, 72);
    const latestStep = detail?.steps
      ? [...detail.steps].reverse().find((s) => s.output.trim().length > 0)
      : null;
    const excerptParts: string[] = [];
    const cleanParentPrompt = cleanPromptText(runRec?.prompt || "");
    if (cleanParentPrompt) excerptParts.push(`Parent prompt: ${cleanParentPrompt.slice(0, 800)}`);
    if (turnContext) {
      excerptParts.push(`Selected turn excerpt:\n${turnContext.slice(0, 3200)}`);
    } else if (latestStep?.output) {
      excerptParts.push(`Latest response:\n${latestStep.output.slice(0, 3200)}`);
    }
    spawnDraftColumn(
      "quick",
      ws,
      prefill,
      {
        parentRunId: resolvedParentId,
        parentTitle: title,
        parentContext: excerptParts.join("\n\n"),
      },
      runRec?.cwd || workspaceDirOf(ws),
    );
  };

  const executeSlashCommand = (
    cmd: BuiltinSlashCommand,
    arg: string,
    contextRunId?: string,
    ws = activeWorkspace(),
  ) => {
    if (cmd === "side") {
      spawnSideChatForRun(contextRunId, arg, ws);
    } else if (cmd === "new") {
      setZenFocusMode(false);
      spawnDraftColumn("quick", ws, arg);
    } else if (cmd === "terminal") {
      void spawnTerminalColumn(ws);
    } else if (cmd === "files") {
      spawnFilesColumn(ws);
    } else if (cmd === "diff") {
      spawnDiffColumn(ws);
    } else if (cmd === "preview") {
      spawnPreviewColumn(ws, arg);
    } else if (cmd === "focus") {
      setOverviewMode(false);
      if (focusedCol()) setZenFocusMode((v) => !v);
    } else if (cmd === "overview") {
      setZenFocusMode(false);
      setOverviewMode((v) => !v);
    } else if (cmd === "theme") {
      const wanted = arg.trim().toLowerCase();
      const match = THEMES.find(
        (t) => t.id === wanted || t.name.toLowerCase().includes(wanted),
      );
      if (wanted && match) {
        updateAppearance({ theme: match.id });
      } else if (!wanted) {
        // Cycle to next theme or open Appearance settings
        const curIdx = THEMES.findIndex((t) => t.id === appearance().theme);
        const next = THEMES[(curIdx + 1) % THEMES.length];
        updateAppearance({ theme: next.id });
      } else {
        setSettingsTab("appearance");
        setSettingsOpen(true);
      }
    } else if (cmd === "settings") {
      setSettingsTab("general");
      setSettingsOpen(true);
    }
  };

  const syncRunsIntoColumns = (allRuns: RunRecord[]): Record<string, StripColumn[]> => {
    // Auto-place only primary & side threads, but retain any non-archived subagent columns
    // the user explicitly opened beside their parent thread.
    const activeRuns = allRuns.filter((r) => !r.archived && r.thread_kind !== "subagent");
    const activeIds = new Set(allRuns.filter((r) => !r.archived).map((r) => r.id));

    // Hydrate sideMeta from backend parent_run_id/thread_kind so Side Chats persist cleanly across devices/reloads
    setSideMeta((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const r of activeRuns) {
        if (r.thread_kind === "side" && r.parent_run_id && !next[r.id]) {
          const parent = allRuns.find((p) => p.id === r.parent_run_id);
          next[r.id] = {
            parentRunId: r.parent_run_id,
            parentTitle: (
              (parent?.title || "").trim() ||
              cleanPromptText(parent?.prompt || "", parent?.workflow_name || "Parent thread")
            ).slice(0, 64),
          };
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    const removedSet = new Set(removedWorkspaces());
    let wsList: string[] = [];
    setWorkspaces((curWs) => {
      const wsSet = new Set(curWs);
      for (const r of activeRuns) {
        const rWs = r.workspace || "main";
        if (!removedSet.has(rWs)) wsSet.add(rWs);
      }
      wsList = ensureHomeAtTop(Array.from(wsSet));
      if (wsList.length !== curWs.length || wsList.some((w, i) => w !== curWs[i])) {
        return wsList;
      }
      return curWs;
    });

    let computedCols: Record<string, StripColumn[]> = {};
    setColumnsByWs((prev) => {
      let anyChanged = false;
      const next: Record<string, StripColumn[]> = {};
      const seenRunIds = new Set<string>();
      for (const ws of wsList) {
        const prevList = prev[ws];
        if (!prevList) {
          next[ws] = [];
          anyChanged = true;
          continue;
        }
        let wsChanged = false;
        const cleanedCols: StripColumn[] = [];
        for (const col of prevList) {
          let colChanged = false;
          for (const id of col.runIds) {
            if (seenRunIds.has(id) || (!isVirtualPaneId(id) && !activeIds.has(id))) {
              colChanged = true;
              break;
            }
          }
          if (!colChanged) {
            for (const id of col.runIds) seenRunIds.add(id);
            cleanedCols.push(col);
          } else {
            wsChanged = true;
            const keptIds: string[] = [];
            for (const id of col.runIds) {
              if (!seenRunIds.has(id) && (isVirtualPaneId(id) || activeIds.has(id))) {
                seenRunIds.add(id);
                keptIds.push(id);
              }
            }
            if (keptIds.length > 0) {
              cleanedCols.push({
                ...col,
                runIds: keptIds,
                activePane: Math.min(col.activePane, keptIds.length - 1),
              });
            }
          }
        }
        next[ws] = wsChanged ? cleanedCols : prevList;
        if (wsChanged) anyChanged = true;
      }
      const placed = seenRunIds;
      // Defer auto-placing newly created unplaced runs while a local api.createRun() is in flight
      // so SSE `run_created` never races ahead of in-place draft replacement or targeted insertion.
      if (pendingLocalCreates > 0) {
        for (const r of activeRuns) {
          if (!placed.has(r.id)) {
            deferredRunCreatedSync = true;
            break;
          }
        }
        computedCols = anyChanged ? next : prev;
        return computedCols;
      }
      // Place ALL non-archived runs (including all imported threads) onto their workspace strip;
      // horizontal viewport virtualization keeps 100+ columns smooth at 60fps.
      const ordered = [...activeRuns].reverse();
      const addedByWs = new Map<string, StripColumn[]>();
      for (const r of ordered) {
        if (placed.has(r.id)) continue;
        const ws = r.workspace || "main";
        if (removedSet.has(ws)) continue;
        const bucket = addedByWs.get(ws) ?? [];
        bucket.push({
          id: makeColId(),
          runIds: [r.id],
          activePane: 0,
          width: r.thread_kind === "side" ? "narrow" : appearance().defaultChatWidth,
        });
        addedByWs.set(ws, bucket);
        placed.add(r.id);
      }
      if (addedByWs.size > 0) {
        anyChanged = true;
        for (const [ws, extra] of addedByWs) {
          next[ws] = [...(next[ws] ?? []), ...extra];
        }
      }
      computedCols = anyChanged ? next : prev;
      return computedCols;
    });
    return computedCols;
  };

  const restoreSideChat = (paneId: string) => {
    // Find which workspace this side chat belongs to (or active workspace for drafts)
    const runRec = runsById().get(paneId);
    const ws = runRec?.workspace || activeWorkspace();
    ensureWorkspaceRegistered(ws);
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    if (runRec) void ensureRunDetail(runRec.id);

    const existing = (columnsByWs()[ws] ?? []).find((c) => c.runIds.includes(paneId));
    if (existing) {
      focusColumn(existing.id, ws);
      return;
    }

    // Insert right beside its parent column if present, otherwise at right of focused column
    const parentId = sideMeta()[paneId]?.parentRunId || drafts()[paneId]?.sideOf?.parentRunId || "";
    const newColId = makeColId();
    setColumnsByWs((prev) => {
      const list = [...(prev[ws] ?? [])];
      let insertAt = resolveInsertIndex(ws, list);
      if (parentId) {
        const pIdx = list.findIndex((c) => c.runIds.includes(parentId));
        if (pIdx >= 0) insertAt = pIdx + 1;
      }
      list.splice(insertAt, 0, {
        id: newColId,
        runIds: [paneId],
        activePane: 0,
        width: "narrow",
      });
      return { ...prev, [ws]: list };
    });
    focusColumn(newColId, ws);
  };

  const detailPrCache = new WeakMap<RunDetailResponse, PrReference[]>();
  const extractPrsFromDetail = (d: RunDetailResponse | undefined): PrReference[] => {
    if (!d) return [];
    const cached = detailPrCache.get(d);
    if (cached) return cached;
    const out = coreExtractPrsFromDetail(d);
    detailPrCache.set(d, out);
    return out;
  };

  const EMPTY_SUBAGENT_RUNS: RunRecord[] = [];
  const EMPTY_SIDE_CHATS: SideChatSummaryItem[] = [];
  const EMPTY_SIDE_CHAT_PRS: ThreadInfoPrItem[] = [];

  const subagentsByParentMap = createMemo<Map<string, RunRecord[]>>(
    () => {
      const map = new Map<string, RunRecord[]>();
      for (const r of runs()) {
        if (r.thread_kind === "subagent" && r.parent_run_id) {
          const list = map.get(r.parent_run_id);
          if (list) list.push(r);
          else map.set(r.parent_run_id, [r]);
        }
      }
      return map;
    },
    {
      equals: (a, b) => {
        if (a.size !== b.size) return false;
        for (const [k, la] of a) {
          const lb = b.get(k);
          if (!lb || la.length !== lb.length) return false;
          for (let i = 0; i < la.length; i++) {
            const x = la[i];
            const y = lb[i];
            if (
              x.id !== y.id ||
              x.status !== y.status ||
              x.updated_at !== y.updated_at ||
              x.finished_at !== y.finished_at ||
              x.title !== y.title ||
              x.role !== y.role
            ) {
              return false;
            }
          }
        }
        return true;
      },
    },
  );

  const sideChatDraftEntries = createMemo<Array<{ id: string; parentRunId: string; title: string }>>(
    () => {
      const out: Array<{ id: string; parentRunId: string; title: string }> = [];
      for (const [did, d] of Object.entries(drafts())) {
        if (!d.sideOf?.parentRunId) continue;
        const trimmed = d.prompt.trim();
        if (!trimmed) continue;
        out.push({ id: did, parentRunId: d.sideOf.parentRunId, title: trimmed.slice(0, 56) });
      }
      return out;
    },
    {
      equals: (a, b) => {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
          if (a[i].id !== b[i].id || a[i].parentRunId !== b[i].parentRunId || a[i].title !== b[i].title) {
            return false;
          }
        }
        return true;
      },
    },
  );

  const sideChatsByParentMap = createMemo(() => {
    const map = new Map<string, SideChatSummaryItem[]>();
    const meta = sideMeta();
    const subMap = subagentsByParentMap();

    for (const r of runs()) {
      if (r.archived) continue;
      const parentId =
        r.thread_kind === "side" && r.parent_run_id
          ? r.parent_run_id
          : meta[r.id]?.parentRunId || "";
      if (!parentId) continue;
      const subs = subMap.get(r.id) ?? EMPTY_SUBAGENT_RUNS;
      let liveSubs = 0;
      for (const sr of subs) {
        if (
          sr.status === "running" ||
          sr.status === "pending" ||
          sr.status === "waiting_approval" ||
          sr.status === "waiting_input"
        ) {
          liveSubs += 1;
        }
      }
      const item: SideChatSummaryItem = {
        id: r.id,
        title: (r.title || "").trim() || cleanPromptText(r.prompt || "", "Side chat").slice(0, 56) || "Side chat",
        status: r.status,
        minimized: false,
        prCount: 0,
        subagentCount: subs.length,
        liveSubagents: liveSubs,
      };
      const list = map.get(parentId);
      if (list) list.push(item);
      else map.set(parentId, [item]);
    }

    for (const d of sideChatDraftEntries()) {
      const item: SideChatSummaryItem = {
        id: d.id,
        title: d.title,
        status: "draft",
        minimized: false,
      };
      const list = map.get(d.parentRunId);
      if (list) list.push(item);
      else map.set(d.parentRunId, [item]);
    }
    return map;
  });

  const sideChatsForParent = (parentId: string): SideChatSummaryItem[] =>
    sideChatsByParentMap().get(parentId) ?? EMPTY_SIDE_CHATS;

  const sideChatPrsForList = (sideList: SideChatSummaryItem[]): ThreadInfoPrItem[] => {
    if (sideList.length === 0) return EMPTY_SIDE_CHAT_PRS;
    void runStatusVersion();
    const out: ThreadInfoPrItem[] = [];
    const seen = new Set<string>();
    for (const sc of sideList) {
      if (isVirtualPaneId(sc.id)) continue;
      const d = detailsCache.get(sc.id);
      for (const pr of extractPrsFromDetail(d)) {
        const k = prCacheKey(pr);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ pr, sourceLabel: sc.title });
      }
    }
    return out;
  };

  const sideChatPrsForParent = (parentId: string): ThreadInfoPrItem[] => {
    const sideList = sideChatsByParentMap().get(parentId);
    if (!sideList || sideList.length === 0) return EMPTY_SIDE_CHAT_PRS;
    return sideChatPrsForList(sideList);
  };

  const toggleThreadInfoForRun = (targetRunId?: string) => {
    const fCol = focusedCol();
    const fPane = fCol ? fCol.runIds[fCol.activePane] ?? fCol.runIds[0] : "";
    let rid = targetRunId || (fPane && !isVirtualPaneId(fPane) ? fPane : "");
    // If focused on a PR window or other virtual window (e.g. Diff), resolve back to its source/nearest thread
    if (!rid && fPane.startsWith("pr-")) {
      const src = prPanesMap()[fPane]?.sourceRunId;
      if (src) rid = src;
    }
    if (!rid) {
      const cols = activeColumns();
      const fIdx = fCol ? cols.findIndex((c) => c.id === fCol.id) : -1;
      for (let i = fIdx >= 0 ? fIdx - 1 : cols.length - 1; i >= 0; i--) {
        const candidate = cols[i].runIds.find((id) => !isVirtualPaneId(id));
        if (candidate) {
          rid = candidate;
          break;
        }
      }
      if (!rid) {
        for (const c of cols) {
          const candidate = c.runIds.find((id) => !isVirtualPaneId(id));
          if (candidate) {
            rid = candidate;
            break;
          }
        }
      }
    }
    if (!rid) return;
    let opened = false;
    setThreadInfoOpenByRun((prev) => {
      const next = !prev[rid];
      opened = next;
      return { ...prev, [rid]: next };
    });
    if (opened) {
      // If we triggered Thread Info from a right-hand tool pane (like a PR window), ensure the owning thread is visible
      const ownerCol = activeColumns().find((c) => c.runIds.includes(rid));
      if (ownerCol && ownerCol.id !== focusedColId()) {
        focusColumn(ownerCol.id, activeWorkspace());
      }
      // Quietly hydrate non-empty side chats so any PRs or subagents inside them appear in Thread Info
      for (const sc of sideChatsForParent(rid)) {
        if (!isVirtualPaneId(sc.id) && !detailsMap()[sc.id]) {
          void ensureRunDetail(sc.id, false);
        }
      }
    }
  };

  const openSubagentRunFromSidebar = (subRun: RunRecord) => {
    const parentId = subRun.parent_run_id || "";
    const parentRun = parentId ? runsById().get(parentId) : undefined;
    const targetWs = (parentRun?.workspace || subRun.workspace || activeWorkspace() || "main").trim() || "main";
    if (activeWorkspace() !== targetWs) {
      goToWorkspace(targetWs);
    }
    const childSummary = parentId
      ? detailsMap()[parentId]?.children?.find((c) => c.run.id === subRun.id)
      : undefined;
    if (childSummary && !detailsMap()[subRun.id]) {
      setDetailsMap((prev) => ({
        ...prev,
        [subRun.id]: {
          run: childSummary.run,
          steps: childSummary.steps,
          events: childSummary.events,
          children: [],
          prompts: [],
        },
      }));
    }
    void ensureRunDetail(subRun.id);
    const existing = (columnsByWs()[targetWs] ?? []).find((c) => c.runIds.includes(subRun.id));
    if (existing) {
      setZenFocusMode(false);
      focusColumn(existing.id, targetWs);
      return;
    }
    const newColId = makeColId();
    setColumnsByWs((prev) => {
      const list = [...(prev[targetWs] ?? [])];
      const pIdx = parentId ? list.findIndex((c) => c.runIds.includes(parentId)) : -1;
      const insertAt = pIdx >= 0 ? pIdx + 1 : list.length;
      list.splice(insertAt, 0, {
        id: newColId,
        runIds: [subRun.id],
        activePane: 0,
        width: appearance().defaultChatWidth,
      });
      return { ...prev, [targetWs]: list };
    });
    setZenFocusMode(false);
    focusColumn(newColId, targetWs);
  };

  const toggleCollapseColumn = (colId: string, ws = activeWorkspace()) => {
    const beforeRects = ws === activeWorkspace() ? captureStripColumnRects() : new Map();
    let becameCollapsed = false;
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) => {
        if (c.id !== colId) return c;
        becameCollapsed = !c.collapsed;
        return { ...c, collapsed: !c.collapsed };
      }),
    }));
    if (ws === activeWorkspace()) {
      if (!becameCollapsed) {
        setFocusedColByWs((prev) => ({ ...prev, [ws]: colId }));
        focusColumnComposer(colId, ws);
      }
      playStripWidthFlip(colId, beforeRects);
    }
  };

  // Cross-workspace "Needs Attention" queue (Alt+U):
  // waiting_approval/input -> rate_limited -> failed -> unread/woke completed -> completed
  // Respects snoozed runs so deferred items stay out of sight until ready.
  const attentionRuns = createMemo(() => {
    const now = Date.now();
    const unreadSet = new Set(unreadRunIds());
    const priority = (r: RunRecord, st: string): number => {
      if (st === "waiting_approval" || st === "waiting_input") return 0;
      if (st === "rate_limited") return 1;
      if (st === "failed") return 2;
      if (r.woke_from_snooze) return 3;
      if (st === "completed" && unreadSet.has(r.id)) return 3;
      if (st === "completed") return 4;
      return 99;
    };
    const items: Array<{ run: RunRecord; status: string; prio: number }> = [];
    for (const r of runs()) {
      if (r.archived || r.thread_kind === "subagent") continue;
      if (r.snoozed_until && r.snoozed_until > now) continue;
      const st = liveStatusById()[r.id] ?? r.status;
      const p = priority(r, st);
      if (p < 99) items.push({ run: r, status: st, prio: p });
    }
    items.sort((a, b) => a.prio - b.prio || (b.run.updated_at || 0) - (a.run.updated_at || 0));
    return items;
  });

  const urgentAttentionCount = createMemo(
    () => attentionRuns().filter((item) => item.prio <= 3).length,
  );

  // Live window <title> + dynamic SVG favicon badge (desktop PWA feel)
  createEffect(
    () => ({
      running: globalStatusCounts().running,
      approval: globalStatusCounts().approval,
      unread: unreadRunIds().length,
    }),
    ({ running, approval, unread }) => {
      if (approval > 0) {
        document.title = `(!) ${approval} approval · duet`;
      } else if (running > 0) {
        document.title = `● ${running} running · duet`;
      } else if (unread > 0) {
        document.title = `(${unread}) duet`;
      } else {
        document.title = "duet";
      }

      const badgeColor =
        approval > 0
          ? "#fbbf24"
          : running > 0
            ? "#38bdf8"
            : unread > 0
              ? "#34d399"
              : "";
      const badgeSvg = badgeColor
        ? `<circle cx="51" cy="13" r="10" fill="${badgeColor}" stroke="#0d1118" stroke-width="3" />`
        : "";
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0d1118"/><rect x="2" y="2" width="60" height="60" rx="14" fill="none" stroke="#7dd3fc" stroke-opacity="0.32" stroke-width="2"/><text x="32" y="45" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif" font-size="38" font-weight="700" fill="#7dd3fc">d</text>${badgeSvg}</svg>`;
      let link = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
      if (!link) {
        link = document.createElement("link");
        link.rel = "icon";
        document.head.appendChild(link);
      }
      link.type = "image/svg+xml";
      link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    },
  );

  const comparePresets = createMemo(() => {
    const out: Array<{ key: string; provider: string; model: string; label: string; kind: string }> = [];
    const list = pickerProviders().filter((p) => p.available && p.kind !== "mock");
    const labelCounts = new Map<string, number>();
    const rawItems: Array<{ key: string; provider: string; model: string; label: string; kind: string }> = [];
    for (const p of list) {
      const models = (MODEL_OPTIONS[p.id] ?? []).filter((m) => m.id).slice(0, 2);
      if (models.length > 0) {
        for (const m of models) {
          labelCounts.set(m.label, (labelCounts.get(m.label) ?? 0) + 1);
          rawItems.push({
            key: `${p.id}::${m.id}`,
            provider: p.id,
            model: m.id,
            label: m.label,
            kind: p.kind,
          });
        }
      } else {
        labelCounts.set(p.label, (labelCounts.get(p.label) ?? 0) + 1);
        rawItems.push({
          key: `${p.id}::`,
          provider: p.id,
          model: "",
          label: p.label,
          kind: p.kind,
        });
      }
    }
    for (const item of rawItems) {
      const dup = (labelCounts.get(item.label) ?? 0) > 1;
      out.push(dup ? { ...item, label: `${item.label} · ${item.provider}` } : item);
    }
    return out;
  });

  const findCompareGroupForRun = (runId: string): string | null => {
    for (const [gid, ids] of Object.entries(compareGroups())) {
      if (ids.includes(runId)) return gid;
    }
    return null;
  };

  const activeRaceGroup = createMemo(() => {
    const groups = compareGroups();
    const visibleIds = new Set<string>();
    for (const col of activeColumns()) {
      for (const pid of col.runIds) visibleIds.add(pid);
    }
    for (const [gid, ids] of Object.entries(groups)) {
      if (ids.length >= 2 && ids.some((id) => visibleIds.has(id))) {
        return { gid, ids };
      }
    }
    return null;
  });

  const refreshRaceScorecard = async (gid: string, runVerify = false) => {
    const ids = compareGroups()[gid];
    if (!ids || ids.length === 0) return;
    setRaceScoreLoading(true);
    try {
      const res = await api.raceScorecard(ids, runVerify);
      setRaceScorecards((prev) => ({ ...prev, [gid]: res.entries ?? [] }));
      if (runVerify) {
        const passed = (res.entries ?? []).filter((e) => e.verify_ok).length;
        showToast(`Verified ${res.entries?.length ?? 0} contenders (${passed} passed)`);
      }
    } catch (e) {
      showError(e instanceof Error ? e.message : "Failed to load race scorecard");
    } finally {
      setRaceScoreLoading(false);
    }
  };

  const keepCompareWinner = async (winnerRunId: string, ws = activeWorkspace()) => {
    const gid = findCompareGroupForRun(winnerRunId);
    if (!gid) return;
    const members = compareGroups()[gid] ?? [];
    const losers = members.filter((id) => id !== winnerRunId);
    const winnerDetail = detailsMap()[winnerRunId];
    const winnerRec = winnerDetail?.run ?? runsById().get(winnerRunId);
    const hasWorktree = Boolean(winnerRec?.worktree_path);
    setRaceAdoptingId(winnerRunId);
    try {
      const res = await api.raceAdopt({
        winner_run_id: winnerRunId,
        loser_run_ids: losers,
        base_dir: workspaceDirOf(ws) || ".",
        apply_changes: hasWorktree,
      });
      if (!res.ok) {
        showError(res.error || "Could not adopt race winner");
        return;
      }
      try {
        const wProv = winnerDetail?.steps[0]?.provider || winnerRec?.workflow_name || "unknown";
        const wMod = winnerDetail?.steps[0]?.model || "";
        const wKey = wMod ? `${wProv} · ${wMod}` : wProv;
        const statsRaw = localStorage.getItem("duet.arena.stats.v1");
        const stats: Record<string, { wins: number; matches: number }> = statsRaw
          ? (JSON.parse(statsRaw) as Record<string, { wins: number; matches: number }>)
          : {};
        stats[wKey] = {
          wins: (stats[wKey]?.wins ?? 0) + 1,
          matches: (stats[wKey]?.matches ?? 0) + 1,
        };
        for (const lid of losers) {
          const ld = detailsMap()[lid];
          const lProv = ld?.steps[0]?.provider || "unknown";
          const lMod = ld?.steps[0]?.model || "";
          const lKey = lMod ? `${lProv} · ${lMod}` : lProv;
          if (lKey !== wKey) {
            stats[lKey] = {
              wins: stats[lKey]?.wins ?? 0,
              matches: (stats[lKey]?.matches ?? 0) + 1,
            };
          }
        }
        localStorage.setItem("duet.arena.stats.v1", JSON.stringify(stats));
      } catch {}

      for (const lid of losers) {
        markRunRead(lid);
      }
      if (losers.length > 0) {
        const loserSet = new Set(losers);
        setRuns((prev) => prev.map((r) => (loserSet.has(r.id) ? { ...r, archived: true } : r)));
        setColumnsByWs((prev) => {
          const list = (prev[ws] ?? [])
            .map((c) => {
              if (c.runIds.includes(winnerRunId)) {
                return { ...c, width: appearance().defaultChatWidth };
              }
              const rem = c.runIds.filter((id) => !loserSet.has(id));
              return rem.length > 0 ? { ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) } : null;
            })
            .filter((c): c is StripColumn => c !== null);
          return { ...prev, [ws]: list };
        });
      }
      setCompareGroups((prev) => {
        const next = { ...prev };
        delete next[gid];
        return next;
      });
      setRaceScorecards((prev) => {
        const next = { ...prev };
        delete next[gid];
        return next;
      });
      showToast(
        res.applied
          ? `Adopted winner (${res.detail || "applied to workspace"}) · cleaned ${res.cleaned_losers} contender${res.cleaned_losers === 1 ? "" : "s"}`
          : `Kept winner · marked ${losers.length} comparison ${losers.length === 1 ? "thread" : "threads"} Done`,
      );
      void refreshRunsAndUsage();
    } catch (e) {
      showError(e instanceof Error ? e.message : "Failed to adopt race winner");
    } finally {
      setRaceAdoptingId("");
    }
  };

  const jumpToNextAttention = (skipRunId = "") => {
    const list = attentionRuns().filter((x) => !skipRunId || x.run.id !== skipRunId);
    if (list.length === 0) {
      showToast("All clear — no threads need attention.");
      return;
    }
    const curCol = focusedCol();
    const curRunId = curCol ? curCol.runIds[curCol.activePane] ?? curCol.runIds[0] : "";
    const lastId = skipRunId || lastAttentionRunId() || curRunId;
    const curIdx = list.findIndex((x) => x.run.id === lastId);
    const nextItem = list[(curIdx + 1) % list.length];
    if (!nextItem) return;
    setLastAttentionRunId(nextItem.run.id);
    jumpToRun(nextItem.run);
  };

  // Alt+A toggles Active-threads filter cleanly in-place (pinned sidebar, Alt/hover peek, or Overview)
  // without ever opening, closing, or pinning the sidebar (Ctrl+B is the sole sidebar toggle).
  const toggleInboxRail = () => {
    const next = toggleActiveScopeFn?.();
    if (!next) return;
    const navShowing =
      effectiveNavPinned() ||
      vtabsHoverPeek() ||
      altPeek() ||
      ctrlPeek() ||
      settledDrawerOpen() ||
      overviewMode();
    if (!navShowing) {
      showToast(next === "active" ? "Showing active threads only (Alt+A)" : "Showing all threads");
    }
  };

  // Pick next thread for flow triage: attention queue first, then unread/active inbox threads
  const jumpToNextFlowThread = (skipRunId = "") => {
    const now = Date.now();
    const attn = attentionRuns().filter((x) => !skipRunId || x.run.id !== skipRunId);
    if (attn.length > 0) {
      const nextItem = attn[0];
      setLastAttentionRunId(nextItem.run.id);
      jumpToRun(nextItem.run);
      return true;
    }
    const unread = unreadRunIdSet();
    const activeCandidates = runs()
      .filter(
        (r) =>
          !r.archived &&
          r.id !== skipRunId &&
          r.thread_kind !== "subagent" &&
          !(r.snoozed_until && r.snoozed_until > now),
      )
      .sort((a, b) => {
        const aUnread = unread.has(a.id) || a.woke_from_snooze ? 0 : 1;
        const bUnread = unread.has(b.id) || b.woke_from_snooze ? 0 : 1;
        if (aUnread !== bUnread) return aUnread - bUnread;
        const aSt = liveStatusById()[a.id] ?? a.status;
        const bSt = liveStatusById()[b.id] ?? b.status;
        const aRun = aSt === "running" ? 0 : 1;
        const bRun = bSt === "running" ? 0 : 1;
        if (aRun !== bRun) return aRun - bRun;
        return (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0);
      });
    if (activeCandidates.length > 0) {
      jumpToRun(activeCandidates[0]);
      return true;
    }
    return false;
  };

  // Flow-preserving 1-key settle (Alt+Shift+S settle; Alt+Shift+D settle & jump to next thread)
  const settleFocusedThread = async (jumpNext = false) => {
    if (isHomeBoardActive()) {
      await settleBoardFocused(jumpNext);
      return;
    }
    const curCol = focusedCol();
    const runId = curCol ? curCol.runIds[curCol.activePane] ?? curCol.runIds[0] : "";
    if (!curCol || !runId || isVirtualPaneId(runId)) {
      if (jumpNext) {
        if (!jumpToNextFlowThread()) showToast("Inbox clear — no other active threads.");
      } else {
        showToast("Focus a thread to settle it.");
      }
      return;
    }
    const ws = activeWorkspace();
    const rec = runsById().get(runId);
    const keepFocus = jumpNext || zenFocusMode();
    try {
      await settleRunAction(
        runId,
        curCol.id,
        ws,
        {
          note: "",
          cleanupWorktree: Boolean(rec?.worktree_path),
          commitMessage: "",
        },
        keepFocus,
      );
      if (jumpNext) {
        jumpToNextFlowThread(runId);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed settling thread");
    }
  };

  // Flow-preserving 1-key snooze (Alt+Z): opens SnoozeModal with instant preset keys
  const snoozeFocusedThread = () => {
    const curCol = focusedCol();
    const runId = curCol ? curCol.runIds[curCol.activePane] ?? curCol.runIds[0] : "";
    if (!curCol || !runId || isVirtualPaneId(runId)) {
      showToast("Focus a thread to snooze it.");
      return;
    }
    const rec = runsById().get(runId);
    const title = (rec?.title || "").trim() || cleanPromptText(rec?.prompt || "", "Thread");
    const st = liveStatusById()[runId] ?? rec?.status ?? "";
    setQuickSnoozeTarget({ runId, title, isRateLimited: st === "rate_limited" });
  };

  const renameFocusedThread = () => {
    if (isHomeBoardActive()) {
      renameBoardFocused();
      return;
    }
    const curCol = focusedCol();
    const runId = curCol ? curCol.runIds[curCol.activePane] ?? curCol.runIds[0] : "";
    if (!curCol || !runId || isVirtualPaneId(runId)) {
      showToast("Focus a thread to rename it.");
      return;
    }
    if (overviewMode()) {
      const rec = runsById().get(runId);
      const title = (rec?.title || "").trim() || cleanPromptText(rec?.prompt || "", "Thread");
      if (startNavRenameRunFn) {
        startNavRenameRunFn(runId, title);
        return;
      }
      setOverviewMode(false);
    }
    triggerPaneRename(runId);
  };

  // 1-Key Approval Triage (Alt+Y approve focused gate; Alt+Shift+Y approve & jump to next waiting thread)
  const approveRunGate = async (runId: string, jumpNext = false) => {
    let detail = detailsMap()[runId];
    if (!detail) {
      try {
        detail = await api.runDetail(runId);
        setDetailsMap((prev) => ({ ...prev, [runId]: detail! }));
      } catch {
        // ignore
      }
    }
    const gateStep = detail?.steps.find((s) => s.status === "waiting_approval");
    if (gateStep) {
      try {
        await api.approveStep(runId, gateStep.step_id, "");
        showToast(`Approved "${gateStep.title || "step"}"`);
        void Promise.all([ensureRunDetail(runId), refreshRunsAndUsage()]);
        if (jumpNext) jumpToNextAttention(runId);
      } catch (err) {
        showError(err instanceof Error ? err.message : "Approve failed");
      }
      return;
    }
    // Also support live mid-turn tool approval prompt cards (duet hook-approve) via Alt+Y!
    const pendingToolPrompt = detail?.prompts?.find(
      (p) => p.status === "pending" && p.spec_json.includes('"Allow once"'),
    );
    if (pendingToolPrompt) {
      try {
        await api.runPromptAnswer(
          runId,
          pendingToolPrompt.id,
          JSON.stringify({ answers: { decision: "Allow once" } }),
        );
        showToast(`Allowed "${(pendingToolPrompt.title || "tool").replace(/^⚠\s*/, "")}"`);
        void Promise.all([ensureRunDetail(runId), refreshRunsAndUsage()]);
        if (jumpNext) jumpToNextAttention(runId);
      } catch (err) {
        showError(err instanceof Error ? err.message : "Approve tool failed");
      }
      return;
    }
    if (jumpNext) {
      jumpToNextAttention(runId);
    } else {
      showToast("No waiting approval in this thread.");
    }
  };

  const approveFocusedGate = async (jumpNext = false) => {
    const curCol = focusedCol();
    const runId = curCol ? curCol.runIds[curCol.activePane] ?? curCol.runIds[0] : "";
    if (!runId || isVirtualPaneId(runId)) {
      if (jumpNext) jumpToNextAttention();
      else showToast("No waiting approval in focused column.");
      return;
    }
    await approveRunGate(runId, jumpNext);
  };

  const getBroadcastTargets = (): BroadcastTarget[] => {
    const out: BroadcastTarget[] = [];
    const seen = new Set<string>();
    const curWs = activeWorkspace();
    const orderedWs = [curWs, ...workspaces().filter((w) => w !== curWs)];
    for (const w of orderedWs) {
      for (const c of columnsForWorkspace(w)) {
        for (const pid of c.runIds) {
          if (seen.has(pid) || isToolPaneId(pid)) continue;
          seen.add(pid);
          const summary = paneSummary(pid);
          out.push({
            paneId: pid,
            colId: c.id,
            ws: w,
            title: summary.label,
            isDraft: pid.startsWith("draft-"),
            status: summary.status,
          });
        }
      }
    }
    return out;
  };

  const dispatchBroadcast = async (targets: BroadcastTarget[], body: string) => {
    let sent = 0;
    await Promise.all(
      targets.map(async (t) => {
        try {
          if (t.isDraft) {
            setDrafts((prev) => {
              const cur = prev[t.paneId];
              if (!cur) return prev;
              return { ...prev, [t.paneId]: { ...cur, prompt: body } };
            });
            await launchDraftInPlace(t.colId, t.paneId, t.ws);
            sent += 1;
          } else {
            const detail = detailsMap()[t.paneId];
            const pref = wsDefaultModelPref(t.ws);
            const prov = detail?.steps[0]?.provider || pref.provider || defaultProvider();
            const mod = detail?.steps[0]?.model || pref.model || "";
            await api.steerRun(t.paneId, body, prov, mod, detail?.run.effort || "", detail?.run.interaction_mode || "");
            void ensureRunDetail(t.paneId);
            sent += 1;
          }
        } catch {
          // continue dispatching to other targets
        }
      }),
    );
    showToast(`Broadcast sent to ${sent} column${sent === 1 ? "" : "s"}`);
  };

  // Cross-agent Quote: list other open chat/draft columns to quote a reply into
  const quoteTargetsFor = (sourceRunId: string) => {
    const out: Array<{ paneId: string; title: string; ws: string; isDraft: boolean }> = [];
    const seen = new Set<string>();
    const curWs = activeWorkspace();
    const orderedWs = [curWs, ...workspaces().filter((w) => w !== curWs)];
    for (const w of orderedWs) {
      const cols = columnsForWorkspace(w);
      for (const c of cols) {
        for (const pid of c.runIds) {
          if (pid === sourceRunId || seen.has(pid)) continue;
          if (isToolPaneId(pid)) continue;
          seen.add(pid);
          const summary = paneSummary(pid);
          out.push({
            paneId: pid,
            title: summary.label,
            ws: w,
            isDraft: pid.startsWith("draft-"),
          });
        }
      }
    }
    return out;
  };

  const sendQuoteToPane = (targetPaneId: string, targetWs: string, sourceTitle: string, rawText: string) => {
    const cleanBody = rawText.trim().slice(0, 2600);
    if (!cleanBody) return;
    const quoted = cleanBody
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    const block = `> From "${sourceTitle}":\n${quoted}\n\n`;
    if (targetPaneId.startsWith("draft-")) {
      setDrafts((prev) => {
        const cur = prev[targetPaneId];
        if (!cur) return prev;
        const sep = cur.prompt.trim() ? "\n\n" : "";
        return { ...prev, [targetPaneId]: { ...cur, prompt: `${cur.prompt}${sep}${block}` } };
      });
    } else {
      setQuoteInbox((prev) => ({
        ...prev,
        [targetPaneId]: { seq: (prev[targetPaneId]?.seq ?? 0) + 1, text: block },
      }));
    }
    // Focus the destination column
    const cols = columnsForWorkspace(targetWs);
    const dstCol = cols.find((c) => c.runIds.includes(targetPaneId));
    if (dstCol) {
      setActiveWorkspace(targetWs);
      setOverviewMode(false);
      setZenFocusMode(false);
      const pIdx = Math.max(0, dstCol.runIds.indexOf(targetPaneId));
      focusPane(dstCol.id, pIdx, targetWs, true);
    }
    const targetSummary = paneSummary(targetPaneId);
    showToast(`↪ Quoted into "${targetSummary.label}"`);
  };

  // Multi-Model Race Draft launcher (Alt+X)
  const spawnRaceDraft = (targetWs = activeWorkspace()) => {
    setZenFocusMode(false);
    setOverviewMode(false);
    spawnDraftColumn("quick", targetWs, "", undefined, undefined, undefined, true);
  };

  const loadHomeIssues = async () => {
    if (homeIssuesLoading()) return;
    const seq = machineSwitchSeq;
    setHomeIssuesLoading(true);
    setHomeIssuesErr("");
    try {
      const res = await api.issuesList();
      if (seq !== machineSwitchSeq) return;
      setHomeIssues(res.items || []);
      if (res.error && (!res.items || res.items.length === 0)) setHomeIssuesErr(res.error);
      setHomeIssuesLoaded(true);
    } catch (err) {
      if (seq !== machineSwitchSeq) return;
      setHomeIssuesErr(err instanceof Error ? err.message : "Could not load GitHub issues");
    } finally {
      if (seq === machineSwitchSeq) setHomeIssuesLoading(false);
    }
  };

  createEffect(
    () => activeWorkspace(),
    (ws) => {
      if (ws === HOME_WS && !homeIssuesLoaded() && !homeIssuesLoading()) {
        void loadHomeIssues();
      }
    },
  );

  const launchHomeQuickChat = async (overridePrompt?: string, forceConductor = false) => {
    const text = (overridePrompt ?? homeQuickPrompt()).trim();
    if (!text || homeQuickSending()) return;
    setHomeQuickSending(true);
    beginLocalCreate();
    try {
      const pref = wsDefaultModelPref(HOME_WS);
      const chosenMode = forceConductor ? "conductor" : homeMode();
      const chosenProvider = homeQuickProvider() || pref.provider;
      const chosenModel = homeQuickProvider() ? homeQuickModel() : pref.model;
      const res = await api.createRun({
        workspace: HOME_WS,
        workflow: "quick",
        prompt: text,
        provider: chosenProvider,
        model: chosenModel,
        cwd: ".",
        thread_kind: "main",
        effort: pref.effort,
        mode: chosenMode === "conductor" ? "conductor" : pref.mode,
      });
      if (!overridePrompt) setHomeQuickPrompt("");
      setDetailsMap((prev) => ({ ...prev, [res.run.id]: res }));
      const newColId = makeColId();
      insertColumnsAfterFocused(HOME_WS, [
        { id: newColId, runIds: [res.run.id], activePane: 0, width: appearance().defaultChatWidth },
      ]);
      focusColumn(newColId, HOME_WS);
      await refreshRunsAndUsage();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to start Home chat");
    } finally {
      finishLocalCreate();
      setHomeQuickSending(false);
    }
  };

  const handIssueToConductor = (iss: IssueSummary) => {
    const src = (iss.source || "github").toUpperCase();
    const key = iss.key || `#${iss.number}`;
    const prompt = `Fix ${src} issue ${key} ("${iss.title}")${iss.workspace ? ` in /${iss.workspace}` : ""}${iss.dir ? ` (${iss.dir})` : ""}.\nIssue URL: ${iss.url}\n\nInspect the codebase, implement a clean fix in an isolated worktree, verify tests pass, and report back ready to ship a PR.`;
    void launchHomeQuickChat(prompt, true);
  };

  // Persist queued follow-ups per active machine
  createEffect(
    () => [queuedByRun(), activeRemote()?.id ?? "local"] as const,
    ([map, machineId]) => {
      if (switchingMachine) return;
      saveQueuedByRun(map, queuedStorageKeyFor(machineId));
    },
  );

  // Debounced Workspace layout & DraftPane persistence so focusing/spawning/gliding never blocks a paint frame.
  // DraftPane drafts persist per machine/remote ID (never skipped when activeRemote() is set).
  let layoutPersistTimer: ReturnType<typeof setTimeout> | null = null;
  let flushLayoutPersistNow: (() => void) | null = null;
  createEffect(
    () => ({
      workspaces: workspaces(),
      activeWorkspace: activeWorkspace(),
      columnsByWs: columnsByWs(),
      focusedColByWs: focusedColByWs(),
      homeColOrder: homeColOrder(),
      workspaceDirs: workspaceDirs(),
      sideMeta: sideMeta(),
      removedWorkspaces: removedWorkspaces(),
      drafts: drafts(),
      machineId: activeRemote()?.id ?? "local",
    }),
    (state) => {
      if (switchingMachine) {
        if (layoutPersistTimer) {
          clearTimeout(layoutPersistTimer);
          layoutPersistTimer = null;
        }
        flushLayoutPersistNow = null;
        return;
      }
      const doPersist = () => {
        layoutPersistTimer = null;
        flushLayoutPersistNow = null;
        if (switchingMachine) return;
        try {
          const draftMap = state.drafts;
          const persistedDrafts: Record<string, DraftState> = {};
          for (const [id, d] of Object.entries(draftMap)) {
            persistedDrafts[id] = { ...d, launching: false };
          }
          localStorage.setItem(draftsStorageKeyFor(state.machineId), JSON.stringify(persistedDrafts));

          if (state.machineId !== "local") return;

          const sanitizedCols: Record<string, StripColumn[]> = {};
          for (const [ws, cols] of Object.entries(state.columnsByWs)) {
            const persisted = cols
              .map((c) => ({
                ...c,
                runIds: c.runIds.filter((id) => !isVirtualPaneId(id) || Boolean(persistedDrafts[id])),
              }))
              .filter((c) => c.runIds.length > 0);
            sanitizedCols[ws] = persisted;
          }
          localStorage.setItem(
            LAYOUT_STORAGE_KEY,
            JSON.stringify({
              workspaces: state.workspaces,
              activeWorkspace: state.activeWorkspace,
              columnsByWs: sanitizedCols,
              focusedColByWs: state.focusedColByWs,
              homeColOrder: state.homeColOrder,
              workspaceDirs: state.workspaceDirs,
              sideMeta: state.sideMeta,
              removedWorkspaces: state.removedWorkspaces,
            }),
          );
        } catch {
          // Ignore storage quota / private mode errors
        }
      };
      flushLayoutPersistNow = doPersist;
      if (layoutPersistTimer) clearTimeout(layoutPersistTimer);
      layoutPersistTimer = setTimeout(doPersist, 280);
    },
  );
  if (typeof window !== "undefined") {
    const onPageHidePersist = () => {
      if (layoutPersistTimer) {
        clearTimeout(layoutPersistTimer);
        layoutPersistTimer = null;
      }
      flushLayoutPersistNow?.();
    };
    window.addEventListener("pagehide", onPageHidePersist);
    onCleanup(() => window.removeEventListener("pagehide", onPageHidePersist));
  }

  let bootstrapSucceeded = false;
  let lastApiRunsRef: RunRecord[] | null = null;
  // BUG-2: Hoisted outside streamEpoch effect so SSE reconnects don't lose dedup high-water marks; cleared on switchActiveMachine() & server restart
  const lastChunkEventIdByRun = new Map<string, number>();

  const loadBootstrap = async (expectedSeq = machineSwitchSeq) => {
    const seq = expectedSeq;
    try {
      const data = await api.bootstrap();
      if (seq !== machineSwitchSeq) return;
      bootstrapSucceeded = true;
      lastApiRunsRef = data.runs;
      setProviders(data.providers);
      setWorkflows(data.workflows);
      setRuns(data.runs);
      if (typeof data.queued_messages_json === "string") {
        applyRemoteQueuedMap(data.queued_messages_json);
      }
      if (data.default_provider) setDefaultProvider(data.default_provider);
      const syncedCols = syncRunsIntoColumns(data.runs);
      void api
        .settingsGet()
        .then((s) => {
          if (seq !== machineSwitchSeq) return;
          setDefaultEffortSetting(s.default_effort || "");
          setDefaultModeSetting(s.default_mode || "default");
          setSoundEnabled(s.sound_enabled !== false);
          if (typeof s.notify_enabled === "boolean") {
            setNotifyEnabled(s.notify_enabled);
            try {
              localStorage.setItem("duet.notify", s.notify_enabled ? "1" : "0");
            } catch {}
          }
          setAutoMinimizeSides(Boolean(s.auto_minimize_sides));
          setAutoAuditConductor(Boolean(s.auto_audit_conductor));
          setHiddenProviders(parseHiddenProviders(s.hidden_providers));
          if (s.workspace_presets_json) {
            try {
              const p = JSON.parse(s.workspace_presets_json);
              if (p && typeof p === "object") setWorkspacePresets(p as Record<string, WorkspacePreset>);
            } catch {}
          }
        })
        .catch(() => {});
      // Defer secondary metadata calls slightly so focused thread paint gets full CPU/IO priority
      window.setTimeout(() => {
        if (seq !== machineSwitchSeq) return;
        void api
          .connectionsList()
          .then((res) => {
            if (seq !== machineSwitchSeq) return;
            setRemoteConnections(res.connections.filter((c) => c.kind === "remote" && c.enabled));
          })
          .catch(() => {});
        void api
          .usageSummary()
          .then((u) => {
            if (seq !== machineSwitchSeq) return;
            setUsageSummary(u);
          })
          .catch(() => {});
      }, 150);

      const mainCols = syncedCols[activeWorkspace()] ?? columnsByWs()[activeWorkspace()] ?? [];
      if (mainCols.length > 0) {
        const targetId = focusedColByWs()[activeWorkspace()] ?? mainCols[mainCols.length - 1].id;
        const targetIdx = Math.max(
          0,
          mainCols.findIndex((c) => c.id === targetId),
        );
        focusColumn(targetId, activeWorkspace());
        setInitialBootDone(true);

        // Prioritize focused column immediately (often already resolved by index.html preload),
        // then warm immediate neighbors on the next frame so first paint is never blocked.
        const focusedCol = mainCols[targetIdx];
        const focusedRunIds = (focusedCol?.runIds ?? []).filter((id) => !isVirtualPaneId(id));
        const neighborCols = mainCols
          .slice(Math.max(0, targetIdx - 1), targetIdx + 2)
          .filter((c) => c.id !== focusedCol?.id);
        const neighborRunIds = neighborCols
          .flatMap((c) => c.runIds)
          .filter((id) => !isVirtualPaneId(id));
        if (focusedRunIds.length > 0) {
          await Promise.all(focusedRunIds.map((id) => ensureRunDetail(id, false)));
          if (seq !== machineSwitchSeq) return;
        }
        if (neighborRunIds.length > 0) {
          requestAnimationFrame(() => {
            if (seq !== machineSwitchSeq) return;
            for (const id of neighborRunIds) void ensureRunDetail(id, false);
          });
        }
      } else {
        spawnDraftColumn("quick", activeWorkspace());
      }

      if (seq !== machineSwitchSeq) return;

      // Honor deep-link query params (?run=<id>&turn=<stepId>) copied via Copy Link buttons
      let openedDeepLink = false;
      try {
        const qs = new URLSearchParams(window.location.search);
        const popoutRunId = (qs.get("popout") || "").trim();
        const linkRunId = (qs.get("run") || popoutRunId).trim();
        const linkTurnId = (qs.get("turn") || "").trim();
        if (linkRunId) {
          openedDeepLink = true;
          const targetRun = data.runs.find((r) => r.id === linkRunId);
          if (targetRun) {
            jumpToRun(targetRun);
            if (popoutRunId) {
              setZenFocusMode(true);
            }
            if (linkTurnId) {
              const targetWs = targetRun.workspace || "main";
              const scrollTurn = (tries = 0) => {
                const targetCol = (columnsByWs()[targetWs] ?? []).find((c) =>
                  c.runIds.includes(targetRun.id),
                );
                const scopeEl = targetCol ? colElementRefs.get(targetCol.id) : undefined;
                const el = scopeEl?.querySelector(`[data-turn-id="${CSS.escape(linkTurnId)}"]`);
                if (el) {
                  el.scrollIntoView({ behavior: "smooth", block: "center" });
                } else if (tries < 20) {
                  window.setTimeout(() => scrollTurn(tries + 1), 100);
                }
              };
              window.setTimeout(() => scrollTurn(0), 120);
            }
          }
          qs.delete("run");
          qs.delete("turn");
          const clean = qs.toString();
          window.history.replaceState(null, "", `${window.location.pathname}${clean ? `?${clean}` : ""}${window.location.hash}`);
        }
      } catch {
        // ignore URL parse errors
      }

      // Auto-open First-Run Welcome Wizard for brand-new users with no completed flag,
      // no existing threads, and no custom project workspaces yet.
      if (!openedDeepLink && !isWelcomeCompleted()) {
        const hasAnyRuns = (data.runs?.length ?? 0) > 0;
        const hasCustomWorkspace = visibleWorkspaces().some(
          (w) => w !== HOME_WS && w !== "main",
        );
        if (!hasAnyRuns && !hasCustomWorkspace) {
          setWelcomeOpen(true);
        }
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to connect to duet server");
    } finally {
      setInitialBootDone(true);
    }
  };

  const refreshLinkedRemotes = () => {
    void api
      .connectRemotesList()
      .then((list) => setLinkedRemotes(Array.isArray(list) ? list : []))
      .catch(() => {});
  };

  // Persist boot_id, sync version, and prior-connection state per active machine across SSE reconnects
  // so server restarts and state drift after disconnects (>3.5s) are always reconciled.
  const eventStreamSession = createEventStreamSessionState();

  const switchActiveMachine = async (hostId: string | null) => {
    const activeHostId = activeRemote()?.id ?? null;
    if (hostId === activeHostId) {
      if (pendingSwitchHostId !== undefined && pendingSwitchHostId !== hostId) {
        machineSwitchSeq += 1;
        pendingSwitchHostId = undefined;
      }
      return;
    }
    const seq = ++machineSwitchSeq;
    pendingSwitchHostId = hostId;

    // Establish the remote session BEFORE mutating any outgoing host-scoped signals or localStorage.
    // If connectRemoteSession fails, the previous host remains completely intact.
    let sess: RemoteSessionResponse | null = null;
    try {
      if (hostId) {
        try {
          sess = await api.connectRemoteSession(hostId);
        } catch (err) {
          if (seq !== machineSwitchSeq) return;
          showError(err instanceof Error ? err.message : "Failed to switch machine");
          return;
        }
        if (seq !== machineSwitchSeq) return;
      }
    } finally {
      if (seq === machineSwitchSeq) {
        pendingSwitchHostId = undefined;
      }
    }

    // Flush outgoing host's pending layout/draft persistence before pausing persistence & mutating signals.
    if (layoutPersistTimer) {
      clearTimeout(layoutPersistTimer);
      layoutPersistTimer = null;
    }
    flushLayoutPersistNow?.();

    // Close all open terminal PTYs (primary + secondary tabs/splits) on the outgoing host
    // BEFORE switching activeApiTarget so no DELETEs go to the destination host and no PTYs orphan.
    closeAllActiveHostTerminals();

    switchingMachine = true;
    try {
      if (layoutPersistTimer) {
        clearTimeout(layoutPersistTimer);
        layoutPersistTimer = null;
      }
      flushLayoutPersistNow = null;
      setConnected(false);
      resetEventStreamSessionState(eventStreamSession);
      // Pause outgoing sync writes while swapping host workspace state so placeholder defaults
      // never overwrite the destination host's saved sync_state before we fetch it.
      syncBootstrapped = false;
      if (syncSaveTimer) {
        clearTimeout(syncSaveTimer);
        syncSaveTimer = null;
      }
      for (const timer of detailRetryTimers.values()) clearTimeout(timer);
      detailRetryTimers.clear();
      detailRetryCounts.clear();
      inFlightDetails.clear();
      pendingRefetchDetails.clear();
      fullHistoryLoaded.clear();
      detailAccessOrder.clear();
      detailReqSeq.clear();
      lastSseRunEventAt.clear();
      autoTiledRunIds.clear();
      lastChunkEventIdByRun.clear();
      pendingDbConfirmAfterComplete.clear();
      setLiveActivityHints({});
      clearThreadColumnCaches();
      for (const t of idleDrainTimers.values()) clearTimeout(t);
      idleDrainTimers.clear();
      drainingQueuedRunIds.clear();

      const targetMachineId = sess ? sess.id : "local";
      const restored = sess ? null : loadSavedLayout();

      // Atomically swap API target, activeRemote, persisted per-host state, and reset all host-scoped signals.
      if (sess) {
        setApiTarget({
          id: sess.id,
          name: sess.name,
          url: sess.url,
          token: sess.token,
        });
        setActiveRemote({ id: sess.id, name: sess.name, url: sess.url });
      } else {
        setApiTarget(null);
        setActiveRemote(null);
      }

      setQueuedByRun(loadQueuedByRun(queuedStorageKeyFor(targetMachineId)));
      setDrafts(loadSavedDrafts(targetMachineId));
      setSideMeta(restored?.sideMeta ?? {});
      setRemovedWorkspaces(Array.isArray(restored?.removedWorkspaces) ? restored.removedWorkspaces : []);
      setUnreadRunIds([]);
      setUnreadStartIdxByRun({});
      setRecentRunIds([]);
      setClosedHistory([]);
      setRepoConfigByDir({});
      setQuoteInbox({});
      setTerminalsMap({});
      setTerminalSurfaces({});
      setFilesPanesMap({});
      setDiffPanesMap({});
      setPreviewPanesMap({});
      setImagePanesMap({});
      setPrPanesMap({});
      setBoardSelectedCardId(null);
      setBoardPeekTarget(null);
      setBoardPeekCompanion(null);
      setBoardPeekFocusSlot("parent");
      setBoardAttachedCompanions({});
      setBoardWorkspaceFilter(null);
      setSharedBrowser(null);
      setHomeIssues([]);
      setHomeIssuesLoaded(false);
      setHomeIssuesErr("");
      setHomeIssuesLoading(false);
      setBudgetStatus(null);
      setRemoteConnections([]);
      setWorkspacePresets({});
      setUsageSummary(null);
      bootstrapSucceeded = false;
      lastApiRunsRef = null;
      setDetailsMap({});
      // Reset signal values without deleting entries so any mounted warm columns stay subscribed
      for (const sig of runDetailSignals.values()) sig[1](undefined);
      detailsCache.clear();

      if (sess) {
        setHomeColOrder([]);
        setRuns([]);
        setWorkspaces(ensureHomeAtTop([HOME_WS, "main"]));
        setActiveWorkspace("main");
        setColumnsByWs({ [HOME_WS]: [], main: [] });
        setFocusedColByWs({});
        setWorkspaceDirs({ [HOME_WS]: "", main: "." });
      } else {
        setHomeColOrder(Array.isArray(restored?.homeColOrder) ? restored.homeColOrder : []);
        setRuns([]);
        setWorkspaces(
          ensureHomeAtTop(restored?.workspaces?.length ? restored.workspaces : BASE_WORKSPACES),
        );
        setActiveWorkspace(restored?.activeWorkspace || "main");
        setColumnsByWs({ [HOME_WS]: [], ...(restored?.columnsByWs ?? { main: [], review: [] }) });
        setFocusedColByWs(restored?.focusedColByWs ?? {});
        setWorkspaceDirs({ ...(restored?.workspaceDirs ?? { main: ".", review: "." }), [HOME_WS]: "" });
      }
      setStreamEpoch((n) => n + 1);
      // Flush reactive updates while switchingMachine is true so persistence effects do not write intermediate state.
      flush();
    } finally {
      if (seq === machineSwitchSeq) {
        switchingMachine = false;
      }
    }

    await loadBootstrap(seq);
    if (seq !== machineSwitchSeq) return;
    bootstrapSyncFromServer(!sess);
    showToast(sess ? `Connected to ${sess.name}` : "Switched back to Local machine");
  };

  // Live SSE stream bound to active machine (Local or Remote) — reconnects whenever streamEpoch bumps
  createEffect(
    () => streamEpoch(),
    () =>
      attachEventStream({
        sessionState: eventStreamSession,
        getMachineSwitchSeq: () => machineSwitchSeq,
        getSyncBootstrapped: () => syncBootstrapped,
        setSyncBootstrapped: (v) => {
          syncBootstrapped = v;
        },
        setLastSseActivityAt: (ms) => {
          lastSseActivityAt = ms;
        },
        lastSseRunEventAt,
        pendingDbConfirmAfterComplete,
        lastChunkEventIdByRun,
        fullHistoryLoaded,
        detailsCache,
        detailAccessOrder,
        autoTiledRunIds,
        activeRemote,
        connected,
        setConnected,
        setServerUpdated,
        bumpStreamEpoch: () => setStreamEpoch((v) => v + 1),
        hydratedRunIds,
        activeWsOpenRunIds,
        defaultProvider,
        runsById,
        detailsMap,
        setDetailsMap,
        setRuns,
        setProviders,
        setLiveActivityHints,
        setRunStatusVersion,
        setUnreadRunIds,
        setWorkspaceDirs,
        activeWorkspace,
        setActiveWorkspace,
        setOverviewMode,
        overviewMode,
        setZenFocusMode,
        setSharedBrowser,
        autoTileWorkers,
        columnsByWs,
        setColumnsByWs,
        focusedCol,
        activePeekRunIds: () => {
          const s = new Set<string>();
          if (!isHomeBoardActive()) return s;
          const pt = boardPeekTarget();
          if (pt && pt.kind === "run") s.add(pt.id);
          const pc = boardPeekCompanion();
          if (pc && (pc.kind === "side" || pc.kind === "subagent")) s.add(pc.id);
          return s;
        },
        soundEnabled,
        notifyEnabled,
        autoAuditConductor,
        appearance,
        drainNextQueuedForRun: (runId) => drainNextQueuedForRun(runId),
        setUsageSummary,
        needsBootstrapRetry: () => !bootstrapSucceeded && initialBootDone(),
        retryBootstrap: () => {
          void loadBootstrap(machineSwitchSeq);
        },
        refreshRunsAndUsage,
        refreshBudgetStatus,
        applyRemoteSyncState,
        applyRemoteQueuedForRun: (runId, raw) => applyRemoteQueuedForRun(runId, raw),
        applyRemoteQueuedMap: (raw) => applyRemoteQueuedMap(raw),
        ensureRunDetail,
        patchRunDetailFine,
        bumpDetailSeq,
        syncRunsIntoColumns,
        reconcileHydratedRunsFromList,
        workspaceDirOf,
        ensureWorkspaceRegistered,
        resolveInsertIndex,
        spawnDiffColumn,
        spawnFilesColumn,
        spawnPreviewColumn,
        spawnTerminalColumn,
        jumpToRun,
        focusRunById,
        markRunUnread,
        isRunMuted,
        showToast,
        showError,
      }),
  );

  // Mount: bootstrap + clock + global Workspace shortcuts
  createEffect(
    () => true,
    () =>
      attachGlobalShortcutsAndLifecycle({
        loadBootstrap,
        refreshLinkedRemotes,
        refreshRunsAndUsage,
        applyRemoteSyncState,
        ensureRunDetail,
        reconcileRunsLight,
        getMachineSwitchSeq: () => machineSwitchSeq,
        getSyncBootstrapped: () => syncBootstrapped,
        setSyncBootstrapped: (v) => {
          syncBootstrapped = v;
        },
        getLastSseActivityAt: () => lastSseActivityAt,
        setLastSseActivityAt: (ms) => {
          lastSseActivityAt = ms;
        },
        getLastRunsReconcileAt: () => lastRunsReconcileAt,
        pendingDbConfirmAfterComplete,
        inFlightDetails,
        lastSseRunEventAt,
        hydratedRunIds,
        connected,
        setConnected,
        bumpStreamEpoch: () => setStreamEpoch((v) => v + 1),
        detailsMap,
        getCachedDetail: (id) => detailsCache.get(id),
        runs,
        runsById,
        setNowMs,
        appearance,
        updateAppearance,
        showToast,
        unreadRunIds,
        focusedCol,
        focusedColId,
        columnsByWs,
        activeColumns,
        activeWorkspace,
        visibleWorkspaces,
        navigableWorkspaces,
        liveStatusById,
        keybinds,
        settingsOpen,
        setSettingsOpen,
        setSettingsTab,
        modalOpen,
        setModalOpen,
        setModalMode,
        importModalOpen,
        connectModalOpen,
        broadcastOpen,
        setBroadcastOpen,
        projectCreatorOpen,
        setProjectCreatorOpen: (v) => {
          if (!v) setProjectCreatorOpts(null);
          setProjectCreatorOpen(v);
        },
        lightboxImage,
        setLightboxImage,
        ctxMenu,
        clearCtxMenu: () => setCtxMenu(null),
        overviewMode,
        setOverviewMode,
        zenFocusMode,
        setZenFocusMode,
        inboxVisible,
        vtabsPinned,
        ctrlPeek,
        setCtrlPeek,
        altPeek,
        setAltPeek,
        dismissUnpinnedInbox,
        toggleVtabsPinned,
        goHome,
        toggleLiveHome,
        toggleHomeFeedScope,
        isHomeBoardActive,
        hasBoardPeekOpen: () => Boolean(boardPeekTarget()),
        closeBoardPeek: () => {
          if (boardPeekCompanion()) {
            closeBoardCompanion(false);
          } else {
            closeBoardPeek(true);
          }
        },
        spawnBoardDraft: () => spawnBoardDraft(boardWorkspaceFilter() ?? undefined),
        spawnBoardCompanion,
        toggleBoardTerminal,
        stepBoardPeekRail,
        moveBoardSelectionDir,
        archiveBoardFocused,
        settleBoardFocused,
        approveBoardFocused,
        snoozeBoardFocused,
        renameBoardFocused,
        openBoardFocusedInStrip,
        getSidebarJumpFn: () => sidebarJumpFn,
        focusColumn,
        goToWorkspace,
        reopenLastClosed,
        spawnRaceDraft,
        jumpToNextAttention,
        toggleInboxRail,
        settleFocusedThread,
        snoozeFocusedThread,
        renameFocusedThread,
        spawnDraftColumn,
        navigateHistory,
        approveFocusedGate,
        toggleCollapseColumn,
        toggleThreadInfoForRun,
        spawnStackedDraftBelow,
        spawnSideChatForRun,
        spawnTerminalColumn,
        toggleFocusedThreadTerminal,
        spawnFilesColumn,
        spawnDiffColumn,
        spawnPreviewColumn,
        spawnComputerColumn,
        moveFocusedColumnAcrossWorkspace,
        movePaneInColumn,
        moveWorkspaceOrder,
        focusWindowOrWorkspace,
        consumeOrExpelWindow,
        toggleColumnTabbed,
        moveColumn,
        cycleColumnWidth,
        consumeRightColumn,
        expelPane,
        closePane,
        findFocusedComposerTextarea,
        markRunRead,
        showError,
      }),
  );

  // Quietly prefetch the focused thread of adjacent workspaces (above & below) 160ms after
  // landing on a workspace so Alt+J / Alt+K always hits a warm in-memory detailsMap.
  createEffect(
    () => [activeWorkspace(), visibleWorkspaces(), navigableWorkspaces()] as const,
    ([curWs, allList, navList]) => {
      const prevWs = stepWorkspaceInScope(allList, navList, curWs, -1);
      const nextWs = stepWorkspaceInScope(allList, navList, curWs, 1);
      const neighbors = [prevWs, nextWs].filter((w): w is string => Boolean(w));
      if (neighbors.length === 0) return;
      const timer = window.setTimeout(() => {
        if (document.hidden) return;
        const curDetails = detailsMap();
        for (const nWs of neighbors) {
          const cols = columnsForWorkspace(nWs);
          if (cols.length === 0) continue;
          const fid = focusedColByWs()[nWs] ?? cols[cols.length - 1]?.id;
          const fcol = cols.find((c) => c.id === fid) ?? cols[cols.length - 1];
          if (!fcol || fcol.collapsed) continue;
          const rid = fcol.runIds[fcol.activePane] ?? fcol.runIds[0];
          if (rid && !isVirtualPaneId(rid) && !curDetails[rid]) {
            void ensureRunDetail(rid, false);
          }
        }
      }, 160);
      return () => window.clearTimeout(timer);
    },
  );

  const switchWorkspaceByDelta = (delta: number) => {
    const allList = visibleWorkspaces();
    const navList = navigableWorkspaces();
    const scope = navScopeState();
    const targetWs = stepWorkspaceInScope(allList, navList, activeWorkspace(), delta > 0 ? 1 : -1);
    if (!targetWs || targetWs === activeWorkspace()) {
      if (scope !== "all" && navList.length === 0) {
        showToast(
          scope === "waiting"
            ? "No waiting workspaces right now (Alt+A for All)"
            : "No active workspaces right now (Alt+A for All)",
        );
      }
      return;
    }
    ensureWorkspaceRegistered(targetWs);
    const cols = columnsForWorkspace(targetWs);
    const { colId: targetColId, switched } = resolveWorkspaceEntryCol(targetWs, cols);
    if (targetColId) {
      const tCol = cols.find((c) => c.id === targetColId);
      if (tCol && !tCol.collapsed) {
        const rid = tCol.runIds[tCol.activePane] ?? tCol.runIds[0];
        if (rid && !isVirtualPaneId(rid) && !detailsMap()[rid]) {
          void ensureRunDetail(rid, false);
        }
      }
    }
    const wasWarm = warmWorkspaces().includes(targetWs);
    setActiveWorkspace(targetWs);
    if (overviewMode()) {
      scrollOvToTarget(targetWs, targetColId);
    } else if (cols.length > 0 && targetColId) {
      if (!zenFocusMode() && (!wasWarm || switched)) {
        glideToColumn(targetColId, true);
      }
      focusColumnComposer(targetColId, targetWs);
    }
  };

  /** Workspace focus-window-or-workspace-down/up: step inside a stacked/tabbed column, then cross workspaces at edges. */
  const focusWindowOrWorkspace = (delta: -1 | 1) => {
    const ws = activeWorkspace();
    const col = focusedCol();
    if (col && col.runIds.length > 1 && !overviewMode()) {
      const cur = Math.max(0, Math.min(col.activePane ?? 0, col.runIds.length - 1));
      const next = cur + delta;
      if (next >= 0 && next < col.runIds.length) {
        focusPane(col.id, next, ws);
        return;
      }
    }
    switchWorkspaceByDelta(delta);
  };

  /** Reorder the focused window up or down inside its stacked/overlapping column. */
  const movePaneInColumn = (colId: string, delta: -1 | 1, ws = activeWorkspace()) => {
    setColumnsByWs((prev) => applyMovePaneInColumn(prev, ws, colId, delta));
  };

  /**
   * Workspace consume-or-expel-window-left / -right (Alt+[ / Alt+]):
   * - Single-window column -> consume into neighbor column (stacked underneath).
   * - Multi-window column -> expel focused window out into its own column on that side.
   */
  const consumeOrExpelWindow = (colId: string, dir: -1 | 1, ws = activeWorkspace()) => {
    let nextFocusColId = colId;
    let nextFocusPaneIdx: number | null = null;
    setColumnsByWs((prev) => {
      const res = applyConsumeOrExpelWindow(prev, ws, colId, dir, makeColId);
      nextFocusColId = res.focusColId;
      nextFocusPaneIdx = res.focusPaneIdx;
      return res.next;
    });
    if (nextFocusPaneIdx !== null) {
      focusPane(nextFocusColId, nextFocusPaneIdx, ws);
    }
  };

  /** Workspace toggle-column-tabbed-display (Alt+G): switch between vertical stack & overlapping tabs. */
  const toggleColumnTabbed = (colId: string, ws = activeWorkspace()) => {
    setColumnsByWs((prev) => applyToggleColumnTabbed(prev, ws, colId));
  };

  const moveWorkspaceOrder = (ws: string, delta: -1 | 1) => {
    if (ws === HOME_WS) return;
    setWorkspaces((prev) => applyMoveWorkspaceOrder(prev, ws, delta));
    if (overviewMode()) {
      scrollOvToTarget(ws);
    }
  };

  const moveWorkspaceTo = (sourceWs: string, targetWs: string, pos: "before" | "after") => {
    if (!sourceWs || sourceWs === HOME_WS || sourceWs === targetWs) return;
    setWorkspaces((prev) => applyMoveWorkspaceTo(prev, sourceWs, targetWs, pos));
    if (overviewMode()) {
      scrollOvToTarget(sourceWs);
    }
  };

  const moveFocusedColumnAcrossWorkspace = (delta: -1 | 1) => {
    const col = focusedCol();
    if (!col) return;
    const fromWs = activeWorkspace();
    const list = visibleWorkspaces();
    const curIdx = list.indexOf(fromWs);
    const targetIdx = curIdx + delta;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const targetWs = list[targetIdx];
    ensureWorkspaceRegistered(targetWs);

    setColumnsByWs((prev) => {
      const src = [...(prev[fromWs] ?? [])];
      const idx = src.findIndex((c) => c.id === col.id);
      if (idx < 0) return prev;
      const [moved] = src.splice(idx, 1);
      const dst = [...(prev[targetWs] ?? []), moved];
      return { ...prev, [fromWs]: src, [targetWs]: dst };
    });

    for (const rid of col.runIds) {
      if (!isVirtualPaneId(rid)) {
        void api.moveWorkspace(rid, targetWs).catch(() => {});
      }
    }
    setActiveWorkspace(targetWs);
    setFocusedColByWs((prev) => ({ ...prev, [targetWs]: col.id }));
    if (overviewMode()) {
      scrollOvToTarget(targetWs, col.id);
    } else if (!zenFocusMode()) {
      glideToColumn(col.id, true);
    }
  };

  const setColumnCustomWidth = (colId: string, px: number | undefined, ws = activeWorkspace()) => {
    if (colId.startsWith("live-")) {
      setLiveColCustomWidths((prev) => {
        const next = { ...prev };
        if (px === undefined) delete next[colId];
        else next[colId] = Math.round(px);
        return next;
      });
      return;
    }
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) => (c.id === colId ? { ...c, customWidthPx: px === undefined ? undefined : Math.round(px) } : c)),
    }));
  };

  let activeColResizeCleanup: (() => void) | null = null;
  onCleanup(() => {
    activeColResizeCleanup?.();
    activeColResizeCleanup = null;
  });

  const startColumnResize = (e: PointerEvent, colId: string, ws = activeWorkspace()) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    activeColResizeCleanup?.();
    const colEl = colElementRefs.get(colId);
    if (!colEl) return;
    const handleEl = e.currentTarget as HTMLElement | null;
    const pointerId = e.pointerId;
    try {
      handleEl?.setPointerCapture?.(pointerId);
    } catch {}
    const startX = e.clientX;
    const startW = colEl.getBoundingClientRect().width;
    const maxW = Math.max(480, window.innerWidth - 48);
    setResizingColId(colId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let rafId = 0;
    let latestX = startX;
    const applyWidth = () => {
      rafId = 0;
      const nextW = Math.max(320, Math.min(maxW, Math.round(startW + (latestX - startX))));
      setColumnCustomWidth(colId, nextW, ws);
    };

    const onMove = (ev: PointerEvent) => {
      latestX = ev.clientX;
      if (!rafId) rafId = requestAnimationFrame(applyWidth);
    };
    const cleanup = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      window.removeEventListener("blur", cleanup);
      try {
        handleEl?.releasePointerCapture?.(pointerId);
      } catch {}
      setResizingColId(null);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      if (activeColResizeCleanup === cleanup) activeColResizeCleanup = null;
    };
    activeColResizeCleanup = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
    window.addEventListener("blur", cleanup);
  };

  const toggleColumnFullHalf = (colId: string, ws = activeWorkspace()) => {
    if (colId.startsWith("live-")) {
      const beforeRects = ws === activeWorkspace() ? captureStripColumnRects() : new Map();
      const cur = liveColWidths()[colId] ?? appearance().defaultChatWidth;
      setColumnCustomWidth(colId, undefined, ws);
      setLiveColWidths((prev) => ({ ...prev, [colId]: cur === "full" ? "half" : "full" }));
      playStripWidthFlip(colId, beforeRects);
      return;
    }
    const col = (columnsByWs()[ws] ?? []).find((c) => c.id === colId);
    if (!col) return;
    const nextW: ColumnWidthPreset = col.width === "full" && !col.customWidthPx ? "half" : "full";
    setColumnWidth(colId, nextW, ws);
  };

  const closeOtherColumnsInWorkspace = (keepColId: string, ws = activeWorkspace()) => {
    const cols = columnsByWs()[ws] ?? [];
    const others = cols.filter((c) => c.id !== keepColId);
    if (others.length === 0) return;
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) => (c.id === keepColId ? { ...c, collapsed: false } : { ...c, collapsed: true })),
    }));
    focusColumn(keepColId, ws, true);
    showToast(`Focused column · minimized ${others.length} other${others.length === 1 ? "" : "s"}`);
  };

  const openWorkspaceContextMenu = (e: MouseEvent, ws: string) => {
    const isHome = isHomeWorkspace(ws);
    const onBoard = isHomeBoardActive();
    const list = visibleWorkspaces();
    const pos = list.indexOf(ws);
    const items: Array<{
      label: string;
      hint?: string;
      danger?: boolean;
      sep?: boolean;
      onSelect: () => void;
    }> = [
      {
        label: isHome ? "New scratch chat in Home" : `New chat in /${ws}`,
        hint: formatChord(keybinds().newChat),
        onSelect: () => {
          if (onBoard) {
            spawnBoardDraft(ws);
          } else {
            goToWorkspace(ws);
            spawnDraftColumn("quick", ws);
          }
        },
      },
      ...(onBoard && !isHome
        ? [
            {
              label: `Open /${ws} workspace`,
              onSelect: () => goToWorkspace(ws),
            },
          ]
        : []),
      {
        label: isHome ? "Settle finished (all rows)" : `Settle finished in /${ws}`,
        onSelect: () => void settleAllAction(isHome ? "" : ws),
      },
      {
        label: "Open Workspace Overview",
        hint: formatChord(keybinds().toggleOverview),
        sep: true,
        onSelect: () => {
          setZenFocusMode(false);
          setOverviewMode(true);
        },
      },
      {
        label: "Add workspace…",
        onSelect: () =>
          openProjectCreator(
            "open",
            onBoard
              ? {
                  onSelectWorkspace: (newWs) => {
                    showToast(`Added workspace /${newWs}`);
                  },
                }
              : undefined,
          ),
      },
    ];
    if (!isHome && pos > 1) {
      items.push({
        label: "Move row up",
        hint: formatChord(keybinds().moveWsUp),
        sep: true,
        onSelect: () => moveWorkspaceOrder(ws, -1),
      });
    }
    if (!isHome && pos >= 0 && pos < list.length - 1) {
      items.push({
        label: "Move row down",
        hint: formatChord(keybinds().moveWsDown),
        sep: pos <= 1,
        onSelect: () => moveWorkspaceOrder(ws, 1),
      });
    }
    if (!isHome) {
      items.push({
        label: `Rename /${ws}…`,
        sep: true,
        onSelect: () => {
          if (startNavRenameWsFn && (inboxVisible() || overviewMode())) {
            startNavRenameWsFn(ws);
          } else {
            const next = window.prompt(`Rename workspace /${ws}`, ws);
            if (next && next.trim()) renameWorkspace(ws, next.trim());
          }
        },
      });
      items.push({
        label: "Workspace settings…",
        onSelect: () => openWorkspaceSettings(ws),
      });
      if (workspaces().length > 1) {
        items.push({
          label: `Remove /${ws}`,
          danger: true,
          onSelect: () => removeWorkspace(ws),
        });
      }
    }
    items.push({
      label: effectiveNavPinned() ? "Hide Navigator" : "Pin Navigator",
      hint: formatChord(keybinds().toggleVerticalTabs),
      sep: true,
      onSelect: () => toggleVtabsPinned(),
    });
    openContextMenu(e, isHome ? "Home" : `/${ws}`, items);
  };

  const openColumnContextMenu = (e: MouseEvent, colId: string, paneId: string, ws: string) => {
    const col = columnsForWorkspace(ws).find((c) => c.id === colId);
    const summary = paneSummary(paneId);
    const isRun = !isVirtualPaneId(paneId);
    const hasOthers = columnsForWorkspace(ws).length > 1;
    const items: Array<{
      label: string;
      hint?: string;
      danger?: boolean;
      sep?: boolean;
      onSelect: () => void;
    }> = [
      {
        label: zenFocusMode() ? "Exit Zen Focus" : "Zen Focus",
        hint: formatChord(keybinds().toggleFocus),
        onSelect: () => {
          focusColumn(colId, ws);
          setOverviewMode(false);
          setZenFocusMode((v) => !v);
        },
      },
      {
        label: col?.width === "full" && !col.customWidthPx ? "Restore 50% width" : "Expand 100% width",
        hint: "Dbl-click",
        onSelect: () => toggleColumnFullHalf(colId, ws),
      },
    ];
    if (col?.customWidthPx || liveColCustomWidths()[colId]) {
      items.push({
        label: "Reset custom width",
        onSelect: () => setColumnCustomWidth(colId, undefined, ws),
      });
    }
    if (isRun) {
      items.push(
        {
          label: col?.collapsed ? "Expand column" : "Minimize column",
          hint: formatChord(keybinds().toggleCollapse),
          sep: true,
          onSelect: () => toggleCollapseColumn(colId, ws),
        },
        {
          label: "Fork thread beside",
          onSelect: () => void forkRunAction(paneId, "", ws),
        },
        {
          label: isRunMuted(paneId) ? "Unmute notifications" : "Mute notifications",
          onSelect: () => toggleMuteRun(paneId),
        },
      );
    }
    if (hasOthers && !colId.startsWith("live-")) {
      items.push({
        label: "Tuck other columns in row",
        sep: true,
        onSelect: () => closeOtherColumnsInWorkspace(colId, ws),
      });
    }
    items.push({
      label: "Close column",
      hint: formatChord(keybinds().closePane),
      danger: true,
      sep: !hasOthers,
      onSelect: () => closePane(colId, paneId, ws),
    });
    openContextMenu(e, summary.label, items);
  };

  const cycleColumnWidth = (colId: string, ws = activeWorkspace()) => {
    const presets = appearance().presetWidths;
    const beforeRects = ws === activeWorkspace() ? captureStripColumnRects() : new Map();
    if (colId.startsWith("live-")) {
      const cur = liveColWidths()[colId] ?? appearance().defaultChatWidth;
      setColumnCustomWidth(colId, undefined, ws);
      setLiveColWidths((prev) => ({ ...prev, [colId]: nextWidthFromPresets(cur, presets) }));
      playStripWidthFlip(colId, beforeRects);
      return;
    }
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) =>
        c.id === colId ? { ...c, width: nextWidthFromPresets(c.width, presets), customWidthPx: undefined } : c,
      ),
    }));
    if (overviewMode()) {
      scrollOvToTarget(ws, colId);
    } else {
      playStripWidthFlip(colId, beforeRects);
    }
  };

  const setColumnWidth = (colId: string, width: ColumnWidthPreset, ws = activeWorkspace()) => {
    const beforeRects = ws === activeWorkspace() ? captureStripColumnRects() : new Map();
    if (colId.startsWith("live-")) {
      setColumnCustomWidth(colId, undefined, ws);
      setLiveColWidths((prev) => ({ ...prev, [colId]: width }));
      playStripWidthFlip(colId, beforeRects);
      return;
    }
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) => (c.id === colId ? { ...c, width, customWidthPx: undefined } : c)),
    }));
    if (overviewMode()) {
      scrollOvToTarget(ws, colId);
    } else {
      playStripWidthFlip(colId, beforeRects);
    }
  };

  const isToolPaneId = (id: string) =>
    id.startsWith("term-") ||
    id.startsWith("files-") ||
    id.startsWith("diff-") ||
    id.startsWith("preview-") ||
    id.startsWith("computer-") ||
    id.startsWith("device-") ||
    id.startsWith("img-");

  const applyWidthToOpenChats = (width: ColumnWidthPreset) => {
    const beforeRects = captureStripColumnRects();
    setColumnsByWs((prev) => {
      const next: Record<string, StripColumn[]> = {};
      for (const [ws, cols] of Object.entries(prev)) {
        next[ws] = cols.map((c) => {
          const first = c.runIds[0] || "";
          const isSide = Boolean(sideMeta()[first]);
          if (isToolPaneId(first) || isSide) return c;
          return { ...c, width, customWidthPx: undefined };
        });
      }
      return next;
    });
    const cur = focusedColId();
    if (cur) playStripWidthFlip(cur, beforeRects);
  };

  const applyWidthToOpenTools = (width: ColumnWidthPreset) => {
    const beforeRects = captureStripColumnRects();
    setColumnsByWs((prev) => {
      const next: Record<string, StripColumn[]> = {};
      for (const [ws, cols] of Object.entries(prev)) {
        next[ws] = cols.map((c) => {
          const first = c.runIds[0] || "";
          if (!isToolPaneId(first)) return c;
          return { ...c, width, customWidthPx: undefined };
        });
      }
      return next;
    });
    const cur = focusedColId();
    if (cur) playStripWidthFlip(cur, beforeRects);
  };

  const moveColumn = (colId: string, delta: -1 | 1, ws = activeWorkspace()) => {
    const beforeRects = ws === activeWorkspace() ? captureStripColumnRects() : new Map();
    if (ws === HOME_WS) {
      const currentIds = homeCombinedColumns().map((c) => c.id);
      setHomeColOrder((prev) => applyMoveHomeColumn(currentIds, prev, colId, delta));
    } else {
      setColumnsByWs((prev) => applyMoveColumn(prev, ws, colId, delta));
    }
    setFocusedColByWs((prev) => ({ ...prev, [ws]: colId }));
    if (overviewMode()) {
      scrollOvToTarget(ws, colId);
    } else {
      playStripWidthFlip(colId, beforeRects);
      focusColumnComposer(colId, ws);
    }
  };

  const resolveTargetWorkspaceCwd = (targetWs: string): string => {
    if (targetWs === HOME_WS) return ".";
    const dir = (workspaceDirs()[targetWs] ?? "").trim();
    return dir && dir !== "." ? dir : "";
  };

  const syncMovedRunWorkspace = (runId: string, targetWs: string) => {
    if (!runId || isVirtualPaneId(runId)) return;
    const targetCwd = resolveTargetWorkspaceCwd(targetWs);
    void api.moveWorkspace(runId, targetWs, targetCwd).catch(() => {});
    setRuns((prev) =>
      prev.map((r) => {
        if (r.id !== runId) return r;
        const nextCwd = targetCwd || r.cwd;
        const cwdChanged = Boolean(targetCwd) && r.cwd !== targetCwd;
        return {
          ...r,
          workspace: targetWs,
          cwd: nextCwd,
          session_id: cwdChanged ? "" : r.session_id,
        };
      }),
    );
    setDetailsMap((prev) => {
      const cur = prev[runId];
      if (!cur) return prev;
      const nextCwd = targetCwd || cur.run.cwd;
      const cwdChanged = Boolean(targetCwd) && cur.run.cwd !== targetCwd;
      return {
        ...prev,
        [runId]: {
          ...cur,
          run: {
            ...cur.run,
            workspace: targetWs,
            cwd: nextCwd,
            session_id: cwdChanged ? "" : cur.run.session_id,
          },
        },
      };
    });
  };

  const retargetDraftPanesForWorkspace = (runIds: string[], targetWs: string) => {
    const draftIds = runIds.filter((id) => id.startsWith("draft-"));
    if (draftIds.length === 0) return;
    const nextDir = workspaceDirOf(targetWs);
    setDrafts((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const did of draftIds) {
        const d = next[did];
        if (!d) continue;
        changed = true;
        next[did] = {
          ...d,
          cwd: nextDir,
          useWorktree: targetWs === HOME_WS ? false : d.useWorktree,
        };
      }
      return changed ? next : prev;
    });
  };

  const dropColumnInto = (
    targetWs: string,
    beforeColId?: string,
    overrideDrag?: { colId: string; fromWs: string } | null,
    switchToTarget = true,
  ) => {
    const drag = overrideDrag ?? dragging();
    setDragging(null);
    setDropTargetWs("");
    setDropTargetCol("");
    if (!drag) return;
    if (drag.fromWs === targetWs && beforeColId === drag.colId) return;

    // Reordering within ⌂ Home keeps mirror threads in their original project workspaces
    // and updates Home's fixed column order instead.
    if (drag.fromWs === HOME_WS && targetWs === HOME_WS) {
      if (beforeColId) reorderColumnByDrop(drag.colId, beforeColId, HOME_WS);
      return;
    }

    ensureWorkspaceRegistered(targetWs);

    // Live mirror cards on ⌂ Home (`live-<runId>`) represent active runs from other workspaces.
    if (drag.colId.startsWith("live-")) {
      const liveRunId = drag.colId.slice(5);
      if (!liveRunId) return;
      const liveRec = runsById().get(liveRunId) ?? detailsMap()[liveRunId]?.run;
      const realFromWs = (liveRec?.workspace || "main").trim() || "main";
      if (realFromWs === targetWs && !beforeColId) return;
      let dstColId = "";
      setColumnsByWs((prev) => {
        const next: Record<string, StripColumn[]> = { ...prev };
        let movedItem: StripColumn | null = null;
        if (realFromWs !== targetWs) {
          const srcList = [...(next[realFromWs] ?? [])];
          const nextSrc: StripColumn[] = [];
          for (const c of srcList) {
            if (c.runIds.includes(liveRunId)) {
              if (c.runIds.length === 1) {
                movedItem = c;
              } else {
                const rem = c.runIds.filter((id) => id !== liveRunId);
                nextSrc.push({ ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) });
                movedItem = { id: makeColId(), runIds: [liveRunId], activePane: 0, width: c.width };
              }
            } else {
              nextSrc.push(c);
            }
          }
          next[realFromWs] = nextSrc;
        }
        const dstList = [...(next[targetWs] ?? [])];
        const existingIdx = dstList.findIndex((c) => c.runIds.includes(liveRunId));
        if (existingIdx >= 0) {
          const [existing] = dstList.splice(existingIdx, 1);
          movedItem = existing;
        }
        if (!movedItem) {
          movedItem = {
            id: makeColId(),
            runIds: [liveRunId],
            activePane: 0,
            width: appearance().defaultChatWidth,
          };
        }
        dstColId = movedItem.id;
        if (beforeColId) {
          const dstIdx = dstList.findIndex((c) => c.id === beforeColId);
          if (dstIdx >= 0) dstList.splice(dstIdx, 0, movedItem);
          else dstList.push(movedItem);
        } else {
          dstList.push(movedItem);
        }
        next[targetWs] = dstList;
        return next;
      });
      if (realFromWs !== targetWs) {
        syncMovedRunWorkspace(liveRunId, targetWs);
        const label = targetWs === HOME_WS ? "Home" : `/${targetWs}`;
        showToast(
          `Moved thread to ${label}`,
          switchToTarget
            ? undefined
            : {
                undoLabel: "Open",
                onUndo: () => goToWorkspace(targetWs),
              },
        );
      }
      if (switchToTarget) {
        setActiveWorkspace(targetWs);
        if (dstColId) setFocusedColByWs((prev) => ({ ...prev, [targetWs]: dstColId }));
      }
      return;
    }

    let movedCol: StripColumn | null = null;
    setColumnsByWs((prev) => {
      const next: Record<string, StripColumn[]> = { ...prev };
      const srcList = [...(next[drag.fromWs] ?? [])];
      const srcIdx = srcList.findIndex((c) => c.id === drag.colId);
      if (srcIdx < 0) return prev;
      const [item] = srcList.splice(srcIdx, 1);
      movedCol = item;
      next[drag.fromWs] = srcList;

      const dstList = drag.fromWs === targetWs ? srcList : [...(next[targetWs] ?? [])];
      if (beforeColId) {
        const dstIdx = dstList.findIndex((c) => c.id === beforeColId);
        if (dstIdx >= 0) dstList.splice(dstIdx, 0, item);
        else dstList.push(item);
      } else {
        dstList.push(item);
      }
      next[targetWs] = dstList;
      return next;
    });

    if (movedCol && drag.fromWs !== targetWs) {
      const col = movedCol as StripColumn;
      for (const rid of col.runIds) {
        if (!isVirtualPaneId(rid)) {
          syncMovedRunWorkspace(rid, targetWs);
        }
      }
      retargetDraftPanesForWorkspace(col.runIds, targetWs);
      const label = targetWs === HOME_WS ? "Home" : `/${targetWs}`;
      showToast(
        `Moved column to ${label}`,
        switchToTarget
          ? undefined
          : {
              undoLabel: "Open",
              onUndo: () => goToWorkspace(targetWs),
            },
      );
    }
    if (switchToTarget) {
      setActiveWorkspace(targetWs);
      setFocusedColByWs((prev) => ({ ...prev, [targetWs]: drag.colId }));
    }
  };

  const consumeRightColumn = (colId: string, ws = activeWorkspace()) => {
    setColumnsByWs((prev) => applyConsumeRightColumn(prev, ws, colId));
  };

  const expelPane = (colId: string, runId: string, ws = activeWorkspace()) => {
    const newColId = makeColId();
    setColumnsByWs((prev) =>
      applyExpelPane(prev, ws, colId, runId, newColId, appearance().defaultChatWidth),
    );
    focusColumn(newColId, ws);
  };

  const pendingArchiveSeqByRun = new Map<string, number>();
  let nextArchiveSeq = 0;

  const cancelPendingArchive = (runId: string) => {
    if (runId) pendingArchiveSeqByRun.delete(runId);
  };

  const applyOptimisticRunArchive = (runId: string) => {
    const now = Date.now();
    setRuns((prev) => {
      const idx = prev.findIndex((r) => r.id === runId);
      if (idx < 0) return prev;
      const cur = prev[idx];
      if (cur.archived && (cur.settled_at ?? 0) > 0) return prev;
      const copy = prev.slice();
      copy[idx] = { ...cur, archived: true, settled_at: cur.settled_at || now };
      return copy;
    });
  };

  const removeRunFromAllWorkspaceColumns = (
    prev: Record<string, StripColumn[]>,
    targetId: string,
  ): Record<string, StripColumn[]> => {
    let anyChanged = false;
    const next: Record<string, StripColumn[]> = { ...prev };
    for (const [k, cols] of Object.entries(prev)) {
      let wsChanged = false;
      const filtered: StripColumn[] = [];
      for (const c of cols) {
        if (!c.runIds.includes(targetId)) {
          filtered.push(c);
          continue;
        }
        wsChanged = true;
        anyChanged = true;
        const rem = c.runIds.filter((id) => id !== targetId);
        if (rem.length > 0) {
          filtered.push({ ...c, runIds: rem, activePane: 0 });
        }
      }
      if (wsChanged) next[k] = filtered;
    }
    return anyChanged ? next : prev;
  };

  const reopenLastClosed = () => {
    const stack = closedHistory();
    if (stack.length === 0) {
      showToast("Nothing recently closed to reopen.");
      return;
    }
    const [entry, ...rest] = stack;
    setClosedHistory(rest);
    ensureWorkspaceRegistered(entry.ws);
    if (entry.kind === "draft" && entry.draft) {
      setDrafts((prev) => ({ ...prev, [entry.id]: entry.draft! }));
    } else if (entry.kind === "run") {
      cancelPendingArchive(entry.id);
      void api.unarchiveRun(entry.id).catch(() => {});
      setRuns((prev) => {
        const idx = prev.findIndex((r) => r.id === entry.id);
        if (idx < 0) return prev;
        const copy = prev.slice();
        copy[idx] = { ...copy[idx], archived: false, settled_at: 0 };
        return copy;
      });
      void ensureRunDetail(entry.id);
    }
    const newColId = makeColId();
    setColumnsByWs((prev) => {
      const list = [...(prev[entry.ws] ?? [])];
      if (list.some((c) => c.runIds.includes(entry.id))) return prev;
      const insertAt = Math.min(Math.max(0, entry.colIndex), list.length);
      list.splice(insertAt, 0, {
        id: newColId,
        runIds: [entry.id],
        activePane: 0,
        width: entry.width,
      });
      return { ...prev, [entry.ws]: list };
    });
    setActiveWorkspace(entry.ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    focusColumn(newColId, entry.ws);
  };

  const moveRunToWorkspaceAction = (
    runId: string,
    colId: string,
    fromWs: string,
    targetWs: string,
  ) => {
    const rec = runsById().get(runId) ?? detailsMap()[runId]?.run;
    const effFromWs = (fromWs || rec?.workspace || "main").trim() || "main";
    if (effFromWs === targetWs) return;
    ensureWorkspaceRegistered(targetWs);
    syncMovedRunWorkspace(runId, targetWs);
    let movedWidth: ColumnWidthPreset = appearance().defaultChatWidth;
    setColumnsByWs((prev) => {
      const src = [...(prev[effFromWs] ?? [])];
      let foundInSrc = false;
      const nextSrc: StripColumn[] = [];
      for (const c of src) {
        const matchCol = colId ? c.id === colId && c.runIds.includes(runId) : c.runIds.includes(runId);
        if (matchCol) {
          foundInSrc = true;
          movedWidth = c.width;
          const rem = c.runIds.filter((id) => id !== runId);
          if (rem.length > 0) {
            nextSrc.push({ ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) });
          }
        } else {
          nextSrc.push(c);
        }
      }
      if (!foundInSrc) return prev;
      const dst = [...(prev[targetWs] ?? [])];
      if (!dst.some((c) => c.runIds.includes(runId))) {
        dst.push({ id: makeColId(), runIds: [runId], activePane: 0, width: movedWidth });
      }
      return { ...prev, [effFromWs]: nextSrc, [targetWs]: dst };
    });
    const label = targetWs === HOME_WS ? "Home" : `/${targetWs}`;
    showToast(`Moved thread to ${label}`, {
      undoLabel: "Open",
      onUndo: () => goToWorkspace(targetWs),
    });
  };

  const retargetDraftWorkspace = (
    draftId: string,
    colId: string,
    fromWs: string,
    targetWs: string,
    overrideDir?: string,
  ) => {
    const cleanOverrideDir = (overrideDir ?? "").trim();
    if (fromWs === targetWs && !cleanOverrideDir) return;
    ensureWorkspaceRegistered(targetWs);
    const nextDir = cleanOverrideDir || workspaceDirOf(targetWs);
    const globals = globalDraftDefaults();
    const prefs = wsModelPrefs();
    setDrafts((prev) => {
      const d = prev[draftId];
      if (!d) return prev;
      return {
        ...prev,
        [draftId]: {
          ...d,
          ...resolveRetargetedDraftPatch(d, fromWs, targetWs, nextDir, globals, prefs),
        },
      };
    });
    if (fromWs !== targetWs) {
      applyRepoDefaultsToDraft(draftId, nextDir, targetWs);
    }
    if (fromWs === targetWs) return;
    const newColId = makeColId();
    setColumnsByWs((prev) => {
      const src = [...(prev[fromWs] ?? [])];
      const nextSrc: StripColumn[] = [];
      let w: ColumnWidthPreset = appearance().defaultChatWidth;
      for (const c of src) {
        if (c.id === colId && c.runIds.includes(draftId)) {
          w = c.width;
          const rem = c.runIds.filter((id) => id !== draftId);
          if (rem.length > 0) {
            nextSrc.push({ ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) });
          }
        } else {
          nextSrc.push(c);
        }
      }
      const dst = [...(prev[targetWs] ?? []), { id: newColId, runIds: [draftId], activePane: 0, width: w }];
      return { ...prev, [fromWs]: nextSrc, [targetWs]: dst };
    });
    setActiveWorkspace(targetWs);
    focusColumn(newColId, targetWs);
  };

  const reorderColumnByDrop = (fromColId: string, toColId: string, ws = activeWorkspace()) => {
    if (!fromColId || !toColId || fromColId === toColId) return;
    if (ws === HOME_WS) {
      const currentIds = homeCombinedColumns().map((c) => c.id);
      setHomeColOrder((prev) => applyReorderHomeColumns(currentIds, prev, fromColId, toColId));
    } else {
      setColumnsByWs((prev) => applyReorderColumnByDrop(prev, ws, fromColId, toColId));
    }
    focusColumn(fromColId, ws);
  };

  // Unified Pointer-Event Drag-and-Drop (100% reliable on Linux Wayland + WebKitGTK where HTML5 DnD fails)
  const columnDragLabel = (colId: string, ws: string): string => {
    const col = (columnsByWs()[ws] ?? []).find((c) => c.id === colId) ??
      columnsForWorkspace(ws).find((c) => c.id === colId);
    const activeId = col ? col.runIds[col.activePane] ?? col.runIds[0] : "";
    if (!activeId) return "Column";
    return paneSummary(activeId).label || "Thread";
  };

  const startDesktopPointerDrag = createDesktopPointerDrag({
    homeWs: HOME_WS,
    columnDragLabel,
    getSidebarScrollEl: () => sidebarScrollRef,
    getOverviewScrollEl: () => ovContainerRef,
    openVtabsHoverPeek,
    setVtabsHoverPeek,
    setPointerDrag,
    setDragging,
    setDraggingWs,
    setDropTargetWs,
    setDropTargetCol,
    setDropWsTarget,
    setStripDragColId,
    setStripDropTargetId,
    dropColumnInto,
    moveRunToWorkspaceAction,
    moveWorkspaceTo,
    reorderColumnByDrop,
  });

  const closePane = (colId: string, runId: string, ws = activeWorkspace()) => {
    // Blur focused input inside the closing column before unmount so WebKitGTK never stalls IM focus.
    const closingEl = colElementRefs.get(colId);
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (activeEl && closingEl?.contains(activeEl)) {
      activeEl.blur();
    }

    const wsCols = columnsByWs()[ws] ?? [];
    const colIdx = Math.max(0, wsCols.findIndex((c) => c.id === colId));
    const colWidth = wsCols[colIdx]?.width ?? appearance().defaultChatWidth;
    let closedEntry: ClosedPaneEntry | null = null;
    let archiveRunId = "";

    if (runId.startsWith("draft-")) {
      const d = drafts()[runId];
      if (d && (d.prompt.trim().length > 0 || d.tags.length > 0)) {
        closedEntry = {
          kind: "draft",
          id: runId,
          title: d.prompt.trim().slice(0, 40) || "Draft",
          ws,
          colIndex: colIdx,
          width: colWidth,
          draft: { ...d, launching: false },
        };
      }
      setDrafts((prev) => {
        if (!(runId in prev)) return prev;
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else if (runId.startsWith("term-")) {
      closeTerminalPaneSessions(runId);
      pruneBoardCompanionById(runId);
    } else if (runId.startsWith("files-")) {
      setFilesPanesMap((prev) => {
        if (!(runId in prev)) return prev;
        const next = { ...prev };
        delete next[runId];
        return next;
      });
      pruneBoardCompanionById(runId);
    } else if (runId.startsWith("diff-")) {
      setDiffPanesMap((prev) => {
        if (!(runId in prev)) return prev;
        const next = { ...prev };
        delete next[runId];
        return next;
      });
      pruneBoardCompanionById(runId);
    } else if (runId.startsWith("pr-")) {
      setPrPanesMap((prev) => {
        if (!(runId in prev)) return prev;
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else if (runId.startsWith("preview-")) {
      setPreviewPanesMap((prev) => {
        if (!(runId in prev)) return prev;
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else if (runId.startsWith("img-")) {
      setImagePanesMap((prev) => {
        if (!(runId in prev)) return prev;
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else if (runId.startsWith("computer-") || runId.startsWith("device-")) {
      // Virtual desktop/device panes have no separate pane map or server run record
    } else if (!isVirtualPaneId(runId)) {
      const rec = detailsMap()[runId]?.run ?? runsById().get(runId);
      const tLabel =
        (rec?.title || "").trim() ||
        cleanPromptText(rec?.prompt || "", rec?.workflow_name || "Thread").slice(0, 42);
      closedEntry = {
        kind: "run",
        id: runId,
        title: tLabel || "Thread",
        ws,
        colIndex: colIdx,
        width: colWidth,
      };
      markRunRead(runId);
      archiveRunId = runId;
    }
    setColumnsByWs((prev) => {
      if (colId.startsWith("live-")) {
        // Also remove the closed/archived run from its home project workspace strip so no ghost column remains
        return removeRunFromAllWorkspaceColumns(prev, runId);
      }
      const list = [...(prev[ws] ?? [])];
      const idx = list.findIndex((c) => c.id === colId);
      if (idx < 0) return prev;
      const remaining = list[idx].runIds.filter((id) => id !== runId);
      if (remaining.length === 0) {
        list.splice(idx, 1);
        const neighbor = list[Math.min(idx, list.length - 1)];
        if (neighbor) setFocusedColByWs((f) => ({ ...f, [ws]: neighbor.id }));
      } else {
        list[idx] = { ...list[idx], runIds: remaining, activePane: 0 };
      }
      return { ...prev, [ws]: list };
    });
    if (archiveRunId) {
      // Archive real threads on the backend and update the global runs list on the next animation frame
      // so the closing column disappears on frame 0 without blocking paint on sidebar/board recomputes.
      const seq = ++nextArchiveSeq;
      pendingArchiveSeqByRun.set(archiveRunId, seq);
      void api.archiveRun(archiveRunId).catch(() => {});
      requestAnimationFrame(() => {
        if (pendingArchiveSeqByRun.get(archiveRunId) !== seq) return;
        pendingArchiveSeqByRun.delete(archiveRunId);
        applyOptimisticRunArchive(archiveRunId);
      });
    }
    if (closedEntry) {
      setClosedHistory((prev) => [closedEntry!, ...prev].slice(0, 15));
      showToast(`Closed "${closedEntry.title}"`, {
        undoLabel: "Undo",
        onUndo: () => reopenLastClosed(),
      });
    }
  };

  const launchDraftInPlace = async (colId: string, draftId: string, ws: string) => {
    const seq = machineSwitchSeq;
    const draft = drafts()[draftId];
    if (!draft || draft.launching) return;
    const prompt = draft.prompt.trim();
    if (!prompt && draft.workflow === "quick" && draft.tags.length === 0) {
      showError("Type a prompt or choose a workflow to launch.");
      return;
    }
    const prevPrompt = draft.prompt;
    const prevTags = draft.tags;
    const basePrompt = prompt || (draft.workflow === "quick" ? "" : `Run ${draft.workflow}`);
    setDrafts((prev) => ({
      ...prev,
      [draftId]: {
        ...draft,
        launching: true,
        submittedPrompt: basePrompt,
        submittedTags: prevTags,
        prompt: "",
        tags: [],
      },
    }));
    beginLocalCreate();
    try {
      const rawDraftCwd = draft.cwd.trim();
      const wsDir = ws === HOME_WS ? "." : workspaceDirOf(ws);
      const cwd = rawDraftCwd && rawDraftCwd !== "." ? rawDraftCwd : wsDir || ".";
      let finalPrompt = await buildTaggedPrompt(basePrompt, prevTags, cwd);
      if (seq !== machineSwitchSeq) return;
      if (draft.sideOf?.parentContext) {
        finalPrompt = `<side_chat parent="${draft.sideOf.parentTitle}">\n${draft.sideOf.parentContext}\n</side_chat>\n\n${finalPrompt}`;
      }

      // Multi-Model Side-by-Side Race Arena directly from DraftPane
      if (draft.compareMode && !draft.sideOf) {
        const chosenKeys = draft.compareKeys ?? [];
        const targets = comparePresets().filter((p) => chosenKeys.includes(p.key));
        if (targets.length < 2) {
          throw new Error("Pick at least 2 models to race side-by-side.");
        }
        const useWt = draft.useWorktree && ws !== HOME_WS;
        const vLoop = draft.verifyLoopMax && draft.verifyLoopMax > 0
          ? draft.verifyLoopMax
          : draft.raceAutoVerify !== false
            ? 2
            : 0;
        const vCmd = draft.verifyLoopCmd || "";
        const created = await Promise.all(
          targets.map((t) =>
            api.createRun({
              workspace: ws,
              workflow: draft.workflow || "quick",
              prompt: finalPrompt,
              provider: t.provider,
              model: t.model,
              cwd,
              thread_kind: "main",
              use_worktree: useWt,
              verify_loop_max: vLoop,
              verify_loop_cmd: vCmd,
              effort: draft.effort || defaultEffortSetting(),
              mode: draft.mode || defaultModeSetting(),
            }),
          ),
        );
        if (seq !== machineSwitchSeq) return;
        const colW: ColumnWidthPreset = created.length >= 3 ? "narrow" : "half";
        const newCols: StripColumn[] = created.map((r) => ({
          id: makeColId(),
          runIds: [r.run.id],
          activePane: 0,
          width: colW,
        }));
        setDetailsMap((prev) => {
          const next = { ...prev };
          for (const r of created) next[r.run.id] = r;
          return next;
        });
        setRuns((prev) => {
          const createdIds = new Set(created.map((r) => r.run.id));
          return [...created.map((r) => r.run), ...prev.filter((r) => !createdIds.has(r.id))];
        });
        setColumnsByWs((prev) => {
          const next: Record<string, StripColumn[]> = { ...prev };
          const list = [...(next[ws] ?? [])];
          const idx = list.findIndex((c) => c.id === colId);
          if (idx >= 0) list.splice(idx, 1, ...newCols);
          else list.push(...newCols);
          next[ws] = list;
          return next;
        });
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[draftId];
          return next;
        });
        const gid = `cmp-${Date.now()}`;
        setCompareGroups((prev) => ({ ...prev, [gid]: created.map((r) => r.run.id) }));
        if (boardPeekTarget()?.id === draftId && created[0]) {
          setBoardPeekTarget({ kind: "run", id: created[0].run.id, openedColumn: "working" });
          setBoardSelectedCardId(created[0].run.id);
        } else if (newCols[0]) {
          focusColumn(newCols[0].id, ws);
        }
        await refreshRunsAndUsage();
        return;
      }

      const detail = await api.createRun({
        workspace: ws,
        workflow: draft.workflow,
        prompt: finalPrompt,
        provider: draft.provider,
        model: draft.model,
        cwd,
        parent_run_id: draft.sideOf?.parentRunId ?? "",
        thread_kind: draft.sideOf ? "side" : "main",
        use_worktree: draft.useWorktree,
        verify_loop_max: draft.verifyLoopMax ?? 0,
        verify_loop_cmd: draft.verifyLoopCmd ?? "",
        effort: draft.effort,
        mode: draft.mode,
      });
      if (seq !== machineSwitchSeq) return;
      const newRunId = detail.run.id;
      setJustLaunchedRunIds((prev) => {
        const next = new Set(prev);
        next.add(newRunId);
        return next;
      });
      window.setTimeout(() => {
        if (seq !== machineSwitchSeq) return;
        setJustLaunchedRunIds((prev) => {
          if (!prev.has(newRunId)) return prev;
          const next = new Set(prev);
          next.delete(newRunId);
          return next;
        });
      }, 3000);
      if (draft.sideOf) {
        setSideMeta((prev) => ({
          ...prev,
          [newRunId]: {
            parentRunId: draft.sideOf!.parentRunId,
            parentTitle: draft.sideOf!.parentTitle,
          },
        }));
      }
      setDetailsMap((prev) => {
        const existing = prev[newRunId] ?? detailsCache.get(newRunId);
        if (!existing) return { ...prev, [newRunId]: detail };
        // Preserve any streaming step chunks or SSE events that arrived via run_created before POST /api/runs returned
        const existingStepMap = new Map(existing.steps.map((s) => [s.step_id, s]));
        const mergedSteps = detail.steps.map((ns) => {
          const os = existingStepMap.get(ns.step_id);
          if (os && os.output.length > ns.output.length && (!ns.output || os.output.startsWith(ns.output))) {
            return { ...ns, output: os.output };
          }
          return ns;
        });
        const mergedEvents =
          existing.events.length > detail.events.length ? existing.events : detail.events;
        return { ...prev, [newRunId]: { ...detail, steps: mergedSteps, events: mergedEvents } };
      });
      setRuns((prev) => [detail.run, ...prev.filter((r) => r.id !== newRunId)]);
      setColumnsByWs((prev) => {
        const next: Record<string, StripColumn[]> = {};
        let placed = false;
        for (const [k, cols] of Object.entries(prev)) {
          const cleaned: StripColumn[] = [];
          for (const c of cols) {
            if (colId && k === ws && c.id === colId) {
              placed = true;
              const mapped = Array.from(
                new Set(c.runIds.map((id) => (id === draftId ? newRunId : id))),
              );
              cleaned.push({ ...c, runIds: mapped, activePane: Math.min(c.activePane, mapped.length - 1) });
            } else if (c.runIds.includes(newRunId)) {
              // Strip any stray duplicate column that could have been placed for newRunId
              const rem = c.runIds.filter((id) => id !== newRunId);
              if (rem.length > 0) {
                cleaned.push({ ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) });
              }
            } else {
              cleaned.push(c);
            }
          }
          next[k] = cleaned;
        }
        if (!placed) {
          const list = [...(next[ws] ?? [])];
          list.push({
            id: makeColId(),
            runIds: [newRunId],
            activePane: 0,
            width: appearance().defaultChatWidth,
          });
          next[ws] = list;
        }
        return next;
      });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[draftId];
        return next;
      });
      if (boardPeekCompanion()?.id === draftId) {
        const prevComp = boardPeekCompanion()!;
        setBoardPeekCompanion({
          kind: "side",
          id: newRunId,
          parentId: prevComp.parentId,
        });
        setBoardPeekFocusSlot("companion");
      } else if (boardPeekTarget()?.id === draftId) {
        setBoardPeekTarget({ kind: "run", id: newRunId, openedColumn: "working" });
        setBoardSelectedCardId(newRunId);
        setBoardPeekFocusSlot("parent");
      } else if (activeWorkspace() === ws && focusedColByWs()[ws] === colId) {
        // Only refocus the promoted column's composer if the user is still on that column;
        // never yank focus or scroll the strip back if they already moved to another chat.
        focusColumn(colId, ws, false, true, true);
      }
    } catch (err) {
      if (seq !== machineSwitchSeq) return;
      setDrafts((prev) => ({
        ...prev,
        [draftId]: {
          ...draft,
          launching: false,
          prompt: prevPrompt,
          tags: prevTags,
          submittedPrompt: undefined,
          submittedTags: undefined,
        },
      }));
      showError(err instanceof Error ? err.message : "Failed to start thread");
    } finally {
      finishLocalCreate();
    }
  };

  const reconcileRunsLight = async (force = false) => {
    if (runsReconcileInFlight && !force) return;
    const seq = machineSwitchSeq;
    runsReconcileInFlight = true;
    try {
      const all = await api.runs(force);
      if (seq !== machineSwitchSeq) return;
      lastRunsReconcileAt = Date.now();
      // Skip setRuns on unchanged 304 cached array references so optimistic local updates (rename/pin) aren't reverted
      if (all !== lastApiRunsRef) {
        lastApiRunsRef = all;
        if (all !== runs()) {
          setRuns(all);
          syncRunsIntoColumns(all);
        }
      }
      reconcileHydratedRunsFromList(all);
    } catch {
      /* ignore transient poll error */
    } finally {
      runsReconcileInFlight = false;
    }
  };

  const refreshRunsAndUsage = async (force = false) => {
    const seq = machineSwitchSeq;
    try {
      const [all, u] = await Promise.all([api.runs(force), api.usageSummary()]);
      if (seq !== machineSwitchSeq) return;
      lastRunsReconcileAt = Date.now();
      if (all !== lastApiRunsRef) {
        lastApiRunsRef = all;
        if (all !== runs()) {
          setRuns(all);
          syncRunsIntoColumns(all);
        }
      }
      reconcileHydratedRunsFromList(all);
      setUsageSummary(u);
    } catch {}
  };

  const settleRunAction = async (
    runId: string,
    colId: string,
    ws: string,
    payload: { note: string; cleanupWorktree: boolean; commitMessage: string },
    preserveFocus = false,
  ) => {
    const res = await api.settleRun(runId, {
      note: payload.note,
      cleanup_worktree: payload.cleanupWorktree,
      commit_message: payload.commitMessage,
    });
    if (!res.ok) throw new Error(res.error || "Failed settling thread");
    const wasFocused =
      focusedCol()?.runIds.includes(runId) ?? false;
    const stayCalm = preserveFocus || zenFocusMode();
    if (!stayCalm) setZenFocusMode(false);
    // Remove pane from strip locally right away
    setColumnsByWs((prev) => {
      const list = (prev[ws] ?? [])
        .map((c) => (c.id === colId ? { ...c, runIds: c.runIds.filter((x) => x !== runId) } : c))
        .filter((c) => c.runIds.length > 0);
      return { ...prev, [ws]: list };
    });
    await refreshRunsAndUsage();
    if (stayCalm && wasFocused && !preserveFocus) {
      jumpToNextFlowThread(runId);
    }
    const runObj = runsById().get(runId);
    const label = (
      (runObj?.title || "").trim() ||
      cleanPromptText(runObj?.prompt || "", "Thread")
    ).slice(0, 36);
    showToast(`Marked "${label}" Done`, {
      undoLabel: "Undo",
      onUndo: () => {
        void api.unarchiveRun(runId).then(async () => {
          await refreshRunsAndUsage();
          const restored = runsById().get(runId);
          if (restored) jumpToRun(restored);
        });
      },
    });
  };

  const settleAllAction = async (ws = activeWorkspace()) => {
    try {
      const res = await api.settleAll(ws, "");
      await refreshRunsAndUsage();
      showToast(
        res.settled_count > 0
          ? `Marked ${res.settled_count} finished ${res.settled_count === 1 ? "thread" : "threads"} Done`
          : `No finished unpinned threads to mark Done`,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Mark Done failed");
    }
  };

  const maybeAutoSettleOnMerge = async (info: {
    runId?: string;
    headBranch?: string;
    dir?: string;
    label?: string;
  }) => {
    if (!appearance().autoSettleOnMerge) return;
    const targets = new Set<string>();
    const allRuns = runs();
    if (info.runId) {
      const r = runsById().get(info.runId);
      if (r && !r.archived && r.thread_kind !== "subagent") targets.add(r.id);
    }
    const branch = (info.headBranch || "").trim();
    if (branch) {
      for (const r of allRuns) {
        if (r.archived || r.thread_kind === "subagent") continue;
        if (r.worktree_branch && r.worktree_branch.trim() === branch) {
          targets.add(r.id);
        }
      }
    }
    const ids = Array.from(targets);
    if (ids.length === 0) return;
    try {
      const res = await api.bulkTriageRuns({ run_ids: ids, action: "settle" });
      if (res.ok && res.count > 0) {
        setColumnsByWs((prev) => {
          const next: Record<string, StripColumn[]> = {};
          for (const [w, list] of Object.entries(prev)) {
            next[w] = list
              .map((c) => ({ ...c, runIds: c.runIds.filter((id) => !targets.has(id)) }))
              .filter((c) => c.runIds.length > 0);
          }
          return next;
        });
        await refreshRunsAndUsage();
        showToast(
          `Auto-marked ${res.count} linked thread${res.count === 1 ? "" : "s"} Done after merging${info.label ? ` ${info.label}` : ""}`,
        );
      }
    } catch {
      // Non-fatal auto-settle attempt
    }
  };

  const runMetaFieldSeq = new Map<string, number>();

  const updateRunMetaAction = (runId: string, patch: { title?: string; pinned?: boolean }) => {
    const existing = runsById().get(runId) ?? detailsMap()[runId]?.run;
    const prevTitle = existing?.title;
    const prevPinned = existing?.pinned;
    let titleSeq = 0;
    let pinnedSeq = 0;
    if (patch.title !== undefined) {
      titleSeq = (runMetaFieldSeq.get(`${runId}:title`) ?? 0) + 1;
      runMetaFieldSeq.set(`${runId}:title`, titleSeq);
    }
    if (patch.pinned !== undefined) {
      pinnedSeq = (runMetaFieldSeq.get(`${runId}:pinned`) ?? 0) + 1;
      runMetaFieldSeq.set(`${runId}:pinned`, pinnedSeq);
    }
    setRuns((prev) =>
      prev.map((r) =>
        r.id === runId
          ? {
              ...r,
              title: patch.title !== undefined ? patch.title : r.title,
              pinned: patch.pinned !== undefined ? patch.pinned : r.pinned,
            }
          : r,
      ),
    );
    setDetailsMap((prev) => {
      const cur = prev[runId];
      if (!cur) return prev;
      return {
        ...prev,
        [runId]: {
          ...cur,
          run: {
            ...cur.run,
            title: patch.title !== undefined ? patch.title : cur.run.title,
            pinned: patch.pinned !== undefined ? patch.pinned : cur.run.pinned,
          },
        },
      };
    });
    void api.updateRunMeta(runId, patch).catch((err) => {
      // BUG-4: rollback only fields not superseded by newer queued patches
      const revertTitle =
        patch.title !== undefined && runMetaFieldSeq.get(`${runId}:title`) === titleSeq;
      const revertPinned =
        patch.pinned !== undefined && runMetaFieldSeq.get(`${runId}:pinned`) === pinnedSeq;
      if (revertTitle || revertPinned) {
        setRuns((prev) =>
          prev.map((r) =>
            r.id === runId
              ? {
                  ...r,
                  title: revertTitle ? (prevTitle ?? "") : r.title,
                  pinned: revertPinned ? Boolean(prevPinned) : r.pinned,
                }
              : r,
          ),
        );
        setDetailsMap((prev) => {
          const cur = prev[runId];
          if (!cur) return prev;
          return {
            ...prev,
            [runId]: {
              ...cur,
              run: {
                ...cur.run,
                title: revertTitle ? (prevTitle ?? "") : cur.run.title,
                pinned: revertPinned ? Boolean(prevPinned) : cur.run.pinned,
              },
            },
          };
        });
      }
      showError(err instanceof Error ? err.message : "Failed updating thread metadata");
    });
  };

  const forkRunAction = async (runId: string, stepId = "", ws = activeWorkspace()) => {
    try {
      const detail = await api.forkRun(runId, stepId, ws);
      setDetailsMap((prev) => ({ ...prev, [detail.run.id]: detail }));
      setRuns((prev) => [detail.run, ...prev.filter((r) => r.id !== detail.run.id)]);
      const newColId = makeColId();
      setColumnsByWs((prev) => {
        const list = [...(prev[ws] ?? [])];
        const pIdx = list.findIndex((c) => c.runIds.includes(runId));
        const insertAt = pIdx >= 0 ? pIdx + 1 : list.length;
        list.splice(insertAt, 0, {
          id: newColId,
          runIds: [detail.run.id],
          activePane: 0,
          width: appearance().defaultChatWidth,
        });
        return { ...prev, [ws]: list };
      });
      setZenFocusMode(false);
      focusColumn(newColId, ws);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to fork thread");
    }
  };

  const compactRunAction = async (runId: string, focus = "") => {
    try {
      showToast("Compacting context…");
      const res = await api.compactRun(runId, focus);
      await ensureRunDetail(runId);
      const turnsTxt = res.compacted_turns ? `${res.compacted_turns} turns` : "thread";
      const tokTxt = res.estimated_tokens ? ` · ~${(res.estimated_tokens / 1000).toFixed(1)}k tok` : "";
      const modeTxt = res.ai_summarized ? "AI handoff" : "structured handoff";
      showToast(`Compacted ${turnsTxt} (${modeTxt}${tokTxt}) — prior history kept intact`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Compact failed");
    }
  };

  const copyRunAction = async (runId: string) => {
    try {
      const res = await api.exportRun(runId);
      const ok = await copyTextToClipboard(res.markdown || "");
      if (ok) showToast("Copied thread transcript");
      else showError("Could not copy thread to clipboard");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Copy failed");
    }
  };

  const copyRunLinkAction = async (runId: string) => {
    const ok = await copyTextToClipboard(buildTurnLink(runId));
    if (ok) showToast("Copied thread link");
    else showError("Could not copy thread link");
  };

  const exportRunAction = async (runId: string) => {
    try {
      const res = await api.exportRun(runId);
      const blob = new Blob([res.markdown], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename || "duet-thread.md";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`Exported ${res.filename}`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Export failed");
    }
  };

  const handoffRunAction = async (runId: string, connectionId: string, ws = activeWorkspace()) => {
    try {
      const res = await api.handoffRun(runId, connectionId);
      if (!res.ok) {
        showError(res.error || "Remote handoff failed");
        return;
      }
      if (res.mode === "ssh" && res.ssh_target) {
        void spawnTerminalColumn(ws, workspaceDirOf(ws), res.ssh_target, res.ssh_cmd || "");
      }
      showToast(res.detail || "Thread handed off to remote host.");
      await ensureRunDetail(runId);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Remote handoff failed");
    }
  };

  const applyRemoteQueuedMap = (rawMapJson: string) => {
    const nextMap = parseQueuedByRunRaw(rawMapJson);
    setQueuedByRun((prev) => (JSON.stringify(prev) === JSON.stringify(nextMap) ? prev : nextMap));
  };

  const applyRemoteQueuedForRun = (runId: string, rawItemsJson: string) => {
    if (!runId) return;
    const nextList = parseQueuedListRaw(rawItemsJson, runId);
    setQueuedByRun((prev) => {
      const cur = prev[runId] ?? [];
      if (JSON.stringify(cur) === JSON.stringify(nextList)) return prev;
      if (nextList.length === 0) {
        if (!(runId in prev)) return prev;
        const copy = { ...prev };
        delete copy[runId];
        return copy;
      }
      return { ...prev, [runId]: nextList };
    });
  };

  const syncRunQueueToServer = (runId: string, list: QueuedMessage[]) => {
    if (!runId) return;
    void api.runQueueSave(runId, list).catch(() => {});
  };

  const enqueueMessage = (
    runId: string,
    input: Omit<QueuedMessage, "id"> & { id?: string },
  ) => {
    const item = createQueuedMessage(input);
    const nextList = [...(queuedByRun()[runId] ?? []), item];
    setQueuedByRun((prev) => ({ ...prev, [runId]: nextList }));
    syncRunQueueToServer(runId, nextList);
  };

  const removeQueuedMessage = (runId: string, index: number) => {
    const nextList = (queuedByRun()[runId] ?? []).filter((_, i) => i !== index);
    setQueuedByRun((prev) => {
      if (nextList.length === 0) {
        const next = { ...prev };
        delete next[runId];
        return next;
      }
      return { ...prev, [runId]: nextList };
    });
    syncRunQueueToServer(runId, nextList);
  };

  const reorderQueuedMessage = (runId: string, fromIdx: number, toIdx: number) => {
    const cur = queuedByRun()[runId] ?? [];
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= cur.length || toIdx >= cur.length) {
      return;
    }
    const nextList = reorderQueuedList(cur, fromIdx, toIdx);
    setQueuedByRun((prev) => ({ ...prev, [runId]: nextList }));
    syncRunQueueToServer(runId, nextList);
  };

  const dispatchQueuedMessage = async (
    runId: string,
    msg: QueuedMessage,
    opts?: { cancelActive?: boolean; alreadyClaimed?: boolean },
  ) => {
    if (drainingQueuedRunIds.has(runId)) return;
    drainingQueuedRunIds.add(runId);
    const pendingTimer = idleDrainTimers.get(runId);
    if (pendingTimer !== undefined) {
      clearTimeout(pendingTimer);
      idleDrainTimers.delete(runId);
    }
    const detail = detailsCache.get(runId);
    const prov = msg.provider || detail?.steps[0]?.provider || defaultProvider();
    const mod = msg.model ?? detail?.steps[0]?.model ?? "";
    const eff = msg.effort ?? detail?.run.effort ?? "";
    const mode = msg.mode ?? detail?.run.interaction_mode ?? "";
    const cwd = detail?.run.worktree_path || detail?.run.cwd || ".";
    const reqMachineId = activeRemote()?.id ?? "local";
    try {
      if (!opts?.alreadyClaimed) {
        try {
          const claim = await api.runQueueClaim(runId, msg.id);
          applyRemoteQueuedForRun(runId, claim.items_json);
          if (!claim.claimed) {
            return;
          }
        } catch (claimErr) {
          const claimMsg = claimErr instanceof Error ? claimErr.message : "";
          // Only fall back to local pop if talking to an older server lacking /queue/claim (404)
          if (!/\b404\b|not found/i.test(claimMsg)) {
            throw claimErr;
          }
          setQueuedByRun((prev) => {
            const rest = (prev[runId] ?? []).filter((item) => item.id !== msg.id);
            if (rest.length === 0) {
              const copy = { ...prev };
              delete copy[runId];
              return copy;
            }
            return { ...prev, [runId]: rest };
          });
        }
      }
      const expandedNote = await expandQueuedMessagePrompt(msg, cwd);
      if (
        opts?.cancelActive &&
        (detail?.run.status === "running" || detail?.run.status === "waiting_input")
      ) {
        await api.cancelRun(runId).catch(() => {});
      }
      await api.steerRun(runId, expandedNote, prov, mod, eff, mode);
      await ensureRunDetail(runId, true);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Failed sending queued message";
      if (!connected() || /failed to fetch|networkerror|load failed|fetch|aborted|offline/i.test(errMsg)) {
        const fallbackNote = await expandQueuedMessagePrompt(msg, cwd).catch(() => msg.text);
        setOfflineSteerQueue((q) => [
          ...q,
          { machineId: reqMachineId, runId, note: fallbackNote, prov, model: mod, effort: eff, mode },
        ]);
        showToast("Server offline — queued message will auto-send on reconnect");
      } else {
        const existing = (queuedByRun()[runId] ?? []).filter((item) => item.id !== msg.id);
        const restored: QueuedMessage[] = [msg, ...existing];
        setQueuedByRun((prev) => ({ ...prev, [runId]: restored }));
        syncRunQueueToServer(runId, restored);
        showError(errMsg);
      }
    } finally {
      drainingQueuedRunIds.delete(runId);
    }
  };

  const drainNextQueuedForRun = (runId: string) => {
    if (drainingQueuedRunIds.has(runId)) return;
    const list = queuedByRun()[runId];
    if (!list || list.length === 0) return;
    const nextMsg = list[0];
    if (!nextMsg) return;
    void dispatchQueuedMessage(runId, nextMsg);
  };

  const sendQueuedMessageNow = async (runId: string, index: number) => {
    const list = queuedByRun()[runId] ?? [];
    const msg = list[index];
    if (!msg) return;
    await dispatchQueuedMessage(runId, msg, { cancelActive: true });
  };

  // Idle-state drain fallback: if a run is completed/idle (never cancelled/failed/rejected)
  // while queued messages remain (e.g., missed SSE or reconnect), drain safely with a dedup guard.
  createEffect(
    () => {
      if (!connected()) return [] as string[];
      void runStatusVersion();
      const map = queuedByRun();
      const byId = runsById();
      const ready: string[] = [];
      for (const [runId, list] of Object.entries(map)) {
        if (!list || list.length === 0) continue;
        if (drainingQueuedRunIds.has(runId)) continue;
        const r = detailsCache.get(runId)?.run ?? byId.get(runId);
        if (r && r.status === "completed") {
          ready.push(runId);
        }
      }
      return ready;
    },
    (readyIds) => {
      const readySet = new Set(readyIds);
      for (const [rid, t] of idleDrainTimers.entries()) {
        if (!readySet.has(rid)) {
          clearTimeout(t);
          idleDrainTimers.delete(rid);
        }
      }
      for (const runId of readyIds) {
        if (idleDrainTimers.has(runId)) continue;
        const timer = window.setTimeout(() => {
          idleDrainTimers.delete(runId);
          if (!connected() || drainingQueuedRunIds.has(runId)) return;
          const cur = detailsCache.get(runId)?.run ?? runsById().get(runId);
          if (cur && cur.status === "completed" && (queuedByRun()[runId]?.length ?? 0) > 0) {
            drainNextQueuedForRun(runId);
          }
        }, 450);
        idleDrainTimers.set(runId, timer);
      }
    },
  );
  onCleanup(() => {
    for (const t of idleDrainTimers.values()) clearTimeout(t);
    idleDrainTimers.clear();
  });

  const activeMachineOfflineSteerCount = createMemo(() => {
    const curId = activeRemote()?.id ?? "local";
    let count = 0;
    for (const item of offlineSteerQueue()) {
      if (item.machineId === curId) count += 1;
    }
    return count;
  });

  let offlineFlushInFlight = false;
  let offlineRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let offlineRetryAttempts = 0;

  const clearOfflineRetryTimer = () => {
    if (offlineRetryTimer !== null) {
      clearTimeout(offlineRetryTimer);
      offlineRetryTimer = null;
    }
  };

  onCleanup(() => {
    clearOfflineRetryTimer();
  });

  const flushOfflineSteerQueue = async () => {
    if (!connected() || offlineFlushInFlight) return;
    const curMachineId = activeRemote()?.id ?? "local";
    const pending = offlineSteerQueue();
    const toSend = pending.filter((it) => it.machineId === curMachineId);
    if (toSend.length === 0) {
      offlineRetryAttempts = 0;
      clearOfflineRetryTimer();
      return;
    }
    clearOfflineRetryTimer();
    setOfflineSteerQueue((prev) => prev.filter((it) => it.machineId !== curMachineId));
    offlineFlushInFlight = true;
    let sent = 0;
    const failed: typeof toSend = [];
    try {
      for (const item of toSend) {
        if ((activeRemote()?.id ?? "local") !== item.machineId) {
          failed.push(item);
          continue;
        }
        try {
          await api.steerRun(item.runId, item.note, item.prov, item.model, item.effort, item.mode);
          await ensureRunDetail(item.runId, true);
          sent += 1;
        } catch {
          failed.push(item);
        }
      }
    } finally {
      offlineFlushInFlight = false;
    }
    if (failed.length > 0) {
      setOfflineSteerQueue((prev) => [...failed, ...prev]);
      offlineRetryAttempts += 1;
      if (connected() && offlineRetryAttempts <= 6) {
        const delayMs = Math.min(30_000, 1500 * 2 ** (offlineRetryAttempts - 1));
        offlineRetryTimer = setTimeout(() => {
          offlineRetryTimer = null;
          void flushOfflineSteerQueue();
        }, delayMs);
      }
    } else {
      offlineRetryAttempts = 0;
    }
    if (sent > 0) {
      showToast(`Reconnected — sent ${sent} queued message${sent === 1 ? "" : "s"}`);
    }
  };

  // Auto-flush any steer messages queued while duet.service was restarting/offline
  createEffect(
    () => [connected(), activeRemote()?.id ?? "local", activeMachineOfflineSteerCount()] as const,
    ([isConn, _machineId, count]) => {
      if (!isConn) {
        clearOfflineRetryTimer();
        offlineRetryAttempts = 0;
        return;
      }
      if (count === 0) {
        clearOfflineRetryTimer();
        offlineRetryAttempts = 0;
        return;
      }
      if (!offlineFlushInFlight && offlineRetryTimer === null && offlineRetryAttempts === 0) {
        void flushOfflineSteerQueue();
      }
    },
  );

  const jumpToRun = (run: RunRecord) => {
    const prevWs = activeWorkspace();
    const ws = run.workspace || "main";
    ensureWorkspaceRegistered(ws);
    void ensureRunDetail(
      run.id,
      run.status === "waiting_input" || run.status === "waiting_approval",
    );
    if (isRunSettled(run)) {
      void api.unarchiveRun(run.id).catch(() => {});
      setRuns((prev) => prev.map((r) => (r.id === run.id ? { ...r, archived: false, settled_at: 0 } : r)));
    }
    setActiveWorkspace(ws);
    setOverviewMode(false);
    // Keep single-thread Focus / Calm Mode active when switching threads so Inbox triage stays calm
    const cols = columnsByWs()[ws] ?? [];
    const existing = cols.find((c) => c.runIds.includes(run.id));
    let targetColId = "";
    if (existing) {
      targetColId = existing.id;
      const paneIdx = Math.max(0, existing.runIds.indexOf(run.id));
      if (existing.collapsed || existing.activePane !== paneIdx) {
        setColumnsByWs((prev) => ({
          ...prev,
          [ws]: (prev[ws] ?? []).map((c) =>
            c.id === existing.id ? { ...c, collapsed: false, activePane: paneIdx } : c,
          ),
        }));
      }
    } else {
      targetColId = makeColId();
      insertColumnsAfterFocused(ws, [
        { id: targetColId, runIds: [run.id], activePane: 0, width: appearance().defaultChatWidth },
      ]);
    }
    setFocusedColByWs((prev) => ({ ...prev, [ws]: targetColId }));
    markRunRead(run.id);
    glideToColumn(targetColId, ws !== prevWs);
    focusColumnComposer(targetColId, ws);
  };

  const openRunStackedBelow = (run: RunRecord) => {
    const ws = activeWorkspace();
    const cols = columnsByWs()[ws] ?? [];
    const curCol = cols.find((c) => c.id === focusedColId()) ?? cols[0];
    if (!curCol) {
      jumpToRun(run);
      return;
    }
    if (isRunSettled(run)) {
      void api.unarchiveRun(run.id).catch(() => {});
      setRuns((prev) => prev.map((r) => (r.id === run.id ? { ...r, archived: false, settled_at: 0 } : r)));
    }
    setOverviewMode(false);
    setZenFocusMode(false);
    void ensureRunDetail(
      run.id,
      run.status === "waiting_input" || run.status === "waiting_approval",
    );
    const targetColId = curCol.id;
    setColumnsByWs((prev) => {
      const next: Record<string, StripColumn[]> = {};
      for (const [k, list] of Object.entries(prev)) {
        next[k] = list
          .map((c) => {
            if (k === ws && c.id === targetColId) {
              const filtered = c.runIds.filter((id) => id !== run.id);
              const nextIds = [...filtered, run.id];
              return { ...c, collapsed: false, runIds: nextIds, activePane: nextIds.length - 1 };
            }
            if (c.runIds.includes(run.id)) {
              const rem = c.runIds.filter((id) => id !== run.id);
              return rem.length > 0
                ? { ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) }
                : null;
            }
            return c;
          })
          .filter((c): c is StripColumn => c !== null);
      }
      return next;
    });
    setFocusedColByWs((prev) => ({ ...prev, [ws]: targetColId }));
    markRunRead(run.id);
    glideToColumn(targetColId);
    focusColumnComposer(targetColId, ws);
  };

  const columnPrimaryStatus = (col: StripColumn): string => {
    let hasRunning = false;
    let hasDone = false;
    let hasShell = false;
    let hasDiff = false;
    let hasFiles = false;
    let hasPreview = false;
    for (const rid of col.runIds) {
      if (rid.startsWith("draft-")) continue;
      if (rid.startsWith("term-")) {
        const t = terminalsMap()[rid];
        if (t && !t.exited) hasShell = true;
        continue;
      }
      if (rid.startsWith("files-")) {
        hasFiles = true;
        continue;
      }
      if (rid.startsWith("diff-")) {
        hasDiff = true;
        continue;
      }
      if (rid.startsWith("preview-")) {
        hasPreview = true;
        continue;
      }
      const st = getRunDetail(rid)?.run.status ?? runsById().get(rid)?.status;
      if (st === "waiting_approval") return "waiting_approval";
      if (st === "running") hasRunning = true;
      if (st === "completed") hasDone = true;
      if (st === "failed" || st === "rejected") return st;
    }
    if (hasRunning) return "running";
    if (hasDone) return "completed";
    if (hasShell) return "shell";
    if (hasDiff) return "diff";
    if (hasPreview) return "preview";
    if (hasFiles) return "files";
    return "draft";
  };

  const workspaceStatus = (ws: string): "running" | "warn" | "ok" | "idle" => {
    const cols = columnsForWorkspace(ws);
    let hasRunning = false;
    let hasDone = false;
    for (const c of cols) {
      const st = columnPrimaryStatus(c);
      if (st === "waiting_approval" || st === "waiting_input" || st === "rate_limited") return "warn";
      if (st === "running") hasRunning = true;
      if (st === "completed") hasDone = true;
    }
    if (hasRunning) return "running";
    if (hasDone) return "ok";
    return "idle";
  };

  const paneSummary = (id: string): { label: string; status: string } => {
    if (id.startsWith("draft-")) {
      const d = drafts()[id];
      const p = d?.prompt.trim();
      return {
        label: p ? p.slice(0, 32) : d?.sideOf ? `Side · ${d.sideOf.parentTitle}` : "New chat",
        status: "draft",
      };
    }
    if (id.startsWith("term-")) return { label: "Terminal", status: "shell" };
    if (id.startsWith("files-")) {
      const fp = filesPanesMap()[id]?.path;
      return { label: fp ? fp.split("/").pop() || "Files" : "Files", status: "files" };
    }
    if (id.startsWith("diff-")) return { label: "Git Diff", status: "diff" };
    if (id.startsWith("pr-")) {
      const prInfo = prPanesMap()[id];
      return { label: prInfo ? `PR #${prInfo.pr.number}` : "Pull Request", status: "diff" };
    }
    if (id.startsWith("preview-")) return { label: "Preview", status: "preview" };
    if (id.startsWith("computer-")) return { label: "Desktop Screen", status: "preview" };
    if (id.startsWith("device-")) return { label: "Device Hub", status: "preview" };
    if (id.startsWith("img-")) return { label: imagePanesMap()[id]?.name || "Image", status: "preview" };
    const r = getRunDetail(id)?.run ?? runsById().get(id);
    const label =
      (r?.title || "").trim() ||
      cleanPromptText(r?.prompt || "", r?.workflow_name || "Thread");
    return { label: label.slice(0, 36), status: r?.status || "completed" };
  };

  // Stable draft-only projection of columnsByWs for HomeKanbanBoard so adding/removing
  // terminal or tool columns never invalidates buildKanbanBoard across the entire board.
  let cachedBoardDraftCols: Record<string, StripColumn[]> = {};
  let cachedBoardDraftColsKey = "";
  const boardDraftColumnsByWs = createMemo(() => {
    const raw = columnsByWs();
    const parts: string[] = [];
    const filtered: Record<string, StripColumn[]> = {};
    for (const [ws, cols] of Object.entries(raw)) {
      let wsDraftCols: StripColumn[] | null = null;
      for (const c of cols) {
        let hasDraft = false;
        for (const rid of c.runIds) {
          if (rid.startsWith("draft-")) {
            hasDraft = true;
            parts.push(`${ws}:${c.id}:${rid}`);
          }
        }
        if (hasDraft) {
          if (!wsDraftCols) wsDraftCols = [];
          wsDraftCols.push(c);
        }
      }
      if (wsDraftCols) filtered[ws] = wsDraftCols;
    }
    const key = parts.join("|");
    if (key === cachedBoardDraftColsKey) return cachedBoardDraftCols;
    cachedBoardDraftColsKey = key;
    cachedBoardDraftCols = filtered;
    return filtered;
  });

  // --- Home Kanban Board actions & peek lifecycle ---
  const findDraftStripLoc = (draftId: string): { ws: string; colId: string } | null => {
    for (const [w, cols] of Object.entries(columnsByWs())) {
      for (const c of cols) {
        if (c.runIds.includes(draftId)) return { ws: w, colId: c.id };
      }
    }
    return null;
  };

  const focusBoardPeekSlot = (slot: "parent" | "companion") => {
    setBoardPeekFocusSlot(slot);
    const seq = ++boardPeekFocusSeq;
    requestAnimationFrame(() => {
      if (seq !== boardPeekFocusSeq || !boardPeekTarget()) return;
      if (slot === "companion" && !boardPeekCompanion()) return;
      const rootSel = slot === "companion" ? ".kb-peek-pane-companion" : ".kb-peek-pane-parent";
      const root = document.querySelector(rootSel) as HTMLElement | null;
      if (!root || !root.isConnected) return;
      const ta = root.querySelector("textarea.tp-input") as HTMLTextAreaElement | null;
      if (ta && !ta.disabled) {
        ta.focus({ preventScroll: true });
        return;
      }
      const xtermTa = root.querySelector(".xterm-helper-textarea") as HTMLTextAreaElement | null;
      if (xtermTa) {
        xtermTa.focus({ preventScroll: true });
      }
    });
  };

  const openBoardPeek = (target: BoardPeekTarget) => {
    const switchingCard = boardPeekTarget()?.id !== target.id;
    if (switchingCard && boardPeekCompanion()) {
      releaseBoardPeekFocus("companion");
    }
    setBoardSelectedCardId(target.id);
    setBoardPeekTarget(target);
    if (switchingCard) {
      setBoardPeekCompanion(null);
    }
    setBoardPeekFocusSlot("parent");
    if (target.kind === "run") {
      markRunRead(target.id);
      if (!detailsMap()[target.id]) {
        void ensureRunDetail(target.id, false);
      }
      const r = runsById().get(target.id);
      const cardDir = r?.worktree_path || r?.cwd || workspaceDirOf(r?.workspace || HOME_WS);
      if (cardDir) prewarmTerminalForDir(cardDir, "board-companion");
    }
    focusBoardPeekSlot("parent");
  };

  const openBoardCompanion = (comp: BoardPeekCompanion, parentTarget?: BoardPeekTarget) => {
    let resolvedParent = parentTarget;
    if (!resolvedParent && !boardPeekTarget() && comp.parentId) {
      if (comp.parentId.startsWith("draft-")) {
        if (drafts()[comp.parentId]) {
          resolvedParent = { kind: "draft", id: comp.parentId, openedColumn: "queued" };
        }
      } else if (runsById().get(comp.parentId)) {
        resolvedParent = { kind: "run", id: comp.parentId, openedColumn: "ready" };
      }
    }
    if (resolvedParent && boardPeekTarget()?.id !== resolvedParent.id) {
      setBoardSelectedCardId(resolvedParent.id);
      setBoardPeekTarget(resolvedParent);
      if (resolvedParent.kind === "run") {
        markRunRead(resolvedParent.id);
        if (!detailsMap()[resolvedParent.id]) void ensureRunDetail(resolvedParent.id, false);
      }
    }
    const cur = boardPeekCompanion();
    if (!cur || cur.kind !== comp.kind || cur.id !== comp.id || cur.parentId !== comp.parentId) {
      setBoardPeekCompanion(comp);
    }
    if (comp.kind === "side" || comp.kind === "subagent") {
      markRunRead(comp.id);
      if (!detailsMap()[comp.id]) void ensureRunDetail(comp.id, false);
    }
    focusBoardPeekSlot("companion");
  };

  const detachBoardCompanion = (parentId: string, kind: KanbanSubItemKind, compId: string) => {
    if (boardPeekCompanion()?.id === compId) {
      releaseBoardPeekFocus("companion");
      setBoardPeekCompanion(null);
      setBoardPeekFocusSlot("parent");
    }
    if (kind === "side_draft") {
      discardBoardDraft(compId);
      return;
    }
    if (kind === "term" || kind === "diff" || kind === "files" || kind === "pr") {
      setBoardAttachedCompanions((prev) => {
        const list = (prev[parentId] ?? []).filter((x) => x.id !== compId);
        if (list.length === 0) {
          if (!(parentId in prev)) return prev;
          const next = { ...prev };
          delete next[parentId];
          return next;
        }
        return { ...prev, [parentId]: list };
      });
      if (kind === "term") {
        closeTerminalPaneSessions(compId);
        const pruneStrip = () => {
          setColumnsByWs((prev) => removeRunFromAllWorkspaceColumns(prev, compId));
        };
        if (isHomeBoardActive()) {
          requestAnimationFrame(pruneStrip);
        } else {
          pruneStrip();
        }
      } else if (kind === "diff") {
        setDiffPanesMap((prev) => {
          if (!(compId in prev)) return prev;
          const next = { ...prev };
          delete next[compId];
          return next;
        });
      } else if (kind === "files") {
        setFilesPanesMap((prev) => {
          if (!(compId in prev)) return prev;
          const next = { ...prev };
          delete next[compId];
          return next;
        });
      } else if (kind === "pr") {
        setPrPanesMap((prev) => {
          if (!(compId in prev)) return prev;
          const next = { ...prev };
          delete next[compId];
          return next;
        });
      }
    }
  };

  const closeBoardCompanion = (destroyAttached = false) => {
    const comp = boardPeekCompanion();
    if (!comp) return;
    if (
      destroyAttached &&
      !comp.id.startsWith("__term_pending__:") &&
      (comp.kind === "term" || comp.kind === "diff" || comp.kind === "files" || comp.kind === "pr")
    ) {
      detachBoardCompanion(comp.parentId, comp.kind, comp.id);
      return;
    }
    if (comp.kind === "side_draft") {
      const d = drafts()[comp.id];
      if (d && !d.prompt.trim() && d.tags.length === 0) {
        setDrafts((prev) => {
          if (!(comp.id in prev)) return prev;
          const next = { ...prev };
          delete next[comp.id];
          return next;
        });
      }
    }
    releaseBoardPeekFocus("companion");
    setBoardPeekCompanion(null);
    setBoardPeekFocusSlot("parent");
  };

  const closeBoardPeek = (announceQueued = false) => {
    const cur = boardPeekTarget();
    const comp = boardPeekCompanion();
    releaseBoardPeekFocus("drawer", true);
    if (comp?.kind === "side_draft") {
      const d = drafts()[comp.id];
      if (d && !d.prompt.trim() && d.tags.length === 0) {
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[comp.id];
          return next;
        });
      }
    }
    setBoardPeekCompanion(null);
    setBoardPeekFocusSlot("parent");
    setBoardPeekTarget(null);
    if (cur?.kind === "draft") {
      const d = drafts()[cur.id];
      const stripLoc = findDraftStripLoc(cur.id);
      if (d) {
        const hasContent = d.prompt.trim().length > 0 || d.tags.length > 0;
        if (!hasContent && !stripLoc) {
          setDrafts((prev) => {
            const next = { ...prev };
            delete next[cur.id];
            return next;
          });
        } else if (hasContent) {
          setDrafts((prev) =>
            prev[cur.id] ? { ...prev, [cur.id]: { ...prev[cur.id], queued: true } } : prev,
          );
          if (announceQueued) {
            showToast("Saved draft in Queued");
          }
        }
      }
    }
  };

  const resolveBoardContextForParent = (parentId?: string): { parentId: string; ws: string; cwd: string } => {
    const resolvedId = parentId || boardPeekTarget()?.id || boardSelectedCardId() || "";
    if (resolvedId && !resolvedId.startsWith("draft-")) {
      const det = detailsMap()[resolvedId];
      const rec = det?.run ?? runsById().get(resolvedId);
      const ws = (rec?.workspace || boardWorkspaceFilter() || HOME_WS).trim() || HOME_WS;
      const cwd = rec?.worktree_path || rec?.cwd || workspaceDirOf(ws) || ".";
      return { parentId: resolvedId, ws, cwd };
    }
    if (resolvedId && resolvedId.startsWith("draft-")) {
      const d = drafts()[resolvedId];
      const ws = (d?.workspace || boardWorkspaceFilter() || HOME_WS).trim() || HOME_WS;
      const cwd = d?.cwd || workspaceDirOf(ws) || ".";
      return { parentId: resolvedId, ws, cwd };
    }
    const ws = (boardWorkspaceFilter() || HOME_WS).trim() || HOME_WS;
    return { parentId: "", ws, cwd: workspaceDirOf(ws) || "." };
  };

  const attachCompanionToParent = (parentId: string, entry: AttachedCompanionEntry) => {
    if (!parentId) return;
    setBoardAttachedCompanions((prev) => {
      const cur = prev[parentId] ?? [];
      if (cur.some((x) => x.id === entry.id)) return prev;
      return { ...prev, [parentId]: [...cur, entry] };
    });
  };

  const pendingBoardTermOpens = new Set<string>();

  const openBoardCompanionTerminal = async (parentId?: string, dirOverride?: string, initCmd = "") => {
    const ctx = resolveBoardContextForParent(parentId);
    if (!ctx.parentId) {
      await spawnTerminalColumn(ctx.ws, dirOverride || ctx.cwd, "", initCmd);
      return;
    }
    // Reuse an already-attached live terminal on this card unless running a fresh command
    if (!initCmd.trim()) {
      const existing = (boardAttachedCompanions()[ctx.parentId] ?? []).find(
        (c) => c.kind === "term" && terminalsMap()[c.id] && !terminalsMap()[c.id].exited,
      );
      if (existing) {
        openBoardCompanion({ kind: "term", id: existing.id, parentId: ctx.parentId });
        return;
      }
      if (pendingBoardTermOpens.has(ctx.parentId)) return;
    }
    preloadTerminalPaneAndXterm();
    ensureWorkspaceRegistered(ctx.ws);
    const dir = (dirOverride || ctx.cwd || workspaceDirOf(ctx.ws)) || ".";
    const { cols, rows } = estimateInitialTerminalSize("board-companion");
    const seq = machineSwitchSeq;
    const lockKey = initCmd.trim() ? "" : ctx.parentId;
    if (lockKey) pendingBoardTermOpens.add(lockKey);
    // Open the split-peek companion shell optimistically on frame 1 so the drawer expands
    // and finishes reflowing the parent thread WHILE POST /api/terminals is in flight.
    const pendingId = `__term_pending__:${ctx.parentId}:${Date.now()}`;
    openBoardCompanion({ kind: "term", id: pendingId, parentId: ctx.parentId });
    try {
      const info = await api.createTerminal({ cwd: dir, cols, rows, ssh_target: "" });
      if (seq !== machineSwitchSeq) {
        void api.closeTerminal(info.id).catch(() => {});
        return;
      }
      recordInitialPtySize(info.id, cols, rows);
      const initialTab = makeTabGroup(info);
      setTerminalsMap((prev) => ({ ...prev, [info.id]: info }));
      setTerminalSurfaces((prev) => ({
        ...prev,
        [info.id]: { tabs: [initialTab], activeTabId: initialTab.id },
      }));
      const shortDir = ctx.ws === HOME_WS ? "home" : `/${ctx.ws}`;
      attachCompanionToParent(ctx.parentId, {
        kind: "term",
        id: info.id,
        label: `term · ${shortDir}`,
      });
      if (boardPeekCompanion()?.id === pendingId) {
        openBoardCompanion({ kind: "term", id: info.id, parentId: ctx.parentId });
      }
      // Defer silent workspace-strip registration until browser idle so Board mode does not
      // synchronously mount a duplicate hidden warm-strip pane while the terminal is opening.
      const regWs = ctx.ws;
      const regTermId = info.id;
      const registerInStrip = () => {
        if (seq !== machineSwitchSeq || !terminalsMap()[regTermId]) return;
        setColumnsByWs((prev) => {
          const existingCols = prev[regWs] ?? [];
          if (existingCols.some((c) => c.runIds.includes(regTermId))) return prev;
          const list = [
            ...existingCols,
            {
              id: makeColId(),
              runIds: [regTermId],
              activePane: 0,
              width: appearance().defaultToolWidth,
            },
          ];
          return { ...prev, [regWs]: list };
        });
      };
      window.setTimeout(() => {
        const ric = (
          window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }
        ).requestIdleCallback;
        if (typeof ric === "function") {
          ric(registerInStrip, { timeout: 1000 });
        } else {
          registerInStrip();
        }
      }, 600);
      if (initCmd.trim()) {
        window.setTimeout(() => {
          if (seq !== machineSwitchSeq) return;
          void api.terminalInput(info.id, `${initCmd.trim()}\n`).catch(() => {});
        }, 320);
      }
    } catch (err) {
      if (seq !== machineSwitchSeq) return;
      if (boardPeekCompanion()?.id === pendingId) {
        setBoardPeekCompanion(null);
        focusBoardPeekSlot("parent");
      }
      showError(err instanceof Error ? err.message : "Failed to open terminal");
    } finally {
      if (lockKey) pendingBoardTermOpens.delete(lockKey);
    }
  };

  const openBoardCompanionDiff = (parentId?: string, dirOverride?: string) => {
    const ctx = resolveBoardContextForParent(parentId);
    if (!ctx.parentId) {
      spawnDiffColumn(ctx.ws, dirOverride || ctx.cwd);
      return;
    }
    const existing = (boardAttachedCompanions()[ctx.parentId] ?? []).find(
      (c) => c.kind === "diff" && diffPanesMap()[c.id],
    );
    if (existing) {
      openBoardCompanion({ kind: "diff", id: existing.id, parentId: ctx.parentId });
      return;
    }
    const resolvedDir = (dirOverride || ctx.cwd || workspaceDirOf(ctx.ws)) || ".";
    const paneId = `diff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setDiffPanesMap((prev) => ({ ...prev, [paneId]: { dir: resolvedDir } }));
    attachCompanionToParent(ctx.parentId, {
      kind: "diff",
      id: paneId,
      label: `diff · ${ctx.ws === HOME_WS ? "home" : `/${ctx.ws}`}`,
    });
    openBoardCompanion({ kind: "diff", id: paneId, parentId: ctx.parentId });
  };

  const openBoardCompanionFiles = (
    parentId?: string,
    dirOverride?: string,
    initialPath = "",
    initialLine = 0,
  ) => {
    const ctx = resolveBoardContextForParent(parentId);
    if (!ctx.parentId) {
      spawnFilesColumn(ctx.ws, dirOverride || ctx.cwd, initialPath, initialLine);
      return;
    }
    const resolvedDir = (dirOverride || ctx.cwd || workspaceDirOf(ctx.ws)) || ".";
    const existing = (boardAttachedCompanions()[ctx.parentId] ?? []).find(
      (c) => c.kind === "files" && filesPanesMap()[c.id],
    );
    if (existing) {
      if (initialPath) {
        setFilesPanesMap((prev) => ({
          ...prev,
          [existing.id]: { dir: resolvedDir, path: initialPath, line: initialLine || undefined },
        }));
      }
      openBoardCompanion({ kind: "files", id: existing.id, parentId: ctx.parentId });
      return;
    }
    const paneId = `files-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setFilesPanesMap((prev) => ({
      ...prev,
      [paneId]: { dir: resolvedDir, path: initialPath || undefined, line: initialLine || undefined },
    }));
    const labelName = initialPath ? initialPath.split("/").pop() || "files" : "files";
    attachCompanionToParent(ctx.parentId, {
      kind: "files",
      id: paneId,
      label: labelName,
    });
    openBoardCompanion({ kind: "files", id: paneId, parentId: ctx.parentId });
  };

  const openBoardCompanionPr = (
    parentId: string | undefined,
    pr: PrReference,
    dirOverride?: string,
    sourceRunId?: string,
  ) => {
    const ctx = resolveBoardContextForParent(parentId);
    if (!ctx.parentId) {
      spawnPrColumn(pr, dirOverride || ctx.cwd, ctx.ws, sourceRunId);
      return;
    }
    const targetKey = prCacheKey(pr);
    const existing = (boardAttachedCompanions()[ctx.parentId] ?? []).find(
      (c) => c.kind === "pr" && prPanesMap()[c.id] && prCacheKey(prPanesMap()[c.id].pr) === targetKey,
    );
    if (existing) {
      openBoardCompanion({ kind: "pr", id: existing.id, parentId: ctx.parentId });
      return;
    }
    const resolvedDir = (dirOverride || ctx.cwd || workspaceDirOf(ctx.ws)) || ".";
    const resolvedSourceRunId =
      sourceRunId || (ctx.parentId && !ctx.parentId.startsWith("draft-") ? ctx.parentId : undefined);
    const paneId = `pr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setPrPanesMap((prev) => ({
      ...prev,
      [paneId]: { pr, dir: resolvedDir, sourceRunId: resolvedSourceRunId },
    }));
    attachCompanionToParent(ctx.parentId, {
      kind: "pr",
      id: paneId,
      label: `PR #${pr.number}`,
    });
    openBoardCompanion({ kind: "pr", id: paneId, parentId: ctx.parentId });
  };

  const openBoardCompanionSideChat = (parentId?: string, prefill = "", turnContext = "") => {
    const ctx = resolveBoardContextForParent(parentId);
    if (!ctx.parentId || ctx.parentId.startsWith("draft-")) {
      spawnBoardDraft(ctx.ws);
      return;
    }
    const detail = detailsMap()[ctx.parentId];
    const runRec = detail?.run ?? runsById().get(ctx.parentId);
    const title = (
      (runRec?.title || "").trim() ||
      cleanPromptText(runRec?.prompt || "", runRec?.workflow_name || "Parent thread")
    ).slice(0, 72);
    const latestStep = detail?.steps
      ? [...detail.steps].reverse().find((s) => s.output.trim().length > 0)
      : null;
    const excerptParts: string[] = [];
    const cleanParentPrompt = cleanPromptText(runRec?.prompt || "");
    if (cleanParentPrompt) excerptParts.push(`Parent prompt: ${cleanParentPrompt.slice(0, 800)}`);
    if (turnContext) excerptParts.push(`Selected turn excerpt:\n${turnContext.slice(0, 3200)}`);
    else if (latestStep?.output) excerptParts.push(`Latest response:\n${latestStep.output.slice(0, 3200)}`);

    const draftId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const pref = wsDefaultModelPref(ctx.ws);
    ensureWorkspaceRegistered(ctx.ws);
    setDrafts((prev) => ({
      ...prev,
      [draftId]: {
        workflow: "quick",
        provider: pref.provider || defaultProvider(),
        model: pref.model || "",
        effort: pref.effort || defaultEffortSetting(),
        mode: pref.mode || defaultModeSetting(),
        useWorktree: false,
        prompt: prefill,
        tags: [],
        cwd: ctx.cwd,
        launching: false,
        workspace: ctx.ws,
        queued: false,
        createdAt: Date.now(),
        sideOf: {
          parentRunId: ctx.parentId,
          parentTitle: title,
          parentContext: excerptParts.join("\n\n"),
        },
      },
    }));
    applyRepoDefaultsToDraft(draftId, ctx.cwd, ctx.ws);
    openBoardCompanion({ kind: "side_draft", id: draftId, parentId: ctx.parentId });
  };

  const openBoardCompanionSubagent = (parentId: string, subRunId: string) => {
    const childSummary = detailsMap()[parentId]?.children?.find((c) => c.run.id === subRunId);
    if (childSummary && !detailsMap()[subRunId]) {
      setDetailsMap((prev) => ({
        ...prev,
        [subRunId]: {
          run: childSummary.run,
          steps: childSummary.steps,
          events: childSummary.events,
          children: [],
          prompts: [],
        },
      }));
    }
    openBoardCompanion({ kind: "subagent", id: subRunId, parentId });
  };

  const spawnBoardCompanion = async (kind: "side" | "term" | "diff" | "files") => {
    const target = boardPeekTarget();
    const selectedId = target?.id ?? boardSelectedCardId();
    if (!target && selectedId) {
      if (selectedId.startsWith("draft-")) {
        if (drafts()[selectedId]) {
          openBoardPeek({ kind: "draft", id: selectedId, openedColumn: "queued" });
        }
      } else {
        const rec = runsById().get(selectedId);
        if (rec) {
          openBoardPeek({ kind: "run", id: rec.id, openedColumn: "ready" });
        }
      }
    }
    const parentId = boardPeekTarget()?.id ?? selectedId ?? undefined;
    if (kind === "side") {
      openBoardCompanionSideChat(parentId);
    } else if (kind === "term") {
      await openBoardCompanionTerminal(parentId);
    } else if (kind === "diff") {
      openBoardCompanionDiff(parentId);
    } else if (kind === "files") {
      openBoardCompanionFiles(parentId);
    }
  };

  const toggleBoardTerminal = async () => {
    const comp = boardPeekCompanion();
    if (boardPeekTarget() && comp?.kind === "term") {
      if (boardPeekFocusSlot() === "companion") {
        focusBoardPeekSlot("parent");
      } else {
        focusBoardPeekSlot("companion");
      }
      return;
    }
    await spawnBoardCompanion("term");
  };

  const stepBoardPeekRail = (dir: "left" | "right") => {
    const target = boardPeekTarget();
    if (!target) return;
    const snap = buildKanbanBoard({
      runs: runs(),
      drafts: drafts(),
      columnsByWs: columnsByWs(),
      unreadRunIds: unreadRunIdSet(),
      liveStatusById: liveStatusById(),
      liveActivityById: liveActivityById(),
      detailsMap: detailsMap(),
      attachedCompanionsByParent: boardAttachedCompanions(),
      pinnedPeekCard: { id: target.id, column: target.openedColumn },
      nowMs: nowMs(),
    });
    let parentCard: KanbanCard | undefined;
    for (const list of Object.values(snap.byColumn)) {
      const hit = list.find((c) => c.id === target.id);
      if (hit) {
        parentCard = hit;
        break;
      }
    }
    if (!parentCard || parentCard.subItems.length === 0) return;
    const step = stepPeekRail(
      parentCard.subItems,
      boardPeekFocusSlot(),
      boardPeekCompanion()?.id ?? null,
      dir,
    );
    if (!step) return;
    if (step.focusSlot === "parent") {
      focusBoardPeekSlot("parent");
    } else if (step.companion) {
      openBoardCompanion({
        kind: step.companion.kind,
        id: step.companion.id,
        parentId: target.id,
      });
    }
  };

  const openBoardCardContextMenu = (e: MouseEvent, card: KanbanCard) => {
    e.preventDefault();
    e.stopPropagation();
    const items: Array<{
      label: string;
      hint?: string;
      danger?: boolean;
      divider?: boolean;
      onSelect: () => void;
    }> = [];
    if (card.kind === "draft") {
      items.push(
        { label: "Open in side-peek", onSelect: () => openBoardPeek({ kind: "draft", id: card.id, openedColumn: card.column }) },
        { label: "Send & launch now", onSelect: () => launchBoardDraft(card.id) },
        { label: "Discard draft", danger: true, divider: true, onSelect: () => discardBoardDraft(card.id) },
      );
    } else if (card.run) {
      const r = card.run;
      items.push(
        { label: "Open in side-peek", onSelect: () => openBoardPeek({ kind: "run", id: r.id, openedColumn: card.column }) },
        {
          label: `Open in ${card.workspace === HOME_WS ? "Home strip" : `/${card.workspace} strip`}`,
          hint: "Alt+F",
          onSelect: () => openBoardCardInStrip(card),
        },
        {
          label: "Side chat in split peek",
          hint: "Alt+S",
          divider: true,
          onSelect: () => {
            openBoardPeek({ kind: "run", id: r.id, openedColumn: card.column });
            openBoardCompanionSideChat(r.id);
          },
        },
        {
          label: "Terminal in split peek",
          hint: "Alt+T",
          onSelect: () => {
            openBoardPeek({ kind: "run", id: r.id, openedColumn: card.column });
            void openBoardCompanionTerminal(r.id);
          },
        },
        {
          label: card.pinned ? "Unpin thread" : "Pin thread",
          divider: true,
          onSelect: () => updateRunMetaAction(r.id, { pinned: !card.pinned }),
        },
      );
      if (card.isSnoozed) {
        items.push({ label: "Wake thread", onSelect: () => wakeBoardRun(r.id) });
      } else if (card.column !== "done") {
        items.push({ label: "Snooze…", hint: "Alt+Shift+S", onSelect: () => snoozeBoardRun(r) });
      }
      if (card.column === "done") {
        items.push({ label: "Restore from Done", divider: true, onSelect: () => restoreBoardRun(r.id) });
      } else {
        items.push({ label: "Move to Done (archive)", hint: "Alt+W", danger: true, divider: true, onSelect: () => archiveBoardRun(r.id) });
      }
    }
    openContextMenu(e, card.title.slice(0, 36), items);
  };

  const spawnBoardDraft = (wsOverride?: string, overrideDir?: string) => {
    const targetWs = (wsOverride || boardWorkspaceFilter() || HOME_WS).trim() || HOME_WS;
    ensureWorkspaceRegistered(targetWs);
    const draftId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const pref = wsDefaultModelPref(targetWs);
    const draftCwd = (overrideDir ?? "").trim() || workspaceDirOf(targetWs);
    setDrafts((prev) => ({
      ...prev,
      [draftId]: {
        workflow: "quick",
        provider: pref.provider || defaultProvider(),
        model: pref.model || "",
        effort: pref.effort || defaultEffortSetting(),
        mode: pref.mode || defaultModeSetting(),
        useWorktree: targetWs !== HOME_WS && Boolean(pref.defaultWorktree),
        prompt: "",
        tags: [],
        cwd: draftCwd,
        launching: false,
        workspace: targetWs,
        queued: true,
        createdAt: Date.now(),
      },
    }));
    applyRepoDefaultsToDraft(draftId, draftCwd, targetWs);
    openBoardPeek({ kind: "draft", id: draftId, openedColumn: "queued" });
  };

  const retargetBoardDraft = (draftId: string, targetWs: string, overrideDir?: string) => {
    const d = drafts()[draftId];
    if (!d) return;
    const prevWs = (d.workspace || HOME_WS).trim() || HOME_WS;
    const nextWs = targetWs.trim() || HOME_WS;
    const cleanOverrideDir = (overrideDir ?? "").trim();
    if (prevWs === nextWs && (!cleanOverrideDir || (d.cwd || "").trim() === cleanOverrideDir)) return;
    ensureWorkspaceRegistered(nextWs);
    const nextDir = cleanOverrideDir || workspaceDirOf(nextWs);
    const globals = globalDraftDefaults();
    const prefs = wsModelPrefs();
    setDrafts((prev) => {
      const cur = prev[draftId];
      if (!cur) return prev;
      const curWs = (cur.workspace || HOME_WS).trim() || HOME_WS;
      return {
        ...prev,
        [draftId]: {
          ...cur,
          ...resolveRetargetedDraftPatch(cur, curWs, nextWs, nextDir, globals, prefs),
        },
      };
    });
    if (prevWs !== nextWs) {
      applyRepoDefaultsToDraft(draftId, nextDir, nextWs);
    }
    const stripLoc = findDraftStripLoc(draftId);
    if (stripLoc && stripLoc.ws !== nextWs) {
      setColumnsByWs((prev) => {
        const src = [...(prev[stripLoc.ws] ?? [])];
        const nextSrc: StripColumn[] = [];
        let w: ColumnWidthPreset = appearance().defaultChatWidth;
        for (const c of src) {
          if (c.id === stripLoc.colId && c.runIds.includes(draftId)) {
            w = c.width;
            const rem = c.runIds.filter((id) => id !== draftId);
            if (rem.length > 0) {
              nextSrc.push({ ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) });
            }
          } else {
            nextSrc.push(c);
          }
        }
        const dst = [
          ...(prev[nextWs] ?? []),
          { id: makeColId(), runIds: [draftId], activePane: 0, width: w },
        ];
        return { ...prev, [stripLoc.ws]: nextSrc, [nextWs]: dst };
      });
    }
    showToast(`Draft assigned to ${nextWs === HOME_WS ? "Home" : `/${nextWs}`}`);
  };

  const launchBoardDraft = (draftId: string) => {
    const d = drafts()[draftId];
    if (!d || d.launching) return;
    const hasPrompt = d.prompt.trim().length > 0 || d.workflow !== "quick" || d.tags.length > 0;
    if (!hasPrompt) {
      openBoardPeek({ kind: "draft", id: draftId, openedColumn: "queued" });
      showToast("Add a prompt to launch this draft");
      return;
    }
    const stripLoc = findDraftStripLoc(draftId);
    const targetWs = (d.workspace || stripLoc?.ws || HOME_WS).trim() || HOME_WS;
    ensureWorkspaceRegistered(targetWs);
    void launchDraftInPlace(stripLoc?.colId ?? "", draftId, targetWs);
  };

  const discardBoardDraft = (draftId: string) => {
    const d = drafts()[draftId];
    if (!d) return;
    const stripLoc = findDraftStripLoc(draftId);
    const savedCopy: DraftState = { ...d, launching: false };
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[draftId];
      return next;
    });
    if (stripLoc) {
      setColumnsByWs((prev) => {
        const list = (prev[stripLoc.ws] ?? [])
          .map((c) =>
            c.id === stripLoc.colId
              ? { ...c, runIds: c.runIds.filter((id) => id !== draftId), activePane: 0 }
              : c,
          )
          .filter((c) => c.runIds.length > 0);
        return { ...prev, [stripLoc.ws]: list };
      });
    }
    if (boardPeekTarget()?.id === draftId) {
      releaseBoardPeekFocus("drawer", true);
      setBoardPeekTarget(null);
    }
    if (boardSelectedCardId() === draftId) setBoardSelectedCardId(null);
    showToast("Discarded queued draft", {
      undoLabel: "Undo",
      onUndo: () => {
        setDrafts((prev) => ({ ...prev, [draftId]: savedCopy }));
      },
    });
  };

  const archiveBoardRun = (runId: string) => {
    const rec = runsById().get(runId);
    const label = (
      (rec?.title || "").trim() ||
      cleanPromptText(rec?.prompt || "", "Thread")
    ).slice(0, 36);
    const wasPeeked = boardPeekTarget()?.id === runId;
    markRunRead(runId);
    void api.archiveRun(runId).catch(() => {});

    if (wasPeeked) {
      // Close the peek drawer on frame 0 so its GPU slide-out starts immediately,
      // then apply the board/strip list mutations on the next animation frame.
      releaseBoardPeekFocus("drawer", true);
      setBoardPeekCompanion(null);
      setBoardPeekFocusSlot("parent");
      setBoardPeekTarget(null);
      const seq = ++nextArchiveSeq;
      pendingArchiveSeqByRun.set(runId, seq);
      requestAnimationFrame(() => {
        if (pendingArchiveSeqByRun.get(runId) !== seq) return;
        pendingArchiveSeqByRun.delete(runId);
        applyOptimisticRunArchive(runId);
        setColumnsByWs((prev) => removeRunFromAllWorkspaceColumns(prev, runId));
      });
    } else {
      applyOptimisticRunArchive(runId);
      setColumnsByWs((prev) => removeRunFromAllWorkspaceColumns(prev, runId));
    }
    showToast(`Moved "${label}" to Done`, {
      undoLabel: "Undo",
      onUndo: () => restoreBoardRun(runId),
    });
  };

  const restoreBoardRun = (runId: string) => {
    cancelPendingArchive(runId);
    setRuns((prev) => {
      const idx = prev.findIndex((r) => r.id === runId);
      if (idx < 0) return prev;
      const copy = prev.slice();
      copy[idx] = { ...copy[idx], archived: false, settled_at: 0 };
      return copy;
    });
    void api
      .unarchiveRun(runId)
      .then(() => refreshRunsAndUsage())
      .catch((err) => showError(err instanceof Error ? err.message : "Restore failed"));
    showToast("Restored thread");
  };

  const wakeBoardRun = (runId: string) => {
    setRuns((prev) =>
      prev.map((r) => (r.id === runId ? { ...r, snoozed_until: 0 } : r)),
    );
    void api
      .wakeRun(runId)
      .then(() => refreshRunsAndUsage())
      .catch((err) => showError(err instanceof Error ? err.message : "Wake failed"));
    showToast("Woke snoozed thread");
  };

  const snoozeBoardRun = (run: RunRecord) => {
    const title = (run.title || "").trim() || cleanPromptText(run.prompt || "", "Thread");
    const st = liveStatusById()[run.id] ?? run.status ?? "";
    setQuickSnoozeTarget({
      runId: run.id,
      title,
      isRateLimited: st === "rate_limited",
    });
  };

  const openBoardCardInStrip = (card: KanbanCard) => {
    if (card.kind === "run" && card.run) {
      releaseBoardPeekFocus("drawer", false);
      setBoardPeekTarget(null);
      if (card.workspace === HOME_WS) {
        setHomeViewModeValue("strip", false);
      }
      jumpToRun(card.run);
    }
  };

  let boardNavFn: ((dir: "left" | "right" | "up" | "down") => void) | null = null;

  const moveBoardSelectionDir = (dir: "left" | "right" | "up" | "down") => {
    if (boardNavFn) {
      boardNavFn(dir);
      return;
    }
    const snap = buildKanbanBoard({
      runs: runs(),
      drafts: drafts(),
      columnsByWs: columnsByWs(),
      unreadRunIds: unreadRunIdSet(),
      liveStatusById: liveStatusById(),
      liveActivityById: liveActivityById(),
      pinnedPeekCard: boardPeekTarget()
        ? { id: boardPeekTarget()!.id, column: boardPeekTarget()!.openedColumn }
        : null,
      workspaceFilter: boardWorkspaceFilter(),
      nowMs: nowMs(),
    });
    const cols: KanbanColumnId[] = ["queued", "working", "needs_you", "ready", "done"];
    const next = moveBoardSelection(snap.byColumn, cols, boardSelectedCardId(), dir);
    if (next) setBoardSelectedCardId(next);
  };

  const boardFocusedCardId = () => boardPeekTarget()?.id ?? boardSelectedCardId();

  const archiveBoardFocused = () => {
    if (boardPeekTarget() && boardPeekCompanion() && boardPeekFocusSlot() === "companion") {
      closeBoardCompanion(true);
      return;
    }
    const id = boardFocusedCardId();
    if (!id) return;
    if (id.startsWith("draft-")) {
      discardBoardDraft(id);
    } else {
      archiveBoardRun(id);
    }
  };

  const approveBoardFocused = async (andNext: boolean) => {
    const id = boardFocusedCardId();
    if (id && !id.startsWith("draft-")) {
      await approveRunGate(id, andNext);
      return;
    }
    const waiting = runs().find((r) => {
      const st = liveStatusById()[r.id] ?? r.status;
      return !isRunSettled(r) && st === "waiting_approval";
    });
    if (waiting) {
      await approveRunGate(waiting.id, andNext);
    } else {
      showToast("No waiting approval on the board.");
    }
  };

  const snoozeBoardFocused = () => {
    const id = boardFocusedCardId();
    if (!id || id.startsWith("draft-")) return;
    const rec = runsById().get(id);
    if (rec) snoozeBoardRun(rec);
  };

  const pickNextBoardRun = (skipRunId = ""): { run: RunRecord; column: KanbanColumnId } | null => {
    const snap = buildKanbanBoard({
      runs: runs(),
      drafts: drafts(),
      columnsByWs: columnsByWs(),
      unreadRunIds: unreadRunIdSet(),
      liveStatusById: liveStatusById(),
      liveActivityById: liveActivityById(),
      detailsMap: detailsMap(),
      workspaceFilter: boardWorkspaceFilter(),
      showDone: false,
      nowMs: nowMs(),
    });
    const prefCols: KanbanColumnId[] = ["needs_you", "working", "ready", "queued"];
    for (const col of prefCols) {
      for (const card of snap.byColumn[col]) {
        if (card.kind === "run" && card.run && card.id !== skipRunId && !isRunSettled(card.run)) {
          return { run: card.run, column: card.column };
        }
      }
    }
    return null;
  };

  const settleBoardFocused = async (jumpNext = false) => {
    const id = boardFocusedCardId();
    const wasPeeking = Boolean(boardPeekTarget());
    if (!id || id.startsWith("draft-")) {
      if (jumpNext) {
        const next = pickNextBoardRun();
        if (next) {
          setBoardSelectedCardId(next.run.id);
          if (wasPeeking) {
            openBoardPeek({ kind: "run", id: next.run.id, openedColumn: next.column });
          }
        } else {
          showToast("Inbox clear — no other active threads.");
        }
      } else {
        showToast("Focus a thread to mark it Done.");
      }
      return;
    }
    const rec = runsById().get(id);
    if (!rec) {
      showToast("Focus a thread to mark it Done.");
      return;
    }
    const ws = (rec.workspace || HOME_WS).trim() || HOME_WS;
    const col = (columnsByWs()[ws] ?? []).find((c) => c.runIds.includes(id));
    try {
      await settleRunAction(
        id,
        col?.id ?? "",
        ws,
        {
          note: "",
          cleanupWorktree: Boolean(rec.worktree_path),
          commitMessage: "",
        },
        true,
      );
      if (jumpNext) {
        const next = pickNextBoardRun(id);
        if (next) {
          setBoardSelectedCardId(next.run.id);
          if (wasPeeking) {
            openBoardPeek({ kind: "run", id: next.run.id, openedColumn: next.column });
          }
        } else {
          if (boardPeekTarget()?.id === id) {
            releaseBoardPeekFocus("drawer", true);
            setBoardPeekTarget(null);
          }
          showToast("Inbox clear — no other active threads.");
        }
      } else if (boardPeekTarget()?.id === id) {
        releaseBoardPeekFocus("drawer", true);
        setBoardPeekTarget(null);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed settling thread");
    }
  };

  const renameBoardFocused = () => {
    const id = boardFocusedCardId();
    if (!id || id.startsWith("draft-")) {
      showToast("Focus a thread to rename it.");
      return;
    }
    const rec = runsById().get(id);
    if (!rec) {
      showToast("Focus a thread to rename it.");
      return;
    }
    if (boardPeekTarget()?.id === id) {
      triggerPaneRename(id);
      return;
    }
    const snap = buildKanbanBoard({
      runs: runs(),
      drafts: drafts(),
      columnsByWs: columnsByWs(),
      unreadRunIds: unreadRunIdSet(),
      liveStatusById: liveStatusById(),
      liveActivityById: liveActivityById(),
      detailsMap: detailsMap(),
      workspaceFilter: boardWorkspaceFilter(),
      showDone: true,
      nowMs: nowMs(),
    });
    let openedColumn: KanbanColumnId = "ready";
    for (const col of KANBAN_COLUMNS) {
      if (snap.byColumn[col.id].some((c) => c.id === id)) {
        openedColumn = col.id;
        break;
      }
    }
    openBoardPeek({ kind: "run", id, openedColumn });
    requestAnimationFrame(() => {
      if (boardPeekTarget()?.id === id) {
        triggerPaneRename(id);
      }
    });
  };

  const openBoardFocusedInStrip = () => {
    const id = boardFocusedCardId();
    if (!id || id.startsWith("draft-")) return;
    const rec = runsById().get(id);
    if (!rec) return;
    releaseBoardPeekFocus("drawer", false);
    setBoardPeekTarget(null);
    if ((rec.workspace || HOME_WS) === HOME_WS) {
      setHomeViewModeValue("strip", false);
    }
    jumpToRun(rec);
  };

  const renderColumnInner = (
    col: () => StripColumn,
    ws: () => string,
    colIndex: () => number,
    totalCols: () => number,
    isZen: () => boolean = () => false,
    isVisibleWs: () => boolean = () => true,
  ) => {
    const isFocusedCol = () =>
      isZen() ||
      (col().id === "board-peek" && (!boardPeekCompanion() || boardPeekFocusSlot() === "parent")) ||
      (col().id === "board-peek-companion" && boardPeekFocusSlot() === "companion") ||
      (activeWorkspace() === ws() && focusedColId() === col().id);
    const activeIdx = () =>
      Math.max(0, Math.min(col().activePane ?? 0, Math.max(0, col().runIds.length - 1)));
    const isTabbed = () => Boolean(col().tabbed);

    return (
      <>
        {/* Workspace Overlapping (Tabbed) Column Header + Left Indicator Rail */}
        <Show when={isTabbed()}>
          <div class="strip-tab-bar" onMouseDown={(e) => e.stopPropagation()}>
            <div class="strip-tab-pills">
              <For each={col().runIds} keyed={(id) => id}>
                {(rid, idx) => {
                  const info = () => paneSummary(rid());
                  const active = () => activeIdx() === idx();
                  return (
                    <div
                      class={`strip-tab-pill ${active() ? "active" : ""} ${isRunUnread(rid()) ? "unread" : ""}`}
                      onMouseDown={(e) => {
                        if (e.button === 1) e.preventDefault();
                      }}
                      onAuxClick={(e) => {
                        if (e.button === 1 && !overviewMode()) {
                          e.preventDefault();
                          e.stopPropagation();
                          closePane(col().id, rid(), ws());
                        }
                      }}
                    >
                      <button
                        type="button"
                        class="strip-tab-hit"
                        onClick={() => focusPane(col().id, idx(), ws())}
                        title={info().label}
                      >
                        <span
                          class={`strip-tab-dot st-${info().status}`}
                        />
                        <span class="strip-tab-label">{info().label}</span>
                      </button>
                      <button
                        type="button"
                        class="strip-tab-close"
                        title="Close window (Alt+W)"
                        onClick={(e) => {
                          e.stopPropagation();
                          closePane(col().id, rid(), ws());
                        }}
                      >
                        ×
                      </button>
                    </div>
                  );
                }}
              </For>
            </div>
            <div class="strip-tab-bar-actions">
              <button
                type="button"
                class="strip-tab-act"
                title="Stack new chat in this column (Alt+Shift+N)"
                onClick={() => spawnStackedDraftBelow(col().id, ws())}
              >
                +
              </button>
              <button
                type="button"
                class="strip-tab-act"
                title="Un-overlap into vertical split (Alt+G)"
                onClick={() => toggleColumnTabbed(col().id, ws())}
              >
                ⊟
              </button>
            </div>
          </div>
        </Show>

        <div class={`strip-col-body ${isTabbed() ? "tabbed" : ""}`}>
          <Show when={isTabbed() && col().runIds.length > 1}>
            <div class="strip-tab-rail" aria-hidden="true">
              <For each={col().runIds} keyed={(id) => id}>
                {(rid, idx) => (
                  <button
                    type="button"
                    class={`strip-tab-rail-seg ${activeIdx() === idx() ? "active" : ""}`}
                    title={paneSummary(rid()).label}
                    onClick={(e) => {
                      e.stopPropagation();
                      focusPane(col().id, idx(), ws());
                    }}
                  />
                )}
              </For>
            </div>
          </Show>

          <div class="strip-pane-stack">
            <For each={col().runIds} keyed={(id) => id}>
              {(rid, paneIdx) => {
                const isDraft = () => rid().startsWith("draft-");
                const isTerm = () => rid().startsWith("term-");
                const isFiles = () => rid().startsWith("files-");
                const isDiff = () => rid().startsWith("diff-");
                const isPr = () => rid().startsWith("pr-");
                const isPreview = () => rid().startsWith("preview-");
                const isComputer = () => rid().startsWith("computer-");
                const isDevice = () => rid().startsWith("device-");
                const isImage = () => rid().startsWith("img-");
                const isActiveInCol = () => activeIdx() === paneIdx();
                const isFocusedPane = () => isFocusedCol() && isActiveInCol();
                const hiddenByTab = () => isTabbed() && !isActiveInCol();
                return (
                  <div
                    class={`strip-pane-slot ${hiddenByTab() ? "tab-hidden" : ""} ${isFocusedPane() ? "pane-focused" : ""}`}
                    onMouseDown={() => focusPane(col().id, paneIdx(), ws(), false, false)}
                  >
                    <PaneErrorBoundary
                      label={paneSummary(rid()).label}
                      onClose={() => closePane(col().id, rid(), ws())}
                    >
                    <Show
                      when={!isPr()}
                      fallback={
                        <Show when={prPanesMap()[rid()]}>
                          {(prInfo) => (
                            <Loading fallback={<div class="virtual-shell-loading"><span class="mini-spinner" /><span>Loading…</span></div>}>
                              <PrPane
                                pr={prInfo().pr}
                                dir={prInfo().dir}
                                activeRunId={prInfo().sourceRunId}
                                focused={isFocusedPane()}
                                zenFocused={isZen()}
                                overviewMode={false}
                                columnWidth={col().width}
                                isStacked={col().runIds.length > 1}
                                canConsumeRight={colIndex() < totalCols() - 1}
                                onFocus={() => focusPane(col().id, paneIdx(), ws())}
                                onToggleZenFocus={() => {
                                  focusPane(col().id, paneIdx(), ws());
                                  setOverviewMode(false);
                                  setZenFocusMode((v) => !v);
                                }}
                                onCycleWidth={() => cycleColumnWidth(col().id, ws())}
                                onConsumeRight={() => consumeRightColumn(col().id, ws())}
                                onExpel={() => expelPane(col().id, rid(), ws())}
                                onClosePane={() => {
                                  setZenFocusMode(false);
                                  if (col().id === "board-peek-companion") {
                                    closeBoardCompanion(true);
                                  } else {
                                    closePane(col().id, rid(), ws());
                                  }
                                }}
                                onOpenDiffColumn={(dir) => {
                                  setZenFocusMode(false);
                                  if (col().id === "board-peek-companion") {
                                    openBoardCompanionDiff(boardPeekTarget()?.id, dir);
                                    return;
                                  }
                                  spawnDiffColumn(ws(), dir, col().id);
                                }}
                                onFixCi={(prompt) => {
                                  setZenFocusMode(false);
                                  const srcId =
                                    prInfo().sourceRunId ||
                                    (col().id === "board-peek-companion" ? boardPeekTarget()?.id : undefined);
                                  const targetRunId =
                                    srcId && !isVirtualPaneId(srcId)
                                      ? srcId
                                      : (columnsByWs()[ws()] ?? [])
                                          .flatMap((c) => c.runIds)
                                          .find((id) => !isVirtualPaneId(id));
                                  if (targetRunId) {
                                    void api
                                      .steerRun(
                                        targetRunId,
                                        prompt,
                                        wsDefaultModelPref(ws()).provider || defaultProvider(),
                                      )
                                      .then(() => {
                                        showToast("Sent CI fix prompt to thread");
                                        void ensureRunDetail(targetRunId, true);
                                      })
                                      .catch(() => spawnDraftColumn("quick", ws(), prompt));
                                  } else {
                                    spawnDraftColumn("quick", ws(), prompt);
                                  }
                                }}
                                onOpenRun={(targetRunId) => {
                                  setZenFocusMode(false);
                                  const existing = runsById().get(targetRunId);
                                  if (existing) {
                                    jumpToRun(existing);
                                  } else {
                                    void ensureRunDetail(targetRunId, true).then(() => {
                                      const loaded = getRunDetail(targetRunId)?.run ?? runsById().get(targetRunId);
                                      if (loaded) jumpToRun(loaded);
                                    });
                                  }
                                }}
                                onNotify={(msg) => showToast(msg)}
                                onMerged={(info) => {
                                  void maybeAutoSettleOnMerge({
                                    runId: info.sourceRunId,
                                    headBranch: info.headBranch,
                                    dir: info.dir,
                                    label: `PR #${info.prNumber}`,
                                  });
                                }}
                              />
                            </Loading>
                          )}
                        </Show>
                      }
                    >
                    <Show
                      when={!isImage()}
                      fallback={
                        <Show when={imagePanesMap()[rid()]}>
                          {(imgInfo) => (
                            <Loading fallback={<div class="virtual-shell-loading"><span class="mini-spinner" /><span>Loading…</span></div>}>
                              <ImagePane
                                url={imgInfo().url}
                                name={imgInfo().name}
                                focused={isFocusedPane()}
                                zenFocused={isZen()}
                                overviewMode={false}
                                columnWidth={col().width}
                                isStacked={col().runIds.length > 1}
                                canConsumeRight={colIndex() < totalCols() - 1}
                                onFocus={() => focusPane(col().id, paneIdx(), ws())}
                                onToggleZenFocus={() => {
                                  focusPane(col().id, paneIdx(), ws());
                                  setOverviewMode(false);
                                  setZenFocusMode((v) => !v);
                                }}
                                onCycleWidth={() => cycleColumnWidth(col().id, ws())}
                                onConsumeRight={() => consumeRightColumn(col().id, ws())}
                                onExpel={() => expelPane(col().id, rid(), ws())}
                                onClosePane={() => {
                                  setZenFocusMode(false);
                                  closePane(col().id, rid(), ws());
                                }}
                                onNotify={(msg) => showToast(msg)}
                              />
                            </Loading>
                          )}
                        </Show>
                      }
                    >
                    <Show
                      when={!isComputer()}
                      fallback={
                        <Loading fallback={<div class="virtual-shell-loading"><span class="mini-spinner" /><span>Loading…</span></div>}>
                          <ComputerUsePane
                            paneId={rid()}
                            hidden={!isVisibleWs() || (!isZen() && zenFocusMode())}
                            focused={isFocusedPane()}
                            zenFocused={isZen()}
                            overviewMode={false}
                            columnWidth={col().width}
                            isStacked={col().runIds.length > 1}
                            canConsumeRight={colIndex() < totalCols() - 1}
                            onFocus={() => focusPane(col().id, paneIdx(), ws())}
                            onToggleZenFocus={() => {
                              focusPane(col().id, paneIdx(), ws());
                              setOverviewMode(false);
                              setZenFocusMode((v) => !v);
                            }}
                            onCycleWidth={() => cycleColumnWidth(col().id, ws())}
                            onConsumeRight={() => consumeRightColumn(col().id, ws())}
                            onExpel={() => expelPane(col().id, rid(), ws())}
                            onClosePane={() => {
                              setZenFocusMode(false);
                              closePane(col().id, rid(), ws());
                            }}
                            onPreviewImage={(url, name, images, initialIndex) =>
                      setLightboxImage({ url, name, images, initialIndex })
                    }
                            onAskAgent={(promptText) => spawnDraftColumn("quick", ws(), promptText)}
                            onNotify={(msg) => showToast(msg)}
                          />
                        </Loading>
                      }
                    >
                    <Show
                      when={!isDevice()}
                      fallback={
                        <Loading fallback={<div class="virtual-shell-loading"><span class="mini-spinner" /><span>Loading…</span></div>}>
                          <DevicePane
                            hidden={!isVisibleWs() || (!isZen() && zenFocusMode())}
                            focused={isFocusedPane()}
                            zenFocused={isZen()}
                            overviewMode={false}
                            columnWidth={col().width}
                            isStacked={col().runIds.length > 1}
                            canConsumeRight={colIndex() < totalCols() - 1}
                            onFocus={() => focusPane(col().id, paneIdx(), ws())}
                            onToggleZenFocus={() => {
                              focusPane(col().id, paneIdx(), ws());
                              setOverviewMode(false);
                              setZenFocusMode((v) => !v);
                            }}
                            onCycleWidth={() => cycleColumnWidth(col().id, ws())}
                            onConsumeRight={() => consumeRightColumn(col().id, ws())}
                            onExpel={() => expelPane(col().id, rid(), ws())}
                            onClose={() => {
                              setZenFocusMode(false);
                              closePane(col().id, rid(), ws());
                            }}
                            onSendPrompt={(promptText) => {
                              setZenFocusMode(false);
                              spawnDraftColumn("quick", ws(), promptText);
                            }}
                          />
                        </Loading>
                      }
                    >
                    <Show
                      when={!isPreview()}
                      fallback={
                        <Show when={previewPanesMap()[rid()]}>
                          {(pinfo) => (
                            <Loading fallback={<div class="virtual-shell-loading"><span class="mini-spinner" /><span>Loading…</span></div>}>
                              <PreviewPane
                                initialUrl={pinfo().url}
                                sharedBrowser={sharedBrowser()}
                                hidden={!isVisibleWs() || (!isZen() && zenFocusMode())}
                                focused={isFocusedPane()}
                                zenFocused={isZen()}
                                overviewMode={false}
                                columnWidth={col().width}
                                isStacked={col().runIds.length > 1}
                                canConsumeRight={colIndex() < totalCols() - 1}
                                onFocus={() => focusPane(col().id, paneIdx(), ws())}
                                onToggleZenFocus={() => {
                                  focusPane(col().id, paneIdx(), ws());
                                  setOverviewMode(false);
                                  setZenFocusMode((v) => !v);
                                }}
                                onCycleWidth={() => cycleColumnWidth(col().id, ws())}
                                onConsumeRight={() => consumeRightColumn(col().id, ws())}
                                onExpel={() => expelPane(col().id, rid(), ws())}
                                onSpawnChatWithPrompt={(prompt) => {
                                  setZenFocusMode(false);
                                  const wsCols = columnsByWs()[ws()] ?? [];
                                  const targetRunId = wsCols
                                    .flatMap((c) => c.runIds)
                                    .find((id) => !isVirtualPaneId(id));
                                  if (targetRunId) {
                                    void api
                                      .steerRun(
                                        targetRunId,
                                        prompt,
                                        wsDefaultModelPref(ws()).provider || defaultProvider(),
                                      )
                                      .then(() => {
                                        showToast("Sent preview context to active thread");
                                        void ensureRunDetail(targetRunId, true);
                                      })
                                      .catch(() => spawnDraftColumn("quick", ws(), prompt));
                                  } else {
                                    spawnDraftColumn("quick", ws(), prompt);
                                  }
                                }}
                                onClosePane={() => {
                                  setZenFocusMode(false);
                                  closePane(col().id, rid(), ws());
                                }}
                              />
                            </Loading>
                          )}
                        </Show>
                      }
                    >
                    <Show
                      when={!isFiles()}
                      fallback={
                        <Show when={filesPanesMap()[rid()]}>
                          {(finfo) => (
                            <Loading fallback={<div class="virtual-shell-loading"><span class="mini-spinner" /><span>Loading…</span></div>}>
                              <FilesPane
                                paneId={rid()}
                                dir={finfo().dir}
                                initialPath={finfo().path}
                                initialLine={finfo().line}
                                focused={isFocusedPane()}
                                zenFocused={isZen()}
                                overviewMode={false}
                                columnWidth={col().width}
                                isStacked={col().runIds.length > 1}
                                canConsumeRight={colIndex() < totalCols() - 1}
                                onFocus={() => focusPane(col().id, paneIdx(), ws())}
                                onToggleZenFocus={() => {
                                  focusPane(col().id, paneIdx(), ws());
                                  setOverviewMode(false);
                                  setZenFocusMode((v) => !v);
                                }}
                                onCycleWidth={() => cycleColumnWidth(col().id, ws())}
                                onConsumeRight={() => consumeRightColumn(col().id, ws())}
                                onExpel={() => expelPane(col().id, rid(), ws())}
                                onSpawnChatWithPrompt={(prompt) => {
                                  setZenFocusMode(false);
                                  // If an open thread exists in this workspace, steer it directly; otherwise open a draft.
                                  const wsCols = columnsByWs()[ws()] ?? [];
                                  const targetRunId = wsCols
                                    .flatMap((c) => c.runIds)
                                    .find((id) => !isVirtualPaneId(id));
                                  if (targetRunId) {
                                    void api
                                      .steerRun(
                                        targetRunId,
                                        prompt,
                                        wsDefaultModelPref(ws()).provider || defaultProvider(),
                                      )
                                      .then(() => {
                                        showToast("Sent file context to active thread");
                                        void ensureRunDetail(targetRunId);
                                      })
                                      .catch(() => spawnDraftColumn("quick", ws(), prompt));
                                  } else {
                                    spawnDraftColumn("quick", ws(), prompt);
                                  }
                                }}
                                onClosePane={() => {
                                  setZenFocusMode(false);
                                  if (col().id === "board-peek-companion") {
                                    closeBoardCompanion(true);
                                  } else {
                                    closePane(col().id, rid(), ws());
                                  }
                                }}
                              />
                            </Loading>
                          )}
                        </Show>
                      }
                    >
                    <Show
                      when={!isDiff()}
                      fallback={
                        <Show when={diffPanesMap()[rid()]}>
                          {(dinfo) => (
                            <Loading fallback={<div class="virtual-shell-loading"><span class="mini-spinner" /><span>Loading…</span></div>}>
                              <DiffPane
                                dir={dinfo().dir}
                                workspace={ws()}
                                checkpoints={(() => {
                                  const wsCols = columnsByWs()[ws()] ?? [];
                                  const out: TurnCheckpointItem[] = [];
                                  for (const c of wsCols) {
                                    for (const id of c.runIds) {
                                      if (isVirtualPaneId(id)) continue;
                                      const det = detailsMap()[id];
                                      if (!det) continue;
                                      for (const s of det.steps) {
                                        if (!s.diff_snapshot?.trim()) continue;
                                        out.push({
                                          runId: id,
                                          runTitle: det.run.title || id,
                                          stepId: s.step_id,
                                          label: s.title || s.step_id,
                                          diff: s.diff_snapshot,
                                          opId: s.op_id,
                                        });
                                      }
                                    }
                                  }
                                  return out;
                                })()}
                                onRewindCheckpoint={(runId, opId) => {
                                  void api
                                    .rewindRun(runId, opId || "")
                                    .then(() => {
                                      showToast("Rewound workspace to checkpoint");
                                      void ensureRunDetail(runId, true);
                                    })
                                    .catch((err) => showError(err.message));
                                }}
                                focused={isFocusedPane()}
                                zenFocused={isZen()}
                                overviewMode={false}
                                columnWidth={col().width}
                                isStacked={col().runIds.length > 1}
                                canConsumeRight={colIndex() < totalCols() - 1}
                                onFocus={() => focusPane(col().id, paneIdx(), ws())}
                                onToggleZenFocus={() => {
                                  focusPane(col().id, paneIdx(), ws());
                                  setOverviewMode(false);
                                  setZenFocusMode((v) => !v);
                                }}
                                onCycleWidth={() => cycleColumnWidth(col().id, ws())}
                                onConsumeRight={() => consumeRightColumn(col().id, ws())}
                                onExpel={() => expelPane(col().id, rid(), ws())}
                                onSpawnChatWithPrompt={(prompt) => {
                                  setZenFocusMode(false);
                                  // If an open thread exists in this workspace, steer it directly; otherwise open a draft.
                                  const wsCols = columnsByWs()[ws()] ?? [];
                                  const targetRunId = wsCols
                                    .flatMap((c) => c.runIds)
                                    .find((id) => !isVirtualPaneId(id));
                                  if (targetRunId) {
                                    void api
                                      .steerRun(
                                        targetRunId,
                                        prompt,
                                        wsDefaultModelPref(ws()).provider || defaultProvider(),
                                      )
                                      .then(() => {
                                        showToast("Sent file context to active thread");
                                        void ensureRunDetail(targetRunId);
                                      })
                                      .catch(() => spawnDraftColumn("quick", ws(), prompt));
                                  } else {
                                    spawnDraftColumn("quick", ws(), prompt);
                                  }
                                }}
                                onWorktreeMerged={(mergedRunId) => {
                                  void maybeAutoSettleOnMerge({
                                    runId: mergedRunId,
                                    dir: dinfo().dir,
                                    label: "worktree",
                                  });
                                }}
                                onClosePane={() => {
                                  setZenFocusMode(false);
                                  if (col().id === "board-peek-companion") {
                                    closeBoardCompanion(true);
                                  } else {
                                    closePane(col().id, rid(), ws());
                                  }
                                }}
                              />
                            </Loading>
                          )}
                        </Show>
                      }
                    >
                    <Show
                      when={!isTerm()}
                      fallback={
                        <Show
                          when={terminalsMap()[rid()]}
                          fallback={
                            <Show when={rid().startsWith("term-pending-")}>
                              <article
                                class={`thread-pane terminal-pane ${isFocusedPane() ? "focused" : ""} ${isZen() ? "zen-pane" : ""}`}
                              >
                                <div class="t3-term-surface is-pane">
                                  <header class="t3-term-bar">
                                    <div class="t3-term-bar-left">
                                      <span class="t3-term-brand-ico" aria-hidden="true">
                                        <IconTerminal size={12} />
                                      </span>
                                      <span class="t3-term-tab-label" style="color:var(--text-muted);font-size:11px;">
                                        Starting shell…
                                      </span>
                                    </div>
                                  </header>
                                  <div class="term-host-wrap t3-term-body" />
                                </div>
                              </article>
                            </Show>
                          }
                        >
                          {(tinfo) => (
                            <Loading fallback={<div class="virtual-shell-loading"><span class="mini-spinner" /><span>Loading…</span></div>}>
                              <TerminalPane
                                info={tinfo()}
                                surfaceState={terminalSurfaces()[rid()]}
                                onSurfaceStateChange={(next) => {
                                  const paneId = rid();
                                  setTerminalSurfaces((prev) => ({ ...prev, [paneId]: next }));
                                }}
                                focused={isFocusedPane()}
                                hidden={!isVisibleWs() || hiddenByTab() || (!isZen() && zenFocusMode())}
                                zenFocused={isZen()}
                                overviewMode={false}
                                columnWidth={col().width}
                                isStacked={col().runIds.length > 1}
                                canConsumeRight={colIndex() < totalCols() - 1}
                                onFocus={() => focusPane(col().id, paneIdx(), ws())}
                                onToggleZenFocus={() => {
                                  focusPane(col().id, paneIdx(), ws());
                                  setOverviewMode(false);
                                  setZenFocusMode((v) => !v);
                                }}
                                onCycleWidth={() => cycleColumnWidth(col().id, ws())}
                                onConsumeRight={() => consumeRightColumn(col().id, ws())}
                                onExpel={() => expelPane(col().id, rid(), ws())}
                                onSpawnChatRight={() => {
                                  setZenFocusMode(false);
                                  spawnDraftColumn("quick", ws());
                                }}
                                onSendToAgent={(snippet) => {
                                  const block = `Terminal output from \`${tinfo().cwd}\`:\n\`\`\`\n${snippet.slice(0, 4500)}\n\`\`\`\n\n`;
                                  setZenFocusMode(false);
                                  if (col().id === "board-peek-companion") {
                                    const parentId = boardPeekTarget()?.id;
                                    if (parentId && !parentId.startsWith("draft-")) {
                                      void api
                                        .steerRun(
                                          parentId,
                                          block,
                                          wsDefaultModelPref(ws()).provider || defaultProvider(),
                                        )
                                        .then(() => {
                                          showToast("Sent terminal output to parent thread");
                                          void ensureRunDetail(parentId, true);
                                        })
                                        .catch((err) => showError(String(err)));
                                      return;
                                    }
                                  }
                                  spawnDraftColumn("quick", ws(), block);
                                }}
                                onOpenFileRef={(path, line) => {
                                  const target = resolveFileOpenTarget(path, tinfo().cwd || workspaceDirOf(ws()));
                                  setZenFocusMode(false);
                                  if (col().id === "board-peek-companion") {
                                    openBoardCompanionFiles(boardPeekTarget()?.id, target.dir, target.path, line ?? 0);
                                    return;
                                  }
                                  spawnFilesColumn(ws(), target.dir, target.path, line ?? 0);
                                }}
                                onRestart={() => {
                                  const dir = tinfo().cwd || workspaceDirOf(ws());
                                  if (col().id === "board-peek-companion") {
                                    const pid = boardPeekTarget()?.id;
                                    closeBoardCompanion(true);
                                    void openBoardCompanionTerminal(pid, dir);
                                    return;
                                  }
                                  closePane(col().id, rid(), ws());
                                  void spawnTerminalColumn(ws(), dir);
                                }}
                                onClosePane={() => {
                                  setZenFocusMode(false);
                                  if (col().id === "board-peek-companion") {
                                    closeBoardCompanion(true);
                                  } else {
                                    closePane(col().id, rid(), ws());
                                  }
                                }}
                                onExited={() => {
                                  setZenFocusMode(false);
                                  if (col().id === "board-peek-companion") {
                                    closeBoardCompanion(true);
                                  } else {
                                    closePane(col().id, rid(), ws());
                                  }
                                }}
                              />
                            </Loading>
                          )}
                        </Show>
                      }
                    >
                    <Show
                      when={!isDraft()}
                      fallback={
                        <Show when={drafts()[rid()]}>
                          {(draft) => (
                            <DraftPane
                              draft={draft()}
                              rid={rid()}
                              colId={col().id}
                              colWidth={col().width}
                              ws={ws()}
                              isFocusedPane={isFocusedPane()}
                              isZen={isZen()}
                            />
                          )}
                        </Show>
                      }
            >
              {(() => {
                const isBoardPeek = () =>
                  col().id === "board-peek" || col().id === "board-peek-companion";
                const isBoardCompanion = () => col().id === "board-peek-companion";
                const shouldHydrate = () =>
                  isZen() || isBoardPeek() || hydratedColIds().has(col().id);
                const hydratedDetail = createMemo(() =>
                  shouldHydrate() ? getRunDetail(rid()) : undefined,
                );
                const shellRec = createMemo(() => runsById().get(rid()));
                const shellStatus = () => liveStatusById()[rid()] ?? shellRec()?.status ?? "completed";
                const shellTitle = () => {
                  const rec = shellRec();
                  return (
                    (rec?.title || "").trim() ||
                    cleanPromptText(rec?.prompt || "", rec?.workflow_name || "Thread") ||
                    "Thread"
                  );
                };
                const shellSnippet = () => cleanPromptText(shellRec()?.prompt || "", "").slice(0, 260);
                const shellRealWs = () => (shellRec()?.workspace || "").trim() || ws();
                const shellWsLabel = () => (shellRealWs() === HOME_WS ? "Home" : `/${shellRealWs()}`);
                const shellSrcTag = () => {
                  const rec = shellRec();
                  return importSourceLabel(rec?.external_ref, rec?.workflow_name);
                };
                return (
                  <Show
                    when={hydratedDetail()}
                    fallback={
                      <article
                        class={`thread-pane virtual-shell ${isFocusedPane() ? "focused" : ""}`}
                        onMouseDown={() => {
                          focusPane(col().id, paneIdx(), ws());
                          if (!detailsMap()[rid()]) void ensureRunDetail(rid(), false);
                        }}
                      >
                        <header class="tp-header">
                          <div class="tp-title-group">
                            <span
                              class={`t-dot ${
                                shellStatus() === "running"
                                  ? "running"
                                  : shellStatus() === "waiting_approval" ||
                                      shellStatus() === "waiting_input" ||
                                      shellStatus() === "rate_limited"
                                    ? "warn"
                                    : shellStatus() === "failed" || shellStatus() === "rejected"
                                      ? "err"
                                      : "ok"
                              }`}
                            />
                            <span class="tp-title">{shellTitle()}</span>
                            <Show
                              when={col().id.startsWith("live-") && shellRealWs() !== HOME_WS}
                              fallback={<span class="tp-tag proj-tag">{shellWsLabel()}</span>}
                            >
                              <button
                                type="button"
                                class="tp-tag proj-tag live-jump-tag"
                                title={`Jump to this thread in /${shellRealWs()}`}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const rec = shellRec();
                                  if (rec) jumpToRun(rec);
                                }}
                              >
                                {shellWsLabel()} ↗
                              </button>
                            </Show>
                            <Show when={shellSrcTag()}>
                              <span class="tp-tag">{shellSrcTag()}</span>
                            </Show>
                          </div>
                        </header>
                        <div class="virtual-shell-body">
                          <Show when={liveActivityById()[rid()]}>
                            {(act) => (
                              <div
                                class={`virtual-shell-live ${
                                  shellStatus() === "waiting_input" || shellStatus() === "waiting_approval"
                                    ? "warn"
                                    : ""
                                }`}
                              >
                                {act()}
                              </div>
                            )}
                          </Show>
                          <Show when={shellSnippet()}>
                            <div class="virtual-shell-prompt">{shellSnippet()}</div>
                          </Show>
                          <Show when={shouldHydrate() && !hydratedDetail()}>
                            <div class="virtual-shell-loading">
                              <span class="mini-spinner" />
                              <span>Loading thread…</span>
                            </div>
                          </Show>
                        </div>
                      </article>
                    }
                  >
                    {(detail) => (
                      <ThreadPane
                    detail={detail()}
                    sendShortcut={appearance().sendShortcut}
                    onOpenGuestShare={(runId, title) => setGuestShareTarget({ runId, title })}
                    onMarkUnread={(runId) => markRunUnread(runId)}
                    onRefreshRuns={() => void refreshRunsAndUsage()}
                    providers={pickerProviders()}
                    focused={isFocusedPane() && isVisibleWs() && (isZen() || !zenFocusMode())}
                    zenFocused={isZen()}
                    overviewMode={false}
                    hidden={!isVisibleWs() || overviewMode() || (!isZen() && zenFocusMode())}
                    columnWidth={col().width}
                    isStacked={col().runIds.length > 1}
                    isLiveMirror={col().id.startsWith("live-") || isBoardPeek()}
                    initialVisibleTurns={isBoardPeek() ? 6 : 12}
                    onJumpToProject={
                      col().id.startsWith("live-") || isBoardPeek()
                        ? () => {
                            const r = getRunDetail(rid())?.run ?? runsById().get(rid());
                            if (r) {
                              if (isBoardPeek()) {
                                releaseBoardPeekFocus("drawer", false);
                                setBoardPeekTarget(null);
                                if ((r.workspace || HOME_WS) === HOME_WS) {
                                  setHomeViewModeValue("strip", false);
                                }
                              }
                              jumpToRun(r);
                            }
                          }
                        : undefined
                    }
                    canConsumeRight={colIndex() < totalCols() - 1}
                    nowMs={
                      isVisibleWs() &&
                      (detail().run.status === "running" || detail().run.status === "rate_limited")
                        ? nowMs()
                        : 0
                    }
                    defaultProvider={defaultProvider()}
                    sideOf={sideMeta()[rid()] ?? null}
                    extraSubagentRuns={subagentsByParentMap().get(rid()) ?? EMPTY_SUBAGENT_RUNS}
                    sideChats={sideChatsByParentMap().get(rid()) ?? EMPTY_SIDE_CHATS}
                    sideChatPrs={
                      threadInfoOpenByRun()[rid()]
                        ? sideChatPrsForParent(rid())
                        : EMPTY_SIDE_CHAT_PRS
                    }
                    infoDrawerOpen={Boolean(threadInfoOpenByRun()[rid()])}
                    onToggleInfoDrawer={() => toggleThreadInfoForRun(rid())}
                    onCloseInfoDrawer={() =>
                      setThreadInfoOpenByRun((prev) =>
                        prev[rid()] ? { ...prev, [rid()]: false } : prev,
                      )
                    }
                    remoteConnections={remoteConnections()}
                    queuedMessages={queuedByRun()[rid()] ?? []}
                    skipFirstTurnEntrance={justLaunchedRunIds().has(rid())}
                    usageSummary={usageSummary()}
                    soundEnabled={soundEnabled()}
                    keybinds={keybinds()}
                    onRefreshUsage={() =>
                      void api.usageSummary().then((u) => setUsageSummary(u)).catch(() => {})
                    }
                    onLoadFullHistory={() => ensureRunDetail(rid(), true, true)}
                    onOpenFileRef={(path, line) => {
                      setZenFocusMode(false);
                      const fallback = detail().run.worktree_path || detail().run.cwd || workspaceDirOf(ws());
                      const target = resolveFileOpenTarget(path, fallback);
                      if (isBoardPeek()) {
                        openBoardCompanionFiles(boardPeekTarget()?.id ?? rid(), target.dir, target.path, line ?? 0);
                        return;
                      }
                      spawnFilesColumn(ws(), target.dir, target.path, line ?? 0);
                    }}
                    onOpenProjectFiles={(dir) => {
                      setZenFocusMode(false);
                      if (isBoardPeek()) {
                        openBoardCompanionFiles(boardPeekTarget()?.id ?? rid(), dir);
                        return;
                      }
                      spawnFilesColumn(ws(), dir);
                    }}
                    onOpenDiff={(dir) => {
                      setZenFocusMode(false);
                      if (isBoardPeek()) {
                        openBoardCompanionDiff(boardPeekTarget()?.id ?? rid(), dir);
                        return;
                      }
                      spawnDiffColumn(ws(), dir, col().id);
                    }}
                    onOpenPrColumn={(pr, dir) => {
                      setZenFocusMode(false);
                      if (isBoardPeek()) {
                        openBoardCompanionPr(boardPeekTarget()?.id ?? rid(), pr, dir, rid());
                        return;
                      }
                      spawnPrColumn(pr, dir, ws(), rid(), col().id);
                    }}
                    autoTileWorkers={autoTileWorkers()}
                    onToggleAutoTileWorkers={toggleAutoTileWorkers}
                    onPromoteWorker={(workerRunId, targetWs) => {
                      const target = targetWs || "main";
                      void api
                        .promoteRun(workerRunId, target, workspaceDirOf(target))
                        .then(async (detail) => {
                          setDetailsMap((prev) => ({ ...prev, [detail.run.id]: detail }));
                          await refreshRunsAndUsage();
                          jumpToRun(detail.run);
                          showToast(`Moved thread into /${detail.run.workspace || target}`);
                        })
                        .catch((err) =>
                          showError(err instanceof Error ? err.message : "Failed moving worker to project"),
                        );
                    }}
                    onJumpToChildThread={(childRunId) => {
                      const existing = runsById().get(childRunId);
                      if (existing) {
                        jumpToRun(existing);
                      } else {
                        void api
                          .runDetail(childRunId)
                          .then((d) => {
                            setDetailsMap((prev) => ({ ...prev, [d.run.id]: d }));
                            jumpToRun(d.run);
                          })
                          .catch(() => {});
                      }
                    }}
                    onRunInTerminal={(cmd) => {
                      setZenFocusMode(false);
                      const dir = detail().run.worktree_path || detail().run.cwd || workspaceDirOf(ws()) || ".";
                      if (isBoardPeek()) {
                        void openBoardCompanionTerminal(boardPeekTarget()?.id ?? rid(), dir, cmd);
                        return;
                      }
                      void spawnTerminalColumn(ws(), dir, "", cmd);
                    }}
                    livePorts={livePorts()}
                    onOpenPreviewUrl={(url) => {
                      setZenFocusMode(false);
                      spawnPreviewColumn(ws(), url);
                    }}
                    isCompareCandidate={Boolean(findCompareGroupForRun(rid()))}
                    onKeepCompareWinner={() => keepCompareWinner(rid(), ws())}
                    onPreviewImage={(url, name, images, initialIndex) =>
                      setLightboxImage({ url, name, images, initialIndex })
                    }
                    onNotify={(msg) => showToast(msg)}
                    onFocus={() => focusPane(col().id, paneIdx(), ws())}
                    onToggleZenFocus={() => {
                      focusPane(col().id, paneIdx(), ws());
                      setOverviewMode(false);
                      setZenFocusMode((v) => !v);
                    }}
                    onCycleWidth={() => cycleColumnWidth(col().id, ws())}
                    onConsumeRight={() => consumeRightColumn(col().id, ws())}
                    onExpel={() => expelPane(col().id, rid(), ws())}
                    onSpawnRight={() => {
                      setZenFocusMode(false);
                      spawnDraftColumn("quick", ws());
                    }}
                    onSpawnSideChat={(prefill, turnCtx) => {
                      if (isBoardPeek()) {
                        openBoardCompanionSideChat(boardPeekTarget()?.id ?? rid(), prefill ?? "", turnCtx ?? "");
                        return;
                      }
                      spawnSideChatForRun(rid(), prefill ?? "", ws(), turnCtx ?? "");
                    }}
                    onSecondOpinion={(out, prm, prov) =>
                      void launchSecondOpinion(rid(), ws(), out, prm, prov)
                    }
                    projectFree={isHomeWorkspace(detail().run.workspace || ws())}
                    unread={isRunUnread(rid())}
                    unreadStartIndex={unreadStartIdxByRun()[rid()]}
                    muted={isRunMuted(rid())}
                    onToggleMute={() => toggleMuteRun(rid())}
                    onHeaderDblClick={() => toggleColumnFullHalf(col().id, ws())}
                    onHeaderMiddleClick={() => toggleCollapseColumn(col().id, ws())}
                    onHeaderContextMenu={(e) => openColumnContextMenu(e, col().id, rid(), ws())}
                    quoteTargets={quoteTargetsFor(rid())}
                    incomingQuote={quoteInbox()[rid()]}
                    onQuoteToPane={(targetId, targetWs, text) => {
                      const srcTitle =
                        (detail().run.title || "").trim() ||
                        cleanPromptText(detail().run.prompt || "", "Thread").slice(0, 48);
                      sendQuoteToPane(targetId, targetWs, srcTitle, text);
                    }}
                    workspaces={workspaces()}
                    onMoveToWorkspace={(targetWs) =>
                      moveRunToWorkspaceAction(rid(), col().id, ws(), targetWs)
                    }
                    onPointerDragColumn={
                      !isZen()
                        ? (e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            const r = detail().run;
                            const lbl =
                              (r.title || "").trim() ||
                              cleanPromptText(r.prompt || "", r.workflow_name || "Thread").slice(0, 44);
                            startDesktopPointerDrag(e, {
                              kind: "strip-col",
                              colId: col().id,
                              fromWs: ws(),
                              label: lbl,
                              immediate: true,
                            });
                          }
                        : undefined
                    }
                    onCollapseColumn={!isZen() ? () => toggleCollapseColumn(col().id, ws()) : undefined}
                    onRestoreSideChat={(sideId) => restoreSideChat(sideId)}
                    onJumpToParent={(parentRunId) => {
                      const parent = runsById().get(parentRunId);
                      if (parent) jumpToRun(parent);
                    }}
                    onFoldIntoParent={(parentRunId, summary) => {
                      const parent = runsById().get(parentRunId);
                      const note = `Summary from Side Chat:\n\n${summary.slice(0, 6000)}`;
                      void api
                        .steerRun(parentRunId, note, defaultProvider(), "")
                        .then(() => ensureRunDetail(parentRunId))
                        .catch((err) => showError(err.message));
                      if (autoMinimizeSides() && !col().collapsed) {
                        toggleCollapseColumn(col().id, ws());
                      }
                      if (parent) jumpToRun(parent);
                    }}
                    onOpenSubagentColumn={(subRunId) => {
                      if (isBoardPeek()) {
                        openBoardCompanionSubagent(boardPeekTarget()?.id ?? rid(), subRunId);
                        return;
                      }
                      // Pre-seed detailsMap from parent.children[] so the next chat column mounts at 0ms
                      const childSummary = detailsMap()[rid()]?.children?.find(
                        (c) => c.run.id === subRunId,
                      );
                      if (childSummary && !detailsMap()[subRunId]) {
                        setDetailsMap((prev) => ({
                          ...prev,
                          [subRunId]: {
                            run: childSummary.run,
                            steps: childSummary.steps,
                            events: childSummary.events,
                            children: [],
                            prompts: [],
                          },
                        }));
                      }
                      void ensureRunDetail(subRunId);
                      const existing = (columnsByWs()[ws()] ?? []).find((c) =>
                        c.runIds.includes(subRunId),
                      );
                      if (existing) {
                        focusColumn(existing.id, ws());
                        return;
                      }
                      const newColId = makeColId();
                      setColumnsByWs((prev) => {
                        const list = [...(prev[ws()] ?? [])];
                        const pIdx = list.findIndex((c) => c.id === col().id);
                        const insertAt = pIdx >= 0 ? pIdx + 1 : list.length;
                        list.splice(insertAt, 0, {
                          id: newColId,
                          runIds: [subRunId],
                          activePane: 0,
                          width: appearance().defaultChatWidth,
                        });
                        return { ...prev, [ws()]: list };
                      });
                      setZenFocusMode(false);
                      focusColumn(newColId, ws());
                    }}
                    onOpenThreadRef={(refId) => {
                      const raw = refId.trim();
                      if (!raw) return;
                      const hashPos = raw.indexOf("#");
                      const clean = hashPos >= 0 ? raw.slice(0, hashPos).trim() : raw;
                      const turnId = hashPos >= 0 ? raw.slice(hashPos + 1).trim() : "";
                      if (!clean) return;
                      const scrollToTurnIfAny = (targetColId: string) => {
                        if (!turnId) return;
                        const tryScroll = (n = 0) => {
                          const colEl = colElementRefs.get(targetColId);
                          const el = colEl?.querySelector(`[data-turn-id="${CSS.escape(turnId)}"]`);
                          if (el) {
                            el.scrollIntoView({ behavior: "smooth", block: "center" });
                          } else if (n < 20) {
                            window.setTimeout(() => tryScroll(n + 1), 90);
                          }
                        };
                        window.setTimeout(() => tryScroll(0), 100);
                      };
                      const match = runs().find(
                        (r) =>
                          r.id === clean ||
                          r.external_ref === clean ||
                          r.external_ref === `t3code:${clean}` ||
                          (r.external_ref || "").endsWith(`:${clean}`) ||
                          r.session_id === clean,
                      );
                      const targetId = match?.id ?? (clean.startsWith("run-") ? clean : "");
                      if (!targetId) {
                        showToast(`Thread ${clean} not found locally`);
                        return;
                      }
                      void ensureRunDetail(targetId);
                      const existing = (columnsByWs()[ws()] ?? []).find((c) =>
                        c.runIds.includes(targetId),
                      );
                      if (existing) {
                        focusColumn(existing.id, ws());
                        scrollToTurnIfAny(existing.id);
                        return;
                      }
                      const newColId = makeColId();
                      setColumnsByWs((prev) => {
                        const list = [...(prev[ws()] ?? [])];
                        const pIdx = list.findIndex((c) => c.id === col().id);
                        const insertAt = pIdx >= 0 ? pIdx + 1 : list.length;
                        list.splice(insertAt, 0, {
                          id: newColId,
                          runIds: [targetId],
                          activePane: 0,
                          width: appearance().defaultChatWidth,
                        });
                        return { ...prev, [ws()]: list };
                      });
                      setZenFocusMode(false);
                      focusColumn(newColId, ws());
                      scrollToTurnIfAny(newColId);
                    }}
                    onCancelSubagent={(subRunId) =>
                      void api.cancelRun(subRunId).then(() => ensureRunDetail(rid()))
                    }
                    onSteerSubagent={(subRunId, note) =>
                      void api
                        .steerRun(
                          subRunId,
                          note,
                          wsDefaultModelPref(ws()).provider || defaultProvider(),
                        )
                        .then(() => {
                          void ensureRunDetail(rid(), true);
                          if (detailsMap()[subRunId]) void ensureRunDetail(subRunId, true);
                          showToast("Sent guidance to subagent");
                        })
                        .catch((err) => showToast(`Steer failed: ${String(err)}`))
                    }
                    onDelegateSubagent={(payload) =>
                      void api
                        .delegateRun(rid(), {
                          role: payload.role,
                          prompt: payload.prompt,
                          provider: payload.provider,
                          model: payload.model,
                          use_worktree: payload.useWorktree,
                        })
                        .then(() => ensureRunDetail(rid()))
                        .catch((err) => showError(err.message))
                    }
                    onRewind={(opId) =>
                      api
                        .rewindRun(rid(), opId ?? "")
                        .then(async () => {
                          await ensureRunDetail(rid(), true);
                          showToast(
                            opId
                              ? `Rewound worktree to checkpoint ${opId.slice(0, 8)}`
                              : "Rewound working tree back to HEAD",
                          );
                        })
                        .catch((err) =>
                          showError(err instanceof Error ? err.message : "Rewind failed"),
                        )
                    }
                    onResumeRun={(prov, mod) =>
                      void api
                        .resumeRun(rid(), prov ?? "", mod ?? "")
                        .then(() => ensureRunDetail(rid()))
                        .catch((err) => showError(err.message))
                    }
                    onRefreshDetail={() => void ensureRunDetail(rid(), true)}
                    onSyncRun={() =>
                      api
                        .syncRun(rid())
                        .then(async (res) => {
                          if (res.changed) {
                            await Promise.all([ensureRunDetail(rid(), true), refreshRunsAndUsage()]);
                            showToast(res.detail || `Synced from ${res.source}`);
                          } else {
                            showToast(`${res.source || "Thread"} is up to date`);
                          }
                        })
                        .catch((err) => showError(err instanceof Error ? err.message : "Sync failed"))
                    }
                    onSnoozeRun={() => {
                      const rec = runsById().get(rid());
                      const title =
                        (rec?.title || "").trim() || cleanPromptText(rec?.prompt || "", "Thread");
                      const st = liveStatusById()[rid()] ?? rec?.status ?? "";
                      setQuickSnoozeTarget({
                        runId: rid(),
                        title,
                        isRateLimited: st === "rate_limited",
                      });
                    }}
                    onSettleRun={(payload) => settleRunAction(rid(), col().id, ws(), payload)}
                    onUpdateMeta={(patch) => updateRunMetaAction(rid(), patch)}
                    renameTrigger={renamePaneReq().runId === rid() ? renamePaneReq().seq : 0}
                    onForkRun={(stepId) => void forkRunAction(rid(), stepId ?? "", ws())}
                    onEditRewind={(payload) => {
                      void api
                        .rewindBranchRun(rid(), {
                          step_id: payload.stepId,
                          prev_step_id: payload.prevStepId,
                          prompt: payload.prompt,
                          rewind_code: payload.rewindCode,
                          op_id: payload.opId,
                          provider: payload.provider,
                          model: payload.model,
                          workspace: ws(),
                        })
                        .then((detail) => {
                          setDetailsMap((prev) => ({ ...prev, [detail.run.id]: detail }));
                          setRuns((prev) => [detail.run, ...prev.filter((r) => r.id !== detail.run.id)]);
                          const newColId = makeColId();
                          setColumnsByWs((prev) => {
                            const list = [...(prev[ws()] ?? [])];
                            const idx = list.findIndex((c) => c.id === col().id);
                            const ins = idx >= 0 ? idx + 1 : list.length;
                            list.splice(ins, 0, {
                              id: newColId,
                              runIds: [detail.run.id],
                              activePane: 0,
                              width: appearance().defaultChatWidth,
                            });
                            return { ...prev, [ws()]: list };
                          });
                          setZenFocusMode(false);
                          focusColumn(newColId, ws());
                          showToast(
                            payload.rewindCode
                              ? "↺ Rewound code & branched thread"
                              : "Branched edited turn into new thread",
                          );
                        })
                        .catch((err) => showError(err instanceof Error ? err.message : "Rewind branch failed"));
                    }}
                    onCompactRun={(focus) => void compactRunAction(rid(), focus)}
                    onAutoHandoff={() => {
                      void api
                        .compactRun(rid())
                        .then((res) => {
                          const srcTitle = detailsMap()[rid()]?.run.title || "Previous thread";
                          const handoffPrompt = `Continuing from "${srcTitle}" (fresh context window).\n\nSummary of prior progress:\n${res.summary || "See prior thread."}\n\nNext step: `;
                          spawnDraftColumn("quick", ws(), handoffPrompt);
                          showToast("Opened fresh thread with compacted handoff summary");
                        })
                        .catch((err) => showError(err instanceof Error ? err.message : "Auto-handoff failed"));
                    }}
                    onCopyRun={() => void copyRunAction(rid())}
                    onExportRun={() => void exportRunAction(rid())}
                    mentionThreads={mentionThreads()}
                    threadBudgetMicros={threadBudgetMicros()}
                    onHandoffRun={(connId) => void handoffRunAction(rid(), connId, ws())}
                    onQueueMessage={(item) => enqueueMessage(rid(), item)}
                    onRemoveQueued={(idx) => removeQueuedMessage(rid(), idx)}
                    onReorderQueued={(from, to) => reorderQueuedMessage(rid(), from, to)}
                    onSendQueuedNow={(idx) => sendQueuedMessageNow(rid(), idx)}
                    onBuiltinCommand={(cmd, arg) => executeSlashCommand(cmd, arg, rid(), ws())}
                    onClosePane={() => {
                      setZenFocusMode(false);
                      if (isBoardCompanion()) {
                        closeBoardCompanion(false);
                      } else if (isBoardPeek()) {
                        closeBoardPeek(false);
                      } else {
                        closePane(col().id, rid(), ws());
                      }
                    }}
                    onCancel={() =>
                      void api
                        .cancelRun(rid())
                        .then(async () => {
                          await Promise.all([ensureRunDetail(rid()), refreshRunsAndUsage()]);
                        })
                        .catch((err) => showError(err.message))
                    }
                    onApprove={(stepId, note) =>
                      void api
                        .approveStep(rid(), stepId, note)
                        .then(() => ensureRunDetail(rid()))
                        .catch((err) => showError(err.message))
                    }
                    onReject={(stepId, note) =>
                      void api
                        .rejectStep(rid(), stepId, note)
                        .then(() => ensureRunDetail(rid()))
                        .catch((err) => showError(err.message))
                    }
                    onRetry={(stepId, note) => retryRunStepAction(rid(), stepId, note)}
                    onSteer={async (note, prov, model, eff, mode) => {
                      clearRunUnreadDivider(rid());
                      rememberWsModelPref(ws(), {
                        provider: prov,
                        model,
                        effort: eff ?? "",
                        mode: mode ?? "",
                      });
                      const enqueueOffline = () => {
                        setOfflineSteerQueue((q) => [
                          ...q,
                          {
                            machineId: activeRemote()?.id ?? "local",
                            runId: rid(),
                            note,
                            prov,
                            model,
                            effort: eff ?? "",
                            mode: mode ?? "",
                          },
                        ]);
                        showToast("Server offline — message queued and will auto-send on reconnect");
                      };
                      if (!connected()) {
                        enqueueOffline();
                        return;
                      }
                      try {
                        await api.steerRun(rid(), note, prov, model, eff ?? "", mode ?? "");
                        void ensureRunDetail(rid());
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : String(err);
                        if (/failed to fetch|networkerror|load failed|fetch/i.test(msg)) {
                          enqueueOffline();
                          return;
                        }
                        showError(msg);
                        throw err;
                      }
                    }}
                  />
                )}
              </Show>
                );
              })()}
            </Show>
            </Show>
            </Show>
            </Show>
            </Show>
            </Show>
            </Show>
            </Show>
            </Show>
                    </PaneErrorBoundary>
                  </div>
                );
              }}
            </For>
          </div>
        </div>
      </>
    );
  };

  const hasAnySnoozedRun = createMemo(() =>
    runs().some((r) => Boolean(r.snoozed_until && r.snoozed_until > 0 && !isRunSettled(r))),
  );

  const snoozedCount = createMemo(() => {
    if (!hasAnySnoozedRun()) return 0;
    const now = nowMs();
    return runs().filter(
      (r) => Boolean(r.snoozed_until && r.snoozed_until > now && !isRunSettled(r)),
    ).length;
  });

  const handleSelectNavItem = (item: NavItem) => {
    if (!effectiveNavPinned()) dismissUnpinnedInbox(320);
    setOverviewMode(false);
    if (item.colId) {
      const ws = item.workspace;
      const col = (columnsByWs()[ws] ?? []).find((c) => c.id === item.colId);
      if (col) {
        const paneIdx = col.runIds.indexOf(item.paneId);
        if (paneIdx >= 0 && paneIdx !== col.activePane) {
          setColumnsByWs((prev) => ({
            ...prev,
            [ws]: (prev[ws] ?? []).map((c) =>
              c.id === col.id ? { ...c, activePane: paneIdx } : c,
            ),
          }));
        }
        selectOverviewColumn(ws, col.id);
        return;
      }
    }
    if (item.run) {
      if (item.run.thread_kind === "subagent") openSubagentRunFromSidebar(item.run);
      else jumpToRun(item.run);
    } else {
      goToWorkspace(item.workspace);
    }
  };

  const openNavItemContextMenu = (e: MouseEvent, item: NavItem) => {
    const items: Array<{
      label: string;
      hint?: string;
      danger?: boolean;
      sep?: boolean;
      onSelect: () => void;
    }> = [
      {
        label: item.onStrip ? "Focus pane" : "Open thread",
        onSelect: () => handleSelectNavItem(item),
      },
    ];
    if (item.run) {
      const r = item.run;
      const settled = isRunSettled(r);
      items.push(
        {
          label: "Rename thread…",
          hint: formatChord(keybinds().renameThread),
          onSelect: () => {
            if (startNavRenameRunFn) {
              startNavRenameRunFn(r.id, item.title);
            } else {
              handleSelectNavItem(item);
              triggerPaneRename(r.id);
            }
          },
        },
        {
          label: "Regenerate title",
          onSelect: () => {
            void api
              .regenerateTitle(r.id)
              .then((res) => {
                if (res.ok && res.title) {
                  setRuns((prev) =>
                    prev.map((x) => (x.id === r.id ? { ...x, title: res.title! } : x)),
                  );
                  void refreshRunsAndUsage();
                  showToast(`Title updated: "${res.title}"`);
                } else {
                  showToast("Title is already up to date");
                }
              })
              .catch((err) =>
                showError(err instanceof Error ? err.message : "Failed regenerating title"),
              );
          },
        },
      );
      if (!settled) {
        items.push(
          {
            label: "Mark Done",
            hint: formatChord(keybinds().settleFocused),
            sep: true,
            onSelect: () => {
              const ws = r.workspace || activeWorkspace();
              const col = (columnsByWs()[ws] ?? []).find((c) => c.runIds.includes(r.id));
              void settleRunAction(r.id, col?.id ?? "", ws, {
                note: "",
                cleanupWorktree: Boolean(r.worktree_path),
                commitMessage: "",
              }).catch((err) => showError(err instanceof Error ? err.message : "Mark Done failed"));
            },
          },
          {
            label: "Snooze…",
            hint: formatChord(keybinds().snoozeFocused),
            onSelect: () => {
              const st = liveStatusById()[r.id] || r.status;
              setQuickSnoozeTarget({
                runId: r.id,
                title: r.title || cleanPromptText(r.prompt || "", "Thread"),
                isRateLimited: st === "rate_limited",
              });
            },
          },
        );
      }
      items.push(
        {
          label: "Fork thread beside",
          sep: true,
          onSelect: () => void forkRunAction(r.id, "", item.workspace),
        },
        {
          label: isRunMuted(r.id) ? "Unmute notifications" : "Mute notifications",
          onSelect: () => toggleMuteRun(r.id),
        },
        {
          label: "Copy thread transcript",
          sep: true,
          onSelect: () => void copyRunAction(r.id),
        },
        {
          label: "Copy thread link",
          onSelect: () => void copyRunLinkAction(r.id),
        },
        {
          label: "Copy thread ID",
          onSelect: () => {
            void copyTextToClipboard(r.id).then((ok) => {
              if (ok) showToast(`Copied ${r.id}`);
            });
          },
        },
      );
    }
    if (item.colId) {
      const cid = item.colId;
      items.push({
        label: "Close pane from strip",
        hint: formatChord(keybinds().closePane),
        danger: true,
        sep: true,
        onSelect: () => closePane(cid, item.paneId, item.workspace),
      });
    }
    openContextMenu(e, item.title.slice(0, 42), items);
  };

  const handleStripEdgeTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1 || overviewMode()) return;
    const t = e.touches[0];
    const vw = typeof window !== "undefined" ? window.innerWidth : 0;
    if (vw > 0 && t.clientX >= vw - 28) {
      edgeTouchStart = { x: t.clientX, y: t.clientY };
    } else {
      edgeTouchStart = null;
    }
  };

  const handleStripEdgeTouchMove = (e: TouchEvent) => {
    if (!edgeTouchStart || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - edgeTouchStart.x;
    const dy = t.clientY - edgeTouchStart.y;
    if (!edgeSpawnOpen()) {
      if (dx < -40 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        setEdgeSpawnOpen(true);
        setEdgeSpawnIdx(0);
      }
    } else {
      const step = Math.round(dy / 44);
      const next = Math.max(0, Math.min(EDGE_SPAWN_OPTIONS.length - 1, step));
      setEdgeSpawnIdx(next);
    }
  };

  const handleStripEdgeTouchEnd = () => {
    const wasOpen = edgeSpawnOpen();
    const chosen = EDGE_SPAWN_OPTIONS[edgeSpawnIdx()]?.id ?? "chat";
    edgeTouchStart = null;
    setEdgeSpawnOpen(false);
    setEdgeSpawnIdx(0);
    if (!wasOpen) return;
    const ws = activeWorkspace();
    if (chosen === "chat") spawnDraftColumn("quick", ws);
    else if (chosen === "side") spawnSideChatForRun();
    else if (chosen === "term") void spawnTerminalColumn(ws);
    else if (chosen === "files") spawnFilesColumn(ws);
    else if (chosen === "diff") spawnDiffColumn(ws);
  };

  const appCtx: AppContextValue = {
    workspaces, visibleWorkspaces, workspaceDirs, setWorkspaceDirs, activeWorkspace,
    runs, setRuns, runsById, mentionThreads, workflows, setWorkflows, validWorkflows,
    providers, setProviders, pickerProviders, defaultProvider, setDefaultProvider,
    defaultModeSetting, defaultEffortSetting, keybinds, appearance, notifyEnabled, soundEnabled,
    activeWsOpenRunIds, activeRemoteId: () => activeRemote()?.id ?? null,
    focusedCol, focusedColId, recentRunIds,
    liveStatusById, zenFocusMode, setZenFocusMode, overviewMode, setOverviewMode,
    setDrafts, draftProjMenuId, setDraftProjMenuId, editingCwdDraft, setEditingCwdDraft,
    draftAttachPulse, setDraftAttachPulse, draftVoiceInterim, setDraftVoiceInterim, comparePresets,
    modalOpen, setModalOpen, modalMode, setModalMode, quickSnoozeTarget, setQuickSnoozeTarget,
    projectCreatorOpen, setProjectCreatorOpen,
    projectCreatorTab, setProjectCreatorTab,
    projectCreatorSelectMode: () => Boolean(projectCreatorOpts()?.onSelectWorkspace),
    projectCreatorInitialQuery: () => projectCreatorOpts()?.initialQuery ?? "",
    closeProjectCreator, handleProjectCreatorOpenProject, handleProjectCreatorSwitchWorkspace,
    importModalOpen, setImportModalOpen,
    importModalSource, importModalCategory,
    connectModalOpen, setConnectModalOpen,
    settingsOpen, setSettingsOpen, settingsTab, setSettingsTab,
    settingsFocusWorkspace, setSettingsFocusWorkspace, openWorkspaceSettings, openWorkspaceContextMenu,
    broadcastOpen, setBroadcastOpen, lightboxImage, setLightboxImage,
    usageDashOpen, setUsageDashOpen, prInboxOpen, setPrInboxOpen,
    issuesOpen, setIssuesOpen, themeEditorOpen, setThemeEditorOpen,
    guestShareTarget, setGuestShareTarget, welcomeOpen, setWelcomeOpen,
    reconnectVisible: () => initialBootDone() && (!connected() || activeMachineOfflineSteerCount() > 0),
    reconnectQueuedCount: activeMachineOfflineSteerCount,
    serverUpdated,
    retryReconnect: () => {
      if (!connected()) setStreamEpoch((n) => n + 1);
      else {
        offlineRetryAttempts = 0;
        clearOfflineRetryTimer();
        void flushOfflineSteerQueue();
      }
    },
    ctxMenu, setCtxMenu, pointerDrag, toastState, setToastState,
    errorNotices, dismissError, clearErrors,
    workspaceDirOf, rememberWsModelPref, executeSlashCommand,
    jumpToRun, focusRunById, jumpToNextFlowThread, goHome, homeFeedScope, toggleHomeFeedScope, homeViewMode, toggleHomeViewMode, goToWorkspace,
    switchWorkspacePalette: (ws) => {
      ensureWorkspaceRegistered(ws);
      setActiveWorkspace(ws);
      setOverviewMode(false);
      setZenFocusMode(false);
    },
    toggleCollapseColumn, spawnRaceDraft, reopenLastClosed,
    jumpToNextAttention, approveFocusedGate, navigateHistory, toggleMuteRun,
    resetColumnWidth: (colId, ws) => setColumnCustomWidth(colId, undefined, ws),
    closeOtherColumnsInWorkspace, cycleColumnWidth, closePane,
    spawnDraftColumn: (wf, ws, prefill, cwdOverride) =>
      spawnDraftColumn(wf ?? "quick", ws, prefill, undefined, cwdOverride),
    spawnSideChatForRun, spawnTerminalColumn, toggleFocusedThreadTerminal, spawnFilesColumn, spawnDiffColumn, spawnPrColumn,
    spawnPreviewColumn, spawnDeviceColumn, spawnImageColumn, retargetDraftWorkspace, launchDraftInPlace,
    startDesktopPointerDrag, toggleVtabsPinned,
    toggleActiveFilter: () => {
      const next = toggleActiveScopeFn?.();
      if (next) showToast(next === "active" ? "Showing active threads only" : "Showing all threads");
    },
    toggleThreadInfoForRun, settleAllAction, maybeAutoSettleOnMerge, snoozeFocusedThread, renameFocusedThread,
    refreshRunsAndUsage, refreshBudgetStatus, refreshLinkedRemotes, switchActiveMachine,
    openProjectCreator: (tab, opts) => {
      openProjectCreator(tab, opts);
    },
    openImportModal, handleImportProjects, handleThreadsImported, openRunByExternalRef,
    handleImportAndOpen, openRunStackedBelow, updateAppearance,
    toggleNotify: (enabled) => {
      setNotifyEnabled(enabled);
      localStorage.setItem("duet.notify", enabled ? "1" : "0");
      if (enabled && typeof Notification !== "undefined" && Notification.permission === "default") {
        void Notification.requestPermission();
      }
    },
    createAndSwitchWorkspace, renameWorkspace, removeWorkspace, moveWorkspaceOrder,
    updateKeybind, applyKeybinds, resetKeybinds, launchWorkspacePreset, applyWidthToOpenChats, applyWidthToOpenTools,
    applySettingsChanged: (s) => {
      setDefaultEffortSetting(s.default_effort || "");
      setDefaultModeSetting(s.default_mode || "default");
      setSoundEnabled(s.sound_enabled !== false);
      if (typeof s.notify_enabled === "boolean") {
        setNotifyEnabled(s.notify_enabled);
        try {
          localStorage.setItem("duet.notify", s.notify_enabled ? "1" : "0");
        } catch {}
      }
      setAutoMinimizeSides(Boolean(s.auto_minimize_sides));
      setAutoAuditConductor(Boolean(s.auto_audit_conductor));
      setHiddenProviders(parseHiddenProviders(s.hidden_providers));
      if (s.workspace_presets_json) {
        try {
          const p = JSON.parse(s.workspace_presets_json);
          if (p && typeof p === "object") setWorkspacePresets(p as Record<string, WorkspacePreset>);
        } catch {}
      }
      void api
        .connectionsList()
        .then((res) =>
          setRemoteConnections(res.connections.filter((c) => c.kind === "remote" && c.enabled)),
        )
        .catch(() => {});
    },
    getBroadcastTargets, dispatchBroadcast, showToast, showError,
  };

  return (
    <AppContext value={appCtx}>
    <div
      class={`compositor-shell ${overviewMode() ? "in-overview" : ""} ${ctrlPeek() ? "ctrl-peek" : ""} ${altPeek() ? "alt-peek" : ""}`}
    >
      {/* Main Workspace Canvas */}
      <main
        class={`strip-stage ${effectiveNavPinned() ? "nav-pinned" : ""} ${urgentAttentionCount() > 0 ? "has-float-badge" : ""}`}
        onMouseDown={(e) => {
          if (ctxMenu()) setCtxMenu(null);
          const inNav =
            e.target instanceof Element &&
            Boolean(e.target.closest(".nav-surface, .nav-edge-trigger"));
          if (!inNav && inboxVisible() && !effectiveNavPinned()) dismissUnpinnedInbox(280);
          if (draftProjMenuId()) setDraftProjMenuId(null);
        }}
      >
        {/* Minimal floating corner trigger when Navigator is hidden (mouse & mobile access) */}
        <Show when={!effectiveNavPinned() && !overviewMode() && !settledDrawerOpen() && !vtabsHoverPeek() && !altPeek() && !ctrlPeek()}>
          <div class="nav-float-trigger">
            <button
              type="button"
              class="nav-float-btn"
              title={
                navScopeState() === "all"
                  ? "Open Navigator (Ctrl+B · hover left edge · hold Alt/Ctrl)"
                  : `Open Navigator · Filter: ${navScopeState()} threads only (Alt+A)`
              }
              aria-label="Open Navigator"
              onClick={() => {
                if (isMobileViewport()) {
                  setSettledDrawerOpen(true);
                } else {
                  toggleVtabsPinned();
                }
              }}
            >
              <IconMenu size={13} />
              <Show when={urgentAttentionCount() > 0}>
                <span class="nav-float-badge">{urgentAttentionCount()}</span>
              </Show>
              <Show when={navScopeState() !== "all"}>
                <span class="nav-float-filter-dot" aria-hidden="true" />
              </Show>
            </button>
            <button
              type="button"
              class="nav-float-btn"
              title="Spatial Overview (Alt+O)"
              aria-label="Open Spatial Overview"
              onClick={() => {
                setZenFocusMode(false);
                setOverviewMode(true);
              }}
            >
              <IconGrid size={13} />
            </button>
          </div>
        </Show>

        {/* Single Morphing Workspace Navigator: Hidden (Alt/Ctrl/Hover Peek) | Pinned Sidebar | Expanded Searchable Overview */}
        <WorkspaceNavigator
          pinned={effectiveNavPinned()}
          transientOpen={settledDrawerOpen() && !effectiveNavPinned()}
          hoverPeek={vtabsHoverPeek() && !settledDrawerOpen() && !effectiveNavPinned()}
          overview={overviewMode()}
          overviewClosing={overviewClosing()}
          homeFeedScope={homeFeedScope()}
          onToggleHomeFeedScope={toggleHomeFeedScope}
          homeViewMode={homeViewMode()}
          onToggleHomeViewMode={toggleHomeViewMode}
          interfaceMode={appearance().interfaceMode ?? "focused"}
          altPeek={altPeek()}
          ctrlPeek={ctrlPeek()}
          connected={connected()}
          serverUpdated={serverUpdated()}
          activeWorkspace={activeWorkspace()}
          workspaces={visibleWorkspaces()}
          workspaceDirs={workspaceDirs()}
          columnsByWs={columnsByWs()}
          focusedColId={focusedColId()}
          runs={runs()}
          sideMeta={sideMeta()}
          liveStatusById={liveStatusById()}
          liveActivityById={liveActivityById()}
          unreadRunIds={unreadRunIdSet()}
          terminalsMap={terminalsMap()}
          filesPanesMap={filesPanesMap()}
          diffPanesMap={diffPanesMap()}
          prPanesMap={prPanesMap()}
          previewPanesMap={previewPanesMap()}
          imagePanesMap={imagePanesMap()}
          waitingCount={urgentAttentionCount()}
          runningCount={globalStatusCounts().running}
          settledCount={globalStatusCounts().settled}
          snoozedCount={snoozedCount()}
          machineLabel={
            activeRemote()
              ? activeRemote()!.name
              : linkedRemotes().length > 0
                ? "Local"
                : undefined
          }
          onOpenMachineMenu={() => setConnectModalOpen(true)}
          keepAwakeActive={keepAwakeActive()}
          livePorts={livePorts()}
          onOpenPreviewUrl={(url) => {
            setZenFocusMode(false);
            spawnPreviewColumn(activeWorkspace(), url);
          }}
          onDropFolder={(pathOrName, isAbsolutePath) => {
            if (isAbsolutePath) {
              const base = pathOrName.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "project";
              createAndSwitchWorkspace(base, pathOrName);
              showToast(`Opened workspace /${base}`);
            } else {
              openProjectCreator("open", { initialQuery: pathOrName });
            }
          }}
          onHoverEnter={openVtabsHoverPeek}
          onHoverLeave={scheduleCloseVtabsHoverPeek}
          onTogglePin={() => toggleVtabsPinned()}
          onCloseTransient={() => dismissUnpinnedInbox(300)}
          onToggleOverview={() => {
            setZenFocusMode(false);
            setOverviewMode((v) => !v);
          }}
          onCloseOverview={() => setOverviewMode(false)}
          onOpenPalette={() => {
            setModalMode("palette");
            setModalOpen(true);
          }}
          onOpenSettings={() => {
            if (!settingsOpen()) setSettingsTab("general");
            setSettingsOpen((v) => !v);
          }}
          onJumpAttention={() => {
            if (!effectiveNavPinned()) dismissUnpinnedInbox(300);
            jumpToNextAttention();
          }}
          onSelectWorkspace={(ws) => {
            if (!effectiveNavPinned()) dismissUnpinnedInbox(300);
            setOverviewMode(false);
            goToWorkspace(ws);
          }}
          onSelectItem={(item) => handleSelectNavItem(item)}
          onPrefetchRun={(rid) => {
            if (!detailsMap()[rid]) void ensureRunDetail(rid, false);
          }}
          onNewChatInWorkspace={(ws) => {
            if (!effectiveNavPinned()) dismissUnpinnedInbox(300);
            setOverviewMode(false);
            spawnDraftColumn("quick", ws);
          }}
          onNewWorkspace={() => {
            openProjectCreator("open");
          }}
          onSettleRun={(id) => {
            const r = runsById().get(id);
            const ws = r?.workspace || activeWorkspace();
            const col = (columnsByWs()[ws] ?? []).find((c) => c.runIds.includes(id));
            void settleRunAction(id, col?.id ?? "", ws, {
              note: "",
              cleanupWorktree: Boolean(r?.worktree_path),
              commitMessage: "",
            }).catch((err) => showError(err instanceof Error ? err.message : "Mark Done failed"));
          }}
          onSnoozeRun={(r) => {
            const st = liveStatusById()[r.id] || r.status;
            setQuickSnoozeTarget({
              runId: r.id,
              title: r.title || cleanPromptText(r.prompt || "", "Thread"),
              isRateLimited: st === "rate_limited",
            });
          }}
          onWakeSnoozedRun={(rid) => {
            void api.wakeRun(rid).then(() => refreshRunsAndUsage());
          }}
          onReopenRun={(r) => {
            void api.unarchiveRun(r.id).then(() => {
              void refreshRunsAndUsage();
              jumpToRun(r);
            });
          }}
          onClosePane={(colId, paneId, ws) => {
            if (paneId.startsWith("term-")) {
              const evt = new CustomEvent("duet:request-close-terminal", {
                detail: { termId: paneId },
                cancelable: true,
              });
              if (!window.dispatchEvent(evt)) return;
            } else if (paneId.startsWith("files-")) {
              const evt = new CustomEvent("duet:request-close-files", {
                detail: { paneId },
                cancelable: true,
              });
              if (!window.dispatchEvent(evt)) return;
            }
            closePane(colId, paneId, ws);
          }}
          onSweepWorkspace={(ws) => void settleAllAction(ws)}
          onRenameWorkspace={(ws, nextName) => renameWorkspace(ws, nextName)}
          onRenameRun={(runId, nextTitle) => {
            updateRunMetaAction(runId, { title: nextTitle });
            showToast(`Renamed thread to "${nextTitle}"`);
          }}
          onMoveWorkspaceOrder={(ws, delta) => moveWorkspaceOrder(ws, delta)}
          onRegisterStartRenameWs={(fn) => {
            startNavRenameWsFn = fn;
          }}
          onRegisterStartRenameRun={(fn) => {
            startNavRenameRunFn = fn;
          }}
          onWorkspaceContextMenu={(e, ws) => openWorkspaceContextMenu(e, ws)}
          onItemContextMenu={(e, item) => openNavItemContextMenu(e, item)}
          onStartItemDrag={(e, item, source) =>
            startDesktopPointerDrag(e, {
              kind: "ov-col",
              colId: item.colId || "",
              runId: item.run?.id,
              fromWs: item.workspace,
              label: item.title,
              source,
            })
          }
          onStartWorkspaceDrag={(e, ws, source) =>
            startDesktopPointerDrag(e, { kind: "ov-ws", fromWs: ws, source })
          }
          dropTargetWs={dropTargetWs()}
          dropTargetCol={dropTargetCol()}
          draggingWs={draggingWs()}
          dropWsTarget={dropWsTarget()}
          onBindScrollContainer={(kind, el) => {
            if (kind === "overview") ovContainerRef = el;
            else sidebarScrollRef = el;
          }}
          keybinds={keybinds()}
          onOpenPrs={() => setPrInboxOpen(true)}
          onOpenDiff={() => spawnDiffColumn()}
          onOpenIssues={() => setIssuesOpen(true)}
          onOpenUsage={() => setUsageDashOpen(true)}
          onOpenDevices={() => spawnDeviceColumn()}
          onOpenConnect={() => setConnectModalOpen(true)}
          onOpenShortcuts={() => {
            setSettingsTab("keys");
            setSettingsOpen(true);
          }}
          onDeleteRun={(runId) => {
            void api
              .deleteRun(runId)
              .then(() => {
                void refreshRunsAndUsage();
                showToast("Permanently deleted thread");
              })
              .catch((err) => showError(err instanceof Error ? err.message : "Failed to delete thread"));
          }}
          onRegisterJumpIndex={(fn) => {
            sidebarJumpFn = fn;
          }}
          onRegisterToggleActiveScope={(fn) => {
            toggleActiveScopeFn = fn;
          }}
          onScopeNotify={(scope) => {
            showToast(scope === "active" ? "Showing active threads only (Alt+A)" : "Showing all threads");
          }}
          onScopeChange={(scope) => setNavScopeState(scope)}
        />

        {/* Right-edge touch pull-to-spawn HUD (mobile web / touchscreens) */}
        <Show when={edgeSpawnOpen()}>
          <div class="edge-spawn-hud" aria-live="polite">
            <For each={EDGE_SPAWN_OPTIONS}>
              {(opt, idx) => (
                <div class={`edge-spawn-item ${edgeSpawnIdx() === idx() ? "active" : ""}`}>
                  <span>{opt.label}</span>
                </div>
              )}
            </For>
          </div>
        </Show>

        <div
          class={`strip-main-view ${overviewMode() ? "overview-behind" : ""} ${overviewAnim() ? "overview-anim" : ""} ${overviewSettled() ? "overview-settled" : ""}`}
        >
          {/* Single-Thread Zen Focus Mode (Alt+F) expands the mounted focused column in-place without remounting */}
          <div
            class={`ws-strip-shell ${zenFocusMode() && focusedCol() ? "zen-active" : ""}`}
            ref={(el) => (stripShellRef = el)}
            onTouchStart={handleStripEdgeTouchStart}
            onTouchMove={handleStripEdgeTouchMove}
            onTouchEnd={handleStripEdgeTouchEnd}
            onTouchCancel={handleStripEdgeTouchEnd}
          >
            <Show when={activeRaceGroup()}>
              {(race) => {
                const entries = () => raceScorecards()[race().gid] ?? [];
                return (
                  <div class="race-scorecard-bar" role="region" aria-label="Multi-Model Race Scorecard">
                    <div class="race-scorecard-head">
                      <span class="race-scorecard-title">Race Arena</span>
                      <div class="race-scorecard-entries">
                        <For each={race().ids} keyed={(id) => id}>
                          {(rid) => {
                            const entry = () => entries().find((e) => e.run_id === rid());
                            const det = () => getRunDetail(rid());
                            const rec = () => det()?.run ?? runsById().get(rid());
                            const prov = () => entry()?.provider || det()?.steps[0]?.provider || "agent";
                            const mod = () => entry()?.model || det()?.steps[0]?.model || "";
                            const st = () => rec()?.status || entry()?.status || "running";
                            const adopting = () => raceAdoptingId() === rid();
                            return (
                              <div class={`race-entry-chip ${st() === "completed" ? "done" : st() === "failed" ? "err" : ""}`}>
                                <button
                                  type="button"
                                  class="race-entry-focus"
                                  title="Focus this contender column"
                                  onClick={() => {
                                    const col = activeColumns().find((c) => c.runIds.includes(rid()));
                                    if (col) focusColumn(col.id, activeWorkspace());
                                  }}
                                >
                                  <span class={`race-dot ${st()}`} />
                                  <span class="race-entry-name">{mod() || prov()}</span>
                                  <Show when={entry() && (entry()!.additions > 0 || entry()!.deletions > 0)}>
                                    <span class="race-diff-stat">
                                      <span class="add">+{entry()!.additions}</span>{" "}
                                      <span class="del">-{entry()!.deletions}</span>
                                    </span>
                                  </Show>
                                  <Show when={entry()?.verify_ran}>
                                    <span class={`race-verify-badge ${entry()!.verify_ok ? "pass" : "fail"}`}>
                                      {entry()!.verify_ok ? "✓ verified" : "✗ fail"}
                                    </span>
                                  </Show>
                                </button>
                                <button
                                  type="button"
                                  class="race-adopt-btn"
                                  disabled={Boolean(raceAdoptingId())}
                                  title={
                                    rec()?.worktree_path
                                      ? "Apply winning worktree changes to workspace & clean up losers"
                                      : "Keep this winner and archive losing contenders"
                                  }
                                  onClick={() => void keepCompareWinner(rid(), activeWorkspace())}
                                >
                                  {adopting() ? "Adopting…" : "Adopt"}
                                </button>
                              </div>
                            );
                          }}
                        </For>
                      </div>
                      <div class="race-scorecard-actions">
                        <button
                          type="button"
                          class="mini-btn"
                          disabled={raceScoreLoading()}
                          title="Run project verification tests in every contender's worktree"
                          onClick={() => void refreshRaceScorecard(race().gid, true)}
                        >
                          {raceScoreLoading() ? "Verifying…" : "↻ Verify All"}
                        </button>
                        <button
                          type="button"
                          class="mini-btn"
                          disabled={raceScoreLoading()}
                          title="Refresh diffstats and status"
                          onClick={() => void refreshRaceScorecard(race().gid, false)}
                        >
                          Stats
                        </button>
                        <button
                          type="button"
                          class="mini-btn"
                          title="Dismiss race scorecard bar"
                          onClick={() => {
                            const gid = race().gid;
                            setCompareGroups((prev) => {
                              const next = { ...prev };
                              delete next[gid];
                              return next;
                            });
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }}
            </Show>
            <div class="ws-strip-stage">
            <Show when={isHomeWorkspace(activeWorkspace()) && homeViewMode() === "board"}>
              <HomeKanbanBoard
                runs={runs()}
                drafts={drafts()}
                columnsByWs={boardDraftColumnsByWs()}
                workspaces={visibleWorkspaces()}
                unreadRunIds={unreadRunIdSet()}
                liveStatusById={liveStatusById()}
                liveActivityById={liveActivityById()}
                detailsMap={detailsMap()}
                attachedCompanionsByParent={boardAttachedCompanions()}
                nowMs={nowMs()}
                selectedCardId={boardSelectedCardId()}
                onSelectCard={(id) => setBoardSelectedCardId(id)}
                onRegisterNav={(fn) => {
                  boardNavFn = fn;
                }}
                peekTarget={boardPeekTarget()}
                peekCompanion={boardPeekCompanion()}
                peekFocusSlot={boardPeekFocusSlot()}
                onOpenPeek={openBoardPeek}
                onClosePeek={() => closeBoardPeek(true)}
                onOpenCompanion={openBoardCompanion}
                onFocusPeekSlot={focusBoardPeekSlot}
                onCloseCompanion={(destroy) => closeBoardCompanion(Boolean(destroy))}
                onDetachCompanion={detachBoardCompanion}
                onSpawnCompanion={(kind) => void spawnBoardCompanion(kind)}
                onPreloadTerminal={() => {
                  preloadTerminalPaneAndXterm();
                  const ctx = resolveBoardContextForParent();
                  prewarmTerminalForDir(ctx.cwd || workspaceDirOf(ctx.ws), "board-companion");
                }}
                onCardContextMenu={openBoardCardContextMenu}
                onWorkspaceContextMenu={(e, ws) => openWorkspaceContextMenu(e, ws)}
                onOpenWorkspaceSettings={(ws) => openWorkspaceSettings(ws)}
                onJumpToWorkspace={(ws) => {
                  releaseBoardPeekFocus("drawer", false);
                  setBoardPeekTarget(null);
                  setBoardPeekCompanion(null);
                  if (ws === HOME_WS) {
                    setHomeViewModeValue("strip", false);
                  } else {
                    goToWorkspace(ws);
                  }
                }}
                workspaceFilter={boardWorkspaceFilter()}
                onWorkspaceFilterChange={(ws) => setBoardWorkspaceFilter(ws)}
                onSwitchToStrip={() => setHomeViewModeValue("strip", false)}
                onNewDraft={(ws, dir) => spawnBoardDraft(ws, dir)}
                onAddWorkspace={(onSelected) =>
                  openProjectCreator("open", { onSelectWorkspace: onSelected })
                }
                onLaunchDraft={(draftId) => launchBoardDraft(draftId)}
                onDiscardDraft={(draftId) => discardBoardDraft(draftId)}
                onRetargetDraft={(draftId, targetWs, dir) => retargetBoardDraft(draftId, targetWs, dir)}
                onMoveRunWorkspace={(runId, fromWs, targetWs) =>
                  moveRunToWorkspaceAction(runId, "", fromWs, targetWs)
                }
                onArchiveRun={(runId) => archiveBoardRun(runId)}
                onRestoreRun={(runId) => restoreBoardRun(runId)}
                onSnoozeRun={(run) => snoozeBoardRun(run)}
                onWakeRun={(runId) => wakeBoardRun(runId)}
                onApproveRun={(runId) => void approveRunGate(runId, false)}
                onOpenInWorkspaceStrip={(card) => openBoardCardInStrip(card)}
                renderRunPeek={(runId) => {
                  const rec = () => runsById().get(runId);
                  const runWs = () => (rec()?.workspace || HOME_WS).trim() || HOME_WS;
                  const syntheticCol = (): StripColumn => ({
                    id: "board-peek",
                    runIds: [runId],
                    activePane: 0,
                    width: "half",
                  });
                  return renderColumnInner(
                    syntheticCol,
                    runWs,
                    () => 0,
                    () => 1,
                    () => false,
                    () => true,
                  );
                }}
                renderCompanionPeek={(comp) => {
                  if (comp.kind === "term" && comp.id.startsWith("__term_pending__:")) {
                    return (
                      <article class="thread-pane terminal-pane focused">
                        <div class="t3-term-surface is-pane">
                          <header class="t3-term-bar">
                            <div class="t3-term-bar-left">
                              <span class="t3-term-brand-ico" aria-hidden="true">
                                <IconTerminal size={12} />
                              </span>
                              <span class="t3-term-tab-label" style="color:var(--text-muted);font-size:11px;">
                                Starting shell…
                              </span>
                            </div>
                            <div class="t3-term-bar-right">
                              <button
                                type="button"
                                class="t3-term-ico-btn"
                                title="Close terminal"
                                aria-label="Close terminal"
                                onClick={() => closeBoardCompanion(true)}
                              >
                                <IconClose size={12} />
                              </button>
                            </div>
                          </header>
                          <div class="term-host-wrap t3-term-body" />
                        </div>
                      </article>
                    );
                  }
                  if (comp.kind === "side_draft") {
                    return (
                      <Show when={drafts()[comp.id]}>
                        {(draft) => {
                          const draftWs = () =>
                            (draft().workspace || HOME_WS).trim() || HOME_WS;
                          return (
                            <DraftPane
                              draft={draft()}
                              rid={comp.id}
                              colId=""
                              colWidth="half"
                              ws={draftWs()}
                              isFocusedPane={boardPeekFocusSlot() === "companion"}
                              isZen={false}
                              isBoardPeek={true}
                              onLaunchDraft={() => launchBoardDraft(comp.id)}
                              onRetargetDraft={(targetWs, dir) => retargetBoardDraft(comp.id, targetWs, dir)}
                              onDiscardDraft={() => closeBoardCompanion(true)}
                            />
                          );
                        }}
                      </Show>
                    );
                  }
                  const parentRec = () => runsById().get(comp.parentId);
                  const compWs = () =>
                    (runsById().get(comp.id)?.workspace || parentRec()?.workspace || HOME_WS).trim() || HOME_WS;
                  const syntheticCol = (): StripColumn => ({
                    id: "board-peek-companion",
                    runIds: [comp.id],
                    activePane: 0,
                    width: "half",
                  });
                  return renderColumnInner(
                    syntheticCol,
                    compWs,
                    () => 0,
                    () => 1,
                    () => false,
                    () => true,
                  );
                }}
                renderDraftPeek={(draftId) => (
                  <Show when={drafts()[draftId]}>
                    {(draft) => {
                      const stripLoc = () => findDraftStripLoc(draftId);
                      const draftWs = () =>
                        (draft().workspace || stripLoc()?.ws || HOME_WS).trim() || HOME_WS;
                      return (
                        <DraftPane
                          draft={draft()}
                          rid={draftId}
                          colId={stripLoc()?.colId ?? ""}
                          colWidth="half"
                          ws={draftWs()}
                          isFocusedPane={true}
                          isZen={false}
                          isBoardPeek={true}
                          onLaunchDraft={() => launchBoardDraft(draftId)}
                          onRetargetDraft={(targetWs, dir) => retargetBoardDraft(draftId, targetWs, dir)}
                          onQueueAndClose={() => closeBoardPeek(true)}
                          onDiscardDraft={() => discardBoardDraft(draftId)}
                        />
                      );
                    }}
                  </Show>
                )}
              />
            </Show>
            <For each={warmWorkspaces()} keyed={(w) => w}>
              {(stripWs) => {
                const isWsActive = () =>
                  activeWorkspace() === stripWs() &&
                  !(isHomeWorkspace(stripWs()) && homeViewMode() === "board");
                const wsCols = () => columnsForWorkspace(stripWs());
                const wsFocusedId = () => {
                  const cols = wsCols();
                  const saved = focusedColByWs()[stripWs()];
                  if (saved && cols.some((c) => c.id === saved)) return saved;
                  return cols[cols.length - 1]?.id ?? "";
                };
                const isCenterSingle = () =>
                  wsCols().length === 1 &&
                  !wsCols()[0]?.collapsed &&
                  wsCols()[0]?.width !== "full" &&
                  appearance().centerFocused !== "never";
                return (
            <div
              class={`${isWsActive() ? "ws-strip" : "ws-strip-warm"} ${wsCols().length <= 1 ? "single-col" : ""} ${isCenterSingle() ? "center-single" : ""}`}
              data-ws-dir={wsEnterDir() || undefined}
              ref={(el) => {
                registerElRef(stripRefs, stripWs(), el);
                if (isWsActive()) requestAnimationFrame(() => syncStripInnerWidth());
              }}
              onScroll={(e) => {
                if (!isWsActive()) return;
                if (isSpringScrolling(e.currentTarget, "left") || performance.now() < ignoreStripScrollUntil) {
                  return;
                }
                scheduleStripHydrate();
                const stripEl = e.currentTarget;
                const ws = stripWs();
                if (stripScrollSettleTimer !== null) window.clearTimeout(stripScrollSettleTimer);
                stripScrollSettleTimer = window.setTimeout(() => {
                  stripScrollSettleTimer = null;
                  if (ws !== activeWorkspace() || overviewMode() || zenFocusMode()) return;
                  if (isSpringScrolling(stripEl, "left") || performance.now() < ignoreStripScrollUntil) return;
                  const cols = columnsForWorkspace(ws);
                  if (cols.length <= 1) return;
                  const sRect = stripEl.getBoundingClientRect();
                  if (sRect.width <= 0) return;
                  const centerX = sRect.left + sRect.width / 2;
                  let bestId = "";
                  let bestDist = Infinity;
                  for (const c of cols) {
                    const cel = colElementRefs.get(c.id);
                    if (!cel || !cel.isConnected) continue;
                    const r = cel.getBoundingClientRect();
                    const overlap = Math.min(r.right, sRect.right) - Math.max(r.left, sRect.left);
                    if (overlap < Math.min(80, r.width * 0.25)) continue;
                    const dist = Math.abs((r.left + r.right) / 2 - centerX);
                    if (dist < bestDist) {
                      bestDist = dist;
                      bestId = c.id;
                    }
                  }
                  if (!bestId) return;
                  const curId = focusedColByWs()[ws] ?? cols[cols.length - 1]?.id ?? "";
                  // If the currently focused column is still clearly visible on screen, keep focus
                  // constant and NEVER steal focus or glide to an adjacent column.
                  const curEl = curId ? colElementRefs.get(curId) : undefined;
                  if (curEl && curEl.isConnected) {
                    const cr = curEl.getBoundingClientRect();
                    const curOverlap = Math.min(cr.right, sRect.right) - Math.max(cr.left, sRect.left);
                    if (curOverlap >= Math.min(80, cr.width * 0.25)) {
                      return;
                    }
                  }
                  if (bestId !== curId) {
                    // Only track focus silently once the old column scrolled off-screen; never force-glide or hijack textarea focus.
                    focusColumn(bestId, ws, false, false, true);
                  }
                }, 140);
              }}
              onKeyDown={(e) => {
                if (!isWsActive() || overviewMode()) return;
                if (shouldPreventStripArrowEvent(e, e.currentTarget)) {
                  e.preventDefault();
                }
              }}
              onWheel={(e) => {
                if (!isWsActive()) return;
                cancelStripGlide();
                if (e.shiftKey && Math.abs(e.deltaY) > 0 && Math.abs(e.deltaX) < Math.abs(e.deltaY)) {
                  e.preventDefault();
                  e.currentTarget.scrollLeft += e.deltaY;
                }
              }}
              onTouchStart={() => {
                if (isWsActive()) cancelStripGlide();
              }}
            >
              <For
                each={wsCols()}
                keyed={(c) => c.id}
                fallback={
                  <Show when={initialBootDone() && isWsActive()}>
                  <Show
                    when={isHomeWorkspace(stripWs())}
                    fallback={
                      <div class="strip-empty">
                        <div class="strip-empty-card">
                          <div class="strip-empty-head">
                            <IconFolder size={18} class="strip-empty-ico" />
                            <div class="strip-empty-titles">
                              <h2 class="strip-empty-name">/{stripWs()}</h2>
                              <Show when={workspaceDirOf(stripWs())}>
                                <div class="strip-empty-path" title={workspaceDirOf(stripWs())}>
                                  {workspaceDirOf(stripWs())}
                                </div>
                              </Show>
                            </div>
                          </div>
                          <div class="strip-empty-actions">
                            <button
                              type="button"
                              class="send-btn primary"
                              style="height: 36px; padding: 0 18px;"
                              onClick={() => spawnDraftColumn("quick", stripWs())}
                            >
                              + Start a Thread
                            </button>
                            <button
                              type="button"
                              class="mini-btn strip-empty-tool"
                              onPointerEnter={() => {
                                preloadTerminalPaneAndXterm();
                                prewarmTerminalForDir(workspaceDirOf(activeWorkspace()), "strip");
                              }}
                              onMouseDown={() => preloadTerminalPaneAndXterm()}
                              onFocus={() => preloadTerminalPaneAndXterm()}
                              onClick={() => void spawnTerminalColumn(stripWs())}
                            >
                              <IconTerminal size={13} /> Terminal
                            </button>
                            <button
                              type="button"
                              class="mini-btn strip-empty-tool"
                              onClick={() => spawnFilesColumn(stripWs())}
                            >
                              <IconFolder size={13} /> Files
                            </button>
                            <button
                              type="button"
                              class="mini-btn strip-empty-tool"
                              onClick={() => spawnDiffColumn(stripWs())}
                            >
                              <IconBranch size={13} /> Diff
                            </button>
                          </div>
                          <div class="strip-empty-hint">
                            Press <span class="kbd">{formatChord(keybinds().newChat)}</span> for a new thread or{" "}
                            <span class="kbd">{formatChord(keybinds().openPalette)}</span> for Command Palette
                          </div>
                        </div>
                      </div>
                    }
                  >
                    <div class="home-launchpad">
                      <div class="home-lp-card">
                        <div class="home-lp-head">
                          <span class="home-lp-glyph">
                            {homeMode() === "conductor" ? <IconSparkles size={16} /> : <IconHome size={16} />}
                          </span>
                          <div style="flex:1;min-width:0;">
                            <h2 class="home-lp-title">
                              {homeMode() === "conductor" ? "Home · Conductor" : "Home"}
                            </h2>
                          </div>
                          <div class="seg-group slim">
                            <Show when={showHomeBoardToggle()}>
                              <button
                                type="button"
                                class="seg-btn"
                                title="Switch Home to live Kanban Board view"
                                onClick={() => setHomeViewModeValue("board", false)}
                              >
                                Board
                              </button>
                            </Show>
                            <button
                              type="button"
                              class={`seg-btn ${homeMode() === "conductor" ? "active" : ""}`}
                              title="Coordinate work across projects and delegate sub-tasks"
                              onClick={() => {
                                setHomeMode("conductor");
                                try {
                                  localStorage.setItem("duet.home.mode", "conductor");
                                } catch {}
                              }}
                            >
                              Conductor
                            </button>
                            <button
                              type="button"
                              class={`seg-btn ${homeMode() === "default" ? "active" : ""}`}
                              title="Start a direct single-thread chat"
                              onClick={() => {
                                setHomeMode("default");
                                try {
                                  localStorage.setItem("duet.home.mode", "default");
                                } catch {}
                              }}
                            >
                              Chat
                            </button>
                          </div>
                        </div>

                        <Show when={homeFeedScope() === "live" && liveRunEntries().allOpenCount > 0}>
                          <div class="home-lp-all-open-bar">
                            <span>
                              All quiet in Live —{" "}
                              <strong>{liveRunEntries().allOpenCount}</strong> open{" "}
                              {liveRunEntries().allOpenCount === 1 ? "thread" : "threads"}
                            </span>
                            <button
                              type="button"
                              class="home-lp-link"
                              onClick={() => setHomeFeedScopeValue("all", true)}
                            >
                              Show All Open ({formatChord(keybinds().toggleHomeFeedScope)}) →
                            </button>
                          </div>
                        </Show>

                        <div class="home-lp-prompt-block">
                          <form
                            class="home-lp-form"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void launchHomeQuickChat();
                            }}
                          >
                            <input
                              class="home-lp-input"
                              type="text"
                              placeholder={
                                homeMode() === "conductor"
                                  ? "Ask Conductor across your projects…"
                                  : "Ask anything…"
                              }
                              value={homeQuickPrompt()}
                              onInput={(e) => setHomeQuickPrompt(e.currentTarget.value)}
                            />
                            <button
                              type="submit"
                              class="send-btn primary home-lp-send"
                              disabled={!homeQuickPrompt().trim() || homeQuickSending()}
                            >
                              {homeQuickSending() ? "…" : homeMode() === "conductor" ? "Dispatch ↵" : "Start ↵"}
                            </button>
                          </form>
                          <div class="home-lp-prompt-meta">
                            <ModelPicker
                              providers={pickerProviders()}
                              provider={homeQuickProvider() || wsDefaultModelPref(HOME_WS).provider || defaultProvider()}
                              model={homeQuickProvider() ? homeQuickModel() : wsDefaultModelPref(HOME_WS).model}
                              onChange={(prov, mod) => {
                                setHomeQuickProvider(prov);
                                setHomeQuickModel(mod);
                              }}
                            />
                            <span class="home-lp-mode-hint">
                              {homeMode() === "conductor"
                                ? "Conductor delegates across projects · Chat starts a direct thread"
                                : "Chat starts a direct thread · Conductor delegates across projects"}
                            </span>
                          </div>
                        </div>

                        <Show when={attentionRuns().length > 0}>
                          <div class="home-lp-section">
                            <div class="home-lp-sec-head">
                              <span>Active</span>
                              <button
                                type="button"
                                class="home-lp-link"
                                onClick={() => jumpToNextAttention()}
                              >
                                Next ({formatChord(keybinds().jumpAttention)})
                              </button>
                            </div>
                            <div class="home-lp-pills">
                              <For each={attentionRuns().slice(0, 6)} keyed={(x) => x.run.id}>
                                {(item) => {
                                  const label = () =>
                                    (item().run.title || "").trim() ||
                                    cleanPromptText(item().run.prompt || "", item().run.workflow_name || "Thread");
                                  return (
                                    <button
                                      type="button"
                                      class={`home-lp-thread st-${item().status}`}
                                      onClick={() => jumpToRun(item().run)}
                                    >
                                      <span
                                        class={
                                          item().status === "running"
                                            ? "t-dot running"
                                            : item().status === "waiting_approval" || item().status === "rate_limited"
                                              ? "t-dot warn"
                                              : item().status === "failed"
                                                ? "t-dot err"
                                                : "t-dot ok"
                                        }
                                      />
                                      <span class="home-lp-thread-title">{label()}</span>
                                      <span class="home-lp-thread-ws">
                                        /{item().run.workspace || "main"}
                                      </span>
                                    </button>
                                  );
                                }}
                              </For>
                            </div>
                          </div>
                        </Show>

                        <div class="home-lp-section">
                          <div class="home-lp-sec-head">
                            <span>Workspaces</span>
                            <div style="display:flex;align-items:center;gap:10px;">
                              <Show when={homeIssues().length > 0}>
                                <button
                                  type="button"
                                  class="home-lp-link"
                                  onClick={() => setHomeIssuesExpanded((v) => !v)}
                                >
                                  {homeIssuesExpanded() ? "Hide issues" : `Issues (${homeIssues().length})`}
                                </button>
                              </Show>
                              <button
                                type="button"
                                class="home-lp-link"
                                onClick={() => openProjectCreator("create")}
                              >
                                + New workspace
                              </button>
                            </div>
                          </div>
                          <div class="home-lp-ws-chips">
                            <For
                              each={workspaces().filter((w) => w !== HOME_WS)}
                              keyed={(w) => w}
                            >
                              {(wsName) => {
                                const cnt = () => (columnsByWs()[wsName()] ?? []).length;
                                const st = () => workspaceStatus(wsName());
                                return (
                                  <button
                                    type="button"
                                    class={`home-lp-ws-chip st-${st()}`}
                                    onClick={() => goToWorkspace(wsName())}
                                  >
                                    <span class={`ws-peek-dot ${st() === "idle" ? "" : st()}`} />
                                    <span>/{wsName()}</span>
                                    <Show when={cnt() > 0}>
                                      <small>{cnt()}</small>
                                    </Show>
                                  </button>
                                );
                              }}
                            </For>
                          </div>
                        </div>

                        <Show when={homeIssuesExpanded() && (homeIssues().length > 0 || homeIssuesLoading())}>
                          <div class="home-lp-section">
                            <div class="home-lp-sec-head">
                              <span>Open Issues ({homeIssues().length})</span>
                              <button
                                type="button"
                                class="home-lp-link"
                                disabled={homeIssuesLoading()}
                                onClick={() => void loadHomeIssues()}
                              >
                                {homeIssuesLoading() ? "Loading…" : "↻ Refresh"}
                              </button>
                            </div>
                            <Show
                              when={homeIssues().length > 0}
                              fallback={
                                <Show when={homeIssuesErr()}>
                                  <div class="home-issue-empty">{homeIssuesErr()}</div>
                                </Show>
                              }
                            >
                              <div class="home-issues-list">
                                <For
                                  each={homeIssues().slice(0, 8)}
                                  keyed={(it) => `${it.source || "gh"}-${it.key || it.number}-${it.url}`}
                                >
                                  {(iss) => {
                                    const src = () => iss().source || "github";
                                    const srcBadge = () =>
                                      src() === "linear"
                                        ? "LIN"
                                        : src() === "gitlab"
                                          ? "GL"
                                          : src() === "jira"
                                            ? "JIRA"
                                            : "GH";
                                    return (
                                      <div class="home-issue-row">
                                        <span class={`issue-src src-${src()}`}>{srcBadge()}</span>
                                        <span class="home-issue-num">
                                          {iss().key || `#${iss().number}`}
                                        </span>
                                        <a
                                          class="home-issue-title"
                                          href={safeHttpUrl(iss().url) || undefined}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          title={iss().title}
                                        >
                                          {iss().title}
                                        </a>
                                        <Show when={iss().workspace}>
                                          <span class="tp-tag">{iss().workspace}</span>
                                        </Show>
                                        <button
                                          type="button"
                                          class="mini-btn"
                                          title="Hand this issue directly to the Home Conductor"
                                          onClick={() => handIssueToConductor(iss())}
                                        >
                                          Dispatch
                                        </button>
                                      </div>
                                    );
                                  }}
                                </For>
                              </div>
                            </Show>
                          </div>
                        </Show>
                      </div>
                    </div>
                  </Show>
                  </Show>
                }
              >
                {(col, idx) => {
                  const isFocused = () => wsFocusedId() === col().id;
                  const isZenCol = () => zenFocusMode() && isWsActive() && isFocused();
                  const isCollapsed = () => Boolean(col().collapsed);
                  const effectivelyCollapsed = () => isCollapsed() && !isZenCol();
                  const spineInfo = () => {
                    const activeId = col().runIds[col().activePane] ?? col().runIds[0];
                    return paneSummary(activeId);
                  };
                  const spineStatus = () => columnPrimaryStatus(col());
                  const hasUnread = () => colHasUnread(col());
                  const isDragging = () => stripDragColId() === col().id;
                  const isDropTarget = () =>
                    stripDropTargetId() === col().id && stripDragColId() !== col().id;
                  const customW = () =>
                    col().id.startsWith("live-") ? liveColCustomWidths()[col().id] : col().customWidthPx;
                  return (
                    <div
                      ref={(el) => registerElRef(colElementRefs, col().id, el)}
                      data-strip-drop-col={col().id}
                      data-strip-drop-ws={stripWs()}
                      class={`${isWsActive() ? "strip-col" : "strip-col-warm"} ${effectivelyCollapsed() ? "collapsed" : `w-${col().width}`} ${isFocused() ? "focused" : ""} ${isZenCol() ? "zen-column" : ""} ${col().tabbed ? "tabbed" : ""} ${col().runIds.length > 1 ? "stacked" : ""} ${isDragging() ? "dragging" : ""} ${isDropTarget() ? "drop-target" : ""} ${resizingColId() === col().id ? "is-resizing" : ""}`}
                      style={!effectivelyCollapsed() && !isZenCol() && customW() ? `width: ${customW()}px;` : undefined}
                      onMouseDown={() => focusColumn(col().id, stripWs(), false, false, true)}
                      onClick={(e) => {
                        const target = e.target instanceof Element ? e.target : null;
                        if (target?.closest("button, a, input, textarea, select, summary, [contenteditable]")) {
                          return;
                        }
                        const sel = window.getSelection();
                        if (sel && sel.type === "Range" && sel.toString().length > 0) return;
                        focusColumnComposer(col().id, stripWs());
                      }}
                    >
                      <Show
                        when={!effectivelyCollapsed()}
                        fallback={
                          <div
                            class={`strip-spine st-${spineStatus()} ${hasUnread() ? "unread" : ""}`}
                            onPointerDown={(e) => {
                              const target = e.target instanceof Element ? e.target : null;
                              if (target?.closest(".strip-spine-dock-btn")) return;
                              startDesktopPointerDrag(e, {
                                kind: "strip-col",
                                colId: col().id,
                                fromWs: stripWs(),
                                label: spineInfo().label,
                              });
                            }}
                          >
                            <button
                              type="button"
                              class="strip-spine-hit"
                              title={`Expand "${spineInfo().label}" (${formatChord(keybinds().toggleCollapse)})`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleCollapseColumn(col().id, stripWs());
                              }}
                            >
                              <span
                                class={`strip-spine-dot ${
                                  spineStatus() === "running"
                                    ? "running"
                                    : spineStatus() === "warn" || spineStatus() === "waiting_approval"
                                      ? "warn"
                                      : spineStatus() === "failed" || spineStatus() === "rejected"
                                        ? "err"
                                        : "ok"
                                }`}
                              />
                              <span class="strip-spine-title">{spineInfo().label}</span>
                              <Show when={col().runIds.length > 1}>
                                <span class="strip-spine-count">{col().runIds.length}</span>
                              </Show>
                            </button>
                          </div>
                        }
                      >
                        {renderColumnInner(
                          col,
                          stripWs,
                          idx,
                          () => wsCols().length,
                          isZenCol,
                          isWsActive,
                        )}
                      </Show>
                      <Show when={!isCollapsed() && !isZenCol()}>
                        <div
                          class="col-resize-handle"
                          title="Drag to resize column width · Double-click to reset to preset"
                          onPointerDown={(e) => startColumnResize(e, col().id, stripWs())}
                          onDblClick={(e) => {
                            e.stopPropagation();
                            setColumnCustomWidth(col().id, undefined, stripWs());
                            showToast("Reset column to preset width");
                          }}
                        />
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
                );
              }}
            </For>
            </div>
            </div>

            {/* Whisper-quiet Floating Pill Minimap — hidden when single-column (except Home when Board toggle or threads are active) */}
            <Show
              when={
                !overviewMode() &&
                !zenFocusMode() &&
                !isHomeBoardActive() &&
                (activeColumns().length > 1 ||
                  (isHomeWorkspace(activeWorkspace()) &&
                    (showHomeBoardToggle() || activeColumns().length > 0)))
              }
            >
              <div class={`floating-minimap ${ctrlPeek() ? "is-peeking" : ""}`}>
                <Show when={isHomeWorkspace(activeWorkspace()) && showHomeBoardToggle()}>
                  <div class="mini-home-scope" role="group" aria-label="Home layout mode">
                    <button
                      type="button"
                      class="mini-scope-btn active"
                      title="Home horizontal Strip layout"
                      onClick={() => setHomeViewModeValue("strip", false)}
                    >
                      Strip
                    </button>
                    <button
                      type="button"
                      class="mini-scope-btn"
                      title="Switch Home to live Kanban Board view"
                      onClick={() => setHomeViewModeValue("board", false)}
                    >
                      Board
                    </button>
                  </div>
                </Show>
                <Show when={isHomeWorkspace(activeWorkspace())}>
                  <div class="mini-home-scope" role="group" aria-label="Home strip threads">
                    <button
                      type="button"
                      class={`mini-scope-btn ${homeFeedScope() === "live" ? "active" : ""}`}
                      title={`Show only live, waiting & unread threads on Home (${formatChord(keybinds().toggleHomeFeedScope)})`}
                      onClick={() => setHomeFeedScopeValue("live")}
                    >
                      Live
                    </button>
                    <button
                      type="button"
                      class={`mini-scope-btn ${homeFeedScope() === "all" ? "active" : ""}`}
                      title={`Show all open threads across all workspaces together, even when done (${formatChord(keybinds().toggleHomeFeedScope)})`}
                      onClick={() => setHomeFeedScopeValue("all")}
                    >
                      All Open
                      <Show when={liveRunEntries().allOpenCount > 0}>
                        <span class="mini-scope-cnt">{liveRunEntries().allOpenCount}</span>
                      </Show>
                    </button>
                  </div>
                </Show>
                <Show when={activeColumns().length > 1}>
                  <button
                    type="button"
                    class="mini-counter-pill"
                    title={`Column position in this row · click for Spatial Overview (${formatChord(keybinds().toggleOverview)})`}
                    onClick={() => {
                      setZenFocusMode(false);
                      setOverviewMode(true);
                    }}
                  >
                    {minimapSlice().focusedPos + 1}/{minimapSlice().total}
                  </button>
                  <For each={minimapSlice().cols} keyed={(c) => c.id}>
                    {(col) => {
                      const firstId = () => col().runIds[0];
                      const run = () => runsById().get(firstId());
                      const status = () => columnPrimaryStatus(col());
                      const title = () => {
                        const id = firstId();
                        if (id?.startsWith("files-")) return "Files";
                        if (id?.startsWith("diff-")) return "PR & Diff";
                        if (id?.startsWith("preview-")) return "Preview";
                        if (id?.startsWith("term-")) return "Terminal";
                        return (
                          (run()?.title || "").trim() ||
                          cleanPromptText(run()?.prompt || "", run()?.workflow_name || "New Thread")
                        );
                      };
                      const wsPrefix = () => {
                        const r = run();
                        return col().id.startsWith("live-") && r?.workspace && r.workspace !== HOME_WS
                          ? `/${r.workspace} · `
                          : "";
                      };
                      return (
                        <button
                          type="button"
                          data-strip-drop-col={col().id}
                          data-strip-drop-ws={activeWorkspace()}
                          class={`mini-bar w-${col().width} ${focusedColId() === col().id ? "focused" : ""} ${colHasUnread(col()) ? "unread" : ""} st-${status()}`}
                          title={`${wsPrefix()}${title()} · ${statusMeta(status()).label} (drag to reorder or move workspace)`}
                          onClick={() => focusColumn(col().id, activeWorkspace(), true)}
                          onPointerDown={(e) => {
                            startDesktopPointerDrag(e, {
                              kind: "strip-col",
                              colId: col().id,
                              fromWs: activeWorkspace(),
                              label: title(),
                            });
                          }}
                        />
                      );
                    }}
                  </For>
                </Show>
              </div>
            </Show>
        </div>
      </main>

      <AppModalsDock />
    </div>
    </AppContext>
  );
}
